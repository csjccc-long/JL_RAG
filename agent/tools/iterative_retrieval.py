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
"""Iterative Retrieval engine (ECC-inspired: dispatch -> filter noise -> identify gaps -> refine).

Capped at 2-3 cycles so agents pull only high-signal, deduplicated chunks without
accumulating irrelevant noise across tool-calling rounds.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Mapping, Sequence

SearchFn = Callable[[str], Awaitable[Sequence[Mapping[str, Any]]]]
GapAnalyzerFn = Callable[[str, Sequence[Mapping[str, Any]]], Awaitable[tuple[bool, str]]]

_TOKEN_RE = re.compile(r"[A-Za-z0-9_]{2,}|[\u4e00-\u9fff]{2,}")
_STOP_WORDS = frozenset(
    {
        "the", "and", "for", "with", "from", "that", "this", "what", "how", "why",
        "关于", "请问", "一下", "帮我", "分析", "查询", "查看", "总结", "以及", "或者", "是否",
    }
)


@dataclass(frozen=True)
class IterativeRetrievalConfig:
    max_rounds: int = 3
    relevance_threshold: float = 0.55
    target_chunks: int = 6
    max_total_chunks: int = 12


@dataclass
class IterativeRetrievalResult:
    chunks: list[dict[str, Any]]
    rounds_run: int
    queries_tried: list[str] = field(default_factory=list)
    dropped_noise_count: int = 0
    gaps_identified: list[str] = field(default_factory=list)


def _chunk_text(chunk: Mapping[str, Any]) -> str:
    return str(chunk.get("content_with_weight") or chunk.get("content") or chunk.get("text") or "").strip()


def _chunk_score(chunk: Mapping[str, Any]) -> float:
    for key in ("similarity", "score", "term_similarity", "vector_similarity"):
        val = chunk.get(key)
        if isinstance(val, (int, float)):
            return float(val)
    return 1.0


def _chunk_fingerprint(chunk: Mapping[str, Any]) -> str:
    cid = str(chunk.get("chunk_id") or chunk.get("id") or "").strip()
    if cid:
        return f"id:{cid}"
    norm = re.sub(r"\s+", " ", _chunk_text(chunk).lower())
    return "fp:" + hashlib.sha256(norm.encode("utf-8")).hexdigest()


def extract_query_terms(query: str) -> list[str]:
    terms: list[str] = []
    for tok in _TOKEN_RE.findall(str(query or "")):
        low = tok.lower()
        if low in _STOP_WORDS or low in terms:
            continue
        terms.append(low)
    return terms


def heuristic_gap_query(original_query: str, kept_chunks: Sequence[Mapping[str, Any]]) -> tuple[bool, str]:
    """Deterministic fallback gap detector: checks which key query terms are absent from kept chunks."""
    terms = extract_query_terms(original_query)
    if not terms:
        return True, ""
    corpus = "\n".join(_chunk_text(c).lower() for c in kept_chunks)
    missing = [term for term in terms if term not in corpus]
    if not missing:
        return True, ""
    refined = " ".join(missing[:6])
    return False, refined


class IterativeRetriever:
    """Bounded multi-round retrieval with noise filtering and gap-driven query refinement."""

    def __init__(
        self,
        search_fn: SearchFn,
        *,
        config: IterativeRetrievalConfig | None = None,
        gap_analyzer: GapAnalyzerFn | None = None,
    ):
        self.search_fn = search_fn
        self.config = config or IterativeRetrievalConfig()
        self.gap_analyzer = gap_analyzer

    async def retrieve(self, query: str) -> IterativeRetrievalResult:
        initial = str(query or "").strip()
        if not initial:
            return IterativeRetrievalResult(chunks=[], rounds_run=0)

        kept_by_fp: dict[str, dict[str, Any]] = {}
        queries_tried: list[str] = []
        gaps_identified: list[str] = []
        dropped_noise = 0
        current_query = initial
        rounds_run = 0

        max_rounds = max(1, min(self.config.max_rounds, 5))
        for _ in range(max_rounds):
            if not current_query or current_query in queries_tried:
                break
            queries_tried.append(current_query)
            rounds_run += 1

            raw_chunks = await self.search_fn(current_query)
            new_high_signal = 0
            fallback_candidates: list[tuple[str, dict[str, Any]]] = []

            for raw in raw_chunks or ():
                if not isinstance(raw, Mapping):
                    continue
                text = _chunk_text(raw)
                if not text:
                    continue
                fp = _chunk_fingerprint(raw)
                if fp in kept_by_fp:
                    continue
                score = _chunk_score(raw)
                chunk_copy = dict(raw)
                if score >= self.config.relevance_threshold:
                    kept_by_fp[fp] = chunk_copy
                    new_high_signal += 1
                else:
                    dropped_noise += 1
                    fallback_candidates.append((fp, chunk_copy))

            # If round 1 found zero chunks above threshold, retain top 2 fallback chunks so recall never collapses to empty
            if rounds_run == 1 and not kept_by_fp and fallback_candidates:
                fallback_candidates.sort(key=lambda pair: _chunk_score(pair[1]), reverse=True)
                for fp, item in fallback_candidates[:2]:
                    kept_by_fp[fp] = item
                    dropped_noise = max(0, dropped_noise - 1)

            if len(kept_by_fp) >= self.config.target_chunks:
                break
            if rounds_run > 1 and new_high_signal == 0:
                break

            kept_list = list(kept_by_fp.values())
            if self.gap_analyzer is not None:
                sufficient, refined = await self.gap_analyzer(initial, kept_list)
            else:
                sufficient, refined = heuristic_gap_query(initial, kept_list)

            refined = str(refined or "").strip()
            if sufficient or not refined or refined in queries_tried:
                break
            gaps_identified.append(refined)
            current_query = refined

        final_chunks = sorted(kept_by_fp.values(), key=_chunk_score, reverse=True)[: self.config.max_total_chunks]
        return IterativeRetrievalResult(
            chunks=final_chunks,
            rounds_run=rounds_run,
            queries_tried=queries_tried,
            dropped_noise_count=dropped_noise,
            gaps_identified=gaps_identified,
        )
