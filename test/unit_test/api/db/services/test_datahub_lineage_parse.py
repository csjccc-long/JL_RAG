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
"""Pure-function tests for the SQL_PARSE lineage parser (no database needed)."""

from api.db.services.datahub_lineage_parse import (
    _split_top_level,
    camel_to_snake,
    collect_edges,
    parse_java_source,
    parse_mapper_xml,
)

RECEIPT_MAPPER = """<?xml version="1.0" encoding="UTF-8" ?>
<mapper namespace="com.demo.mapper.ReceiptItemMapper">
    <sql id="columns">t.id, t.receipt_id, t.material_id, t.qualified_quantity</sql>
    <select id="selectByParentId" resultType="ReceiptItem">
        select <include refid="columns"/>, m.material_name
        from receipt_item t left join material m on m.id = t.material_id
        where t.receipt_id = #{receiptId}
    </select>
</mapper>
"""

ORDER_ITEM_MAPPER = """<?xml version="1.0" encoding="UTF-8" ?>
<mapper namespace="com.demo.mapper.OrderItemMapper">
    <update id="addReceivedQuantity">
        update order_item set received_quantity = ifnull(received_quantity, 0) + #{quantity} where id = #{id}
    </update>
</mapper>
"""

JAVA = """package com.demo.service.impl;

public class WorkflowServiceImpl {
    private ReceiptItemMapper receiptItemMapper;
    private OrderItemMapper orderItemMapper;

    public void confirmReceipt(Long id) {
        List<ReceiptItem> items = receiptItemMapper.selectByParentId(id);
        for (ReceiptItem item : items) {
            BigDecimal qualified = zero(item.getQualifiedQuantity());
            orderItemMapper.addReceivedQuantity(item.getOrderItemId(), qualified);
        }
    }
}
"""


def test_mapper_statement_metadata():
    parsed = parse_mapper_xml(RECEIPT_MAPPER)
    assert parsed["namespace"] == "com.demo.mapper.ReceiptItemMapper"
    stmt = parsed["statements"]["selectByParentId"]
    # include refid is expanded into the body, and both tables are recorded as reads
    assert stmt["read_tables"][:2] == ["receipt_item", "material"]
    assert "qualified_quantity" in stmt["body"]


def test_mapper_update_columns():
    stmt = parse_mapper_xml(ORDER_ITEM_MAPPER)["statements"]["addReceivedQuantity"]
    assert stmt["stype"] == "update"
    assert stmt["write_tables"] == ["order_item"]
    assert stmt["write_columns"] == ["received_quantity"]


def test_java_structure():
    java = parse_java_source(JAVA)
    assert java["class"] == "WorkflowServiceImpl"
    assert java["fields"]["orderItemMapper"] == "OrderItemMapper"
    assert java["methods"]["confirmReceipt"]["params"] == ["id"]


def test_camel_to_snake():
    assert camel_to_snake("getQualifiedQuantity") == "qualified_quantity"
    assert camel_to_snake("getOrderItemId") == "order_item_id"


def test_split_top_level_respects_parens():
    assert _split_top_level("a, zero(b, c), d") == ["a", "zero(b, c)", "d"]


def test_collect_edges_finds_column_derivation(tmp_path):
    mapper_dir = tmp_path / "src" / "main" / "resources" / "mapper"
    mapper_dir.mkdir(parents=True)
    (mapper_dir / "ReceiptItemMapper.xml").write_text(RECEIPT_MAPPER, encoding="utf-8")
    (mapper_dir / "OrderItemMapper.xml").write_text(ORDER_ITEM_MAPPER, encoding="utf-8")
    java_dir = tmp_path / "src" / "main" / "java" / "com" / "demo"
    java_dir.mkdir(parents=True)
    (java_dir / "WorkflowServiceImpl.java").write_text(JAVA, encoding="utf-8")

    result = collect_edges(str(tmp_path), database="ry-vue")
    pairs = {(edge["from_ref"], edge["to_ref"]): edge for edge in result["edges"]}
    column = pairs.get(("ry-vue.receipt_item#qualified_quantity", "ry-vue.order_item#received_quantity"))
    assert column is not None
    assert column["confidence"] == 70
    assert "confirmReceipt" in column["evidence"]
    # the joined table must not be reported as the source of the row
    assert ("ry-vue.material", "ry-vue.order_item") not in pairs
