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
"""Run one data hub maintenance job (the same entry point the scheduler calls).

Inside the container:

    docker exec ragflowv26-ragflow-cpu-1 python /ragflow/tools/scripts/datahub_jobs.py --tenant-id <tenant> --job quality

Jobs:
    quality     every quality rule once
    freshness   only FRESHNESS rules (cheap, safe to run daily)
    lineage     rebuild metric/usage edges, and parse SQL from an ERP source tree when present
    profile     refresh dh_asset_stat for the stalest assets (bounded by a time budget)
    eval        run the evaluation case suite
    all         quality + lineage + profile (what the hourly cron runs)
"""

import argparse
import json

from api.db.services.datahub_jobs import JOBS, DhJobService


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tenant-id")
    parser.add_argument("--job", choices=JOBS, default="all")
    parser.add_argument("--limit", type=int, default=None, help="cap the amount of work (profile batch size)")
    parser.add_argument("--list", action="store_true", help="print recent job runs instead of running one")
    parser.add_argument("--runs", type=int, default=10)
    args = parser.parse_args()

    if args.list:
        if not args.tenant_id:
            parser.error("--tenant-id is required with --list")
        print(json.dumps(DhJobService.list_runs(args.tenant_id, limit=args.runs), ensure_ascii=False, indent=2, default=str))
        return

    if not args.tenant_id:
        parser.error("--tenant-id is required")

    result = DhJobService.run(args.tenant_id, args.job, limit=args.limit)
    print(json.dumps(result, ensure_ascii=False, indent=2, default=str))


if __name__ == "__main__":
    main()
