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
"""Plan-and-Execute DAG parser and deterministic topological scheduler for AgentTeam."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from agent.delegation import DelegationError, WorkerRegistry, WorkerSpec

PLANNER_OUTPUT_INSTRUCTION = """You are the Planner for a multi-agent team.
Do NOT execute the task yourself. Output ONLY a JSON object with a "tasks" array:
{
  "tasks": [
    {
      "id": "t1",
      "worker": "<worker_id from roster>",
      "task": "<self-contained instruction for this worker>",
      "depends_on": [],
      "expected_output": "<concrete output format or deliverable>"
    }
  ]
}
Rules:
1. Assign distinct angles/deliverables to appropriate workers from the roster.
2. Independent tasks should have "depends_on": [] so they run in parallel.
3. Synthesis or review tasks that need upstream results should list those task IDs in "depends_on".
4. Do not create dependency cycles."""

DEFAULT_PLAN_EXPECTED_OUTPUT = "A concise, evidence-backed answer to the assigned subtask."


@dataclass(frozen=True)
class DAGTaskSpec:
    id: str
    index: int
    worker: WorkerSpec
    task: str
    depends_on: tuple[str, ...]
    expected_output: str
    context: str = ""


def _extract_plan_payload(text: str) -> Any:
    raw = str(text or "").strip()
    decoder = json.JSONDecoder()
    for start, ch in enumerate(raw):
        if ch not in "{[":
            continue
        try:
            obj, _ = decoder.raw_decode(raw[start:])
            return obj
        except (TypeError, ValueError):
            continue
    return None


def parse_plan_dag(text: str, registry: WorkerRegistry) -> tuple[DAGTaskSpec, ...]:
    """Parse planner LLM output into a validated, cycle-free list of DAGTaskSpec."""
    payload = _extract_plan_payload(text)
    if payload is None:
        raise DelegationError("planner output did not contain a JSON plan")

    raw_tasks = payload.get("tasks") if isinstance(payload, Mapping) else payload
    if not isinstance(raw_tasks, list) or not raw_tasks:
        raise DelegationError("planner JSON must contain a non-empty 'tasks' list")

    specs: list[DAGTaskSpec] = []
    seen_ids: set[str] = set()
    for idx, item in enumerate(raw_tasks):
        if not isinstance(item, Mapping):
            raise DelegationError(f"planned task {idx + 1} must be an object")
        tid = str(item.get("id") or f"t{idx + 1}").strip()
        if tid in seen_ids:
            tid = f"{tid}_{idx + 1}"
        seen_ids.add(tid)

        selector = str(item.get("worker") or "").strip()
        try:
            worker = registry.resolve(selector) if selector else registry.workers[idx % len(registry.workers)]
        except DelegationError:
            worker = registry.workers[idx % len(registry.workers)]

        task_text = str(item.get("task") or "").strip()
        if not task_text:
            raise DelegationError(f"planned task {tid!r} requires a non-empty task")

        raw_deps = item.get("depends_on") or ()
        if isinstance(raw_deps, str):
            raw_deps = [raw_deps]
        deps = tuple(str(d).strip() for d in raw_deps if str(d).strip() and str(d).strip() != tid)

        expected = str(item.get("expected_output") or "").strip() or DEFAULT_PLAN_EXPECTED_OUTPUT
        context = str(item.get("context") or "").strip()
        specs.append(
            DAGTaskSpec(
                id=tid,
                index=idx,
                worker=worker,
                task=task_text,
                depends_on=deps,
                expected_output=expected,
                context=context,
            )
        )

    # Validate dependency references and detect cycles via Kahn's algorithm
    valid_ids = {s.id for s in specs}
    cleaned_specs: list[DAGTaskSpec] = []
    for s in specs:
        cleaned_deps = tuple(d for d in s.depends_on if d in valid_ids)
        cleaned_specs.append(
            DAGTaskSpec(
                id=s.id,
                index=s.index,
                worker=s.worker,
                task=s.task,
                depends_on=cleaned_deps,
                expected_output=s.expected_output,
                context=s.context,
            )
        )

    topological_layers(cleaned_specs)
    return tuple(cleaned_specs)


def topological_layers(tasks: Sequence[DAGTaskSpec]) -> list[list[DAGTaskSpec]]:
    """Group DAG tasks into deterministic parallel execution waves (layers).

    Raises DelegationError if a cycle exists.
    """
    by_id = {t.id: t for t in tasks}
    in_degree = {t.id: len(t.depends_on) for t in tasks}
    dependents: dict[str, list[str]] = {t.id: [] for t in tasks}
    for t in tasks:
        for dep in t.depends_on:
            dependents[dep].append(t.id)

    layers: list[list[DAGTaskSpec]] = []
    ready = [t for t in tasks if in_degree[t.id] == 0]
    visited = 0

    while ready:
        ready.sort(key=lambda t: t.index)
        layers.append(list(ready))
        visited += len(ready)
        next_ready: list[DAGTaskSpec] = []
        for t in ready:
            for child_id in dependents[t.id]:
                in_degree[child_id] -= 1
                if in_degree[child_id] == 0:
                    next_ready.append(by_id[child_id])
        ready = next_ready

    if visited != len(tasks):
        raise DelegationError("planned task DAG contains a dependency cycle")

    return layers


def build_fallback_dag(user_prompt: str, registry: WorkerRegistry) -> tuple[DAGTaskSpec, ...]:
    """Fallback parallel DAG when the planner fails to output valid JSON: dispatch to every worker."""
    return tuple(
        DAGTaskSpec(
            id=f"t{idx + 1}",
            index=idx,
            worker=worker,
            task=user_prompt,
            depends_on=(),
            expected_output=DEFAULT_PLAN_EXPECTED_OUTPUT,
        )
        for idx, worker in enumerate(registry.workers)
    )
