#
#  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
#
#  Licensed under the Apache License, Version 2.0 (the "License");
#  you may not use this file except in compliance with the License.
#  You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
#  Unless required by applicable law or agreed to in writing, software
#  distributed under the License is distributed on an "AS IS" BASIS,
#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
#  See the License for the specific language governing permissions and
#  limitations under the License.
#
"""Per-conversation workspace: path jail (G0), size limits, atomic writes, snapshots.

Layout::

    {root}/work/      project files; the only area tools can see or write
    {root}/.coding/   metadata (changes/, snapshots/, tmp/, audit.jsonl, .lock);
                      never reachable through a tool path

Every tool path is relative to ``work/``.
"""

import json
import os
import shutil
import sys
import tempfile
import time
from collections.abc import Callable, Iterator
from pathlib import Path

from agent.coding.errors import BinaryFile, CodingError, FileTooLarge, PathRejected

MAX_READ_BYTES = 1024 * 1024
MAX_WRITE_BYTES = 512 * 1024

_WIN_RESERVED = {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"} | {f"{p}{i}" for p in ("COM", "LPT") for i in range(1, 10)}


def normalize_rel(rel: str, *, allow_root: bool = False) -> str:
    """Validate a model-supplied path and return it as a clean posix relative path.

    Rejects (instead of repairing) anything suspicious: absolute paths, drive letters,
    UNC, ``..``, NUL / control characters, NTFS alternate data streams, Windows device
    names and trailing dots/spaces (which Windows silently strips).
    """
    if not isinstance(rel, str):
        raise PathRejected("path must be a string")
    if any(ord(c) < 0x20 for c in rel):
        raise PathRejected(f"path contains control characters: {rel!r}")
    if not rel.strip():
        raise PathRejected("path is empty")
    raw = rel.replace("\\", "/")
    if raw.startswith("/"):
        raise PathRejected(f"absolute path is not allowed: {rel!r}; use a path relative to the workspace root")
    if ":" in raw:
        raise PathRejected(f"drive letters and alternate data streams are not allowed: {rel!r}")
    if raw.startswith("~"):
        raise PathRejected(f"home-relative path is not allowed: {rel!r}")
    parts = [p for p in raw.split("/") if p not in ("", ".")]
    for part in parts:
        if part == "..":
            raise PathRejected(f"path traversal is not allowed: {rel!r}")
        if part != part.rstrip(". "):
            raise PathRejected(f"path component may not end with '.' or space: {rel!r}")
        if part.split(".")[0].upper() in _WIN_RESERVED:
            raise PathRejected(f"reserved device name in path: {rel!r}")
    if not parts and not allow_root:
        raise PathRejected("path is empty")
    return "/".join(parts)


def _is_within(child: Path, root: Path) -> bool:
    c, r = os.path.normcase(str(child)), os.path.normcase(str(root))
    try:
        return os.path.commonpath([c, r]) == r
    except ValueError:  # different drives on Windows
        return False


def _is_link(p: Path) -> bool:
    return p.is_symlink() or (hasattr(os.path, "isjunction") and os.path.isjunction(p))


def decode_text(data: bytes, rel: str) -> str:
    if b"\x00" in data:
        raise BinaryFile(f"{rel} looks like a binary file; refusing to read it as text")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as e:
        raise BinaryFile(f"{rel} is not valid UTF-8 ({e.reason} at byte {e.start})") from None


class Workspace:
    def __init__(self, root: Path, *, max_read_bytes: int = MAX_READ_BYTES, max_write_bytes: int = MAX_WRITE_BYTES):
        self.root = Path(root)
        self.work = self.root / "work"
        self.meta = self.root / ".coding"
        self.max_read_bytes = max_read_bytes
        self.max_write_bytes = max_write_bytes

    def ensure(self, template: Path | None = None) -> None:
        """Create the layout lazily; seed ``work/`` from a server-side template once."""
        fresh = not self.work.exists()
        for d in (self.work, self.meta / "changes", self.meta / "snapshots", self.meta / "tmp"):
            d.mkdir(parents=True, exist_ok=True)
        if fresh and template is not None and Path(template).is_dir():
            shutil.copytree(template, self.work, dirs_exist_ok=True, symlinks=True, ignore=shutil.ignore_patterns(".git"))

    # ---------------------------------------------------------------- G0 path jail

    def resolve(self, rel: str, *, for_write: bool = False, allow_root: bool = False) -> Path:
        norm = normalize_rel(rel, allow_root=allow_root)
        work = self.work.resolve()
        target = work.joinpath(*norm.split("/")) if norm else work
        if not _is_within(target.resolve(strict=False), work):
            raise PathRejected(f"path escapes the workspace: {rel!r}")
        if for_write:
            cur = work
            for part in norm.split("/"):
                cur = cur / part
                if _is_link(cur):
                    raise PathRejected(f"refusing to write through a symlink: {rel!r}")
                if not cur.exists():
                    break
            if target.exists() and not target.is_file():
                raise PathRejected(f"not a regular file: {rel!r}")
        return target

    def rel_of(self, p: Path) -> str:
        return p.resolve().relative_to(self.work.resolve()).as_posix()

    # ---------------------------------------------------------------- reads

    def exists(self, rel: str) -> bool:
        return self.resolve(rel).is_file()

    def read_bytes(self, rel: str) -> bytes:
        p = self.resolve(rel)
        if not p.is_file():
            raise CodingError(f"file not found: {rel}")
        st = p.stat()
        if st.st_size > self.max_read_bytes:
            raise FileTooLarge(f"{rel} is {st.st_size} bytes; the read limit is {self.max_read_bytes}")
        if st.st_nlink > 1:
            raise PathRejected(f"refusing to read a hard-linked file: {rel}")
        return p.read_bytes()

    def read_text(self, rel: str) -> str:
        return decode_text(self.read_bytes(rel), rel)

    def walk(self, start: str = ".", skip: Callable[[str], bool] = lambda _: False) -> Iterator[tuple[str, bool]]:
        """Yield ``(rel, is_dir)`` under ``start``; never follows links; prunes ``skip``."""
        base = self.resolve(start, allow_root=True)
        if base.is_file():
            yield self.rel_of(base), False
            return
        work = self.work.resolve()
        for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
            d = Path(dirpath)
            dirnames.sort()
            kept = []
            for name in dirnames:
                rel = (d / name).relative_to(work).as_posix()
                if _is_link(d / name) or skip(rel):
                    continue
                kept.append(name)
                yield rel, True
            dirnames[:] = kept
            for name in sorted(filenames):
                rel = (d / name).relative_to(work).as_posix()
                if (d / name).is_symlink() or skip(rel):
                    continue
                yield rel, False

    # ---------------------------------------------------------------- writes

    def atomic_write(self, rel: str, data: bytes, *, enforce_limit: bool = True) -> None:
        if enforce_limit and len(data) > self.max_write_bytes:
            raise FileTooLarge(f"{rel}: {len(data)} bytes exceeds the write limit of {self.max_write_bytes}")
        target = self.resolve(rel, for_write=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".tmp-", suffix=".part")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            if target.exists():
                shutil.copymode(target, tmp)
            os.replace(tmp, target)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    def delete(self, rel: str) -> None:
        target = self.resolve(rel, for_write=True)
        if not target.is_file():
            raise CodingError(f"file not found: {rel}")
        target.unlink()

    # ---------------------------------------------------------------- snapshots

    def snapshot(self, change_id: str, rels: list[str]) -> None:
        snap = self.meta / "snapshots" / change_id
        snap.mkdir(parents=True, exist_ok=True)
        manifest = {}
        for rel in rels:
            src = self.resolve(rel)
            manifest[rel] = src.is_file()
            if src.is_file():
                dst = snap / "files" / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
        (snap / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    def restore(self, change_id: str) -> None:
        snap = self.meta / "snapshots" / change_id
        manifest = json.loads((snap / "manifest.json").read_text(encoding="utf-8"))
        for rel, existed in manifest.items():
            if existed:
                self.atomic_write(rel, (snap / "files" / rel).read_bytes(), enforce_limit=False)
            elif self.resolve(rel).is_file():
                self.delete(rel)

    def audit(self, record: dict) -> None:
        self.meta.mkdir(parents=True, exist_ok=True)
        record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **record}
        with open(self.meta / "audit.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")


class FileLock:
    """Cross-process exclusive lock on ``.coding/.lock`` serializing workspace writes."""

    def __init__(self, path: Path, timeout: float = 30.0):
        self.path = Path(path)
        self.timeout = timeout
        self._fh = None

    def __enter__(self) -> "FileLock":
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._fh = open(self.path, "a+b")
        deadline = time.monotonic() + self.timeout
        while True:
            try:
                self._lock()
                return self
            except OSError:
                if time.monotonic() >= deadline:
                    self._fh.close()
                    self._fh = None
                    raise CodingError("workspace is busy with another write; retry shortly") from None
                time.sleep(0.05)

    def __exit__(self, *exc) -> None:
        try:
            self._unlock()
        finally:
            self._fh.close()
            self._fh = None

    if sys.platform == "win32":

        def _lock(self) -> None:
            import msvcrt

            self._fh.seek(0)
            msvcrt.locking(self._fh.fileno(), msvcrt.LK_NBLCK, 1)

        def _unlock(self) -> None:
            import msvcrt

            self._fh.seek(0)
            msvcrt.locking(self._fh.fileno(), msvcrt.LK_UNLCK, 1)

    else:

        def _lock(self) -> None:
            import fcntl

            fcntl.flock(self._fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

        def _unlock(self) -> None:
            import fcntl

            fcntl.flock(self._fh.fileno(), fcntl.LOCK_UN)
