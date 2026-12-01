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
"""In-container scheduler for the agent data hub maintenance jobs.

The jobs themselves live in api/db/services/datahub_jobs.py; this file is only a
clock. It runs inside the RAGFlow container (started from entrypoint.sh) so the
schedule no longer depends on a logged-in Windows desktop.

Durability: every due check reads the newest dh_job_run row for that job, so a
restart of the container does not re-run a job that already ran in its window,
and a missed window is caught up on the next tick.

Environment:
    DH_TENANT_ID   tenant whose assets/metrics are maintained (required)
    DH_TICK_SECS   seconds between clock ticks (default 60)
"""

import argparse
import logging
import os
import sys
import time
from datetime import datetime, timedelta

sys.path.insert(0, "/ragflow")

from api.db.db_models import DhJobRun  # noqa: E402
from api.db.services.datahub_jobs import DhJobService  # noqa: E402

LOGGER = logging.getLogger("datahub_scheduler")

# job -> (interval, daily_at). interval wins when set; daily_at is "HH:MM".
SCHEDULE = {
    "quality": {"interval": timedelta(hours=1)},
    "freshness": {"daily_at": (3, 10)},
    "lineage": {"daily_at": (3, 30)},
    "profile": {"daily_at": (4, 0)},
    "spaces": {"daily_at": (4, 20)},
    "eval": {"daily_at": (2, 30)},
}
DEFAULT_TICK_SECS = 60


def last_run_at(tenant_id: str, job: str):
    row = DhJobRun.select().where((DhJobRun.tenant_id == tenant_id) & (DhJobRun.job == job)).order_by(DhJobRun.started_at.desc()).first()
    return row.started_at if row else None


def due(tenant_id: str, job: str, now: datetime) -> bool:
    spec = SCHEDULE[job]
    last = last_run_at(tenant_id, job)
    if "interval" in spec:
        return last is None or now - last >= spec["interval"]
    hour, minute = spec["daily_at"]
    target = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if now < target:
        return False
    return last is None or last < target


def tick(tenant_id: str) -> list[str]:
    ran = []
    now = datetime.now()
    for job in SCHEDULE:
        try:
            if not due(tenant_id, job, now):
                continue
            LOGGER.info("running job %s", job)
            result = DhJobService.run(tenant_id, job)
            ran.append(job)
            LOGGER.info("job %s %s in %sms", job, result["status"], result.get("duration_ms"))
        except Exception:
            # One broken job must not stop the clock.
            LOGGER.exception("job %s crashed", job)
    return ran


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tenant-id", default=os.environ.get("DH_TENANT_ID"))
    parser.add_argument("--tick-secs", type=int, default=int(os.environ.get("DH_TICK_SECS") or DEFAULT_TICK_SECS))
    args = parser.parse_args()
    if not args.tenant_id:
        parser.error("--tenant-id or DH_TENANT_ID is required")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    LOGGER.info("data hub scheduler started tenant=%s tick=%ss", args.tenant_id, args.tick_secs)
    while True:
        try:
            tick(args.tenant_id)
        except Exception:
            LOGGER.exception("tick failed")
        time.sleep(max(10, args.tick_secs))


if __name__ == "__main__":
    main()
