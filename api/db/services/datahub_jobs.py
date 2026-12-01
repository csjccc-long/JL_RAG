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
"""Scheduled maintenance jobs for the agent data hub.

RAGFlow has no cron of its own, and adding a second scheduler inside the container
would die with the container. The jobs therefore live here as plain functions and
are triggered from outside — a Windows scheduled task calling `docker exec`, or
`POST /api/v1/datahub/jobs/run` for a manual replay. Every execution writes one
dh_job_run row, so "quality runs hourly" is checkable instead of aspirational.

Job ids:
    quality    all ACTIVE quality rules (cheap, hourly)
    freshness  only FRESHNESS rules (daily; they read the newest business timestamp)
    lineage    metric edges + usage edges + SQL_PARSE edges from the ERP sources
    spaces     mirror the ERP department tree into dh_space_map (space:dept-<id>)
    profile    dh_asset_stat snapshot for assets that were never or long profiled
    eval       replay the 30+ evaluation cases against the live tools
    all        quality + lineage + a bounded profile batch (what the nightly task runs)
"""

import logging
import os
import time
from datetime import datetime, timedelta

from api.db.db_models import DB, DhAsset, DhAssetStat, DhJobRun, DhQualityRule
from api.db.services.datahub_governance import DhGovernanceService, DhLineageService
from common.misc_utils import get_uuid

JOBS = ("quality", "freshness", "lineage", "profile", "spaces", "eval", "all")
DEFAULT_SOURCE_ROOT = "/data/erp-src"
DEFAULT_PROFILE_LIMIT = 25
PROFILE_TIME_BUDGET_SECS = 240
SQL_PARSE_DATABASE = "ry-vue"
STALE_RUNNING_MINUTES = 120


def now():
    return datetime.now()


def job_run_row(row: DhJobRun) -> dict:
    return {
        "id": row.id,
        "job": row.job,
        "status": row.status,
        "started_at": row.started_at.isoformat(sep=" ") if row.started_at else None,
        "finished_at": row.finished_at.isoformat(sep=" ") if row.finished_at else None,
        "detail": row.detail_json or {},
        "error_message": row.error_message,
    }


