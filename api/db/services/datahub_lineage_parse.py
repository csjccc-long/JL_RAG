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
"""Static lineage extraction from application source code (source='SQL_PARSE').

Why this module exists
----------------------
A metric definition names the tables and columns it reads. That covers the
"definition -> table" half of the graph, but not the half a data steward asks
about before a schema change: who writes this column? In this ERP the answer
never appears as "insert into target select ... from source" - all mappers are
plain values / update-set statements, so a pure SQL rewrite parser yields
nothing. The real data flow lives one level up, in the service layer:

    List<ErpReceiptItem> items = receiptItemMapper.selectByParentId(id);
    for (ErpReceiptItem item : items) {
        orderItemMapper.addReceivedQuantity(item.getOrderItemId(), qualified);
    }

So the parser works in two passes:

1. mapper XML -> statement metadata. For every insert/update/delete/select
   statement id we record the tables it reads and writes and the columns it
   writes. Statement ids are the join key to the Java layer.
2. Java source -> method level data flow. Inside one method we track
   var = someMapper.someStatement(...) (variable -> source tables) and
   for (T item : items) (loop variable -> source tables), then attribute
   every write call to the tables its arguments were read from. Private helper
   methods are inlined one level with positional parameter binding, which is how
   applyStock(...) is traced back to the receipt items that fed it.

Confidence is deliberately conservative, because a wrong edge is worse than a
missing one:

* 70 - the written call's argument traces back to a value read in this method;
* 60 - a column level edge from a traced getter to the single written column;
* 45 - same method reads and writes, but the value could not be traced (or the
  write happens inside an inlined helper).

Nothing here mutates the catalogue: apply_edges only upserts edges with
source='SQL_PARSE' and never touches AUTO/MANUAL edges, so a parser regression
cannot erase hand-curated lineage.
"""

import logging
import os
import re

from api.db.db_models import DB, DhAsset, DhLineageEdge
from common.misc_utils import get_uuid

MAX_SOURCE_FILES = 5000
MAX_HELPER_DEPTH = 2
MAX_EVIDENCE = 500
CONF_TRACED = 70
CONF_COLUMN = 60
CONF_METHOD = 45
CONF_REFERENCE = 50
CONF_ASSEMBLED = 55
STATEMENT_TYPES = ("insert", "update", "delete", "select")
SKIP_DIRS = {"target", "build", "node_modules", ".git"}

_IDENT_RE = re.compile(r"[A-Za-z_]\w*")
_CLASS_RE = re.compile(r"\b(?:class|interface)\s+(\w+)")
_FIELD_RE = re.compile(r"\b(?:private|protected|public)\s+(?:static\s+)?(?:final\s+)?([A-Z]\w*)\s+(\w+)\s*;")
_METHOD_RE = re.compile(r"\b(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?(?:synchronized\s+)?[\w<>\[\],\.\?\s]+?\s+(\w+)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\.\s]+)?\{")
_DECL_RE = re.compile(r"\b([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\(")
_FOR_RE = re.compile(r"\bfor\s*\(\s*[\w<>\[\],\.\?\s]+?\s+(\w+)\s*:\s*([A-Za-z_]\w*)\s*\)")
_COLVAR_RE = re.compile(r"\b([A-Za-z_]\w*)\s*=\s*[^;=]*?([A-Za-z_]\w*)\s*\.\s*(get[A-Z]\w*|is[A-Z]\w*)\s*\(")
_GETTER_RE = re.compile(r"\b([A-Za-z_]\w*)\s*\.\s*(get[A-Z]\w*|is[A-Z]\w*)\s*\(")
_SETTER_RE = re.compile(r"\b([A-Za-z_]\w*)\s*\.\s*(set[A-Z]\w*)\s*\(")
_CALL_RE = re.compile(r"\b([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\(")
_HELPER_RE = re.compile(r"(?<![\w.])([A-Za-z_]\w*)\s*\(")

_SQL_WRITE_RE = re.compile(r"\b(insert\s+into|update|delete\s+from)\s+([\x60\w\.]+)", re.I)
_SQL_READ_RE = re.compile(r"\b(?:from|join)\s+([\x60\w\.]+)", re.I)


