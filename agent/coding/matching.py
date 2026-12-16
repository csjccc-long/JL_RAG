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
"""Locate hunks in the original file and apply them.

Four levels, tried in order; the first level with exactly one candidate wins:

1. exact
2. trailing whitespace ignored
3. all whitespace collapsed (indentation drift)
4. ``difflib`` similarity >= 0.92, best window unique

Several candidates at any level -> MatchError listing the line numbers. Ambiguity is
never resolved by guessing.
"""

from collections.abc import Callable
from dataclasses import dataclass
from difflib import SequenceMatcher

from agent.coding.errors import MatchError
from agent.coding.patch import Hunk

FUZZY_THRESHOLD = 0.92
_FUZZY_BUDGET = 2_000_000  # window_count * block_len upper bound for level 4

_LEVELS: list[Callable[[str], str]] = [
    lambda s: s,
    lambda s: s.rstrip(),
    lambda s: " ".join(s.split()),
]


@dataclass
class Located:
    start: int
    end: int
    level: int


def _preview(block: list[str], limit: int = 8) -> str:
    body = "\n".join(block[:limit])
    return body + ("\n..." if len(block) > limit else "")


def locate(lines: list[str], old: list[str], lo: int = 0, hi: int | None = None, *, eof: bool = False) -> Located:
    hi = len(lines) if hi is None else hi
    n = len(old)
    if n == 0:
        raise MatchError("empty search block")
    for level, norm in enumerate(_LEVELS, start=1):
        target = [norm(x) for x in old]
        normed = [norm(x) for x in lines[lo:hi]]
        cands = [lo + i for i in range(len(normed) - n + 1) if normed[i] == target[0] and normed[i : i + n] == target]
        if eof and cands and cands[-1] == hi - n:
            return Located(hi - n, hi, level)
        if len(cands) == 1:
            return Located(cands[0], cands[0] + n, level)
        if len(cands) > 1:
            where = ", ".join(str(c + 1) for c in cands[:6])
            raise MatchError(f"ambiguous match: the block occurs {len(cands)} times (starting at lines {where}). Add more surrounding context lines so it is unique.")
    return _fuzzy(lines, old, lo, hi)


def _fuzzy(lines: list[str], old: list[str], lo: int, hi: int) -> Located:
    n = len(old)
    windows = hi - lo - n + 1
    hint = ""
    if n >= 2 and windows > 0 and windows * n <= _FUZZY_BUDGET:
        needle = "\n".join(x.rstrip() for x in old)
        scored: list[tuple[float, int]] = []
        best_any = (0.0, -1)
        for i in range(lo, lo + windows):
            sm = SequenceMatcher(None, needle, "\n".join(x.rstrip() for x in lines[i : i + n]), autojunk=False)
            if sm.real_quick_ratio() < FUZZY_THRESHOLD or sm.quick_ratio() < FUZZY_THRESHOLD:
                continue
            r = sm.ratio()
            best_any = max(best_any, (r, i))
            if r >= FUZZY_THRESHOLD:
                scored.append((r, i))
        if scored:
            best_r, best_i = max(scored)
            rivals = [i for r, i in scored if abs(i - best_i) >= n]
            if not rivals:
                return Located(best_i, best_i + n, 4)
            where = ", ".join(str(i + 1) for i in sorted([best_i, *rivals])[:6])
            raise MatchError(f"ambiguous fuzzy match: several regions look similar (lines {where}). Re-read the file and include exact context.")
        if best_any[1] >= 0:
            hint = f" The most similar region starts at line {best_any[1] + 1} (similarity {best_any[0]:.2f})."
    raise MatchError(f"could not find these lines in the file:\n{_preview(old)}\n{hint} Re-read the file with read_file and copy the context exactly.")


def _find_anchor(lines: list[str], anchor: str, lo: int) -> int | None:
    a = anchor.strip()
    hits = [i for i in range(lo, len(lines)) if lines[i].strip() == a]
    if not hits:
        hits = [i for i in range(lo, len(lines)) if a in lines[i]]
    if not hits:
        raise MatchError(f"anchor '@@ {anchor}' not found. Re-read the file; the anchor must be an existing line such as a def/class header.")
    return hits[0] if len(hits) == 1 else None  # several anchors: don't narrow, rely on block uniqueness


def split_text(text: str) -> tuple[list[str], str, bool]:
    """Split preserving the file's EOL style and trailing-newline state."""
    eol = "\r\n" if "\r\n" in text else "\n"
    if text == "":
        return [], eol, True
    lines = text.split(eol)
    trailing = lines[-1] == ""
    if trailing:
        lines.pop()
    return lines, eol, trailing


def apply_hunks(text: str, hunks: list[Hunk]) -> tuple[str, int]:
    """Return ``(new_text, worst_level)``. Hunks apply in order, each after the previous one."""
    lines, eol, trailing = split_text(text)
    cursor, worst = 0, 1
    for idx, h in enumerate(hunks, start=1):
        try:
            lo = cursor
            anchor_at = _find_anchor(lines, h.anchor, cursor) if h.anchor else None
            if anchor_at is not None:
                lo = anchor_at
            if not h.old:
                if h.eof or not lines:
                    start = end = len(lines)
                elif anchor_at is not None:
                    start = end = anchor_at + 1
                else:
                    raise MatchError("a hunk with only '+' lines needs an '@@ anchor' line, '*** End of File', or context lines")
                level = 1
            else:
                loc = locate(lines, h.old, lo, eof=h.eof)
                start, end, level = loc.start, loc.end, loc.level
        except MatchError as e:
            raise MatchError(f"hunk {idx}: {e}") from None
        lines[start:end] = h.new
        cursor = start + len(h.new)
        worst = max(worst, level)
    out = eol.join(lines)
    if lines and trailing:
        out += eol
    return out, worst
