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
"""Continuous Learning & Instincts store for JL_RAG agents.

Complements Hindsight's factual memory by persisting procedural/behavioral rules
("instincts") extracted from user corrections, verification failures, SQL errors,
and multi-agent conflicts. Each instinct carries a confidence score and confirmation
count so high-confidence domain rules are automatically injected into matching tasks.
"""

from __future__ import annotations

import hashlib
import os
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator, Sequence

_TOKEN_RE = re.compile(r"[A-Za-z0-9_]{2,}|[\u4e00-\u9fff]{2,}")


@dataclass(frozen=True)
class Instinct:
    id: str
    tenant_id: str
    domain: str
    trigger_pattern: str
    rule_text: str
    confidence: float
    confirmations: int
    source: str
    updated_at: float

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "tenant_id": self.tenant_id,
            "domain": self.domain,
            "trigger_pattern": self.trigger_pattern,
            "rule_text": self.rule_text,
            "confidence": round(self.confidence, 3),
            "confirmations": self.confirmations,
            "source": self.source,
            "updated_at": self.updated_at,
        }


def _tokens(text: str) -> set[str]:
    return {tok.lower() for tok in _TOKEN_RE.findall(str(text or ""))}


def _instinct_id(tenant_id: str, domain: str, rule_text: str) -> str:
    norm = re.sub(r"\s+", " ", f"{tenant_id}|{domain}|{rule_text}".strip().lower())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