class DhJobService:
    """Runs one named job and records the result. Never raises for a failed job."""

    @staticmethod
    @DB.connection_context()
    def run(tenant_id: str, job: str, user_id: str | None = None, limit: int | None = None) -> dict:
        job = str(job or "").strip().lower()
        if job not in JOBS:
            raise ValueError(f"job must be one of {', '.join(JOBS)}")
        DhJobService.recover_stale(tenant_id)
        started = now()
        run_id = get_uuid()
        DhJobRun.create(id=run_id, tenant_id=tenant_id, job=job, status="RUNNING", started_at=started, detail_json={}, created_by=user_id)
        detail = {}
        status = "OK"
        error_message = None
        try:
            detail = DhJobService.execute(tenant_id, job, limit=limit)
        except Exception as ex:
            logging.exception("Data hub job %s failed", job)
            status = "FAILED"
            error_message = str(ex)[:2000]
            detail = {"error": error_message}
        finished = now()
        DhJobRun.update(status=status, detail_json=detail, error_message=error_message, finished_at=finished).where(DhJobRun.id == run_id).execute()
        return {
            "run_id": run_id,
            "job": job,
            "status": status,
            "started_at": started.isoformat(sep=" "),
            "finished_at": finished.isoformat(sep=" "),
            "duration_ms": int((finished - started).total_seconds() * 1000),
            "detail": detail,
            "error_message": error_message,
        }

    @staticmethod
    @DB.connection_context()
    def recover_stale(tenant_id: str, older_than_minutes: int = STALE_RUNNING_MINUTES) -> dict:
        """Mark runs left RUNNING by a crash/restart as FAILED.

        A job row only moves to OK/FAILED when its process returns. A container restart
        in the middle leaves the row RUNNING forever, which looks like a job that is
        still running and hides the real failure.
        """
        cutoff = now() - timedelta(minutes=max(1, int(older_than_minutes or STALE_RUNNING_MINUTES)))
        updated = (
            DhJobRun.update(status="FAILED", error_message="interrupted: no finish recorded before %s" % cutoff.isoformat(sep=" "), finished_at=now())
            .where((DhJobRun.tenant_id == tenant_id) & (DhJobRun.status == "RUNNING") & (DhJobRun.started_at < cutoff))
            .execute()
        )
        return {"recovered": int(updated or 0)}

    @staticmethod
    def execute(tenant_id: str, job: str, limit: int | None = None) -> dict:
        if job == "quality":
            return {"quality": DhJobService.run_quality(tenant_id)}
        if job == "freshness":
            return {"freshness": DhJobService.run_freshness(tenant_id)}
        if job == "lineage":
            return {"lineage": DhJobService.run_lineage(tenant_id)}
        if job == "profile":
            return {"profile": DhJobService.run_profile(tenant_id, limit=limit)}
        if job == "spaces":
            return {"spaces": DhJobService.run_spaces(tenant_id)}
        if job == "eval":
            return {"eval": DhGovernanceService.run_suite(tenant_id)}
        # "all": the nightly batch. Evaluation is excluded on purpose: it replays
        # every case through the live tools and would blow the time budget.
        detail = {
            "quality": DhJobService.run_quality(tenant_id),
            "lineage": DhJobService.run_lineage(tenant_id),
            "profile": DhJobService.run_profile(tenant_id, limit=min(int(limit or DEFAULT_PROFILE_LIMIT), 10)),
        }
        return detail

    # ------------------------------------------------------------------
    # Individual jobs
    # ------------------------------------------------------------------

    @staticmethod
    def run_quality(tenant_id: str) -> dict:
        result = DhGovernanceService.run_rules(tenant_id)
        return {
            "run_id": result["run_id"],
            "total": result["total"],
            "passed": result["passed"],
            "failed": result["failed"],
            "errored": result["errored"],
        }

    @staticmethod
    def run_freshness(tenant_id: str) -> dict:
        rule_ids = [rule.id for rule in DhQualityRule.select().where((DhQualityRule.tenant_id == tenant_id) & (DhQualityRule.status == "ACTIVE") & (DhQualityRule.rule_type == "FRESHNESS"))]
        if not rule_ids:
            return {"skipped": "no ACTIVE FRESHNESS rule", "total": 0}
        result = DhGovernanceService.run_rules(tenant_id, rule_ids=rule_ids)
        return {
            "run_id": result["run_id"],
            "total": result["total"],
            "passed": result["passed"],
            "failed": result["failed"],
            "errored": result["errored"],
            "results": result["results"],
        }

    @staticmethod
    def run_spaces(tenant_id: str) -> dict:
        from api.db.services.datahub_service import DhSpaceMapService

        return DhSpaceMapService.sync_from_dept(tenant_id)

    @staticmethod
    def run_lineage(tenant_id: str) -> dict:
        detail = {
            "metric_edges": DhLineageService.rebuild_metric_edges(tenant_id),
            "usage_edges": DhLineageService.record_usage_edges(tenant_id, days=30),
        }
        root = os.environ.get("DH_SOURCE_ROOT") or DEFAULT_SOURCE_ROOT
        if os.path.isdir(root):
            # Imported lazily: the parser reads the whole ERP tree and is the one
            # part of this module that can be absent (no source copied into the box).
            from api.db.services.datahub_lineage_parse import SourceLineageParser

            parsed = SourceLineageParser.run(tenant_id, root, database=SQL_PARSE_DATABASE, apply=True)
            applied = parsed.get("applied") or {}
            detail["sql_parse"] = {
                "root": root,
                "java_files": parsed.get("java_files"),
                "methods": parsed.get("methods"),
                "kept": applied.get("kept"),
                "created": applied.get("created"),
                "updated": applied.get("updated"),
                "removed": applied.get("removed"),
            }
        else:
            detail["sql_parse"] = {"skipped": f"source root not found: {root}"}
        return detail

    @staticmethod
    def run_profile(tenant_id: str, limit: int | None = None) -> dict:
        """Profile the least recently sampled table assets, within a time budget.

        Profiling one asset costs one COUNT plus one NULL-count per column, so a
        full sweep of 100+ assets is a batch job, not an hourly one. Ordering by
        "never profiled first, then oldest" makes repeated runs cover the estate.
        """
        budget = int(limit or DEFAULT_PROFILE_LIMIT)
        stats = {row.asset_id: row for row in DhAssetStat.select().where(DhAssetStat.tenant_id == tenant_id)}
        candidates = []
        for asset in DhAsset.select().where((DhAsset.tenant_id == tenant_id) & (DhAsset.source_type == "MYSQL") & (DhAsset.status == "ACTIVE")):
            if not asset.connection_id:
                continue
            stat = stats.get(asset.id)
            # Never profiled sorts first: the sweep then rotates through the estate.
            sampled_at = (stat.sampled_at if stat else None) or datetime(1970, 1, 1)
            candidates.append((sampled_at, asset.id, asset.physical_ref))
        candidates.sort(key=lambda item: item[0])

        started = time.time()
        profiled, failed = [], []
        for _sampled_at, asset_id, physical_ref in candidates[:budget]:
            if time.time() - started > PROFILE_TIME_BUDGET_SECS:
                break
            try:
                outcome = DhGovernanceService.profile_asset(tenant_id, asset_id)
                profiled.append({"asset": physical_ref, "row_count": outcome["row_count"], "status": outcome["status"]})
            except Exception as ex:
                logging.warning("Data hub: profile %s failed: %s", physical_ref, ex)
                failed.append({"asset": physical_ref, "error": str(ex)[:300]})
        return {
            "profiled": len(profiled),
            "failed": len(failed),
            "candidates": len(candidates),
            "budget": budget,
            "elapsed_ms": int((time.time() - started) * 1000),
            "items": profiled[:50],
            "errors": failed[:10],
        }

    @staticmethod
    @DB.connection_context()
    def list_runs(tenant_id: str, job: str | None = None, limit: int = 30) -> list[dict]:
        query = DhJobRun.select().where(DhJobRun.tenant_id == tenant_id)
        if job:
            query = query.where(DhJobRun.job == str(job).strip().lower())
        return [job_run_row(row) for row in query.order_by(DhJobRun.started_at.desc()).limit(max(1, min(int(limit or 30), 200)))]
