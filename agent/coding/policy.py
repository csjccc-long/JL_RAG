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
"""Write policy (which paths may be touched / need a human) and command policy (argv allowlist).

The command policy is the only thing standing between the model and the host in P0
(no container), so it allowlists *subcommands and flags* instead of denylisting a few
known-bad ones: anything not explicitly understood is refused.
"""

import re
from dataclasses import dataclass, field
from functools import lru_cache

from agent.coding.errors import CommandRejected, PathRejected

DEFAULT_HIGH_RISK = [
    ".github/**",
    "Dockerfile*",
    "docker-compose*",
    "pyproject.toml",
    "package.json",
    "uv.lock",
    "package-lock.json",
    "pnpm-lock.yaml",
    "Makefile",
    "migrations/**",
    "alembic/**",
    "*.sql",
    "*.pem",
    "*.key",
    ".env*",
    "conftest.py",
]
DEFAULT_DENIED = [".git/**", ".coding/**", "node_modules/**", ".venv/**", "__pycache__/**", "*.pyc"]


@lru_cache(maxsize=256)
def _glob_regex(pattern: str) -> re.Pattern:
    """Translate a glob to a regex matching at any directory depth (gitignore-like).

    ``*`` stays within one segment, ``**`` crosses segments, and a trailing ``/**`` also
    matches the directory itself so walkers can prune it. Matching is case-insensitive
    because the dangerous names (``.git``, ``.env``) are case-insensitive on Windows/macOS.
    """
    out, i, n = [], 0, len(pattern)
    while i < n:
        if pattern.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif pattern.startswith("/**", i) and i + 3 == n:
            out.append("(?:/.*)?")
            i += 3
        elif pattern.startswith("**", i):
            out.append(".*")
            i += 2
        elif pattern[i] == "*":
            out.append("[^/]*")
            i += 1
        elif pattern[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(pattern[i]))
            i += 1
    return re.compile("^(?:.*/)?" + "".join(out) + "$", re.IGNORECASE)


def glob_match(rel: str, patterns: list[str]) -> bool:
    return any(_glob_regex(p).match(rel) for p in patterns)


@dataclass
class Policy:
    writable: list[str] = field(default_factory=lambda: ["**"])
    high_risk: list[str] = field(default_factory=lambda: list(DEFAULT_HIGH_RISK))
    denied: list[str] = field(default_factory=lambda: list(DEFAULT_DENIED))
    manual_max_lines: int = 300
    manual_max_files: int = 10

    def is_denied(self, rel: str) -> bool:
        return glob_match(rel, self.denied)

    def check_read(self, rel: str) -> None:
        if self.is_denied(rel):
            raise PathRejected(f"access to {rel} is denied by workspace policy")

    def check_write(self, rel: str) -> None:
        self.check_read(rel)
        if not glob_match(rel, self.writable):
            raise PathRejected(f"{rel} is outside the writable area")

    def is_high_risk(self, rel: str) -> bool:
        return glob_match(rel, self.high_risk)

    def manual_reason(self, paths: list[str], changed_lines: int) -> str | None:
        """Why a change must be confirmed by a human even in auto mode (None = it need not)."""
        risky = [p for p in paths if self.is_high_risk(p)]
        if risky:
            return f"high-risk path(s): {', '.join(risky)}"
        if len(paths) > self.manual_max_files:
            return f"touches {len(paths)} files (> {self.manual_max_files})"
        if changed_lines > self.manual_max_lines:
            return f"changes {changed_lines} lines (> {self.manual_max_lines})"
        return None


# ---------------------------------------------------------------------------- commands

DEFAULT_ALLOWED_COMMANDS = (
    "python",
    "python3",
    "pytest",
    "ruff",
    "node",
    "npm",
    "pnpm",
    "go",
    "gofmt",
    "git",
    "rg",
    "grep",
    "ls",
    "cat",
    "head",
    "tail",
    "wc",
    "diff",
    "true",
)

_PY_MODULES = {"pytest", "py_compile", "compileall", "unittest", "doctest", "ruff"}
_PY_FLAGS = {"-B", "-E", "-I", "-O", "-OO", "-q", "-s", "-S", "-u", "-v"}
_PY_FLAGS_WITH_VALUE = {"-W", "-X"}
_GIT_SUBCOMMANDS = {"status", "diff", "log", "show", "blame", "ls-files", "grep", "rev-parse", "shortlog", "describe"}
_GIT_BANNED_ARGS = ("--output", "--ext-diff", "--textconv", "-O", "--open-files-in-pager", "--exec", "--upload-pack", "--receive-pack")
_NPM_SUBCOMMANDS = {"test", "t", "run", "run-script", "ls", "list"}
_GO_SUBCOMMANDS = {"test", "vet", "build", "list", "version"}
_GO_BANNED_ARGS = ("-exec", "-toolexec", "-overlay", "-modfile")
_NODE_FLAGS = {"--test", "--no-warnings", "--enable-source-maps"}
_RG_BANNED_ARGS = ("--pre", "--pre-glob", "-z", "--search-zip")
_WIN_ABS = re.compile(r"^[A-Za-z]:")


def _command_name(argv0: str) -> str:
    if not argv0 or any(c in argv0 for c in "/\\:"):
        raise CommandRejected(f"argv[0] must be a bare command name, got {argv0!r}")
    name = argv0.lower()
    for ext in (".exe", ".cmd", ".bat"):
        if name.endswith(ext):
            name = name[: -len(ext)]
    return name