def _strip_sql_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    return re.sub(r"--[^\n]*", " ", text)


def _strip_java(text: str) -> str:
    """Remove comments while keeping string literals intact.

    A regex cannot do this correctly (braces and slashes inside strings and
    comments overlap), so walk the source once with a small state machine.
    """
    out = []
    i, n = 0, len(text)
    state = None
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state is None:
            if ch == "/" and nxt == "/":
                state = "line"
                i += 2
                continue
            if ch == "/" and nxt == "*":
                state = "block"
                out.append(" ")
                i += 2
                continue
            out.append(ch)
            if ch in ("'", '"'):
                state = ch
            i += 1
            continue
        if state == "line":
            if ch == "\n":
                state = None
                out.append(ch)
            i += 1
            continue
        if state == "block":
            if ch == "*" and nxt == "/":
                state = None
                i += 2
                continue
            i += 1
            continue
        out.append(ch)
        if ch == "\\" and i + 1 < n:
            out.append(text[i + 1])
            i += 2
            continue
        if ch == state:
            state = None
        i += 1
    return "".join(out)


def _clean_table(raw: str):
    name = (raw or "").strip().strip("\x60\"'[]").split(".")[-1].strip().strip("\x60\"'[]").lower()
    if not name or name == "dual" or not re.fullmatch(r"[a-z0-9_$]+", name):
        return None
    return name


def _split_top_level(text: str, sep: str = ","):
    parts, depth, buf, quote = [], 0, [], None
    for ch in text:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in ("'", '"', "\x60"):
            quote = ch
            buf.append(ch)
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == sep and depth == 0:
            parts.append("".join(buf))
            buf = []
            continue
        buf.append(ch)
    parts.append("".join(buf))
    return [part.strip() for part in parts if part.strip()]


def _split_columns(text: str):
    columns = []
    for part in _split_top_level(text or ""):
        name = part.split("=")[0].strip().strip("\x60\"'[]")
        if re.fullmatch(r"[A-Za-z_]\w*", name or ""):
            columns.append(name.lower())
    return columns


def _balanced(text: str, open_idx: int) -> str:
    """Return the argument text between text[open_idx] and its closing paren."""
    depth, i, n, quote = 0, open_idx, len(text), None
    start = open_idx + 1
    while i < n:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in ("'", '"'):
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return text[start:i]
        i += 1
    return text[start:]


def _block(text: str, open_idx: int) -> str:
    """Return the body between a '{' and its matching '}' (method bodies)."""
    depth, i, n, quote = 0, open_idx, len(text), None
    start = open_idx + 1
    while i < n:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in ("'", '"'):
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start:i]
        i += 1
    return text[start:]


def camel_to_snake(name: str) -> str:
    stripped = name[3:] if name.startswith("get") or name.startswith("set") else name[2:] if name.startswith("is") else name
    if not stripped:
        return name.lower()
    return re.sub(r"(?<!^)(?=[A-Z])", "_", stripped).lower()


# ---------------------------------------------------------------------------
# Pass 1: mapper XML -> statement metadata
# ---------------------------------------------------------------------------


def parse_mapper_xml(text: str, path: str = "") -> dict:
    """Parse one mapper file into {namespace, statements: {sid: meta}}."""
    raw = _strip_sql_comments(text)
    fragments = {}
    for match in re.finditer(r"<sql\b[^>]*\bid=\"([^\"]+)\"[^>]*>(.*?)</sql>", raw, re.S):
        fragments[match.group(1)] = match.group(2)

    def expand(body: str, depth: int = 0) -> str:
        if depth > 3:
            return body

        def repl(match):
            return expand(fragments.get(match.group(1), ""), depth + 1)

        return re.sub(r"<include\b[^>]*refid=\"([^\"]+)\"[^>]*/?>", repl, body)

    namespace_match = re.search(r"<mapper\b[^>]*namespace=\"([^\"]+)\"", raw)
    statements = {}
    for stype in STATEMENT_TYPES:
        pattern = re.compile(r"<" + stype + r"\b[^>]*\bid=\"([^\"]+)\"[^>]*>(.*?)</" + stype + r">", re.S | re.I)
        for match in pattern.finditer(raw):
            statements[match.group(1)] = _statement_meta(stype.lower(), expand(match.group(2)))
    return {"namespace": namespace_match.group(1) if namespace_match else "", "statements": statements, "path": path}


