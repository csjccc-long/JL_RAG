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
"""Change sets: propose (no disk write) -> apply / reject -> undo.

On-disk layout under ``.coding/``::

    changes/{id}.json            ChangeSet metadata + status
    changes/{id}.diff            unified diff shown to the user
    staging/{id}/files/<rel>     proposed new contents
    snapshots/{id}/              originals captured right before apply (for rollback/undo)

``change_id`` is validated against a strict pattern before it touches the filesystem.
"""

from __future__ import annotations

import asyncio
import difflib
import hashlib
import json
import re
import shutil
import time
import uuid
from dataclasses import asdict, dataclass, field
from typing import Literal

from agent.coding.errors import ChangeNotFound, CodingError, InvalidTransition, StaleChange
from agent.coding.matching import apply_hunks
from agent.coding.patch import FilePatch
from agent.coding.policy import Policy
from agent.coding.verify import Level, Verdict, Verifier, syntax_errors
from agent.coding.workspace import FileLock, Workspace

Status = Literal["pending", "applied", "rejected", "undone"]
_ID_RE = re.compile(r"^[0-9a-f]{12}$")


def sha256(data: bytes | None) -> str | None:
    return None if data is None else hashlib.sha256(data).hexdigest()


@dataclass
class FileChange:
    path: str
    action: Literal["add", "update", "delete"]
    base_sha256: str | None
    new_sha256: str | None
    diff: str
    added: int = 0
    removed: int = 0


@dataclass
class ChangeSet:
    change_id: str
    conversation_id: str
    tenant_id: str
    files: list[FileChange]
    status: Status = "pending"
    created_at: str = ""
    updated_at: str = ""
    run_id: str = ""
    manual_reason: str | None = None
    match_level: int = 1
    error: str | None = None
    verdict: dict | None = None

    @property
    def added(self) -> int:
        return sum(f.added for f in self.files)

    @property
    def removed(self) -> int:
        return sum(f.removed for f in self.files)

    @property
    def diff(self) -> str:
        return "".join(f.diff for f in self.files)

    def summary(self) -> str:
        return f"change_id={self.change_id} [{self.status}] {len(self.files)} file(s), +{self.added}/-{self.removed}: " + ", ".join(f"{f.action} {f.path}" for f in self.files)

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> "ChangeSet":
        d = dict(d)
        d["files"] = [FileChange(**f) for f in d.get("files", [])]
        return cls(**d)


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def _diff(path: str, old: str | None, new: str | None) -> tuple[str, int, int]:
    a = (old or "").replace("\r\n", "\n").splitlines(keepends=True)
    b = (new or "").replace("\r\n", "\n").splitlines(keepends=True)
    out, added, removed = [], 0, 0
    fromfile = "/dev/null" if old is None else f"a/{path}"
    tofile = "/dev/null" if new is None else f"b/{path}"
    for line in difflib.unified_diff(a, b, fromfile, tofile, lineterm="\n"):
        if not line.endswith("\n"):
            line += "\n\\ No newline at end of file\n"
        if line.startswith("+") and not line.startswith("+++"):
            added += 1
        elif line.startswith("-") and not line.startswith("---"):
            removed += 1
        out.append(line)
    return "".join(out), added, removed


@dataclass
class _Staged:
    change: FileChange
    data: bytes | None = field(repr=False, default=None)