def _check_path_like(arg: str) -> None:
    for value in (arg, arg.split("=", 1)[1] if arg.startswith("-") and "=" in arg else None):
        if value is None:
            continue
        if value.startswith(("/", "\\", "~")) or _WIN_ABS.match(value):
            raise CommandRejected(f"absolute or home paths are not allowed in arguments: {arg!r}; use workspace-relative paths")
        if ".." in re.split(r"[/\\]", value):
            raise CommandRejected(f"'..' is not allowed in arguments: {arg!r}")


def _has_flag(args: list[str], banned: tuple[str, ...]) -> str | None:
    for a in args:
        for b in banned:
            if a == b or a.startswith(b + "="):
                return a
    return None


@dataclass(frozen=True)
class CommandPolicy:
    allowed: frozenset = frozenset(DEFAULT_ALLOWED_COMMANDS)
    max_args: int = 64
    max_arg_len: int = 4096

    @classmethod
    def narrowed(cls, requested: list[str] | None) -> "CommandPolicy":
        """Canvas config may only *narrow* the server allowlist, never widen it."""
        if not requested:
            return cls()
        return cls(allowed=frozenset(DEFAULT_ALLOWED_COMMANDS) & {str(c).lower() for c in requested})

    def check(self, argv) -> str:
        """Validate argv; return the normalized command name or raise CommandRejected."""
        if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv):
            raise CommandRejected("argv must be a non-empty array of strings, e.g. [\"pytest\", \"-q\"]")
        if len(argv) > self.max_args:
            raise CommandRejected(f"too many arguments ({len(argv)} > {self.max_args})")
        for a in argv:
            if len(a) > self.max_arg_len:
                raise CommandRejected(f"argument longer than {self.max_arg_len} characters")
            if "\x00" in a:
                raise CommandRejected("NUL byte in argument")
        name = _command_name(argv[0])
        if name not in self.allowed:
            raise CommandRejected(f"command {name!r} is not allowed; allowed: {', '.join(sorted(self.allowed))}")
        args = argv[1:]
        for a in args:
            _check_path_like(a)
        rule = getattr(self, f"_rule_{name.replace('3', '')}", None)
        if rule:
            rule(args)
        return name

    # ------------------------------------------------------------ per-command rules

    def _rule_python(self, args: list[str]) -> None:
        i = 0
        while i < len(args):
            a = args[i]
            if a == "-m":
                if i + 1 >= len(args) or args[i + 1] not in _PY_MODULES:
                    raise CommandRejected(f"python -m only allows: {', '.join(sorted(_PY_MODULES))}")
                mod, rest = args[i + 1], args[i + 2 :]
                if mod == "ruff":
                    self._rule_ruff(rest)
                return
            if a in _PY_FLAGS:
                i += 1
                continue
            if a in _PY_FLAGS_WITH_VALUE:
                i += 2
                continue
            if a.startswith("-"):
                raise CommandRejected(f"python option {a!r} is not allowed (no -c / -i / stdin execution)")
            return  # first positional = script path inside the workspace
        raise CommandRejected("python needs a script path or -m <module>; interactive mode is not allowed")

    def _rule_ruff(self, args: list[str]) -> None:
        if not args or args[0] not in ("check", "format"):
            raise CommandRejected("ruff only allows `ruff check ...` or `ruff format --check|--diff ...`")
        if args[0] == "check":
            for a in args[1:]:
                if a.startswith(("--fix", "--unsafe-fixes", "--add-noqa", "--watch")):
                    raise CommandRejected(f"ruff {a} modifies files; propose changes with apply_patch instead")
        elif not ({"--check", "--diff"} & set(args[1:])):
            raise CommandRejected("ruff format must be read-only: add --check or --diff")

    def _rule_git(self, args: list[str]) -> None:
        if not args or args[0] not in _GIT_SUBCOMMANDS:
            raise CommandRejected(f"git only allows read-only subcommands: {', '.join(sorted(_GIT_SUBCOMMANDS))} (no global options)")
        if bad := _has_flag(args, _GIT_BANNED_ARGS):
            raise CommandRejected(f"git argument {bad!r} is not allowed")

    def _rule_npm(self, args: list[str]) -> None:
        if not args or args[0] not in _NPM_SUBCOMMANDS:
            raise CommandRejected(f"npm/pnpm only allow: {', '.join(sorted(_NPM_SUBCOMMANDS))} (no install/exec/publish)")

    _rule_pnpm = _rule_npm

    def _rule_go(self, args: list[str]) -> None:
        if not args or args[0] not in _GO_SUBCOMMANDS:
            raise CommandRejected(f"go only allows: {', '.join(sorted(_GO_SUBCOMMANDS))}")
        if bad := _has_flag(args, _GO_BANNED_ARGS):
            raise CommandRejected(f"go argument {bad!r} is not allowed")

    def _rule_gofmt(self, args: list[str]) -> None:
        if "-w" in args:
            raise CommandRejected("gofmt -w modifies files; use -l or -d")

    def _rule_node(self, args: list[str]) -> None:
        for a in args:
            if not a.startswith("-"):
                return
            if a not in _NODE_FLAGS:
                raise CommandRejected(f"node option {a!r} is not allowed (no -e / -p / --require)")
        if "--test" not in args:
            raise CommandRejected("node needs a script path")

    def _rule_rg(self, args: list[str]) -> None:
        if bad := _has_flag(args, _RG_BANNED_ARGS):
            raise CommandRejected(f"rg argument {bad!r} is not allowed")
