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

from api.db.services.datahub_service import normalize_columns, normalize_space_ids, normalize_tags, schema_fingerprint


RAW_COLUMNS = [
    {"column_name": "id", "data_type": "bigint", "is_pk": True, "is_nullable": False, "ordinal": 2},
    {"column_name": "mobile", "data_type": "varchar(20)", "is_pk": False, "is_nullable": True, "ordinal": 1},
    {"column_name": "order_no", "data_type": "varchar(64)", "is_pk": False, "is_nullable": False, "ordinal": 3},
]


def test_normalize_columns_sorts_by_ordinal_and_marks_sensitivity():
    columns = normalize_columns(RAW_COLUMNS)

    assert [column["column_name"] for column in columns] == ["mobile", "id", "order_no"]
    assert columns[0]["is_sensitive"] == 1, "a phone column must be marked sensitive"
    assert columns[1]["is_pk"] == 1
    assert columns[1]["is_nullable"] == 0
    assert columns[2]["is_sensitive"] == 0


def test_normalize_columns_deduplicates_case_insensitively():
    columns = normalize_columns(RAW_COLUMNS + [{"column_name": "MOBILE", "data_type": "varchar(40)"}])

    assert [column["column_name"] for column in columns] == ["mobile", "id", "order_no"]
    assert columns[0]["data_type"] == "varchar(20)", "the first occurrence wins"


def test_normalize_columns_accepts_strings_and_keeps_explicit_flags():
    columns = normalize_columns(["order_no", {"column_name": "amount", "data_type": "decimal(18,2)", "is_sensitive": True}])

    assert [column["column_name"] for column in columns] == ["order_no", "amount"]
    assert columns[0]["ordinal"] == 1
    assert columns[1]["is_sensitive"] == 1


@pytest.mark.parametrize(
    "columns",
    [
        [{"data_type": "int"}],
        "not-a-list",
        [42],
    ],
)
def test_normalize_columns_rejects_malformed_input(columns):
    with pytest.raises(ValueError):
        normalize_columns(columns)


def test_schema_fingerprint_ignores_order_comments_and_ordinals():
    columns = normalize_columns(RAW_COLUMNS)
    recommented = [dict(column) for column in columns]
    for column in recommented:
        column["column_comment"] = "rewritten"
        column["ordinal"] = 99

    assert schema_fingerprint(columns) == schema_fingerprint(list(reversed(columns)))
    assert schema_fingerprint(columns) == schema_fingerprint(recommented)


def test_schema_fingerprint_tracks_shape_changes():
    columns = normalize_columns(RAW_COLUMNS)
    retyped = [dict(column) for column in columns]
    retyped[2]["data_type"] = "text"
    promoted = [dict(column) for column in columns]
    promoted[2]["is_pk"] = 1
    dropped = columns[:-1]

    base = schema_fingerprint(columns)
    assert base != schema_fingerprint(retyped)
    assert base != schema_fingerprint(promoted)
    assert base != schema_fingerprint(dropped)


def test_normalize_space_ids_and_tags_split_and_trim():
    assert normalize_space_ids(" 1, 2 ,,3 ") == ["1", "2", "3"]
    assert normalize_space_ids(["a", " ", "b"]) == ["a", "b"]
    assert normalize_space_ids(None) == []
    assert normalize_tags("risk, sales") == ["risk", "sales"]
    assert normalize_tags(None) == []