def _statement_meta(stype: str, body: str) -> dict:
    reads, writes, columns = [], [], []
    for match in _SQL_READ_RE.finditer(body):
        table = _clean_table(match.group(1))
        if table and table not in reads:
            reads.append(table)
    for match in _SQL_WRITE_RE.finditer(body):
        table = _clean_table(match.group(2))
        if not table:
            continue
        if table not in writes:
            writes.append(table)
        kind = match.group(1).lower()
        tail = body[match.end() :]
        if kind.startswith("insert"):
            paren = re.match(r"\s*\(([^)]*)\)", tail)
            if paren:
                for column in _split_columns(paren.group(1)):
                    if column not in columns:
                        columns.append(column)
        elif kind == "update":
            set_match = re.match(r"\s*set\s+(.*?)(?=\bwhere\b|\border\s+by\b|\blimit\b|$)", tail, re.I | re.S)
            if set_match:
                for column in _split_columns(set_match.group(1)):
                    if column not in columns:
                        columns.append(column)
    return {
        "stype": stype,
        "read_tables": reads,
        "write_tables": writes,
        "write_columns": columns,
        "body": body[:MAX_EVIDENCE],
    }


# ---------------------------------------------------------------------------
# Pass 2: Java source -> method level data flow
# ---------------------------------------------------------------------------


def parse_java_source(text: str, path: str = "") -> dict:
    """Parse one Java file into {class, fields, methods}."""
    source = _strip_java(text)
    class_match = _CLASS_RE.search(source)
    fields = {}
    for match in _FIELD_RE.finditer(source):
        fields[match.group(2)] = match.group(1)
    methods = {}
    for match in _METHOD_RE.finditer(source):
        brace = source.find("{", match.end() - 1)
        if brace < 0:
            continue
        body = _block(source, brace)
        params = []
        for param in _split_top_level(match.group(2)):
            tokens = [token for token in _IDENT_RE.findall(param.replace("final", " "))]
            if tokens:
                params.append(tokens[-1])
        methods[match.group(1)] = {
            "params": params,
            "body": body,
            "line": source.count("\n", 0, match.start()) + 1,
            "signature": match.group(0)[:-1].strip(),
        }
    return {"class": class_match.group(1) if class_match else "", "fields": fields, "methods": methods, "path": path}


