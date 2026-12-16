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
"""On-Demand Skills loader for JL_RAG agents (ECC-inspired procedural playbooks).

Supports 3-layer guaranteed skill resolution:
1. Bound skills (explicitly attached to an Agent or Worker role) + explicit `/skill-name` mentions.
2. Trigger & keyword matching against `SKILL.md` frontmatter (`triggers`, `name`, `description`).
3. Fallback skill (default: `general-qa`) so no task ever runs without procedural guidance.

Also parses `required_sections` from `SKILL.md` frontmatter so `WorkerVerifier` can
enforce that the agent actually followed the playbook before accepting its answer.
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Sequence

_TOKEN_RE = re.compile(r"[A-Za-z0-9_]{2,}|[\u4e00-\u9fff]{2,}")
_FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", re.DOTALL)
_SLASH_SKILL_RE = re.compile(r"(?:^|\s)/([A-Za-z0-9_-]{2,40})(?=\s|$)")

DEFAULT_FALLBACK_SKILL = "general-qa"


@dataclass(frozen=True)
class SkillSpec:
    name: str
    description: str
    triggers: tuple[str, ...] = field(default_factory=tuple)
    required_sections: tuple[str, ...] = field(default_factory=tuple)
    body: str = ""
    path: str = ""


def _parse_list_value(raw_val: str) -> tuple[str, ...]:
    cleaned = raw_val.strip().strip("[]")
    return tuple(
        item.strip().strip("\"'")
        for item in re.split(r"[,，|]", cleaned)
        if item.strip().strip("\"'")
    )


def _parse_skill_markdown(text: str, path: str = "") -> SkillSpec | None:
    content = str(text or "").strip()
    if not content:
        return None
    name = Path(path).parent.name if path else "unnamed_skill"
    description = ""
    triggers: list[str] = []
    required_sections: list[str] = []
    body = content

    match = _FRONTMATTER_RE.match(content)
    if match:
        header, body = match.group(1), match.group(2).strip()
        for line in header.splitlines():
            stripped = line.strip()
            if not stripped or ":" not in stripped:
                continue
            key, raw_val = stripped.split(":", 1)
            key = key.strip().lower()
            val = raw_val.strip().strip("\"'")
            if key == "name" and val:
                name = val
            elif key == "description" and val:
                description = val
            elif key == "triggers" and val:
                triggers.extend(_parse_list_value(raw_val))
            elif key == "required_sections" and val:
                required_sections.extend(_parse_list_value(raw_val))

    return SkillSpec(
        name=name,
        description=description,
        triggers=tuple(triggers),
        required_sections=tuple(required_sections),
        body=body,
        path=path,
    )


def _tokens(text: str) -> set[str]:
    return {tok.lower() for tok in _TOKEN_RE.findall(str(text or ""))}


class SkillRegistry:
    """Discovers and resolves SKILL.md playbooks with bound + trigger + fallback guarantees."""

    def __init__(self, roots: Sequence[str | Path] | None = None):
        if roots is None:
            repo_root = Path(__file__).resolve().parent.parent
            roots = (repo_root / ".agents" / "skills", repo_root / "conf" / "skills")
        self.roots = tuple(Path(r) for r in roots)
        self._skills: dict[str, SkillSpec] = {}
        self.reload()

    def reload(self) -> None:
        loaded: dict[str, SkillSpec] = {}
        for root in self.roots:
            if not root.exists() or not root.is_dir():
                continue
            for skill_file in sorted(root.rglob("SKILL.md")):
                try:
                    spec = _parse_skill_markdown(skill_file.read_text(encoding="utf-8"), path=str(skill_file))
                    if spec is not None:
                        loaded[spec.name] = spec
                except OSError:
                    continue
        self._skills = loaded

    @property
    def skills(self) -> tuple[SkillSpec, ...]:
        return tuple(self._skills.values())

    def get(self, name: str) -> SkillSpec | None:
        return self._skills.get(str(name or "").strip())

    def match(self, query: str, *, max_skills: int = 2, exclude: Sequence[str] = ()) -> list[SkillSpec]:
        q_text = str(query or "").strip()
        if not q_text or not self._skills:
            return []
        excluded = {str(x).strip() for x in exclude}
        q_lower = q_text.lower()
        q_tokens = _tokens(q_text)
        scored: list[tuple[float, SkillSpec]] = []

        for spec in self._skills.values():
            if spec.name in excluded or spec.name == DEFAULT_FALLBACK_SKILL:
                continue
            score = 0.0
            for trigger in spec.triggers:
                if trigger.lower() in q_lower:
                    score += 3.0
            meta_tokens = _tokens(f"{spec.name} {spec.description} {' '.join(spec.triggers)}")
            score += float(len(q_tokens & meta_tokens))
            if score > 0:
                scored.append((score, spec))

        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [spec for _, spec in scored[:max_skills]]

    def resolve(
        self,
        query: str,
        *,
        bound_skills: Sequence[str] = (),
        fallback_skill: str | None = DEFAULT_FALLBACK_SKILL,
        max_skills: int = 2,
    ) -> list[SkillSpec]:
        """3-layer guaranteed skill resolution:
        1) Explicitly bound skills on the Agent/Worker + explicit `/skill-name` in query.
        2) Trigger/keyword matched skills from the registry.
        3) Fallback skill (`general-qa`) if nothing above matched.
        """
        selected: list[SkillSpec] = []
        seen: set[str] = set()

        def _add(spec: SkillSpec | None) -> None:
            if spec is not None and spec.name not in seen:
                seen.add(spec.name)
                selected.append(spec)

        # Layer 1a: Role/Agent bound skills (guaranteed regardless of phrasing)
        for name in bound_skills or ():
            _add(self.get(name))

        # Layer 1b: Explicit `/skill-name` directive in user query
        for match in _SLASH_SKILL_RE.finditer(str(query or "")):
            _add(self.get(match.group(1)))

        # Layer 2: Trigger / keyword auto-matching
        remaining = max(0, max_skills - len(selected))
        if remaining > 0:
            for spec in self.match(query, max_skills=remaining, exclude=tuple(seen)):
                _add(spec)

        # Layer 3: Fallback general playbook so no task runs without guidance
        if not selected and fallback_skill:
            _add(self.get(fallback_skill))

        return selected

    @staticmethod
    def collect_required_sections(skills: Sequence[SkillSpec]) -> tuple[str, ...]:
        sections: list[str] = []
        for spec in skills:
            for sec in spec.required_sections:
                if sec not in sections:
                    sections.append(sec)
        return tuple(sections)

    @staticmethod
    def format_skills_prompt(skills: Sequence[SkillSpec], *, max_body_chars: int = 2000) -> str:
        if not skills:
            return ""
        parts = ["MANDATORY PLAYBOOKS (you MUST follow the matching procedure and include all required sections):"]
        for spec in skills:
            body = spec.body[:max_body_chars]
            if len(spec.body) > max_body_chars:
                body += "\n...(truncated)"
            req_line = ""
            if spec.required_sections:
                req_line = f"\nRequired sections in your response: {', '.join(spec.required_sections)}"
            parts.append(f"### Skill: {spec.name}{req_line}\n{body}")
        return "\n\n".join(parts)


_default_registry: SkillRegistry | None = None
_registry_lock = threading.Lock()


def get_default_skill_registry() -> SkillRegistry:
    global _default_registry
    with _registry_lock:
        if _default_registry is None:
            _default_registry = SkillRegistry()
        return _default_registry
