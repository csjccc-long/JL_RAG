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
"""Verification gates.

* ``syntax_errors`` – in memory, no process. Used at proposal time (G1) so a change
  that does not even parse is never offered to the user, let alone written.
* ``Verifier.check`` – after the write (G2): syntax re-check, ruff (fatal rules only),
  then the inferred tests. The first failing stage stops the run; the caller rolls back.
"""

import importlib.util
import json
import os
import shutil
import sys
import time
import tomllib
from dataclasses import asdict, dataclass, field
from typing import Literal

from agent.coding.exec import ExecBackend
from agent.coding.policy import Policy
from agent.coding.workspace import Workspace

Level = Literal["syntax", "lint", "test"]
_ORDER = {"syntax": 0, "lint": 1, "test": 2}
# Fatal-only ruff rules: syntax errors, undefined names, broken comparisons. Style rules
# from the project's own config must not block a change, hence --isolated.
RUFF_SELECT = "E9,F63,F7,F82"
LINT_TIMEOUT = 60.0
TEST_TIMEOUT = 120.0
_MAX_TESTS = 10


@dataclass
class Verdict:
    ok: bool
    stage: Literal["syntax", "lint", "test"]
    errors: list[dict] = field(default_factory=list)
    logs: str = ""
    duration: float = 0.0
    skipped: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)

    def describe(self) -> str:
        if self.ok:
            extra = f" (skipped: {'; '.join(self.skipped)})" if self.skipped else ""
            return f"verification passed up to {self.stage}{extra}"
        lines = [f"{self.stage} check failed:"]
        for e in self.errors[:20]:
            lines.append(f"  {e.get('file', '')}:{e.get('line', '')}: {e.get('code', '')} {e.get('message', '')}".rstrip())
        if self.logs:
            lines.append(self.logs[-3000:])
        return "\n".join(lines)


def syntax_errors(path: str, text: str) -> list[dict]:
    lower = path.lower()
    try:
        if lower.endswith((".py", ".pyi")):
            compile(text, path, "exec", dont_inherit=True)
        elif lower.endswith(".json"):
            json.loads(text)
        elif lower.endswith(".toml"):
            tomllib.loads(text)
    except SyntaxError as e:
        return [{"file": path, "line": e.lineno or 0, "code": "E999", "message": e.msg}]
    except json.JSONDecodeError as e:
        return [{"file": path, "line": e.lineno, "code": "JSON", "message": e.msg}]
    except tomllib.TOMLDecodeError as e:
        return [{"file": path, "line": getattr(e, "lineno", 0), "code": "TOML", "message": str(e)}]
    except ValueError as e:  # e.g. NUL bytes in source
        return [{"file": path, "line": 0, "code": "E999", "message": str(e)}]
    return []


def ruff_argv() -> list[str] | None:
    exe = shutil.which("ruff")
    if exe:
        return [exe]
    if importlib.util.find_spec("ruff") is not None:
        return [sys.executable, "-m", "ruff"]
    return None


def infer_tests(ws: Workspace, policy: Policy, changed: list[str]) -> list[str]:
    tests: list[str] = []
    wanted: set[str] = set()
    for rel in changed:
        name = rel.rsplit("/", 1)[-1]
        if not name.endswith(".py"):
            continue
        if name.startswith("test_"):
            tests.append(rel)
        elif name != "__init__.py":
            wanted.add(f"test_{name}")
    if wanted:
        for rel, is_dir in ws.walk(".", skip=policy.is_denied):
            if not is_dir and rel.rsplit("/", 1)[-1] in wanted and rel not in tests:
                tests.append(rel)
    return tests[:_MAX_TESTS]


class Verifier:
    def __init__(self, workspace: Workspace, policy: Policy, backend: ExecBackend):
        self.ws = workspace
        self.policy = policy
        self.backend = backend

    async def check(self, changed: list[str], level: Level = "lint") -> Verdict:
        st = time.monotonic()
        skipped: list[str] = []
        files = [p for p in changed if self.ws.exists(p)]

        errors = [e for p in files for e in syntax_errors(p, self.ws.read_text(p))]
        if errors:
            return Verdict(False, "syntax", errors, duration=time.monotonic() - st)
        stage: Level = "syntax"

        py = [p for p in files if p.endswith((".py", ".pyi"))]
        if _ORDER[level] >= _ORDER["lint"] and py:
            stage = "lint"
            verdict = await self._lint(py, skipped)
            if verdict is not None:
                verdict.duration = time.monotonic() - st
                return verdict

        if _ORDER[level] >= _ORDER["test"]:
            stage = "test"
            verdict = await self._test(files, skipped)
            if verdict is not None:
                verdict.duration = time.monotonic() - st
                return verdict

        return Verdict(True, stage, duration=time.monotonic() - st, skipped=skipped)

    async def _lint(self, py: list[str], skipped: list[str]) -> Verdict | None:
        ruff = ruff_argv()
        if ruff is None:
            skipped.append("lint: ruff not installed")
            return None
        argv = [*ruff, "check", "--isolated", "--no-cache", "--select", RUFF_SELECT, "--output-format", "json", *py]
        res = await self.backend.run(argv, self.ws.work, LINT_TIMEOUT, max_output=512 * 1024)
        if res.exit_code == 0:
            return None
        if res.exit_code == 1:
            try:
                items = json.loads(res.output)
            except json.JSONDecodeError:
                return Verdict(False, "lint", logs=res.output[-4000:])
            errors = [
                {
                    "file": os.path.relpath(i.get("filename", ""), self.ws.work).replace(os.sep, "/"),
                    "line": (i.get("location") or {}).get("row", 0),
                    "code": i.get("code") or "",
                    "message": i.get("message", ""),
                }
                for i in items
            ]
            return Verdict(False, "lint", errors)
        skipped.append(f"lint: ruff exited {res.exit_code}")
        return None

    async def _test(self, files: list[str], skipped: list[str]) -> Verdict | None:
        tests = infer_tests(self.ws, self.policy, files)
        if not tests:
            skipped.append("test: no related tests found")
            return None
        argv = [sys.executable, "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", *tests]
        res = await self.backend.run(argv, self.ws.work, TEST_TIMEOUT, max_output=16 * 1024)
        if res.exit_code == 0:
            return None
        if res.exit_code == 5:
            skipped.append("test: no tests collected")
            return None
        msg = "tests timed out" if res.timed_out else f"pytest exited {res.exit_code}"
        return Verdict(False, "test", [{"file": ", ".join(tests), "line": 0, "code": "TEST", "message": msg}], logs=res.output)