class MethodAnalyzer:
    """Attribute write calls inside one class to the tables their values came from."""

    def __init__(self, java: dict, mappers: dict):
        self.java = java
        self.mappers = mappers

    def _mapper(self, namespace: str):
        if not namespace:
            return None
        found = self.mappers.get(namespace)
        if found:
            return found
        return self.mappers.get(namespace.split(".")[-1])

    def _statement(self, alias: str, name: str):
        namespace = self.java["fields"].get(alias)
        if not namespace:
            return None
        return (self._mapper(namespace) or {}).get("statements", {}).get(name)

    def _tables_of(self, name: str, layers) -> set:
        result = set()
        for layer in layers:
            result |= layer.get(name) or set()
        return result

    def _write_calls(self, body: str):
        calls = []
        for match in _CALL_RE.finditer(body):
            stmt = self._statement(match.group(1), match.group(2))
            if not stmt or stmt["stype"] not in ("insert", "update", "delete"):
                continue
            calls.append({"alias": match.group(1), "name": match.group(2), "stmt": stmt, "args": _balanced(body, match.end() - 1), "pos": match.start()})
        return calls

    def analyze(self, method_name: str, param_bindings=None, depth: int = 0) -> dict:
        method = self.java["methods"].get(method_name)
        if not method:
            return {"edges": [], "unresolved": []}
        body = method["body"]
        param_bindings = param_bindings or {}
        edges, unresolved = [], []

        var_tables = {}
        for match in _DECL_RE.finditer(body):
            stmt = self._statement(match.group(2), match.group(3))
            if stmt and stmt["read_tables"]:
                # Only the FROM table: joined tables merely enrich the row.
                var_tables[match.group(1)] = {stmt["read_tables"][0]}
        loop_tables = {}
        for match in _FOR_RE.finditer(body):
            if match.group(2) in var_tables:
                loop_tables[match.group(1)] = set(var_tables[match.group(2)])
        var_columns = {}
        for match in _COLVAR_RE.finditer(body):
            assigned, base = match.group(1), match.group(2)
            if base in var_tables or base in loop_tables or base in param_bindings:
                var_columns[assigned] = (base, camel_to_snake(match.group(3)))
        layers = (loop_tables, var_tables, param_bindings)
        # An object created in this method and populated field by field: the setters
        # are the only place its values come from, so they become its sources.
        setter_sources = {}
        for match in _SETTER_RE.finditer(body):
            tables = set()
            args = _balanced(body, match.end() - 1)
            for getter in _GETTER_RE.finditer(args):
                tables |= self._tables_of(getter.group(1), layers)
            for token in _IDENT_RE.findall(args):
                if token in var_columns:
                    tables |= self._tables_of(var_columns[token][0], layers)
            if tables:
                setter_sources.setdefault(match.group(1), set()).update(tables)

        for call in self._write_calls(body):
            written = call["stmt"]["write_tables"]
            if not written:
                continue
            # payload = a whole entity or a value field flows into the row;
            # reference = only a foreign key is copied, which is a weaker claim.
            sources, column_sources = {}, []
            for item in _split_top_level(call["args"]):
                standalone = item.strip()
                if re.fullmatch(r"[A-Za-z_]\w*", standalone):
                    tables = self._tables_of(standalone, layers)
                    for table in tables:
                        sources[table] = "payload"
                    if not tables:
                        for table in setter_sources.get(standalone) or set():
                            sources.setdefault(table, "assembled")
            for token in set(_IDENT_RE.findall(call["args"])):
                if token not in var_columns:
                    continue
                base, column = var_columns[token]
                tables = self._tables_of(base, layers)
                for table in tables:
                    sources[table] = "payload"
                column_sources.append((tables, column))
            for match in _GETTER_RE.finditer(call["args"]):
                base, prop = match.group(1), match.group(2)
                tables = self._tables_of(base, layers)
                if not tables:
                    continue
                if prop == "getId" or prop.endswith("Id"):
                    for table in tables:
                        sources.setdefault(table, "reference")
                    continue
                for table in tables:
                    sources[table] = "payload"
                column_sources.append((tables, camel_to_snake(prop)))

            for target in written:
                sources.pop(target, None)
            if sources:
                for source, kind in sorted(sources.items()):
                    confidence = CONF_REFERENCE if kind == "reference" else (CONF_METHOD if depth else CONF_TRACED)
                    note = ""
                    if kind == "reference":
                        note = "foreign-key reference only"
                    elif kind == "assembled":
                        confidence = CONF_ASSEMBLED
                        note = "entity assembled from setters"
                    for target in written:
                        edges.append(self._asset_edge(source, target, confidence, method_name, call, note=note))
                        if kind == "payload" and len(call["stmt"]["write_columns"]) == 1:
                            target_column = call["stmt"]["write_columns"][0]
                            for tables, column in column_sources:
                                if source in tables and column:
                                    edges.append(self._column_edge(source, column, target, target_column, confidence, method_name, call))
            else:
                unresolved.append(
                    {
                        "class": self.java["class"],
                        "method": method_name,
                        "call": call["alias"] + "." + call["name"],
                        "write_tables": written,
                        "line": method["line"],
                    }
                )
                read_tables = set()
                for tables in var_tables.values():
                    read_tables |= tables
                for source in sorted(read_tables - set(written)):
                    for target in written:
                        edges.append(self._asset_edge(source, target, CONF_METHOD, method_name, call, note="same-method read, value not traced"))

        if depth < MAX_HELPER_DEPTH:
            for match in _HELPER_RE.finditer(body):
                helper = match.group(1)
                if helper not in self.java["methods"] or helper == method_name:
                    continue
                if helper in self.java["fields"]:
                    continue
                call_args = _split_top_level(_balanced(body, match.end() - 1))
                bindings = dict(param_bindings)
                for index, param in enumerate(self.java["methods"][helper]["params"]):
                    if index >= len(call_args):
                        break
                    tables = set()
                    for token in set(_IDENT_RE.findall(call_args[index])):
                        tables |= self._tables_of(token, layers)
                    for getter in _GETTER_RE.finditer(call_args[index]):
                        tables |= self._tables_of(getter.group(1), layers)
                    if tables:
                        bindings[param] = tables
                nested = self.analyze(helper, bindings, depth + 1)
                edges.extend(nested["edges"])
                unresolved.extend(nested["unresolved"])
        return {"edges": edges, "unresolved": unresolved}

    def _asset_edge(self, source: str, target: str, confidence: int, method_name: str, call: dict, note: str = "") -> dict:
        evidence = f"{self.java['class']}.{method_name}: {source} -> {target} via {call['alias']}.{call['name']}()"
        if note:
            evidence += f" ({note})"
        return {
            "from_type": "ASSET",
            "from_ref": f"__DB__.{source}",
            "to_type": "ASSET",
            "to_ref": f"__DB__.{target}",
            "edge_type": "DERIVES",
            "confidence": confidence,
            "evidence": evidence[:MAX_EVIDENCE],
        }

    def _column_edge(self, source_table: str, source_column: str, target_table: str, target_column: str, confidence: int, method_name: str, call: dict) -> dict:
        evidence = f"{self.java['class']}.{method_name}: {source_table}#{source_column} -> {target_table}#{target_column} via {call['alias']}.{call['name']}()"
        return {
            "from_type": "COLUMN",
            "from_ref": f"__DB__.{source_table}#{source_column}",
            "to_type": "COLUMN",
            "to_ref": f"__DB__.{target_table}#{target_column}",
            "edge_type": "DERIVES",
            "confidence": confidence,
            "evidence": evidence[:MAX_EVIDENCE],
        }


