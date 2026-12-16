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
"""Coding tools for the canvas Agent: read files, propose patches, run checked commands.

Every tool works inside the workspace of the current (tenant, conversation). Writes are
proposals (``suggest`` mode) until the user confirms them through ``FinalizeChange``.
Canvas config fields (``mode``, ``verify_level``, ``allowed_commands``,
``command_timeout``) are not exposed to the model; the workspace root is server config.
"""

import asyncio
import json
import re
import uuid
from abc import ABC

from agent.coding import prompts
from agent.coding.changes import ChangeSet
from agent.coding.errors import CodingError, CommandRejected
from agent.coding.patch import FilePatch, build_edit_patch, parse_patch
from agent.coding.policy import CommandPolicy, glob_match
from agent.coding.session import CodingSession
from agent.coding.workspace import decode_text
from agent.tools.base import ToolBase, ToolMeta, ToolParamBase

READ_MAX_LINES = 400
READ_MAX_LINE_CHARS = 2000
LIST_MAX_ENTRIES = 500
GREP_MAX_RESULTS = 200
DIFF_PREVIEW_CHARS = 6000
MAX_COMMAND_TIMEOUT = 600

_APPLY_WORDS_ZH = ("应用", "确认", "同意", "采纳", "合并", "可以", "没问题", "执行")
_APPLY_WORDS_EN = re.compile(r"\b(apply|approve|approved|confirm|confirmed|accept|lgtm|yes|ok|okay|go ahead)\b", re.IGNORECASE)
_NEGATED = re.compile(r"(不要|不|别|勿|暂不|先不|don'?t|do not|not)\s*(应用|确认|同意|采纳|合并|执行|apply|approve|confirm|accept)", re.IGNORECASE)
_REJECT_WORDS = ("拒绝", "取消", "放弃", "reject", "discard")
_UNDO_WORDS = re.compile(r"(撤销|撤回|回滚|还原|undo|revert|roll ?back)", re.IGNORECASE)


def conversation_key(canvas) -> str:
    key = getattr(canvas, "conversation_id", None) or getattr(canvas, "task_id", None)
    if key:
        return str(key)
    eph = getattr(canvas, "_ephemeral_conversation_id", None)
    if not eph:
        eph = f"ephemeral-{uuid.uuid4().hex[:12]}"
        try:
            canvas._ephemeral_conversation_id = eph
        except Exception:
            pass
    return eph


def user_confirms_apply(query: str) -> bool:
    q = query or ""
    if _NEGATED.search(q) or any(w in q.lower() for w in _REJECT_WORDS):
        return False
    return any(w in q for w in _APPLY_WORDS_ZH) or bool(_APPLY_WORDS_EN.search(q))


def user_requests_undo(query: str) -> bool:
    return bool(_UNDO_WORDS.search(query or ""))


class _CodingParamBase(ToolParamBase):
    def __init__(self):
        super().__init__()
        self.mode = "suggest"
        self.verify_level = "lint"
        self.allowed_commands = []
        self.command_timeout = 120

    def check(self):
        self.check_valid_value(self.mode, "Mode", ["suggest", "auto"])
        self.check_valid_value(self.verify_level, "Verify level", ["syntax", "lint", "test"])
        self.check_positive_number(self.command_timeout, "Command timeout")


class _CodingToolBase(ToolBase, ABC):
    def session(self) -> CodingSession:
        return CodingSession.get(self._canvas.get_tenant_id() or "", conversation_key(self._canvas))

    def run_id(self) -> str:
        return getattr(self._canvas, "message_id", "") or ""

    def _invoke(self, **kwargs):
        return asyncio.run(self._invoke_async(**kwargs))

    async def _invoke_async(self, **kwargs):
        if self.check_if_canceled(f"{self.component_name} processing"):
            return
        try:
            session = self.session()
            session.begin_call(self.run_id())
            return await self._run(session, **kwargs)
        except CodingError as e:
            return f"ERROR: {e}"

    async def _run(self, session: CodingSession, **kwargs) -> str:
        raise NotImplementedError

    def thoughts(self) -> str:
        return f"{self.component_name} is working on the code workspace..."


# ---------------------------------------------------------------------------- read tools


class ListDirParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "list_dir",
            "description": "List files and directories in the conversation workspace (paths relative to the workspace root).",
            "parameters": {
                "path": {"type": "string", "description": "Directory to list, relative to the workspace root.", "default": ".", "required": False},
                "depth": {"type": "integer", "description": "How many directory levels to show (1-5).", "default": 2, "required": False},
            },
        }
        super().__init__()


class ListDir(_CodingToolBase):
    component_name = "ListDir"

    async def _run(self, session, path: str = ".", depth: int = 2, **_) -> str:
        ws, policy = session.workspace, session.policy
        base = ws.resolve(path or ".", allow_root=True)
        if not base.is_dir():
            raise CodingError(f"not a directory: {path}")
        base_rel = "" if base.resolve() == ws.work.resolve() else ws.rel_of(base)
        depth = min(max(int(depth or 2), 1), 5)
        lines, count = [], 0
        for rel, is_dir in ws.walk(path or ".", skip=policy.is_denied):
            sub = rel[len(base_rel) + 1 :] if base_rel else rel
            level = sub.count("/")
            if level >= depth:
                continue
            count += 1
            if count > LIST_MAX_ENTRIES:
                lines.append(f"... more than {LIST_MAX_ENTRIES} entries, list a subdirectory")
                break
            name = sub.rsplit("/", 1)[-1]
            if is_dir:
                lines.append("  " * level + name + "/")
            else:
                size = (ws.work / rel).stat().st_size
                lines.append("  " * level + f"{name} ({size} B)")
        return "\n".join(lines) if lines else "(empty directory)"


class ReadFileParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "read_file",
            "description": f"Read a text file with line numbers. At most {READ_MAX_LINES} lines per call; use start_line/end_line to page through long files.",
            "parameters": {
                "path": {"type": "string", "description": "File path relative to the workspace root.", "required": True},
                "start_line": {"type": "integer", "description": "First line to show (1-based).", "default": 1, "required": False},
                "end_line": {"type": "integer", "description": "Last line to show; 0 means as far as the per-call limit allows.", "default": 0, "required": False},
            },
        }
        super().__init__()


class ReadFile(_CodingToolBase):
    component_name = "ReadFile"

    async def _run(self, session, path: str = "", start_line: int = 1, end_line: int = 0, **_) -> str:
        session.policy.check_read(session.workspace.resolve(path) and _norm(path))
        text = session.workspace.read_text(path)
        lines = text.splitlines()
        total = len(lines)
        start = max(int(start_line or 1), 1)
        limit_end = start + READ_MAX_LINES - 1
        end = min(int(end_line or 0) or limit_end, limit_end, total)
        if total == 0:
            return f"{path}: (empty file)"
        if start > total:
            raise CodingError(f"{path} has only {total} lines")
        body = []
        for n in range(start, end + 1):
            line = lines[n - 1]
            if len(line) > READ_MAX_LINE_CHARS:
                line = line[:READ_MAX_LINE_CHARS] + " …[line truncated]"
            body.append(f"{n:>6}\t{line}")
        head = f"{path} (lines {start}-{end} of {total})"
        tail = f"\n... truncated; call read_file with start_line={end + 1} to continue" if end < total else ""
        return head + "\n" + "\n".join(body) + tail


class GrepCodeParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "grep_code",
            "description": "Search workspace files with a Python regular expression. Returns `path:line: text` matches only, never whole files.",
            "parameters": {
                "pattern": {"type": "string", "description": "Python regular expression to search for.", "required": True},
                "glob": {"type": "string", "description": "File glob filter such as '*.py' or 'src/**/*.ts'.", "default": "**/*", "required": False},
                "max_results": {"type": "integer", "description": f"Maximum number of matches (<= {GREP_MAX_RESULTS}).", "default": 50, "required": False},
            },
        }
        super().__init__()


