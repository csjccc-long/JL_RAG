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
import importlib.util
import inspect
import re
import sys
import types
from copy import deepcopy
from pathlib import Path
from typing import Any, TypedDict

from agent.coding.session import CodingSession

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _load_coding_tools():
    """Import agent.tools.coding; stub agent.tools.base if full server deps (e.g. quart) are absent."""
    try:
        import agent.tools as tools_pkg
        import agent.tools.coding as coding_mod

        return coding_mod, tools_pkg
    except ModuleNotFoundError:
        pass

    class _StubToolMeta(TypedDict):
        name: str
        description: str
        parameters: dict[str, Any]

    class _StubToolParamBase:
        def __init__(self):
            self.inputs = {k: deepcopy(p) for k, p in self.meta["parameters"].items()}
            for k, p in self.meta["parameters"].items():
                if not hasattr(self, k):
                    setattr(self, k, p.get("default"))

        def get_meta(self):
            params = {}
            for k, p in self.meta["parameters"].items():
                params[k] = {"type": p["type"], "description": p["description"]}
                if "enum" in p:
                    params[k]["enum"] = p["enum"]
            return {
                "type": "function",
                "function": {
                    "name": getattr(self, "function_name", self.meta["name"]),
                    "description": getattr(self, "description", None) or self.meta["description"],
                    "parameters": {
                        "type": "object",
                        "properties": params,
                        "required": [k for k, p in self.meta["parameters"].items() if p["required"]],
                    },
                },
            }

        @staticmethod
        def check_valid_value(val, desc, valid):
            if val not in valid:
                raise ValueError(f"{desc} must be one of {valid}, got {val!r}")

        @staticmethod
        def check_positive_number(val, desc):
            if not isinstance(val, (int, float)) or val <= 0:
                raise ValueError(f"{desc} must be positive, got {val!r}")

    class _StubToolBase:
        def check_if_canceled(self, message: str = "") -> bool:
            return False

    # Load agent/tools/coding.py in isolation without triggering agent/tools/__init__.py
    stub_pkg = types.ModuleType("agent.tools")
    stub_pkg.__path__ = [str(_REPO_ROOT / "agent" / "tools")]
    stub_base = types.ModuleType("agent.tools.base")
    stub_base.ToolBase = _StubToolBase
    stub_base.ToolMeta = _StubToolMeta
    stub_base.ToolParamBase = _StubToolParamBase

    prev_pkg = sys.modules.get("agent.tools")
    prev_base = sys.modules.get("agent.tools.base")
    sys.modules["agent.tools"] = stub_pkg
    sys.modules["agent.tools.base"] = stub_base
    try:
        spec = importlib.util.spec_from_file_location("agent.tools.coding", _REPO_ROOT / "agent" / "tools" / "coding.py")
        coding_mod = importlib.util.module_from_spec(spec)
        sys.modules["agent.tools.coding"] = coding_mod
        spec.loader.exec_module(coding_mod)
    finally:
        if prev_pkg is None:
            sys.modules.pop("agent.tools", None)
        else:
            sys.modules["agent.tools"] = prev_pkg
        if prev_base is None:
            sys.modules.pop("agent.tools.base", None)
        else:
            sys.modules["agent.tools.base"] = prev_base
    return coding_mod, None


coding_mod, tools_pkg = _load_coding_tools()
ListDir, ListDirParam = coding_mod.ListDir, coding_mod.ListDirParam
ReadFile, ReadFileParam = coding_mod.ReadFile, coding_mod.ReadFileParam
GrepCode, GrepCodeParam = coding_mod.GrepCode, coding_mod.GrepCodeParam
ApplyPatch, ApplyPatchParam = coding_mod.ApplyPatch, coding_mod.ApplyPatchParam
EditFile, EditFileParam = coding_mod.EditFile, coding_mod.EditFileParam
FinalizeChange, FinalizeChangeParam = coding_mod.FinalizeChange, coding_mod.FinalizeChangeParam
RunCommand, RunCommandParam = coding_mod.RunCommand, coding_mod.RunCommandParam
user_confirms_apply = coding_mod.user_confirms_apply


class _FakeCanvas:
    def __init__(self, tenant_id="tenant_a", conversation_id="conv_1", message_id="msg_1", query=""):
        self._tenant_id = tenant_id
        self.conversation_id = conversation_id
        self.task_id = conversation_id
        self.message_id = message_id
        self.query = query

    def get_tenant_id(self):
        return self._tenant_id

    def get_sys_query(self):
        return self.query


def _make_tool(cls, param_cls, canvas, **param_overrides):
    tool = cls.__new__(cls)
    param = param_cls()
    for k, v in param_overrides.items():
        setattr(param, k, v)
    param.check()
    tool._canvas = canvas
    tool._id = cls.component_name.lower()
    tool._param = param
    tool.check_if_canceled = lambda *a, **k: False
    return tool


def test_tools_auto_registered_and_schema_safe():
    # Mirror agent/tools/__init__.py:_extract_classes_from_module discovery criteria
    exported = {
        name
        for name, obj in inspect.getmembers(coding_mod)
        if inspect.isclass(obj) and obj.__module__ == coding_mod.__name__ and not name.startswith("_")
    }
    for name in ("ListDir", "ReadFile", "GrepCode", "ApplyPatch", "EditFile", "FinalizeChange", "RunCommand"):
        assert name in exported, f"{name} not discoverable"
        assert name + "Param" in exported, f"{name}Param not discoverable"
        if tools_pkg is not None:
            assert hasattr(tools_pkg, name)
            assert hasattr(tools_pkg, name + "Param")

    for param_cls in (ListDirParam, ReadFileParam, GrepCodeParam, ApplyPatchParam, EditFileParam, FinalizeChangeParam, RunCommandParam):
        meta = param_cls().get_meta()
        props = meta["function"]["parameters"]["properties"]
        for forbidden in ("workspace_root", "mode", "allowed_commands", "verify_level"):
            assert forbidden not in props

    rc_meta = RunCommandParam().get_meta()
    assert rc_meta["function"]["parameters"]["properties"]["argv"]["items"] == {"type": "string"}