# ---------------------------------------------------------------------------
# Collection and persistence
# ---------------------------------------------------------------------------


def _walk(root: str, suffixes, limit: int):
    found = []
    for current, dirs, files in os.walk(root):
        dirs[:] = [name for name in dirs if name not in SKIP_DIRS]
        for name in files:
            if name.endswith(suffixes):
                found.append(os.path.join(current, name))
                if len(found) >= limit:
                    return found
    return found


def collect_edges(root: str, database: str = "ry-vue", limit: int = MAX_SOURCE_FILES) -> dict:
    """Parse all mapper XML and Java sources under root into lineage edges."""
    mappers = {}
    xml_files = _walk(root, (".xml",), limit)
    for path in xml_files:
        try:
            with open(path, encoding="utf-8", errors="replace") as handle:
                text = handle.read()
        except OSError:
            continue
        if "<mapper" not in text:
            continue
        parsed = parse_mapper_xml(text, path)
        if parsed["namespace"]:
            mappers[parsed["namespace"]] = parsed
            # Java field types carry the simple name only, so index both keys.
            mappers.setdefault(parsed["namespace"].split(".")[-1], parsed)

    java_files = {}
    for path in _walk(root, (".java",), limit):
        norm = path.replace("\\", "/")
        if "/src/test/" in norm:
            continue
        try:
            with open(path, encoding="utf-8", errors="replace") as handle:
                text = handle.read()
        except OSError:
            continue
        parsed = parse_java_source(text, path)
        if parsed["class"]:
            java_files[path] = parsed

    edges, unresolved, methods_seen = {}, [], 0
    for java in java_files.values():
        analyzer = MethodAnalyzer(java, mappers)
        for name in java["methods"]:
            result = analyzer.analyze(name)
            methods_seen += 1
            unresolved.extend(result["unresolved"])
            for edge in result["edges"]:
                key = (edge["from_ref"], edge["to_ref"], edge["edge_type"])
                existing = edges.get(key)
                if existing is None or edge["confidence"] > existing["confidence"]:
                    edges[key] = edge
                elif existing["confidence"] == edge["confidence"] and edge["evidence"] not in existing["evidence"]:
                    existing["evidence"] = (existing["evidence"] + " | " + edge["evidence"])[:MAX_EVIDENCE]

    resolved = []
    for edge in edges.values():
        edge["from_ref"] = edge["from_ref"].replace("__DB__", database)
        edge["to_ref"] = edge["to_ref"].replace("__DB__", database)
        resolved.append(edge)
    resolved.sort(key=lambda item: (item["from_ref"], item["to_ref"]))
    return {
        "root": root,
        "database": database,
        "mappers": len({item["namespace"] for item in mappers.values()}),
        "java_files": len(java_files),
        "methods": methods_seen,
        "edges": resolved,
        "unresolved": unresolved[:200],
        "unresolved_count": len(unresolved),
    }


