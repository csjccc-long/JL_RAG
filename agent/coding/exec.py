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
"""Command execution backends.

``LocalBackend`` runs argv on the host (P0). It is *not* a sandbox: it never uses a
shell, scrubs the environment down to an allowlist, isolates HOME/TMP/git config, caps
output and kills the whole process tree on timeout. Which argv may run at all is decided
earlier by ``policy.CommandPolicy``; internal callers (the verifier) bypass that policy.
"""

import asyncio
import os
import shutil
import signal
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

DEFAULT_MAX_OUTPUT = 8 * 1024

_ENV_KEEP = {
    "PATH",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "PATHEXT",
    "COMSPEC",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
}


@dataclass(slots=True)
class ExecResult:
    exit_code: int
    output: str
    truncated: bool = False
    timed_out: bool = False
    duration: float = 0.0


class ExecBackend(Protocol):
    async def run(self, argv: list[str], cwd: Path, timeout: float, *, max_output: int = DEFAULT_MAX_OUTPUT) -> ExecResult: ...  # noqa: ASYNC109


def scrub_env(home: Path, tmp: Path, ceiling: Path) -> dict[str, str]:
    """Allowlist the environment: no credentials, no proxy/cloud/git/ragflow variables."""
    env = {k: v for k, v in os.environ.items() if k.upper() in _ENV_KEEP}
    home.mkdir(parents=True, exist_ok=True)
    tmp.mkdir(parents=True, exist_ok=True)
    env.update(
        {
            "HOME": str(home),
            "USERPROFILE": str(home),
            "TMPDIR": str(tmp),
            "TEMP": str(tmp),
            "TMP": str(tmp),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_CEILING_DIRECTORIES": str(ceiling),
            "GIT_PAGER": "cat",
            "PAGER": "cat",
            "CI": "1",
            "NO_COLOR": "1",
            "PYTHONDONTWRITEBYTECODE": "1",
            "PYTHONNOUSERSITE": "1",
            "PYTHONIOENCODING": "utf-8",
            "GOFLAGS": "-mod=readonly",
            "GOPROXY": "off",
        }
    )
    return env


def _resolve_argv(argv: list[str], env: dict[str, str]) -> list[str]:
    name = argv[0].lower().removesuffix(".exe")
    if name in ("python", "python3"):
        return [sys.executable, *argv[1:]]
    exe = shutil.which(argv[0], path=env.get("PATH", ""))
    if exe is None and name in ("pytest", "ruff"):
        return [sys.executable, "-m", name, *argv[1:]]
    if exe is None:
        raise FileNotFoundError(f"command not found: {argv[0]}")
    if sys.platform == "win32" and exe.lower().endswith((".bat", ".cmd")):
        # cmd.exe re-parses batch arguments (BatBadBut); never launch them with model input.
        raise FileNotFoundError(f"{argv[0]} resolves to a batch file, which cannot be run safely on Windows")
    return [exe, *argv[1:]]


async def _drain(stream: asyncio.StreamReader, half: int) -> tuple[bytes, bytes, int]:
    head, tail, total = bytearray(), bytearray(), 0
    while chunk := await stream.read(65536):
        total += len(chunk)
        if len(head) < half:
            take = half - len(head)
            head += chunk[:take]
            chunk = chunk[take:]
        if chunk:
            tail += chunk
            if len(tail) > half:
                del tail[: len(tail) - half]
    return bytes(head), bytes(tail), total


def format_output(head: bytes, tail: bytes, total: int) -> tuple[str, bool]:
    dropped = total - len(head) - len(tail)
    text = head.decode("utf-8", errors="replace")
    if dropped > 0:
        text += f"\n... [{dropped} bytes truncated] ...\n"
    return text + tail.decode("utf-8", errors="replace"), dropped > 0


def _kill_tree(proc: asyncio.subprocess.Process) -> None:
    try:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, timeout=10)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        pass
    try:
        proc.kill()
    except ProcessLookupError:
        pass


class LocalBackend:
    def __init__(self, home: Path, tmp: Path, ceiling: Path):
        self.home, self.tmp, self.ceiling = Path(home), Path(tmp), Path(ceiling)

    async def run(self, argv: list[str], cwd: Path, timeout: float, *, max_output: int = DEFAULT_MAX_OUTPUT) -> ExecResult:  # noqa: ASYNC109
        st = time.monotonic()
        env = scrub_env(self.home, self.tmp, self.ceiling)
        try:
            real = _resolve_argv(argv, env)
        except FileNotFoundError as e:
            return ExecResult(127, str(e), duration=time.monotonic() - st)
        kwargs = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if sys.platform == "win32" else {"start_new_session": True}
        proc = await asyncio.create_subprocess_exec(
            *real, cwd=str(cwd), env=env, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, **kwargs
        )
        half = max(max_output // 2, 256)
        reader = asyncio.ensure_future(_drain(proc.stdout, half))
        try:
            await asyncio.wait_for(asyncio.shield(proc.wait()), timeout)
        except TimeoutError:
            _kill_tree(proc)
            await proc.wait()
            try:
                head, tail, total = await asyncio.wait_for(reader, 2)
                out, truncated = format_output(head, tail, total)
            except TimeoutError:
                reader.cancel()
                out, truncated = "", False
            return ExecResult(-1, f"timeout after {timeout:g}s\n{out}", truncated, True, time.monotonic() - st)
        try:
            head, tail, total = await asyncio.wait_for(reader, 5)
        except TimeoutError:  # a detached grandchild still holds the pipe
            reader.cancel()
            head, tail, total = b"", b"[output unavailable: pipe held open by a background process]", 0
        out, truncated = format_output(head, tail, total)
        return ExecResult(proc.returncode, out, truncated, False, time.monotonic() - st)


@dataclass
class FakeBackend:
    """Test double: records calls and answers from a handler (or a fixed result)."""

    handler: Callable[[list[str], Path], ExecResult] | None = None
    calls: list[tuple[list[str], Path, float]] = field(default_factory=list)

    async def run(self, argv: list[str], cwd: Path, timeout: float, *, max_output: int = DEFAULT_MAX_OUTPUT) -> ExecResult:  # noqa: ASYNC109
        self.calls.append((list(argv), cwd, timeout))
        if self.handler is None:
            return ExecResult(0, "")
        return self.handler(list(argv), cwd)
