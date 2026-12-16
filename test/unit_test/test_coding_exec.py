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

import pytest

from agent.coding.errors import CommandRejected
from agent.coding.exec import ExecResult, FakeBackend, LocalBackend, scrub_env
from agent.coding.policy import CommandPolicy


@pytest.mark.parametrize(
    "argv",
    [
        ["pytest", "-q", "tests/test_app.py"],
        ["python", "-m", "pytest", "-q"],
        ["python3", "scripts/run.py"],
        ["ruff", "check", "src/app.py"],
        ["ruff", "format", "--check", "src/app.py"],
        ["git", "status"],
        ["git", "diff", "src/app.py"],
        ["git", "log", "-n", "5"],
        ["npm", "test"],
        ["go", "test", "./..."],
        ["gofmt", "-d", "main.go"],
        ["ls", "-la"],
    ],
)
def test_command_policy_allows_safe_commands(argv):
    policy = CommandPolicy()
    assert policy.check(argv)


@pytest.mark.parametrize(
    "argv",
    [
        [],
        "pytest -q",
        ["bash", "-c", "ls"],
        ["rm", "-rf", "."],
        ["/usr/bin/python", "a.py"],
        ["python", "-c", "print(1)"],
        ["python", "-m", "pip", "install", "evil"],
        ["python", "-i"],
        ["python"],
        ["git", "-c", "core.pager=evil", "log"],
        ["git", "push"],
        ["git", "diff", "--ext-diff"],
        ["npm", "install", "evil"],
        ["pnpm", "dlx", "evil"],
        ["ruff", "check", "--fix", "a.py"],
        ["ruff", "format", "a.py"],
        ["gofmt", "-w", "main.go"],
        ["go", "test", "-exec=evil", "./..."],
        ["node", "-e", "process.exit(0)"],
        ["rg", "--pre=evil", "foo"],
        ["cat", "../secret.txt"],
        ["cat", "/etc/passwd"],
        ["cat", "C:\\Windows\\win.ini"],
        ["ls", "a\x00b"],
        ["ls", *["x"] * 64],
    ],
)
def test_command_policy_rejects_unsafe_commands(argv):
    policy = CommandPolicy()
    with pytest.raises(CommandRejected):
        policy.check(argv)


def test_command_policy_narrowed_cannot_widen():
    policy = CommandPolicy.narrowed(["pytest", "rm", "bash"])
    assert policy.allowed == frozenset({"pytest"})
    with pytest.raises(CommandRejected):
        policy.check(["rm", "a.py"])


def test_scrub_env_strips_secrets(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-secret")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "aws-secret")
    monkeypatch.setenv("RAGFLOW_TOKEN", "rf-secret")
    monkeypatch.setenv("MY_CUSTOM_PASSWORD", "pw-secret")

    env = scrub_env(tmp_path / "home", tmp_path / "tmp", tmp_path)
    for secret in ("OPENAI_API_KEY", "AWS_SECRET_ACCESS_KEY", "RAGFLOW_TOKEN", "MY_CUSTOM_PASSWORD"):
        assert secret not in env
    assert env["GIT_CONFIG_NOSYSTEM"] == "1"
    assert env["GIT_TERMINAL_PROMPT"] == "0"
    assert env["CI"] == "1"
    assert env["HOME"] == str(tmp_path / "home")


@pytest.mark.parametrize("kind", ["local", "fake"])
def test_backend_contract_success(tmp_path, kind):
    script = tmp_path / "hello.py"
    script.write_text("print('hello-contract')\n", encoding="utf-8")
    if kind == "local":
        backend = LocalBackend(tmp_path / "home", tmp_path / "tmp", tmp_path)
    else:
        backend = FakeBackend(handler=lambda argv, cwd: ExecResult(0, "hello-contract\n"))

    res = asyncio.run(backend.run(["python", "hello.py"], tmp_path, timeout=15))
    assert res.exit_code == 0
    assert "hello-contract" in res.output
    assert not res.timed_out


def test_local_backend_timeout_and_truncation(tmp_path):
    backend = LocalBackend(tmp_path / "home", tmp_path / "tmp", tmp_path)

    slow = tmp_path / "slow.py"
    slow.write_text("import time; time.sleep(10)\n", encoding="utf-8")
    res = asyncio.run(backend.run(["python", "slow.py"], tmp_path, timeout=0.4))
    assert res.timed_out
    assert res.exit_code == -1

    noisy = tmp_path / "noisy.py"
    noisy.write_text("print('A' * 3000 + 'B' * 3000 + 'C' * 3000)\n", encoding="utf-8")
    res2 = asyncio.run(backend.run(["python", "noisy.py"], tmp_path, timeout=15, max_output=1024))
    assert res2.exit_code == 0
    assert res2.truncated
    assert "bytes truncated" in res2.output
    assert res2.output.startswith("AAAA")
    assert res2.output.strip().endswith("CCCC")
