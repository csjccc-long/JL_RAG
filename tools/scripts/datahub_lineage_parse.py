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
"""Extract SQL_PARSE lineage from ERP sources and write it to dh_lineage_edge.

Run inside the RAGFlow container (it needs the api package and the platform DB):

    docker exec ragflowv26-ragflow-cpu-1 python /ragflow/tools/scripts/datahub_lineage_parse.py \
        --tenant-id <tenant> --root /data/erp-src --database ry-vue

Without --apply it only prints what it found (dry run), which is the safe way to
inspect a new repository before touching the catalogue.
"""

import argparse
import json
import os

from api.db.services.datahub_lineage_parse import SourceLineageParser, collect_edges

DEFAULT_SOURCE_ROOT = "/data/erp-src"


def main():
    parser = argparse.ArgumentParser(description="SQL_PARSE lineage for the agent data hub")
    parser.add_argument("--tenant-id", required=True)
    parser.add_argument("--root", default=os.environ.get("DH_SOURCE_ROOT", DEFAULT_SOURCE_ROOT))
    parser.add_argument("--database", default="ry-vue", help="physical database name the Java sources write to")
    parser.add_argument("--apply", action="store_true", help="persist edges (default: dry run)")
    parser.add_argument("--no-prune", action="store_true", help="keep stale SQL_PARSE edges")
    parser.add_argument("--limit", type=int, default=5000)
    args = parser.parse_args()

    if not os.path.isdir(args.root):
        raise SystemExit(f"source root not found: {args.root}")

    if args.apply:
        report = SourceLineageParser.run(args.tenant_id, args.root, database=args.database, apply=True)
    else:
        report = collect_edges(args.root, database=args.database, limit=args.limit)
        report["edges_count"] = len(report["edges"])
        report["edges"] = report["edges"][:50]
    print(json.dumps(report, ensure_ascii=False, indent=2, default=str))


if __name__ == "__main__":
    main()
