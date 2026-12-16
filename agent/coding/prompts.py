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
"""Prompt text for the coding tools.

Tool descriptions carry the rules the model must follow on every call (they are always
in context). ``CODING_SYSTEM_PROMPT`` is the longer guide canvas authors paste into the
Agent node's system prompt.
"""

PATCH_FORMAT = """Patch format (paths are relative to the workspace root):
*** Begin Patch
*** Update File: src/app.py
@@ def handler
     unchanged context line
-    return old
+    return new
*** Add File: src/new.py
+print("hello")
*** Delete File: src/obsolete.py
*** End Patch
Rules: context lines start with a space, removed lines with '-', added lines with '+'. Give 2-3 unchanged context lines around each change so it matches exactly one place. '@@ <line>' optionally names an existing line (def/class) the hunk follows. The whole patch is atomic: any error rejects all of it."""

APPLY_PATCH_DESC = (
    "Propose a multi-file change inside the conversation workspace using the *** Begin Patch format. "
    "Read the target file with read_file first; never write from memory. "
    "By default the change is NOT written to disk: it is stored as a pending change with a change_id and a diff, "
    "and the user must confirm it. If you get 'ambiguous match' or 'stale', re-read the file and regenerate the patch instead of resending it.\n" + PATCH_FORMAT
)

EDIT_FILE_DESC = (
    "Propose a single small search/replace edit in one file (same confirmation flow as apply_patch). "
    "`old` must be copied exactly from read_file output (without line numbers) and match exactly one place. "
    "Prefer apply_patch for anything larger than one block."
)

FINALIZE_DESC = (
    "Apply, reject or undo a pending change, or list changes. "
    "Only call action='apply' after the user has explicitly confirmed the change in their latest message (e.g. 'apply', '确认', '应用'); "
    "a change can never be applied in the same turn it was generated. Use action='undo' only when the user asks to revert. "
    "action='list' shows the changes of this conversation."
)

RUN_COMMAND_DESC = (
    "Run one allowlisted command in the workspace without a shell. `argv` is an array such as [\"pytest\", \"-q\", \"tests/test_app.py\"]; "
    "pipes, redirects and `;` have no effect. Only read-only/test commands are allowed (pytest, ruff check, git status/diff/log, ls, cat, grep...). "
    "Installing packages, network access and file modification through commands are refused: modify files only via apply_patch."
)

CODING_SYSTEM_PROMPT = """You are a careful coding assistant working in a per-conversation workspace.
1. Read before you write: use list_dir / grep_code / read_file to confirm the current code; never patch from memory.
2. Prefer apply_patch for changes; use edit_file only for a single small block.
3. Run only checks such as pytest, ruff check, git status / git diff. Never try to install packages.
4. On 'ambiguous match' or 'stale' errors, re-read the file and regenerate the patch; do not resend the same patch.
5. Changes are pending until the user confirms. Never claim you modified a file: say "I prepared change <change_id>, waiting for your confirmation" and show the summary.
6. Call finalize_change(action="apply") only after the user explicitly confirms in a new message."""
