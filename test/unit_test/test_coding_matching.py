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

from agent.coding.errors import MatchError
from agent.coding.matching import apply_hunks, locate
from agent.coding.patch import Hunk


def test_level_1_exact():
    lines = ["def f():", "    return 1", ""]
    loc = locate(lines, ["def f():", "    return 1"])
    assert (loc.start, loc.end, loc.level) == (0, 2, 1)


def test_level_2_trailing_whitespace():
    lines = ["def f():   ", "    return 1  "]
    loc = locate(lines, ["def f():", "    return 1"])
    assert (loc.start, loc.end, loc.level) == (0, 2, 2)


def test_level_3_collapsed_whitespace():
    lines = ["def f(x,   y):", "        return   x + y"]
    loc = locate(lines, ["def f(x, y):", "    return x + y"])
    assert (loc.start, loc.end, loc.level) == (0, 2, 3)


def test_level_4_fuzzy_above_threshold():
    # 1 character typo in a long block => similarity > 0.92
    lines = [
        "def compute_total(items, discount_rate=0.0):",
        "    subtotal = sum(item.price * item.quantity for item in items)",
        "    return round(subtotal * (1.0 - discount_rate), 2)",
    ]
    old = [
        "def compute_total(items, discount_rate=0.0):",
        "    subtotal = sum(item.price * item.quantty for item in items)",
        "    return round(subtotal * (1.0 - discount_rate), 2)",
    ]
    loc = locate(lines, old)
    assert (loc.start, loc.end, loc.level) == (0, 3, 4)


def test_level_4_rejects_below_threshold():
    # Similarity around 0.85 (< 0.92) must be rejected
    lines = [
        "def alpha_beta_gamma(x):",
        "    return x * 100 + 200",
    ]
    old = [
        "def alpha_beta_delta(x):",
        "    return x * 999 + 888",
    ]
    with pytest.raises(MatchError):
        locate(lines, old)


def test_ambiguous_block_is_rejected_with_line_numbers():
    lines = ["x = 1", "y = 2", "x = 1", "z = 3"]
    with pytest.raises(MatchError, match="1, 3"):
        locate(lines, ["x = 1"])


def test_apply_hunks_with_anchor_and_crlf():
    text = "def a():\r\n    return 1\r\n\r\ndef b():\r\n    return 1\r\n"
    hunks = [Hunk(anchor="def b():", old=["    return 1"], new=["    return 2"])]
    out, level = apply_hunks(text, hunks)
    assert level == 1
    assert out == "def a():\r\n    return 1\r\n\r\ndef b():\r\n    return 2\r\n"


def test_apply_hunks_eof_append():
    text = "a = 1\nb = 2\n"
    hunks = [Hunk(old=[], new=["c = 3"], eof=True)]
    out, _ = apply_hunks(text, hunks)
    assert out == "a = 1\nb = 2\nc = 3\n"
