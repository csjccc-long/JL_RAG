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
"""Verification Loop, Structured Handoff, Strategic Compaction, and Model Routing for AgentTeam.

Implements four ECC-inspired multi-agent reliability mechanisms:
1. WorkerHandoff: compact structured handoff card ({conclusion, key_evidence_ids, confidence, unresolved_gaps}).
2. StrategicCompactor: phase-boundary compaction between debate/consensus rounds (agreed vs. open disagreements).
3. WorkerVerifier: L1 deterministic verification gate (+ optional L2 critic callback) with actionable retry feedback.
4. ModelRouter: role-based model tiering and automatic escalation when lightweight workers fail verification.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Mapping, Sequence

from agent.collaboration import _json_object
from agent.security_shield import AgentShield
from agent.team_blackboard import EvidenceBlackboard

HANDOFF_OUTPUT_INSTRUCTION = (
    'When structured handoff is requested, return a JSON object with: '
    '"conclusion" (concise finding), "key_evidence_ids" (list of [E#] strings if any), '
    '"confidence" (0.0 to 1.0), and "unresolved_gaps" (list of remaining unknowns).'
)


@dataclass
class WorkerHandoff:
    conclusion: str
    key_evidence_ids: list[str] = field(default_factory=list)
    confidence: float = 0.7
    unresolved_gaps: list[str] = field(default_factory=list)
    raw_content: str = ""
    structured: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {
            "conclusion": self.conclusion,
            "key_evidence_ids": list(self.key_evidence_ids),
            "confidence": self.confidence,
            "unresolved_gaps": list(self.unresolved_gaps),
            "structured": self.structured,
        }

    def format_card(self, worker_id: str = "") -> str:
        prefix = f"[{worker_id}] " if worker_id else ""
        lines = [f"{prefix}Conclusion: {self.conclusion}"]
        if self.key_evidence_ids:
            lines.append("Evidence: " + ", ".join(f"[{eid}]" for eid in self.key_evidence_ids))
        lines.append(f"Confidence: {self.confidence:.2f}")
        if self.unresolved_gaps:
            lines.append("Open gaps: " + "; ".join(self.unresolved_gaps))
        return "\n".join(lines)


def parse_handoff(text: str, *, max_fallback_chars: int = 500) -> WorkerHandoff:
    """Parse a structured WorkerHandoff JSON payload or distill plain text into a compact card."""
    raw = str(text or "").strip()
    payload = _json_object(raw)
    if payload is not None and isinstance(payload.get("conclusion"), str) and payload["conclusion"].strip():
        raw_eids = payload.get("key_evidence_ids") or []
        if isinstance(raw_eids, str):
            raw_eids = [raw_eids]
        eids = [str(e).strip().strip("[]").upper() for e in raw_eids if str(e).strip()]

        raw_conf = payload.get("confidence", 0.7)
        try:
            conf = float(raw_conf)
            if not math.isfinite(conf):
                conf = 0.7
            conf = max(0.0, min(1.0, conf))
        except (TypeError, ValueError):
            conf = 0.7

        raw_gaps = payload.get("unresolved_gaps") or []
        if isinstance(raw_gaps, str):
            raw_gaps = [raw_gaps]
        gaps = [str(g).strip() for g in raw_gaps if str(g).strip()]

        return WorkerHandoff(
            conclusion=payload["conclusion"].strip(),
            key_evidence_ids=eids,
            confidence=conf,
            unresolved_gaps=gaps,
            raw_content=raw,
            structured=True,
        )

    # Graceful fallback for plain-text worker output
    cited = EvidenceBlackboard.extract_cited_ids(raw)
    summary = raw if len(raw) <= max_fallback_chars else raw[:max_fallback_chars].rstrip() + "..."
    return WorkerHandoff(
        conclusion=summary,
        key_evidence_ids=cited,
        confidence=0.7,
        unresolved_gaps=[],
        raw_content=raw,
        structured=False,
    )


class StrategicCompactor:
    """Phase-boundary compactor for multi-round debate/consensus collaboration.

    Instead of concatenating full raw transcripts from every previous round, extracts:
    - agreed_points: shared positions across workers
    - open_disagreements: concise per-worker positions where workers still diverge
    - open_gaps: unresolved questions reported by workers
    """

    @staticmethod
    def compact_round(
        responses: Sequence[Mapping[str, Any]],
        *,
        round_index: int = 1,
        exclude_task_index: int | None = None,
        max_card_chars: int = 360,
    ) -> str:
        cards: list[tuple[str, WorkerHandoff]] = []
        for resp in responses:
            if exclude_task_index is not None and resp.get("task_index") == exclude_task_index:
                continue
            if resp.get("status") != "ok":
                continue
            content = str(resp.get("content") or "").strip()
            if not content:
                continue
            wid = str(resp.get("worker_id") or "unknown")
            cards.append((wid, parse_handoff(content, max_fallback_chars=max_card_chars)))

        if not cards:
            return ""

        # Detect simple consensus / shared conclusions vs disagreements
        conclusions_by_norm: dict[str, list[str]] = {}
        all_gaps: list[str] = []
        for wid, handoff in cards:
            norm = handoff.conclusion.strip().lower()
            conclusions_by_norm.setdefault(norm, []).append(wid)
            for gap in handoff.unresolved_gaps:
                if gap not in all_gaps:
                    all_gaps.append(gap)

        lines = [f"ROUND {round_index} COMPACTED HANDOFF:"]
        agreed = [norm for norm, wids in conclusions_by_norm.items() if len(wids) > 1]
        if agreed:
            lines.append("Agreed points:")
            for norm in agreed:
                wids = ", ".join(conclusions_by_norm[norm])
                lines.append(f"- ({wids}): {norm[:200]}")

        lines.append("Participant positions (focus next round on resolving disagreements):")
        for wid, handoff in cards:
            lines.append(handoff.format_card(worker_id=wid))

        if all_gaps:
            lines.append("Unresolved gaps to investigate:")
            for gap in all_gaps[:6]:
                lines.append(f"- {gap}")

        return "\n".join(lines)


@dataclass
class VerificationVerdict:
    ok: bool
    level: str = "L1"  # "L1" | "L2"
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def retry_feedback(self) -> str:
        if self.ok:
            return ""
        bullet = "\n".join(f"- {err}" for err in self.errors)
        return (
            "Your previous output failed verification. Fix the following issues and return a corrected answer:\n"
            f"{bullet}"
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "level": self.level,
            "errors": list(self.errors),
            "warnings": list(self.warnings),
        }


CriticCallback = Callable[[str, str, str], Awaitable[tuple[bool, str]]]


class WorkerVerifier:
    """L1 deterministic + optional L2 semantic verification gate for worker outputs."""

    def __init__(
        self,
        *,
        require_json: bool = False,
        required_fields: Sequence[str] = (),
        verify_citations: bool = True,
        enable_code_audit: bool = True,
        min_chars: int = 1,
        max_chars: int = 0,
        shield: AgentShield | None = None,
        l2_critic: CriticCallback | None = None,
    ):
        self.require_json = require_json
        self.required_fields = tuple(required_fields)
        self.verify_citations = verify_citations
        self.enable_code_audit = enable_code_audit
        self.min_chars = max(1, int(min_chars))
        self.max_chars = max(0, int(max_chars))
        self.shield = shield or AgentShield(redact_pii=False, block_injections=False)
        self.l2_critic = l2_critic

    @staticmethod
    def _is_code_review_task(task: str) -> bool:
        low = str(task or "").lower()
        return any(
            kw in low
            for kw in ("code review", "security audit", "审查", "评审", "安全审计", "漏洞排查", "代码审计")
        )

    def check_l1(
        self,
        output: str,
        *,
        task: str = "",
        blackboard: EvidenceBlackboard | None = None,
        require_json: bool | None = None,
        required_fields: Sequence[str] | None = None,
        required_sections: Sequence[str] = (),
        enable_code_audit: bool | None = None,
    ) -> VerificationVerdict:
        text = str(output or "").strip()
        errors: list[str] = []
        warnings: list[str] = []

        if len(text) < self.min_chars:
            errors.append(f"Output is too short (got {len(text)} chars, minimum {self.min_chars}).")
            return VerificationVerdict(ok=False, level="L1", errors=errors)

        if self.max_chars > 0 and len(text) > self.max_chars:
            warnings.append(f"Output exceeds soft length cap ({len(text)} > {self.max_chars} chars).")

        need_json = self.require_json if require_json is None else require_json
        req_fields = self.required_fields if required_fields is None else tuple(required_fields)
        if need_json or req_fields:
            payload = _json_object(text)
            if payload is None:
                errors.append("Expected a valid JSON object, but none was found in output.")
            else:
                for field_name in req_fields:
                    val = payload.get(field_name)
                    if val is None or (isinstance(val, str) and not val.strip()):
                        errors.append(f"Required JSON field {field_name!r} is missing or empty.")

        if required_sections:
            lowered = text.lower()
            missing_sections = [sec for sec in required_sections if sec and sec.lower() not in lowered]
            if missing_sections:
                errors.append(
                    f"Output missed required playbook section(s): {', '.join(missing_sections)}. "
                    "Follow the assigned Skill playbook and include every required section."
                )

        if self.verify_citations and blackboard is not None and len(blackboard) > 0:
            cited_ids = EvidenceBlackboard.extract_cited_ids(text)
            invalid_ids = [eid for eid in cited_ids if not blackboard.has(eid)]
            if invalid_ids:
                errors.append(
                    f"Output cites non-existent evidence ID(s): {', '.join(invalid_ids)}. "
                    f"Valid IDs on blackboard: {', '.join(blackboard.ids)}."
                )

        sec_report = self.shield.scan_text(text, location="verifier", check_injection=False, check_secrets=True)
        if any(f.severity == "critical" for f in sec_report.findings):
            errors.append("Output contains an unredacted critical secret or private key.")

        do_code_audit = self.enable_code_audit if enable_code_audit is None else enable_code_audit
        if do_code_audit and "```" in text and hasattr(self.shield, "scan_code"):
            code_report = self.shield.scan_code(text, location="verifier:code", check_syntax=True)
            is_review = self._is_code_review_task(task)
            for finding in code_report.findings:
                if finding.code == "CODE_PYTHON_SYNTAX_ERROR":
                    errors.append(f"[{finding.code}] {finding.message} ({finding.location})")
                elif finding.code.startswith("SECRET_"):
                    errors.append(f"[{finding.code}] Hardcoded credential found in code block ({finding.location}).")
                elif finding.severity == "critical" or finding.code in ("CODE_SQL_INJECTION", "CODE_TLS_VERIFY_DISABLED"):
                    if is_review:
                        warnings.append(f"[{finding.code}] {finding.message} ({finding.location})")
                    else:
                        errors.append(f"[{finding.code}] {finding.message} ({finding.location})")
                else:
                    warnings.append(f"[{finding.code}] {finding.message} ({finding.location})")

        return VerificationVerdict(ok=not errors, level="L1", errors=errors, warnings=warnings)

    async def verify(
        self,
        output: str,
        *,
        task: str = "",
        blackboard: EvidenceBlackboard | None = None,
        require_json: bool | None = None,
        required_fields: Sequence[str] | None = None,
        required_sections: Sequence[str] = (),
    ) -> VerificationVerdict:
        l1 = self.check_l1(
            output,
            task=task,
            blackboard=blackboard,
            require_json=require_json,
            required_fields=required_fields,
            required_sections=required_sections,
        )
        if not l1.ok or self.l2_critic is None:
            return l1

        evidence_summary = blackboard.format_index() if blackboard is not None else ""
        passed, reason = await self.l2_critic(task, output, evidence_summary)
        if passed:
            return VerificationVerdict(ok=True, level="L2", warnings=l1.warnings)
        return VerificationVerdict(
            ok=False,
            level="L2",
            errors=[reason or "L2 semantic verification failed."],
            warnings=l1.warnings,
        )


@dataclass
class ModelRouter:
    """Role-based model tiering and automatic escalation on failure.

    Example config:
        role_models = {
            "planner": "deepseek-r1",
            "judge": "deepseek-r1",
            "synthesizer": "qwen-max",
            "worker": "qwen2.5:3b",
        }
        escalation_llm_id = "qwen-max"
    """

    role_models: dict[str, str] = field(default_factory=dict)
    escalation_llm_id: str = ""

    def resolve_for_role(self, role: str, fallback_llm_id: str = "") -> str:
        key = str(role or "").strip().lower()
        chosen = str(self.role_models.get(key) or "").strip()
        if chosen:
            return chosen
        return str(fallback_llm_id or "").strip()

    def resolve_escalation(self, current_llm_id: str = "") -> str:
        esc = str(self.escalation_llm_id or "").strip()
        if esc and esc != str(current_llm_id or "").strip():
            return esc
        return ""