class ChangeSetStore:
    def __init__(self, workspace: Workspace, policy: Policy, verifier: Verifier):
        self.ws = workspace
        self.policy = policy
        self.verifier = verifier
        self.changes_dir = workspace.meta / "changes"
        self.staging_dir = workspace.meta / "staging"

    def lock(self) -> FileLock:
        return FileLock(self.ws.meta / ".lock")

    # ---------------------------------------------------------------- persistence

    def _check_id(self, change_id: str) -> str:
        cid = (change_id or "").strip().lower()
        if not _ID_RE.match(cid):
            raise ChangeNotFound(f"invalid change_id {change_id!r}")
        return cid

    def get(self, change_id: str) -> ChangeSet:
        cid = self._check_id(change_id)
        p = self.changes_dir / f"{cid}.json"
        if not p.is_file():
            raise ChangeNotFound(f"change {cid} not found in this conversation")
        return ChangeSet.from_dict(json.loads(p.read_text(encoding="utf-8")))

    def list(self, status: Status | None = None) -> list[ChangeSet]:
        if not self.changes_dir.is_dir():
            return []
        items = [ChangeSet.from_dict(json.loads(p.read_text(encoding="utf-8"))) for p in self.changes_dir.glob("*.json")]
        items.sort(key=lambda c: c.created_at)
        return [c for c in items if status is None or c.status == status]

    def _save(self, cs: ChangeSet) -> None:
        cs.updated_at = _now()
        self.changes_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.changes_dir / f".{cs.change_id}.json.part"
        tmp.write_text(json.dumps(cs.to_dict(), ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.changes_dir / f"{cs.change_id}.json")

    # ---------------------------------------------------------------- propose (G0 + G1)

    def _current(self, rel: str) -> bytes | None:
        return self.ws.read_bytes(rel) if self.ws.exists(rel) else None

    def _stage_one(self, fp: FilePatch) -> tuple[list[_Staged], int]:
        """Compute the new content of one FilePatch without writing anything."""
        self.policy.check_write(fp.path)
        self.ws.resolve(fp.path, for_write=True)
        if fp.move_to:
            self.policy.check_write(fp.move_to)
            self.ws.resolve(fp.move_to, for_write=True)
        current = self._current(fp.path)

        if fp.action == "add":
            if current is not None:
                raise CodingError(f"{fp.path} already exists; use '*** Update File' to modify it")
            return [self._staged(fp.path, "add", None, fp.content or "")], 1
        if current is None:
            raise CodingError(f"{fp.path} does not exist; read the directory with list_dir first")
        old_text = self.ws.read_text(fp.path)
        if fp.action == "delete":
            return [self._staged(fp.path, "delete", old_text, None, base=current)], 1

        new_text, level = apply_hunks(old_text, fp.hunks) if fp.hunks else (old_text, 1)
        if fp.move_to:
            if self._current(fp.move_to) is not None:
                raise CodingError(f"move target {fp.move_to} already exists")
            return [self._staged(fp.path, "delete", old_text, None, base=current), self._staged(fp.move_to, "add", None, new_text)], level
        if new_text == old_text:
            raise CodingError(f"the patch does not change {fp.path}")
        return [self._staged(fp.path, "update", old_text, new_text, base=current)], level

    def _staged(self, rel: str, action, old_text: str | None, new_text: str | None, base: bytes | None = None) -> _Staged:
        data = None if new_text is None else new_text.encode("utf-8")
        if data is not None:
            if len(data) > self.ws.max_write_bytes:
                raise CodingError(f"{rel}: resulting file is {len(data)} bytes, above the {self.ws.max_write_bytes}-byte limit")
            errs = syntax_errors(rel, new_text)
            if errs:
                e = errs[0]
                raise CodingError(f"the change would leave {rel} with a syntax error at line {e['line']}: {e['message']}. Nothing was written; fix the patch.")
        diff, added, removed = _diff(rel, old_text, new_text)
        return _Staged(FileChange(rel, action, sha256(base), sha256(data), diff, added, removed), data)

    def propose(self, patches: list[FilePatch], *, conversation_id: str, tenant_id: str, run_id: str = "") -> ChangeSet:
        staged: list[_Staged] = []
        worst = 1
        for fp in patches:
            items, level = self._stage_one(fp)
            staged.extend(items)
            worst = max(worst, level)
        cs = ChangeSet(
            change_id=uuid.uuid4().hex[:12],
            conversation_id=conversation_id,
            tenant_id=tenant_id,
            files=[s.change for s in staged],
            created_at=_now(),
            run_id=run_id,
            match_level=worst,
        )
        cs.manual_reason = self.policy.manual_reason([f.path for f in cs.files], cs.added + cs.removed)
        stage = self.staging_dir / cs.change_id / "files"
        for s in staged:
            if s.data is not None:
                dst = stage / s.change.path
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_bytes(s.data)
        self.changes_dir.mkdir(parents=True, exist_ok=True)
        (self.changes_dir / f"{cs.change_id}.diff").write_text(cs.diff, encoding="utf-8")
        self._save(cs)
        self.ws.audit({"event": "propose", "conversation_id": conversation_id, "change_id": cs.change_id, "files": [f.path for f in cs.files]})
        return cs

    # ---------------------------------------------------------------- transitions

    async def apply(self, change_id: str, level: Level = "lint") -> tuple[ChangeSet, Verdict | None]:
        lock = self.lock()
        await asyncio.to_thread(lock.__enter__)
        try:
            cs = self.get(change_id)
            if cs.status == "applied":
                return cs, None
            if cs.status != "pending":
                raise InvalidTransition(f"change {cs.change_id} is {cs.status}; only pending changes can be applied")
            for f in cs.files:
                if sha256(self._current(f.path)) != f.base_sha256:
                    cs.status, cs.error = "rejected", f"stale: {f.path} changed after the change was generated"
                    self._save(cs)
                    raise StaleChange(f"{f.path} was modified after change {cs.change_id} was generated; re-read the file and produce a new patch")
            paths = [f.path for f in cs.files]
            self.ws.snapshot(cs.change_id, paths)
            stage = self.staging_dir / cs.change_id / "files"
            try:
                for f in cs.files:
                    if f.action == "delete":
                        self.ws.delete(f.path)
                    else:
                        data = (stage / f.path).read_bytes()
                        if sha256(data) != f.new_sha256:
                            raise CodingError(f"staged content of {f.path} is corrupted")
                        self.ws.atomic_write(f.path, data)
                verdict = await self.verifier.check(paths, level)
            except BaseException:
                self.ws.restore(cs.change_id)
                raise
            cs.verdict = verdict.to_dict()
            if not verdict.ok:
                self.ws.restore(cs.change_id)
                cs.status, cs.error = "rejected", f"{verdict.stage} check failed; rolled back"
            else:
                cs.status, cs.error = "applied", None
            self._save(cs)
            self.ws.audit({"event": "apply", "change_id": cs.change_id, "status": cs.status, "stage": verdict.stage})
            return cs, verdict
        finally:
            lock.__exit__(None, None, None)

    def reject(self, change_id: str) -> ChangeSet:
        with self.lock():
            cs = self.get(change_id)
            if cs.status == "rejected":
                return cs
            if cs.status != "pending":
                raise InvalidTransition(f"change {cs.change_id} is {cs.status}; only pending changes can be rejected")
            cs.status = "rejected"
            self._save(cs)
            shutil.rmtree(self.staging_dir / cs.change_id, ignore_errors=True)
            self.ws.audit({"event": "reject", "change_id": cs.change_id})
            return cs

    def undo(self, change_id: str) -> ChangeSet:
        with self.lock():
            cs = self.get(change_id)
            if cs.status == "undone":
                return cs
            if cs.status != "applied":
                raise InvalidTransition(f"change {cs.change_id} is {cs.status}; only applied changes can be undone")
            for f in cs.files:
                if sha256(self._current(f.path)) != f.new_sha256:
                    raise StaleChange(f"{f.path} was modified after change {cs.change_id} was applied; undo the later change first")
            self.ws.restore(cs.change_id)
            cs.status = "undone"
            self._save(cs)
            self.ws.audit({"event": "undo", "change_id": cs.change_id})
            return cs
