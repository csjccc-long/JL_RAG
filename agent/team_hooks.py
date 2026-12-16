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
"""Pluggable lifecycle Hook pipeline for AgentTeam (PreDelegate / PostWorker / OnStop).

Inspired by ECC's deterministic lifecycle hooks:
- PreDelegateHook: runs before a worker is invoked (security check, permission check,
  deduplication cache lookup, unused-worker reassignment, instinct injection).
- PostWorkerHook: runs after a worker returns (secret/PII redaction, output normalization,
  caching, telemetry).
- OnStopHook: runs before AgentTeam finalizes its output (coverage audit, gap warnings).
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass, field
from typing import Any, Mapping, Sequence

from agent.security_shield import AgentShield

_logger = logging.getLogger(__name__)


@dataclass
class DelegationContext:
    """Mutable context passed through PreDelegate and PostWorker hooks."""

    worker_id: str
    task: str
    context: str
    expected_output: str
    process: str = ""
    round_index: int = 1
    task_index: int = 0
    metadata: dict[str, Any] = field(default_factory=dict)
    # Control flags populated by hooks
    blocked: bool = False
    block_reason: str = ""
    cached_result: str | None = None
    reassigned_from: str = ""
    worker_result: str = ""
    warnings: list[str] = field(default_factory=list)


@dataclass
class StopContext:
    """Context passed to OnStop hooks before AgentTeam completes."""

    process: str
    registered_workers: tuple[str, ...]
    delegated_workers: set[str]
    delegations: list[dict[str, Any]]
    final_content: str = ""
    structured: dict[str, Any] = field(default_factory=dict)
    missing_workers: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


class BaseTeamHook:
    """Base class for AgentTeam lifecycle hooks."""

    name: str = "base_hook"

    def pre_delegate(self, ctx: DelegationContext, registry: Any = None, state: dict[str, Any] | None = None) -> None:
        pass

    def post_worker(self, ctx: DelegationContext, state: dict[str, Any] | None = None) -> None:
        pass

    def on_stop(self, ctx: StopContext, state: dict[str, Any] | None = None) -> None:
        pass


class SecurityGuardHook(BaseTeamHook):
    """AgentShield-backed hook: blocks prompt injections pre-delegate and redacts secrets/PII post-worker."""

    name = "security_guard"

    def __init__(self, shield: AgentShield | None = None, *, redact_pii: bool = False, block_injections: bool = False):
        self.shield = shield or AgentShield(redact_pii=redact_pii, block_injections=block_injections)

    def pre_delegate(self, ctx: DelegationContext, registry: Any = None, state: dict[str, Any] | None = None) -> None:
        report = self.shield.scan_text(
            f"{ctx.task}\n{ctx.context}",
            location=f"delegate:{ctx.worker_id}",
            check_injection=True,
            check_secrets=True,
        )
        if report.findings:
            ctx.metadata["security_pre_findings"] = [f.as_dict() for f in report.findings]
            if not report.safe:
                ctx.blocked = True
                ctx.block_reason = f"SecurityGuardHook blocked delegation: {report.findings[0].code}"
                return
            # Redact any leaked secrets from context before sending to worker
            if report.redacted_text and any(f.code.startswith("SECRET_") for f in report.findings):
                ctx.context = self.shield.scan_text(ctx.context, check_injection=False, check_secrets=True).redacted_text
                ctx.warnings.append("Redacted secret in delegation context.")

    def post_worker(self, ctx: DelegationContext, state: dict[str, Any] | None = None) -> None:
        if not ctx.worker_result:
            return
        report = self.shield.scan_text(
            ctx.worker_result,
            location=f"worker_output:{ctx.worker_id}",
            check_injection=False,
            check_secrets=True,
        )
        if report.findings:
            ctx.metadata["security_post_findings"] = [f.as_dict() for f in report.findings]
            ctx.worker_result = report.redacted_text
            ctx.warnings.append(f"Sanitized {len(report.findings)} sensitive pattern(s) in worker output.")


class DeduplicationCacheHook(BaseTeamHook):
    """Avoids duplicate worker invocations for identical (worker_id, task, context) within one team run."""

    name = "deduplication_cache"

    @staticmethod
    def _cache_key(ctx: DelegationContext) -> str:
        raw = f"{ctx.worker_id}\x00{ctx.task.strip()}\x00{ctx.context.strip()}\x00{ctx.expected_output.strip()}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def pre_delegate(self, ctx: DelegationContext, registry: Any = None, state: dict[str, Any] | None = None) -> None:
        if state is None:
            return
        cache = state.setdefault("dedup_cache", {})
        key = self._cache_key(ctx)
        if key in cache:
            ctx.cached_result = cache[key]
            ctx.metadata["cache_hit"] = True

    def post_worker(self, ctx: DelegationContext, state: dict[str, Any] | None = None) -> None:
        if state is None or not ctx.worker_result or ctx.metadata.get("cache_hit"):
            return
        cache = state.setdefault("dedup_cache", {})
        cache[self._cache_key(ctx)] = ctx.worker_result


class PreferUnusedWorkerHook(BaseTeamHook):
    """Reassigns repeated delegations to idle workers (extracted from DelegateTask for unified control)."""

    name = "prefer_unused_worker"

    def __init__(self, enabled: bool = True):
        self.enabled = enabled

    def pre_delegate(self, ctx: DelegationContext, registry: Any = None, state: dict[str, Any] | None = None) -> None:
        if not self.enabled or registry is None or state is None:
            return
        claimed: set[str] = state.setdefault("claimed_workers", set())
        if ctx.worker_id not in claimed:
            claimed.add(ctx.worker_id)
            return
        for candidate in getattr(registry, "workers", ()):
            if candidate.id not in claimed:
                ctx.reassigned_from = ctx.worker_id
                ctx.worker_id = candidate.id
                ctx.metadata["reassigned_from"] = ctx.reassigned_from
                claimed.add(candidate.id)
                return
        claimed.add(ctx.worker_id)


class CoverageStopHook(BaseTeamHook):
    """Checks whether all registered workers participated and records coverage warnings."""

    name = "coverage_stop"

    def on_stop(self, ctx: StopContext, state: dict[str, Any] | None = None) -> None:
        missing = [wid for wid in ctx.registered_workers if wid not in ctx.delegated_workers]
        ctx.missing_workers = missing
        if missing:
            warning = (
                f"Dispatched {len(ctx.delegated_workers)} of {len(ctx.registered_workers)} workers; "
                f"not delegated: {', '.join(missing)}."
            )
            ctx.warnings.append(warning)
            ctx.structured["status"] = "partial"
            ctx.structured["warning"] = warning


class TeamHookManager:
    """Runs registered lifecycle hooks in order with isolated per-run state."""

    def __init__(self, hooks: Sequence[BaseTeamHook] | None = None):
        self._hooks: list[BaseTeamHook] = list(hooks or ())
        self._state: dict[str, Any] = {}

    @classmethod
    def default(cls, *, prefer_unused_workers: bool = True, redact_pii: bool = False, enable_cache: bool = True) -> "TeamHookManager":
        hooks: list[BaseTeamHook] = [
            SecurityGuardHook(redact_pii=redact_pii, block_injections=False),
        ]
        if prefer_unused_workers:
            hooks.append(PreferUnusedWorkerHook(enabled=True))
        if enable_cache:
            hooks.append(DeduplicationCacheHook())
        hooks.append(CoverageStopHook())
        return cls(hooks)

    def register(self, hook: BaseTeamHook) -> None:
        self._hooks.append(hook)

    def reset(self) -> None:
        self._state.clear()

    def run_pre_delegate(self, ctx: DelegationContext, registry: Any = None) -> DelegationContext:
        for hook in self._hooks:
            try:
                hook.pre_delegate(ctx, registry=registry, state=self._state)
            except Exception as exc:
                _logger.warning("[TeamHookManager] pre_delegate hook %s failed: %s", hook.name, exc)
            if ctx.blocked or ctx.cached_result is not None:
                break
        return ctx

    def run_post_worker(self, ctx: DelegationContext) -> DelegationContext:
        for hook in self._hooks:
            try:
                hook.post_worker(ctx, state=self._state)
            except Exception as exc:
                _logger.warning("[TeamHookManager] post_worker hook %s failed: %s", hook.name, exc)
        return ctx

    def run_on_stop(self, ctx: StopContext) -> StopContext:
        for hook in self._hooks:
            try:
                hook.on_stop(ctx, state=self._state)
            except Exception as exc:
                _logger.warning("[TeamHookManager] on_stop hook %s failed: %s", hook.name, exc)
        return ctx
