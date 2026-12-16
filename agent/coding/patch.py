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
"""Parser for the ``*** Begin Patch`` multi-file patch format (Codex style).

Grammar::

    *** Begin Patch
    ( *** Add File: <path>       then lines prefixed with '+'
    | *** Delete File: <path>
    | *** Update File: <path>    [*** Move to: <path>]  then one or more hunks )
    *** End Patch

    hunk := [@@ [anchor]] then lines prefixed with ' ' (context), '-' or '+' [*** End of File]

Any syntax error rejects the whole patch: nothing is ever applied partially.
"""

import re
from dataclasses import dataclass, field
from typing import Literal

from agent.coding.errors import PatchFormatError
from agent.coding.workspace import normalize_rel

BEGIN, END = "*** Begin Patch", "*** End Patch"
_ADD, _DELETE, _UPDATE, _MOVE = "*** Add File: ", "*** Delete File: ", "*** Update File: ", "*** Move to: "
_EOF = "*** End of File"
_UNIFIED_HEADER = re.compile(r"^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@")


@dataclass
class Hunk:
    anchor: str = ""
    old: list[str] = field(default_factory=list)
    new: list[str] = field(default_factory=list)
    eof: bool = False


@dataclass
class FilePatch:
    action: Literal["add", "update", "delete"]
    path: str
    move_to: str | None = None
    hunks: list[Hunk] = field(default_factory=list)
    content: str | None = None  # only for "add"


def _is_file_marker(line: str) -> bool:
    return line.startswith((_ADD, _DELETE, _UPDATE)) or line.rstrip() == END


def _strip_fences(lines: list[str]) -> list[str]:
    # Models often wrap the patch in a markdown code fence; tolerate exactly that.
    if lines and lines[0].startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].startswith("```"):
        lines = lines[:-1]
    return lines


def parse_patch(text: str) -> list[FilePatch]:
    if not isinstance(text, str) or not text.strip():
        raise PatchFormatError("patch is empty")
    lines = _strip_fences(text.replace("\r\n", "\n").strip("\n").split("\n"))
    if not lines or lines[0].strip() != BEGIN:
        raise PatchFormatError(f"patch must start with '{BEGIN}'")
    if lines[-1].strip() != END:
        raise PatchFormatError(f"patch must end with '{END}'")

    patches: list[FilePatch] = []
    seen: set[str] = set()
    i, last = 1, len(lines) - 1

    def claim(path: str, lineno: int) -> str:
        norm = normalize_rel(path.strip())
        if norm.lower() in seen:
            raise PatchFormatError(f"line {lineno}: {norm} appears more than once in the patch")
        seen.add(norm.lower())
        return norm

    while i < last:
        line = lines[i]
        lineno = i + 1
        if line.startswith(_ADD):
            path = claim(line[len(_ADD) :], lineno)
            i += 1
            body = []
            while i < last and not _is_file_marker(lines[i]):
                if not lines[i].startswith("+"):
                    raise PatchFormatError(f"line {i + 1}: every line of an added file must start with '+'")
                body.append(lines[i][1:])
                i += 1
            patches.append(FilePatch("add", path, content="\n".join(body) + "\n" if body else ""))
        elif line.startswith(_DELETE):
            patches.append(FilePatch("delete", claim(line[len(_DELETE) :], lineno)))
            i += 1
        elif line.startswith(_UPDATE):
            fp = FilePatch("update", claim(line[len(_UPDATE) :], lineno))
            i += 1
            if i < last and lines[i].startswith(_MOVE):
                fp.move_to = claim(lines[i][len(_MOVE) :], i + 1)
                i += 1
            i = _parse_hunks(lines, i, last, fp)
            if not fp.hunks and not fp.move_to:
                raise PatchFormatError(f"line {lineno}: Update File {fp.path} has no hunks")
            patches.append(fp)
        else:
            raise PatchFormatError(f"line {lineno}: expected '*** Add File:', '*** Delete File:' or '*** Update File:', got {line[:80]!r}")

    if not patches:
        raise PatchFormatError("patch contains no file operations")
    return patches


def _parse_hunks(lines: list[str], i: int, last: int, fp: FilePatch) -> int:
    hunk: Hunk | None = None

    def close() -> None:
        if hunk is not None:
            if not hunk.old and not hunk.new:
                raise PatchFormatError(f"{fp.path}: empty hunk")
            fp.hunks.append(hunk)

    while i < last and not _is_file_marker(lines[i]):
        line = lines[i]
        if line.startswith("@@"):
            close()
            anchor = "" if _UNIFIED_HEADER.match(line) else line[2:].strip()
            hunk = Hunk(anchor=anchor)
        elif line.rstrip() == _EOF:
            if hunk is None:
                raise PatchFormatError(f"line {i + 1}: '{_EOF}' outside a hunk")
            hunk.eof = True
        else:
            if hunk is None:
                hunk = Hunk()
            if line == "" or line[0] == " ":
                hunk.old.append(line[1:])
                hunk.new.append(line[1:])
            elif line[0] == "-":
                hunk.old.append(line[1:])
            elif line[0] == "+":
                hunk.new.append(line[1:])
            else:
                raise PatchFormatError(f"line {i + 1}: hunk lines must start with ' ', '-' or '+', got {line[:80]!r}")
        i += 1
    close()
    return i


def build_edit_patch(path: str, old: str, new: str) -> list[FilePatch]:
    """EditFile helper: one search/replace block as a single-hunk update."""
    if old == "":
        raise PatchFormatError("old must not be empty; use apply_patch with '*** Add File' to create files")
    if old == new:
        raise PatchFormatError("old and new are identical")
    split = lambda s: s.replace("\r\n", "\n").removesuffix("\n").split("\n") if s else []  # noqa: E731
    return [FilePatch("update", normalize_rel(path), hunks=[Hunk(old=split(old), new=split(new))])]
