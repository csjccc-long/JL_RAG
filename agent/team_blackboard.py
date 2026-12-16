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
"""Shared Evidence Blackboard for AgentTeam runs.

Allows all workers within a single AgentTeam execution (scoped by ContextVar or task_id)
to deposit retrieved document chunks, SQL rows, or factual findings into a deduplicated,
globally numbered evidence pool ([E1], [E2], ...). Downstream workers, verifiers, and
the judge/synthesizer can reference the exact same evidence IDs without redundant retrieval.
"""

from __future__ import annotations

import hashlib
import re
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, Iterator, Mapping, Sequence

_EVIDENCE_ID_RE = re.compile(r"\[?(E\d+)\]?")


@dataclass(frozen=True)
class EvidenceItem:
    id: str  # e.g. "E1"
    content: str
    source: str = ""
    title: str = ""
    score: float = 1.0
    worker_id: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "source": self.source,
            "title": self.title,
            "content": self.content,
            "score": self.score,
            "worker_id": self.worker_id,
            "metadata": dict(self.metadata),
        }


class EvidenceBlackboard:
    """Thread-safe, deduplicated evidence pool shared across an AgentTeam run."""

    def __init__(self, task_id: str = ""):
        self.task_id = task_id
        self._lock = threading.Lock()
        self._items: dict[str, EvidenceItem] = {}
        self._fingerprints: dict[str, str] = {}
        self._order: list[str] = []

    @staticmethod
    def _fingerprint(content: str) -> str:
        normalized = re.sub(r"\s+", " ", (content or "").strip().lower())
        return hashlib.sha256(normalized.encode("utf-8")).hexdigest()

    def add_evidence(
        self,
        content: str,
        *,
        source: str = "",
        title: str = "",
        score: float = 1.0,
        worker_id: str = "",
        metadata: Mapping[str, Any] | None = None,
    ) -> EvidenceItem | None:
        text = str(content or "").strip()
        if not text:
            return None
        fp = self._fingerprint(text)
        with self._lock:
            existing_id = self._fingerprints.get(fp)
            if existing_id is not None:
                return self._items[existing_id]
            eid = f"E{len(self._order) + 1}"
            item = EvidenceItem(
                id=eid,
                content=text,
                source=str(source or "").strip(),
                title=str(title or "").strip(),
                score=float(score),
                worker_id=str(worker_id or "").strip(),
                metadata=dict(metadata or {}),
            )
            self._items[eid] = item
            self._fingerprints[fp] = eid
            self._order.append(eid)
            return item

    def add_batch(self, items: Sequence[Mapping[str, Any]], *, worker_id: str = "") -> list[EvidenceItem]:
        added: list[EvidenceItem] = []
        for raw in items:
            item = self.add_evidence(
                str(raw.get("content") or raw.get("text") or ""),
                source=str(raw.get("source") or raw.get("docnm_kwd") or raw.get("doc_id") or ""),
                title=str(raw.get("title") or ""),
                score=float(raw.get("score") or raw.get("similarity") or 1.0),
                worker_id=worker_id or str(raw.get("worker_id") or ""),
                metadata=raw.get("metadata") if isinstance(raw.get("metadata"), Mapping) else None,
            )
            if item is not None:
                added.append(item)
        return added

    def get(self, eid: str) -> EvidenceItem | None:
        key = str(eid or "").strip().strip("[]").upper()
        with self._lock:
            return self._items.get(key)

    def has(self, eid: str) -> bool:
        return self.get(eid) is not None

    @property
    def ids(self) -> tuple[str, ...]:
        with self._lock:
            return tuple(self._order)

    def __len__(self) -> int:
        with self._lock:
            return len(self._order)

    def list_items(self) -> list[dict[str, Any]]:
        with self._lock:
            return [self._items[eid].as_dict() for eid in self._order]

    def format_index(self, *, max_items: int = 20, snippet_chars: int = 240) -> str:
        """Render a compact index of shared evidence for downstream workers or synthesizer."""
        with self._lock:
            eids = self._order[:max_items]
            if not eids:
                return ""
            lines = ["SHARED EVIDENCE BLACKBOARD (cite as [E#], avoid re-fetching identical sources):"]
            for eid in eids:
                item = self._items[eid]
                header = f"[{item.id}]"
                if item.source:
                    header += f" ({item.source})"
                elif item.title:
                    header += f" ({item.title})"
                snippet = item.content[:snippet_chars].replace("\n", " ")
                if len(item.content) > snippet_chars:
                    snippet += "..."
                lines.append(f"- {header}: {snippet}")
            if len(self._order) > max_items:
                lines.append(f"... ({len(self._order) - max_items} more evidence items available)")
            return "\n".join(lines)

    @staticmethod
    def extract_cited_ids(text: str) -> list[str]:
        seen: list[str] = []
        for match in _EVIDENCE_ID_RE.finditer(str(text or "")):
            eid = match.group(1).upper()
            if eid not in seen:
                seen.append(eid)
        return seen


_active_blackboard: ContextVar[EvidenceBlackboard | None] = ContextVar("ragflow_team_blackboard", default=None)


def current_blackboard() -> EvidenceBlackboard | None:
    return _active_blackboard.get()


@contextmanager
def blackboard_scope(board: EvidenceBlackboard) -> Iterator[EvidenceBlackboard]:
    token = _active_blackboard.set(board)
    try:
        yield board
    finally:
        _active_blackboard.reset(token)
