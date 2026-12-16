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
import pytest

from agent.coding.errors import PatchFormatError, PathRejected
from agent.coding.patch import build_edit_patch, parse_patch


def test_parse_multi_file_patch():
    text = """*** Begin Patch
*** Update File: src/app.py
@@ def handler
     x = 1
-    return x
+    return x + 1
*** Add File: src/new.py
+def greet():
+    return "hi"
*** Delete File: src/old.py
*** End Patch"""
    patches = parse_patch(text)
    assert [p.action for p in patches] == ["update", "add", "delete"]
    assert patches[0].path == "src/app.py"
    assert patches[0].hunks[0].anchor == "def handler"
    assert patches[0].hunks[0].old == ["    x = 1", "    return x"]
    assert patches[0].hunks[0].new == ["    x = 1", "    return x + 1"]
    assert patches[1].content == 'def greet():\n    return "hi"\n'
    assert patches[2].path == "src/old.py"


def test_parse_strips_markdown_fences_and_move():
    text = """```patch
*** Begin Patch
*** Update File: a.py
*** Move to: b.py
@@
-old = 1
+old = 2
*** End Patch
```"""
    patches = parse_patch(text)
    assert len(patches) == 1
    assert patches[0].path == "a.py"
    assert patches[0].move_to == "b.py"


@pytest.mark.parametrize(
    "bad",
    [
        "",
        "*** Update File: a.py\n-a\n+b\n*** End Patch",
        "*** Begin Patch\n*** Update File: a.py\n-a\n+b",
        "*** Begin Patch\n*** End Patch",
        "*** Begin Patch\n*** Add File: a.py\nmissing plus\n*** End Patch",
        "*** Begin Patch\n*** Update File: a.py\n*** End Patch",
        "*** Begin Patch\n*** Update File: a.py\n@@\n*** End Patch",
        "*** Begin Patch\n*** Update File: a.py\n@@\nbad prefix\n*** End Patch",
        "*** Begin Patch\n*** Add File: a.py\n+1\n*** Delete File: a.py\n*** End Patch",
        "*** Begin Patch\n*** Unknown: a.py\n*** End Patch",
    ],
)
def test_parse_patch_rejects_malformed(bad):
    with pytest.raises(PatchFormatError):
        parse_patch(bad)


def test_parse_patch_rejects_unsafe_path():
    bad = "*** Begin Patch\n*** Add File: ../escape.py\n+x = 1\n*** End Patch"
    with pytest.raises(PathRejected):
        parse_patch(bad)


def test_build_edit_patch():
    patches = build_edit_patch("src/a.py", "x = 1\n", "x = 2\n")
    assert len(patches) == 1
    assert patches[0].hunks[0].old == ["x = 1"]
    assert patches[0].hunks[0].new == ["x = 2"]

    with pytest.raises(PatchFormatError):
        build_edit_patch("src/a.py", "", "x = 2")
    with pytest.raises(PatchFormatError):
        build_edit_patch("src/a.py", "same", "same")
