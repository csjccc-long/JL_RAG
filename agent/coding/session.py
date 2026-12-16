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
"""CodingSession: one per (tenant, conversation), cached in-process.

The workspace location is **server configuration only** (``CODING_WS_ROOT`` /
``CODING_WS_TEMPLATE``). It is deliberately not a canvas parameter: canvas DSL is
editable by tenant users, and a configurable root would let any of them point the
tools at an arbitrary host directory.
"""

import hashlib
import os
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from agent.coding.changes import ChangeSetStore
from agent.coding.errors import BudgetExceeded
from agent.coding.exec import ExecBackend, LocalBackend
from agent.coding.policy import Policy
from agent.coding.verify import Verifier
from agent.coding.workspace import Workspace

IDLE_SECONDS = 30 * 60
_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def workspace_root() -> Path:
    env = os.environ.get("CODING_WS_ROOT")
    if env:
        return Path(env)
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", Path.home())) / "ragflow" / "coding_ws"
    return Path("/data/ragflow/coding_ws")


def workspace_template() -> Path | None:
    env = os.environ.get("CODING_WS_TEMPLATE")
    return Path(env) if env else None


def safe_key(value) -> str:
    """Keep ids that are already safe path segments; hash everything else."""
    s = str(value or "")
    if _KEY_RE.match(s):
        return s
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:16]


@dataclass
class Budget:
    """Per-run limits (a run = one user turn), reset when the canvas run id changes."""

    max_tool_calls: int = 60
    max_changed_files: int = 20
    max_patch_bytes: int = 256 * 1024
    max_wall_seconds: int = 900


@dataclass
class _RunState:
    run_id: str | None = None
    started: float = 0.0
    tool_calls: int = 0
    files: set[str] = field(default_factory=set)


class CodingSession:
    _registry: dict[tuple[str, str], tuple["CodingSession", float]] = {}
    _registry_lock = threading.Lock()

    def __init__(self, tenant_id: str, conversation_id: str, *, root: Path | None = None, backend: ExecBackend | None = None, budget: Budget | None = None, policy: Policy | None = None):
        self.tenant_id = safe_key(tenant_id) if tenant_id else "anonymous"
        self.conversation_id = safe_key(conversation_id)
        base = Path(root) if root is not None else workspace_root()
        self.workspace = Workspace(base / self.tenant_id / self.conversation_id)
        self.workspace.ensure(workspace_template())
        self.policy = policy or Policy()
        meta = self.workspace.meta
        self.backend: ExecBackend = backend or LocalBackend(home=meta / "home", tmp=meta / "tmp", ceiling=self.workspace.root)
        self.verifier = Verifier(self.workspace, self.policy, self.backend)
        self.changes = ChangeSetStore(self.workspace, self.policy, self.verifier)
        self.budget = budget or Budget()
        self._run = _RunState()
        self._lock = threading.Lock()

    @classmethod
    def get(cls, tenant_id: str, conversation_id: str, **kwargs) -> "CodingSession":
        key = (safe_key(tenant_id) if tenant_id else "anonymous", safe_key(conversation_id))
        now = time.monotonic()
        with cls._registry_lock:
            for k, (_, last) in list(cls._registry.items()):
                if now - last > IDLE_SECONDS:
                    del cls._registry[k]  # workspace directory is kept on disk
            entry = cls._registry.get(key)
            session = entry[0] if entry else cls(tenant_id, conversation_id, **kwargs)
            cls._registry[key] = (session, now)
            return session

    @classmethod
    def clear_registry(cls) -> None:
        with cls._registry_lock:
            cls._registry.clear()

    # ---------------------------------------------------------------- budget

    def begin_call(self, run_id: str | None) -> None:
        """Count one tool call against the current run's budget."""
        with self._lock:
            now = time.monotonic()
            if run_id != self._run.run_id:
                self._run = _RunState(run_id=run_id, started=now)
            self._run.tool_calls += 1
            if self._run.tool_calls > self.budget.max_tool_calls:
                raise BudgetExceeded(f"tool-call budget exhausted ({self.budget.max_tool_calls} per turn). Stop and summarize your progress for the user.")
            if now - self._run.started > self.budget.max_wall_seconds:
                raise BudgetExceeded(f"time budget exhausted ({self.budget.max_wall_seconds}s per turn). Stop and summarize your progress for the user.")

    def check_patch_size(self, text: str) -> None:
        size = len(text.encode("utf-8"))
        if size > self.budget.max_patch_bytes:
            raise BudgetExceeded(f"patch is {size} bytes, above the {self.budget.max_patch_bytes}-byte limit; split it into smaller patches")

    def consume_files(self, paths: list[str]) -> None:
        with self._lock:
            touched = self._run.files | set(paths)
            if len(touched) > self.budget.max_changed_files:
                raise BudgetExceeded(f"this turn would touch {len(touched)} files (limit {self.budget.max_changed_files}); finish and ask the user to continue")
            self._run.files = touched