class GrepCode(_CodingToolBase):
    component_name = "GrepCode"

    async def _run(self, session, pattern: str = "", glob: str = "**/*", max_results: int = 50, **_) -> str:
        if not pattern or len(pattern) > 500:
            raise CodingError("pattern must be 1-500 characters")
        try:
            rx = re.compile(pattern)
        except re.error as e:
            raise CodingError(f"invalid regular expression: {e}") from None
        limit = min(max(int(max_results or 50), 1), GREP_MAX_RESULTS)
        return await asyncio.to_thread(self._grep, session, rx, glob or "**/*", limit)

    @staticmethod
    def _grep(session, rx: re.Pattern, glob: str, limit: int) -> str:
        ws = session.workspace
        hits = []
        for rel, is_dir in ws.walk(".", skip=session.policy.is_denied):
            if is_dir or not glob_match(rel, [glob]):
                continue
            p = ws.work / rel
            if p.stat().st_size > ws.max_read_bytes:
                continue
            try:
                text = decode_text(p.read_bytes(), rel)
            except CodingError:
                continue
            for n, line in enumerate(text.splitlines(), start=1):
                if rx.search(line):
                    hits.append(f"{rel}:{n}: {line.strip()[:300]}")
                    if len(hits) >= limit:
                        return "\n".join(hits) + f"\n... stopped at {limit} matches; narrow the pattern or glob"
        return "\n".join(hits) if hits else "no matches"


def _norm(path: str) -> str:
    from agent.coding.workspace import normalize_rel

    return normalize_rel(path)


# ---------------------------------------------------------------------------- write tools


def _describe_pending(cs: ChangeSet, mode: str) -> str:
    diff = cs.diff
    if len(diff) > DIFF_PREVIEW_CHARS:
        diff = diff[:DIFF_PREVIEW_CHARS] + f"\n... diff truncated ({len(cs.diff)} chars total)\n"
    lines = [f"Prepared change change_id={cs.change_id} ({len(cs.files)} file(s), +{cs.added}/-{cs.removed}). NOT written to disk."]
    if cs.manual_reason:
        lines.append(f"Human confirmation is mandatory: {cs.manual_reason}.")
    elif mode == "auto":
        lines.append("Auto mode only writes new files directly; modifications and deletions wait for confirmation.")
    if cs.match_level > 1:
        lines.append(f"Note: some context matched only approximately (level {cs.match_level}); double-check the diff.")
    lines.append(diff.rstrip("\n"))
    lines.append(f"Tell the user the change_id and summary. After the user confirms in a new message, call finalize_change(change_id=\"{cs.change_id}\", action=\"apply\").")
    return "\n".join(lines)


class _ProposeToolBase(_CodingToolBase, ABC):
    async def _propose(self, session: CodingSession, patches: list[FilePatch]) -> str:
        paths = [p for fp in patches for p in (fp.path, fp.move_to) if p]
        session.consume_files(paths)
        cs = session.changes.propose(patches, conversation_id=session.conversation_id, tenant_id=session.tenant_id, run_id=self.run_id())
        if self._param.mode == "auto" and cs.manual_reason is None and all(f.action == "add" for f in cs.files):
            cs, verdict = await session.changes.apply(cs.change_id, level=self._param.verify_level)
            if cs.status == "applied":
                return f"Created {len(cs.files)} new file(s) (auto mode), change_id={cs.change_id}: {', '.join(f.path for f in cs.files)}. {verdict.describe() if verdict else ''}".strip()
            return f"Change {cs.change_id} was rolled back.\n{verdict.describe() if verdict else cs.error}"
        return _describe_pending(cs, self._param.mode)


class ApplyPatchParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "apply_patch",
            "description": prompts.APPLY_PATCH_DESC,
            "parameters": {
                "patch": {"type": "string", "description": "Full patch text from '*** Begin Patch' to '*** End Patch'.", "required": True},
            },
        }
        super().__init__()


class ApplyPatch(_ProposeToolBase):
    component_name = "ApplyPatch"

    async def _run(self, session, patch: str = "", **_) -> str:
        session.check_patch_size(patch or "")
        return await self._propose(session, parse_patch(patch))


class EditFileParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "edit_file",
            "description": prompts.EDIT_FILE_DESC,
            "parameters": {
                "path": {"type": "string", "description": "File path relative to the workspace root.", "required": True},
                "old": {"type": "string", "description": "Exact existing text to replace (must be unique in the file).", "required": True},
                "new": {"type": "string", "description": "Replacement text.", "required": True},
            },
        }
        super().__init__()


class EditFile(_ProposeToolBase):
    component_name = "EditFile"

    async def _run(self, session, path: str = "", old: str = "", new: str = "", **_) -> str:
        session.check_patch_size((old or "") + (new or ""))
        return await self._propose(session, build_edit_patch(path, old or "", new or ""))


class FinalizeChangeParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "finalize_change",
            "description": prompts.FINALIZE_DESC,
            "parameters": {
                "change_id": {"type": "string", "description": "The change_id returned by apply_patch/edit_file (not needed for 'list').", "default": "", "required": False},
                "action": {"type": "string", "description": "What to do with the change.", "enum": ["apply", "reject", "undo", "list"], "default": "apply", "required": False},
            },
        }
        super().__init__()


class FinalizeChange(_CodingToolBase):
    component_name = "FinalizeChange"

    async def _run(self, session, change_id: str = "", action: str = "apply", **_) -> str:
        store = session.changes
        action = (action or "apply").lower()
        if action == "list":
            items = store.list()
            return "\n".join(c.summary() for c in items[-20:]) if items else "no changes in this conversation"
        if action == "reject":
            return f"Rejected. {store.reject(change_id).summary()}"

        query = self._canvas.get_sys_query() if hasattr(self._canvas, "get_sys_query") else ""
        query = query if isinstance(query, str) else str(query or "")
        if action == "undo":
            if not user_requests_undo(query):
                return "ERROR: undo requires the user to explicitly ask for it (e.g. 'undo', '撤销') in their latest message."
            return f"Undone; files restored. {store.undo(change_id).summary()}"
        if action != "apply":
            raise CodingError(f"unknown action {action!r}")

        cs = store.get(change_id)
        if cs.status == "pending":
            if cs.run_id and cs.run_id == self.run_id():
                return "ERROR: this change was generated in the current turn. Show the change_id and diff summary to the user and wait for their confirmation in a new message."
            if not user_confirms_apply(query):
                return "ERROR: the user has not explicitly confirmed this change in their latest message. Ask the user to confirm (e.g. 'apply' / '确认应用')."
        cs, verdict = await store.apply(change_id, level=self._param.verify_level)
        if cs.status == "applied":
            detail = verdict.describe() if verdict else "already applied"
            return f"Applied change {cs.change_id}: {', '.join(f'{f.action} {f.path}' for f in cs.files)}. {detail}"
        return f"Change {cs.change_id} failed verification and was rolled back; nothing changed on disk.\n{verdict.describe() if verdict else cs.error}"


# ---------------------------------------------------------------------------- commands


class RunCommandParam(_CodingParamBase):
    def __init__(self):
        self.meta: ToolMeta = {
            "name": "run_command",
            "description": prompts.RUN_COMMAND_DESC,
            "parameters": {
                "argv": {"type": "array", "description": "Command and arguments as an array of strings, e.g. [\"pytest\", \"-q\"].", "required": True},
                "cwd": {"type": "string", "description": "Working directory relative to the workspace root.", "default": ".", "required": False},
                "timeout": {"type": "integer", "description": "Timeout in seconds.", "default": 120, "required": False},
            },
        }
        super().__init__()

    def get_meta(self):
        meta = super().get_meta()
        meta["function"]["parameters"]["properties"]["argv"]["items"] = {"type": "string"}
        return meta


class RunCommand(_CodingToolBase):
    component_name = "RunCommand"

    async def _run(self, session, argv=None, cwd: str = ".", timeout: int = 120, **_) -> str:  # noqa: ASYNC109
        if isinstance(argv, str):
            # Some providers serialize arrays as JSON text; never shell-split a plain string.
            try:
                argv = json.loads(argv)
            except json.JSONDecodeError:
                raise CommandRejected("argv must be an array of strings, not a command string") from None
        name = CommandPolicy.narrowed(self._param.allowed_commands).check(argv)
        ws = session.workspace
        workdir = ws.resolve(cwd or ".", allow_root=True)
        if not workdir.is_dir():
            raise CodingError(f"cwd is not a directory: {cwd}")
        cwd_rel = "" if workdir.resolve() == ws.work.resolve() else ws.rel_of(workdir)
        if cwd_rel:
            session.policy.check_read(cwd_rel)
        cap = min(float(self._param.command_timeout), MAX_COMMAND_TIMEOUT)
        limit = min(max(float(timeout or cap), 1.0), cap)
        res = await session.backend.run(argv, workdir, limit)
        ws.audit(
            {
                "event": "run_command",
                "conversation_id": session.conversation_id,
                "tool": name,
                "argv": argv,
                "cwd": cwd_rel or ".",
                "exit_code": res.exit_code,
                "duration": round(res.duration, 3),
            }
        )
        status = "timed out" if res.timed_out else f"exit_code={res.exit_code}"
        return f"{status} ({res.duration:.1f}s)\n{res.output}".rstrip()