def test_user_confirms_apply_guard():
    assert user_confirms_apply("确认应用")
    assert user_confirms_apply("please apply this patch")
    assert not user_confirms_apply("不要应用这个补丁")
    assert not user_confirms_apply("don't apply yet")
    assert not user_confirms_apply("请帮我看看 app.py")


def test_full_suggest_confirm_apply_test_undo_flow(tmp_path, monkeypatch):
    monkeypatch.setenv("CODING_WS_ROOT", str(tmp_path))
    CodingSession.clear_registry()

    canvas = _FakeCanvas(conversation_id="conv_e2e", message_id="turn_1", query="fix add() in app.py")
    sess = CodingSession.get("tenant_a", "conv_e2e")
    sess.workspace.atomic_write("app.py", b"def add(a, b):\n    return a - b\n")
    sess.workspace.atomic_write("test_app.py", b"from app import add\n\ndef test_add():\n    assert add(2, 3) == 5\n")

    list_tool = _make_tool(ListDir, ListDirParam, canvas)
    read_tool = _make_tool(ReadFile, ReadFileParam, canvas)
    grep_tool = _make_tool(GrepCode, GrepCodeParam, canvas)
    patch_tool = _make_tool(ApplyPatch, ApplyPatchParam, canvas)
    finalize_tool = _make_tool(FinalizeChange, FinalizeChangeParam, canvas, verify_level="test")
    cmd_tool = _make_tool(RunCommand, RunCommandParam, canvas)

    listing = asyncio.run(list_tool._invoke_async(path="."))
    assert "app.py" in listing

    grep_out = asyncio.run(grep_tool._invoke_async(pattern="return a - b", glob="*.py"))
    assert "app.py:2:" in grep_out

    read_out = asyncio.run(read_tool._invoke_async(path="app.py"))
    assert "1\tdef add(a, b):" in read_out

    patch = """*** Begin Patch
*** Update File: app.py
@@ def add(a, b):
-    return a - b
+    return a + b
*** End Patch"""
    prop_out = asyncio.run(patch_tool._invoke_async(patch=patch))
    assert "NOT written to disk" in prop_out
    m = re.search(r"change_id=([0-9a-f]{12})", prop_out)
    assert m is not None
    change_id = m.group(1)

    # Same-turn apply is blocked
    same_turn = asyncio.run(finalize_tool._invoke_async(change_id=change_id, action="apply"))
    assert same_turn.startswith("ERROR:")

    # Next turn without confirmation is blocked
    canvas.message_id = "turn_2"
    canvas.query = "解释一下这个改动"
    no_confirm = asyncio.run(finalize_tool._invoke_async(change_id=change_id, action="apply"))
    assert no_confirm.startswith("ERROR:")

    # Next turn with confirmation applies and runs pytest verifier
    canvas.message_id = "turn_3"
    canvas.query = "确认应用"
    applied = asyncio.run(finalize_tool._invoke_async(change_id=change_id, action="apply"))
    assert f"Applied change {change_id}" in applied
    assert sess.workspace.read_text("app.py") == "def add(a, b):\n    return a + b\n"

    # RunCommand executes pytest
    cmd_out = asyncio.run(cmd_tool._invoke_async(argv=["pytest", "-q", "test_app.py"]))
    assert "exit_code=0" in cmd_out

    # Undo requires explicit user request
    canvas.message_id = "turn_4"
    canvas.query = "撤销刚才的改动"
    undone = asyncio.run(finalize_tool._invoke_async(change_id=change_id, action="undo"))
    assert "Undone" in undone
    assert sess.workspace.read_text("app.py") == "def add(a, b):\n    return a - b\n"


def test_conversation_isolation_and_auto_mode(tmp_path, monkeypatch):
    monkeypatch.setenv("CODING_WS_ROOT", str(tmp_path))
    CodingSession.clear_registry()

    c1 = _FakeCanvas(conversation_id="conv_1", message_id="m1")
    c2 = _FakeCanvas(conversation_id="conv_2", message_id="m1")

    # Auto mode writes new normal file directly, but keeps high-risk new file pending
    patch_auto = _make_tool(ApplyPatch, ApplyPatchParam, c1, mode="auto", verify_level="syntax")
    res_new = asyncio.run(patch_auto._invoke_async(patch="*** Begin Patch\n*** Add File: hello.py\n+x = 1\n*** End Patch"))
    assert "Created 1 new file(s) (auto mode)" in res_new

    res_risky = asyncio.run(patch_auto._invoke_async(patch="*** Begin Patch\n*** Add File: .env\n+SECRET=1\n*** End Patch"))
    assert "NOT written to disk" in res_risky
    assert "high-risk" in res_risky

    # Conversation 2 cannot see conversation 1's files
    list_c2 = _make_tool(ListDir, ListDirParam, c2)
    assert "(empty directory)" in asyncio.run(list_c2._invoke_async(path="."))

    # EditFile works in suggest mode
    edit_c1 = _make_tool(EditFile, EditFileParam, c1)
    edit_out = asyncio.run(edit_c1._invoke_async(path="hello.py", old="x = 1", new="x = 2"))
    assert "NOT written to disk" in edit_out
