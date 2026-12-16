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
import asyncio
import json

import pytest

from agent.coding.changes import ChangeSetStore
from agent.coding.errors import CodingError, InvalidTransition, StaleChange
from agent.coding.exec import ExecResult, FakeBackend
from agent.coding.patch import parse_patch
from agent.coding.policy import Policy
from agent.coding.verify import Verifier
from agent.coding.workspace import Workspace


def _make_store(tmp_path, handler=None):
    ws = Workspace(tmp_path / "ws")
    ws.ensure()
    policy = Policy()
    backend = FakeBackend(handler=handler)
    verifier = Verifier(ws, policy, backend)
    return ws, ChangeSetStore(ws, policy, verifier), backend


def test_propose_does_not_write_and_apply_then_undo(tmp_path):
    ws, store, _ = _make_store(tmp_path)
    ws.atomic_write("app.py", b"def add(a, b):\n    return a - b\n")

    patch = parse_patch(
        """*** Begin Patch
*** Update File: app.py
@@ def add(a, b):
-    return a - b
+    return a + b
*** End Patch"""
    )
    cs = store.propose(patch, conversation_id="conv1", tenant_id="t1", run_id="r1")
    assert cs.status == "pending"
    assert ws.read_text("app.py") == "def add(a, b):\n    return a - b\n"
    assert (ws.meta / "changes" / f"{cs.change_id}.json").is_file()
    assert (ws.meta / "changes" / f"{cs.change_id}.diff").is_file()

    applied, verdict = asyncio.run(store.apply(cs.change_id, level="syntax"))
    assert applied.status == "applied"
    assert verdict is not None and verdict.ok
    assert ws.read_text("app.py") == "def add(a, b):\n    return a + b\n"

    # Idempotent apply
    again, verdict2 = asyncio.run(store.apply(cs.change_id, level="syntax"))
    assert again.status == "applied"
    assert verdict2 is None

    # Undo restores original
    undone = store.undo(cs.change_id)
    assert undone.status == "undone"
    assert ws.read_text("app.py") == "def add(a, b):\n    return a - b\n"


def test_propose_rejects_syntax_error_in_memory(tmp_path):
    ws, store, _ = _make_store(tmp_path)
    patch = parse_patch(
        """*** Begin Patch
*** Add File: broken.py
+def oops(:
+    pass
*** End Patch"""
    )
    with pytest.raises(CodingError, match="syntax error"):
        store.propose(patch, conversation_id="conv1", tenant_id="t1")
    assert not ws.exists("broken.py")
    assert store.list() == []


def test_apply_rejects_stale_change(tmp_path):
    ws, store, _ = _make_store(tmp_path)
    ws.atomic_write("app.py", b"x = 1\n")
    patch = parse_patch("*** Begin Patch\n*** Update File: app.py\n@@\n-x = 1\n+x = 2\n*** End Patch")
    cs = store.propose(patch, conversation_id="conv1", tenant_id="t1")

    # External edit makes base_sha256 stale
    ws.atomic_write("app.py", b"x = 999\n")
    with pytest.raises(StaleChange):
        asyncio.run(store.apply(cs.change_id, level="syntax"))
    assert store.get(cs.change_id).status == "rejected"
    assert ws.read_text("app.py") == "x = 999\n"


def test_apply_rolls_back_on_lint_failure(tmp_path):
    lint_err = json.dumps([{"filename": str(tmp_path / "ws" / "work" / "app.py"), "location": {"row": 1}, "code": "F821", "message": "Undefined name `nope`"}])
    ws, store, _ = _make_store(tmp_path, handler=lambda argv, cwd: ExecResult(1, lint_err))
    ws.atomic_write("app.py", b"x = 1\n")
    patch = parse_patch("*** Begin Patch\n*** Update File: app.py\n@@\n-x = 1\n+x = nope\n*** End Patch")
    cs = store.propose(patch, conversation_id="conv1", tenant_id="t1")

    res, verdict = asyncio.run(store.apply(cs.change_id, level="lint"))
    assert res.status == "rejected"
    assert verdict is not None and not verdict.ok and verdict.stage == "lint"
    assert ws.read_text("app.py") == "x = 1\n"


def test_apply_rolls_back_on_test_failure(tmp_path):
    def handler(argv, cwd):
        if "pytest" in " ".join(argv):
            return ExecResult(1, "FAILED test_app.py::test_x")
        return ExecResult(0, "[]")

    ws, store, _ = _make_store(tmp_path, handler=handler)
    ws.atomic_write("app.py", b"x = 1\n")
    ws.atomic_write("test_app.py", b"def test_x():\n    assert True\n")
    patch = parse_patch("*** Begin Patch\n*** Update File: app.py\n@@\n-x = 1\n+x = 2\n*** End Patch")
    cs = store.propose(patch, conversation_id="conv1", tenant_id="t1")

    res, verdict = asyncio.run(store.apply(cs.change_id, level="test"))
    assert res.status == "rejected"
    assert verdict is not None and not verdict.ok and verdict.stage == "test"
    assert ws.read_text("app.py") == "x = 1\n"


def test_undo_conflict_and_reject(tmp_path):
    ws, store, _ = _make_store(tmp_path)
    ws.atomic_write("a.py", b"v = 1\n")
    p1 = parse_patch("*** Begin Patch\n*** Update File: a.py\n@@\n-v = 1\n+v = 2\n*** End Patch")
    cs1 = store.propose(p1, conversation_id="c", tenant_id="t")
    asyncio.run(store.apply(cs1.change_id, level="syntax"))

    p2 = parse_patch("*** Begin Patch\n*** Update File: a.py\n@@\n-v = 2\n+v = 3\n*** End Patch")
    cs2 = store.propose(p2, conversation_id="c", tenant_id="t")
    asyncio.run(store.apply(cs2.change_id, level="syntax"))

    with pytest.raises(StaleChange):
        store.undo(cs1.change_id)

    # Pending -> reject -> cannot apply
    p3 = parse_patch("*** Begin Patch\n*** Add File: b.py\n+y = 1\n*** End Patch")
    cs3 = store.propose(p3, conversation_id="c", tenant_id="t")
    assert store.reject(cs3.change_id).status == "rejected"
    with pytest.raises(InvalidTransition):
        asyncio.run(store.apply(cs3.change_id, level="syntax"))
