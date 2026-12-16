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
import os

import pytest

from agent.coding.errors import BinaryFile, FileTooLarge, PathRejected
from agent.coding.policy import Policy
from agent.coding.workspace import FileLock, Workspace, normalize_rel


@pytest.mark.parametrize(
    "bad",
    [
        "",
        "   ",
        "../secret.txt",
        "a/../../secret.txt",
        "/etc/passwd",
        "\\windows\\system32\\cmd.exe",
        "C:\\Windows\\win.ini",
        "C:relative.txt",
        "\\\\server\\share\\file.txt",
        "~/secret",
        "foo\x00bar.py",
        "foo\nbar.py",
        "file.txt:stream",
        "CON",
        "nul.txt",
        "dir/COM1.py",
        "dir/lpt9",
        "trailing_dot.",
        "trailing_space ",
    ],
)
def test_normalize_rel_rejects_unsafe_paths(bad):
    with pytest.raises(PathRejected):
        normalize_rel(bad)


def test_normalize_rel_accepts_clean_paths():
    assert normalize_rel("src/app.py") == "src/app.py"
    assert normalize_rel("./src\\sub/file.py") == "src/sub/file.py"
    assert normalize_rel(".", allow_root=True) == ""


def test_workspace_read_write_limits_and_binary(tmp_path):
    ws = Workspace(tmp_path / "ws", max_read_bytes=128, max_write_bytes=64)
    ws.ensure()

    ws.atomic_write("hello.py", b"print('hi')\r\n")
    assert ws.read_bytes("hello.py") == b"print('hi')\r\n"
    assert ws.read_text("hello.py") == "print('hi')\r\n"

    with pytest.raises(FileTooLarge):
        ws.atomic_write("big.txt", b"x" * 65)

    (ws.work / "too_big_to_read.txt").write_bytes(b"x" * 129)
    with pytest.raises(FileTooLarge):
        ws.read_text("too_big_to_read.txt")

    (ws.work / "bin.dat").write_bytes(b"abc\x00def")
    with pytest.raises(BinaryFile):
        ws.read_text("bin.dat")

    (ws.work / "bad_utf8.txt").write_bytes(b"\xff\xfe")
    with pytest.raises(BinaryFile):
        ws.read_text("bad_utf8.txt")


def test_workspace_rejects_symlink_write(tmp_path):
    ws = Workspace(tmp_path / "ws")
    ws.ensure()
    outside = tmp_path / "outside.txt"
    outside.write_text("secret", encoding="utf-8")

    link = ws.work / "link.txt"
    try:
        os.symlink(outside, link)
    except (OSError, NotImplementedError):
        pytest.skip("symlinks require elevated privileges on this Windows host")

    with pytest.raises(PathRejected):
        ws.resolve("link.txt", for_write=True)
    with pytest.raises(PathRejected):
        ws.atomic_write("link.txt", b"overwrite")
    assert outside.read_text(encoding="utf-8") == "secret"


def test_workspace_rejects_symlink_parent_dir(tmp_path):
    ws = Workspace(tmp_path / "ws")
    ws.ensure()
    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()

    link_dir = ws.work / "linked"
    try:
        os.symlink(outside_dir, link_dir, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("symlinks require elevated privileges on this Windows host")

    with pytest.raises(PathRejected):
        ws.resolve("linked/file.py", for_write=True)


def test_workspace_snapshot_and_restore(tmp_path):
    ws = Workspace(tmp_path / "ws")
    ws.ensure()
    ws.atomic_write("a.py", b"old\n")

    ws.snapshot("abc123456789", ["a.py", "new.py"])
    ws.atomic_write("a.py", b"modified\n")
    ws.atomic_write("new.py", b"created\n")

    ws.restore("abc123456789")
    assert ws.read_text("a.py") == "old\n"
    assert not ws.exists("new.py")


def test_policy_denied_and_high_risk_case_insensitive():
    policy = Policy()
    for path in (".git/config", ".GIT/HEAD", ".coding/audit.jsonl", "node_modules/pkg/a.js", ".venv/bin/python", "pkg/__pycache__/a.pyc"):
        assert policy.is_denied(path), path
        with pytest.raises(PathRejected):
            policy.check_read(path)

    for path in (".env", ".ENV.local", "Dockerfile", "migrations/001.sql", "pyproject.toml", ".github/workflows/ci.yml", "keys/server.pem"):
        assert policy.is_high_risk(path), path

    assert policy.manual_reason(["a.py"], 10) is None
    assert policy.manual_reason([".env"], 2) is not None
    assert policy.manual_reason([f"f{i}.py" for i in range(11)], 20) is not None
    assert policy.manual_reason(["a.py"], 301) is not None


def test_file_lock_reentrant_release(tmp_path):
    lock_path = tmp_path / ".lock"
    with FileLock(lock_path):
        assert lock_path.exists()
    with FileLock(lock_path):
        assert lock_path.exists()