def _table_of(ref: str) -> str:
    return ref.split("#", 1)[0]


def apply_edges(tenant_id: str, edges, prune: bool = True) -> dict:
    """Upsert parsed edges. Only rows with source='SQL_PARSE' are ever removed."""
    assets = {}
    for asset in DhAsset.select().where(DhAsset.tenant_id == tenant_id):
        assets[str(asset.physical_ref)] = asset.id
    created, updated, skipped, missing = 0, 0, 0, set()
    keys = set()
    for edge in edges:
        if _table_of(edge["from_ref"]) not in assets or _table_of(edge["to_ref"]) not in assets:
            missing.add(_table_of(edge["from_ref"]) if _table_of(edge["from_ref"]) not in assets else _table_of(edge["to_ref"]))
            continue
        keys.add((edge["from_ref"], edge["to_ref"], edge["edge_type"]))
        row = DhLineageEdge.get_or_none(
            (DhLineageEdge.tenant_id == tenant_id) & (DhLineageEdge.from_ref == edge["from_ref"]) & (DhLineageEdge.to_ref == edge["to_ref"]) & (DhLineageEdge.edge_type == edge["edge_type"])
        )
        if row is None:
            DhLineageEdge.create(
                id=get_uuid(),
                tenant_id=tenant_id,
                from_type=edge["from_type"],
                from_ref=edge["from_ref"],
                to_type=edge["to_type"],
                to_ref=edge["to_ref"],
                edge_type=edge["edge_type"],
                source="SQL_PARSE",
                confidence=int(edge["confidence"]),
                evidence=edge.get("evidence"),
            )
            created += 1
        elif row.source != "SQL_PARSE":
            skipped += 1
        else:
            changed = row.confidence != int(edge["confidence"]) or (row.evidence or "") != (edge.get("evidence") or "")
            if changed:
                DhLineageEdge.update(confidence=int(edge["confidence"]), evidence=edge.get("evidence")).where(DhLineageEdge.id == row.id).execute()
                updated += 1
    removed = 0
    if prune:
        for row in DhLineageEdge.select().where((DhLineageEdge.tenant_id == tenant_id) & (DhLineageEdge.source == "SQL_PARSE")):
            if (row.from_ref, row.to_ref, row.edge_type) not in keys:
                DhLineageEdge.delete().where(DhLineageEdge.id == row.id).execute()
                removed += 1
    return {
        "created": created,
        "updated": updated,
        "skipped_manual": skipped,
        "removed": removed,
        "kept": len(keys),
        "missing_assets": sorted(missing)[:20],
    }


class SourceLineageParser:
    """Entry point used by the HTTP API and the CLI."""

    @staticmethod
    @DB.connection_context()
    def run(tenant_id: str, root: str, database: str = "ry-vue", apply: bool = True) -> dict:
        result = collect_edges(root, database=database)
        edges = result["edges"]
        if apply:
            result["applied"] = apply_edges(tenant_id, edges)
            logging.info("SQL_PARSE lineage: %s edges, applied=%s", len(edges), result["applied"])
            del result["edges"]
        return result