class InstinctStore:
    """SQLite-backed store for confidence-scored procedural rules (instincts)."""

    def __init__(self, db_path: str | Path | None = None):
        if db_path is None:
            default_dir = Path(os.environ.get("RAGFLOW_INSTINCT_DIR") or Path.home() / ".ragflow")
            default_dir.mkdir(parents=True, exist_ok=True)
            db_path = default_dir / "instincts.db"
        self.db_path = str(db_path)
        self._lock = threading.Lock()
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_instincts (
                    id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    domain TEXT NOT NULL DEFAULT 'general',
                    trigger_pattern TEXT NOT NULL,
                    rule_text TEXT NOT NULL,
                    confidence REAL NOT NULL DEFAULT 0.7,
                    confirmations INTEGER NOT NULL DEFAULT 1,
                    source TEXT NOT NULL DEFAULT 'user_correction',
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_instincts_tenant_domain ON agent_instincts (tenant_id, domain)")

    def record_correction(
        self,
        *,
        tenant_id: str = "default",
        domain: str = "general",
        trigger_pattern: str,
        rule_text: str,
        source: str = "user_correction",
        initial_confidence: float = 0.75,
    ) -> Instinct:
        """Persist a new procedural rule or reinforce an existing one."""
        t_id = str(tenant_id or "default").strip()
        dom = str(domain or "general").strip().lower()
        trigger = str(trigger_pattern or "").strip()
        rule = str(rule_text or "").strip()
        if not rule:
            raise ValueError("rule_text must be non-empty")

        iid = _instinct_id(t_id, dom, rule)
        now = time.time()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM agent_instincts WHERE id = ?", (iid,)).fetchone()
            if row is not None:
                new_conf = min(0.99, float(row["confidence"]) + 0.08)
                new_count = int(row["confirmations"]) + 1
                merged_trigger = trigger if trigger in row["trigger_pattern"] else f"{row['trigger_pattern']} {trigger}".strip()[:300]
                conn.execute(
                    """
                    UPDATE agent_instincts
                    SET trigger_pattern = ?, confidence = ?, confirmations = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (merged_trigger, new_conf, new_count, now, iid),
                )
                return Instinct(iid, t_id, dom, merged_trigger, rule, new_conf, new_count, row["source"], now)

            conf = max(0.1, min(0.99, float(initial_confidence)))
            conn.execute(
                """
                INSERT INTO agent_instincts (id, tenant_id, domain, trigger_pattern, rule_text, confidence, confirmations, source, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (iid, t_id, dom, trigger or rule[:100], rule, conf, source, now),
            )
            return Instinct(iid, t_id, dom, trigger or rule[:100], rule, conf, 1, source, now)

    def record_from_failure(
        self,
        *,
        tenant_id: str = "default",
        domain: str = "general",
        trigger_pattern: str,
        error_text: str,
    ) -> Instinct | None:
        """Automatically distill a low-confidence avoidance instinct from a verification or tool error."""
        err = str(error_text or "").strip()
        if not err:
            return None
        rule = f"Avoid previous error: {err[:220]}"
        return self.record_correction(
            tenant_id=tenant_id,
            domain=domain,
            trigger_pattern=trigger_pattern,
            rule_text=rule,
            source="verification_failure",
            initial_confidence=0.55,
        )

    def penalize(self, instinct_id: str, delta: float = 0.15) -> float | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT confidence FROM agent_instincts WHERE id = ?", (instinct_id,)).fetchone()
            if row is None:
                return None
            new_conf = max(0.05, float(row["confidence"]) - abs(delta))
            conn.execute("UPDATE agent_instincts SET confidence = ?, updated_at = ? WHERE id = ?", (new_conf, time.time(), instinct_id))
            return new_conf

    def list_instincts(self, *, tenant_id: str = "default", domain: str = "", min_confidence: float = 0.0) -> list[Instinct]:
        t_id = str(tenant_id or "default").strip()
        dom = str(domain or "").strip().lower()
        with self._lock, self._connect() as conn:
            if dom:
                rows = conn.execute(
                    "SELECT * FROM agent_instincts WHERE tenant_id = ? AND (domain = ? OR domain = 'general') AND confidence >= ? ORDER BY confidence DESC, confirmations DESC",
                    (t_id, dom, min_confidence),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM agent_instincts WHERE tenant_id = ? AND confidence >= ? ORDER BY confidence DESC, confirmations DESC",
                    (t_id, min_confidence),
                ).fetchall()
        return [
            Instinct(
                id=r["id"],
                tenant_id=r["tenant_id"],
                domain=r["domain"],
                trigger_pattern=r["trigger_pattern"],
                rule_text=r["rule_text"],
                confidence=float(r["confidence"]),
                confirmations=int(r["confirmations"]),
                source=r["source"],
                updated_at=float(r["updated_at"]),
            )
            for r in rows
        ]

    def match_instincts(
        self,
        query: str,
        *,
        tenant_id: str = "default",
        domain: str = "",
        min_confidence: float = 0.6,
        limit: int = 5,
    ) -> list[Instinct]:
        candidates = self.list_instincts(tenant_id=tenant_id, domain=domain, min_confidence=min_confidence)
        if not candidates:
            return []
        q_tokens = _tokens(query)
        q_lower = str(query or "").lower()
        scored: list[tuple[float, Instinct]] = []
        for inst in candidates:
            t_tokens = _tokens(f"{inst.trigger_pattern} {inst.rule_text}")
            overlap = len(q_tokens & t_tokens)
            substring_hit = inst.trigger_pattern.lower() in q_lower if inst.trigger_pattern else False
            domain_match = bool(domain) and inst.domain == domain.strip().lower()
            if overlap == 0 and not substring_hit and not domain_match:
                continue
            score = (overlap + (2.0 if substring_hit else 0.0) + (1.0 if domain_match else 0.0)) * inst.confidence
            scored.append((score, inst))
        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [inst for _, inst in scored[:limit]]

    @staticmethod
    def format_instincts_prompt(instincts: Sequence[Instinct]) -> str:
        if not instincts:
            return ""
        lines = ["LEARNED DOMAIN RULES (follow these verified project conventions):"]
        for inst in instincts:
            lines.append(f"- [{inst.domain} | conf={inst.confidence:.2f} | x{inst.confirmations}] {inst.rule_text}")
        return "\n".join(lines)


_default_store: InstinctStore | None = None
_default_lock = threading.Lock()


def get_default_instinct_store() -> InstinctStore:
    global _default_store
    with _default_lock:
        if _default_store is None:
            _default_store = InstinctStore()
        return _default_store
