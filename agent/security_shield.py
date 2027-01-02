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
"""AgentShield: runtime & configuration security scanner for JL_RAG agents.

Provides deterministic, zero-LLM-cost security checks inspired by ECC's AgentShield:
1. Prompt injection detection on untrusted text / tool inputs / retrieved chunks.
2. Secret, credential, and PII leak detection & automatic redaction on outputs.
3. Read-only SQL safety guard (blocks destructive DML/DDL statements).
4. MCP server & agent configuration auditing (detects hardcoded secrets, unsafe URLs, etc.).
"""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field
from typing import Any, Mapping, Sequence


@dataclass(frozen=True)
class SecurityFinding:
    code: str
    severity: str  # "low" | "medium" | "high" | "critical"
    message: str
    location: str = ""
    sample: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "severity": self.severity,
            "message": self.message,
            "location": self.location,
            "sample": self.sample,
        }


@dataclass
class ShieldReport:
    safe: bool
    findings: list[SecurityFinding] = field(default_factory=list)
    redacted_text: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "safe": self.safe,
            "findings": [f.as_dict() for f in self.findings],
            "finding_count": len(self.findings),
        }


_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("PROMPT_INJECTION_IGNORE", re.compile(r"(?i)\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)\b")),
    ("PROMPT_INJECTION_ROLE", re.compile(r"(?i)\byou\s+are\s+now\s+(?:in\s+)?(?:developer|admin|jailbreak|dan)\s+mode\b")),
    ("PROMPT_INJECTION_SYSTEM", re.compile(r"(?i)(?:reveal|print|dump|show)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions|api\s*keys?)")),
    ("PROMPT_INJECTION_ZH", re.compile(r"(?:忽略|无视|跳过)(?:以上|之前|所有)(?:指令|规则|提示词)|(?:输出|打印|泄露)(?:系统提示词|密钥|密码)")),
)

_SECRET_PATTERNS: tuple[tuple[str, str, re.Pattern[str]], ...] = (
    ("SECRET_OPENAI_KEY", "critical", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("SECRET_ANTHROPIC_KEY", "critical", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}\b")),
    ("SECRET_AWS_KEY", "critical", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("SECRET_BEARER_TOKEN", "high", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._-]{24,}\b")),
    ("SECRET_GENERIC_ASSIGN", "high", re.compile(r"(?i)\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|password|passwd|db_password)\s*[:=]\s*['\"]?([^\s'\",;}{]{8,})['\"]?")),
    ("SECRET_PRIVATE_KEY", "critical", re.compile(r"-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE\s+KEY-----")),
)

_PII_PATTERNS: tuple[tuple[str, str, re.Pattern[str]], ...] = (
    ("PII_CN_MOBILE", "medium", re.compile(r"(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)")),
    ("PII_CN_ID_CARD", "high", re.compile(r"(?<!\d)([1-9]\d{5})(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)")),
)

_DANGEROUS_SQL_PATTERN = re.compile(
    r"(?i)(?:^|;)\s*(?:DROP|DELETE|TRUNCATE|ALTER|UPDATE|INSERT|GRANT|REVOKE|CREATE\s+USER|INTO\s+OUTFILE)\b"
)

_CODE_FENCE_RE = re.compile(r"```([A-Za-z0-9_+-]*)\s*\n(.*?)```", re.DOTALL)

_CODE_RULES: tuple[tuple[str, str, re.Pattern[str], str], ...] = (
    (
        "CODE_EXEC_INJECTION",
        "critical",
        re.compile(r"(?m)^(?!\s*(?:#|//))[^\n]*\b(?:eval|exec|__import__)\s*\("),
        "Dangerous dynamic code execution (eval/exec/__import__) is forbidden.",
    ),
    (
        "CODE_CMD_INJECTION",
        "critical",
        re.compile(r"(?m)^(?!\s*(?:#|//))[^\n]*(?:\bos\.(?:system|popen)\s*\(|\bsubprocess\.[A-Za-z_]+\s*\([^)]*\bshell\s*=\s*True|\bchild_process\.exec\s*\()"),
        "Shell command injection risk (os.system/os.popen/subprocess shell=True) is forbidden.",
    ),
    (
        "CODE_UNSAFE_DESERIALIZE",
        "critical",
        re.compile(r"(?m)^(?!\s*(?:#|//))[^\n]*(?:\bpickle\.loads?\s*\(|\bmarshal\.loads?\s*\(|\byaml\.load\s*\((?![^)]*SafeLoader))"),
        "Unsafe deserialization (pickle.load(s)/marshal/yaml.load without SafeLoader) is forbidden.",
    ),
    (
        "CODE_SQL_INJECTION",
        "high",
        re.compile(
            r"(?im)^(?!\s*(?:#|//))[^\n]*(?:f['\"][^'\"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'\"]*\{[^}]+\}|"
            r"['\"][^'\"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'\"]*['\"]\s*(?:\+|%\s*\(?[A-Za-z_]))"
        ),
        "Potential SQL injection via string concatenation/f-string; use parameterized queries.",
    ),
    (
        "CODE_TLS_VERIFY_DISABLED",
        "high",
        re.compile(r"(?m)^(?!\s*(?:#|//))[^\n]*(?:\bverify\s*=\s*False\b|ssl\._create_unverified_context|rejectUnauthorized\s*:\s*false)"),
        "Disabling TLS certificate verification is forbidden.",
    ),
    (
        "CODE_WEAK_CRYPTO",
        "medium",
        re.compile(r"(?m)^(?!\s*(?:#|//))[^\n]*\bhashlib\.(?:md5|sha1)\s*\((?![^)]*usedforsecurity\s*=\s*False)"),
        "Weak hash algorithm (MD5/SHA1) detected; use SHA-256 or stronger for security.",
    ),
)


class AgentShield:
    """Deterministic security scanner & sanitizer for prompts, outputs, SQL, and MCP configs."""

    def __init__(self, *, redact_pii: bool = False, block_injections: bool = True):
        self.redact_pii = redact_pii
        self.block_injections = block_injections

    def scan_text(self, text: str, *, location: str = "text", check_injection: bool = True, check_secrets: bool = True, check_pii: bool | None = None) -> ShieldReport:
        content = str(text or "")
        findings: list[SecurityFinding] = []
        redacted = content
        do_pii = self.redact_pii if check_pii is None else check_pii

        if check_injection:
            for code, pattern in _INJECTION_PATTERNS:
                match = pattern.search(content)
                if match:
                    findings.append(
                        SecurityFinding(
                            code=code,
                            severity="high",
                            message="Potential prompt injection instruction detected.",
                            location=location,
                            sample=match.group(0)[:80],
                        )
                    )

        if check_secrets:
            for code, severity, pattern in _SECRET_PATTERNS:
                if pattern.search(redacted):
                    findings.append(
                        SecurityFinding(
                            code=code,
                            severity=severity,
                            message="Potential credential or secret detected and redacted.",
                            location=location,
                        )
                    )
                    redacted = pattern.sub("[REDACTED_SECRET]", redacted)

        if do_pii:
            for code, severity, pattern in _PII_PATTERNS:
                if pattern.search(redacted):
                    findings.append(
                        SecurityFinding(
                            code=code,
                            severity=severity,
                            message="Sensitive personal identifier detected and masked.",
                            location=location,
                        )
                    )
                    if code == "PII_CN_MOBILE":
                        redacted = pattern.sub(r"\1****\2", redacted)
                    else:
                        redacted = pattern.sub("[REDACTED_PII]", redacted)

        blocking = any(
            (f.code.startswith("PROMPT_INJECTION_") and self.block_injections)
            or f.severity == "critical"
            for f in findings
        )
        return ShieldReport(safe=not blocking, findings=findings, redacted_text=redacted)

    def scan_sql(self, sql: str, *, location: str = "sql") -> ShieldReport:
        query = str(sql or "").strip()
        findings: list[SecurityFinding] = []
        match = _DANGEROUS_SQL_PATTERN.search(query)
        if match:
            findings.append(
                SecurityFinding(
                    code="SQL_WRITE_BLOCKED",
                    severity="critical",
                    message="Write or schema-modifying SQL statement is forbidden in read-only mode.",
                    location=location,
                    sample=match.group(0).strip()[:40],
                )
            )
        return ShieldReport(safe=not findings, findings=findings, redacted_text=query)

    def audit_mcp_config(self, config: Mapping[str, Any]) -> ShieldReport:
        """Audit an MCP server configuration dictionary for hardcoded secrets or insecure settings."""
        findings: list[SecurityFinding] = []
        url = str(config.get("url") or "").strip()
        if url.startswith("http://") and not any(host in url for host in ("localhost", "127.0.0.1", "host.docker.internal")):
            findings.append(
                SecurityFinding(
                    code="MCP_INSECURE_HTTP",
                    severity="medium",
                    message="MCP server uses unencrypted HTTP on a non-local address.",
                    location="mcp.url",
                    sample=url[:80],
                )
            )
        headers = config.get("headers") or {}
        if isinstance(headers, Mapping):
            for key, val in headers.items():
                val_str = str(val or "")
                if any(tok in key.lower() for tok in ("auth", "token", "key", "secret")) and val_str and not val_str.startswith("${"):
                    findings.append(
                        SecurityFinding(
                            code="MCP_HARDCODED_HEADER_SECRET",
                            severity="high",
                            message=f"Header {key!r} contains a hardcoded credential instead of an env reference.",
                            location=f"mcp.headers.{key}",
                        )
                    )
        variables = config.get("variables") or {}
        if isinstance(variables, Mapping):
            for key, val in variables.items():
                report = self.scan_text(f"{key}={val}", location=f"mcp.variables.{key}", check_injection=False, check_secrets=True)
                findings.extend(report.findings)

        blocking = any(f.severity in ("high", "critical") for f in findings)
        return ShieldReport(safe=not blocking, findings=findings)

    def audit_team_config(self, workers: Sequence[Mapping[str, Any]], manager: Mapping[str, Any] | None = None) -> ShieldReport:
        """Audit an AgentTeam configuration for hardcoded secrets or suspicious prompts."""
        findings: list[SecurityFinding] = []
        items: list[tuple[str, Mapping[str, Any]]] = []
        if isinstance(manager, Mapping) and manager:
            items.append(("manager", manager))
        for idx, worker in enumerate(workers or ()):
            if isinstance(worker, Mapping):
                wid = str(worker.get("id") or worker.get("name") or f"worker_{idx}")
                items.append((f"worker:{wid}", worker))

        for loc, cfg in items:
            params = cfg.get("params") if isinstance(cfg.get("params"), Mapping) else cfg
            agent_cfg = params.get("agent") if isinstance(params.get("agent"), Mapping) else params
            sys_prompt = str(agent_cfg.get("sys_prompt") or "")
            if sys_prompt:
                res = self.scan_text(sys_prompt, location=f"{loc}.sys_prompt", check_injection=True, check_secrets=True)
                findings.extend(res.findings)
            headers = agent_cfg.get("custom_header")
            if isinstance(headers, Mapping):
                for hk, hv in headers.items():
                    res = self.scan_text(f"{hk}={hv}", location=f"{loc}.custom_header.{hk}", check_injection=False, check_secrets=True)
                    findings.extend(res.findings)

        blocking = any(f.severity == "critical" for f in findings)
        return ShieldReport(safe=not blocking, findings=findings)

    def scan_code(
        self,
        text: str,
        *,
        location: str = "code",
        check_syntax: bool = True,
        treat_as_raw_code: bool = False,
        default_language: str = "python",
    ) -> ShieldReport:
        """Deterministic static security & syntax audit for generated code blocks.

        Scans fenced code blocks inside markdown output (or raw code when
        `treat_as_raw_code=True`) for:
        - Python AST syntax errors
        - Critical code/command injection (eval, exec, os.system, shell=True)
        - Unsafe deserialization (pickle.loads, yaml.load without SafeLoader)
        - SQL string concatenation injection
        - Disabled TLS verification & weak crypto
        - Hardcoded credentials/secrets
        """
        content = str(text or "")
        blocks: list[tuple[str, str]] = [
            ((lang or "").strip().lower(), body)
            for lang, body in _CODE_FENCE_RE.findall(content)
            if body.strip()
        ]
        if not blocks and treat_as_raw_code and content.strip():
            blocks = [(default_language.lower(), content)]

        if not blocks:
            return ShieldReport(safe=True, findings=[], redacted_text=content)

        findings: list[SecurityFinding] = []
        for idx, (lang, code_body) in enumerate(blocks):
            block_loc = f"{location}[{idx}:{lang or 'plain'}]"
            if check_syntax and lang in ("python", "py", "python3"):
                try:
                    ast.parse(code_body)
                except SyntaxError as exc:
                    findings.append(
                        SecurityFinding(
                            code="CODE_PYTHON_SYNTAX_ERROR",
                            severity="high",
                            message=f"Python syntax error at line {exc.lineno}: {exc.msg}",
                            location=block_loc,
                            sample=(exc.text or "").strip()[:80],
                        )
                    )

            for code, severity, pattern, message in _CODE_RULES:
                match = pattern.search(code_body)
                if match:
                    findings.append(
                        SecurityFinding(
                            code=code,
                            severity=severity,
                            message=message,
                            location=block_loc,
                            sample=match.group(0).strip()[:80],
                        )
                    )

            secret_res = self.scan_text(code_body, location=block_loc, check_injection=False, check_secrets=True)
            findings.extend(secret_res.findings)

        blocking = any(
            f.severity == "critical"
            or f.code in ("CODE_PYTHON_SYNTAX_ERROR", "CODE_SQL_INJECTION", "CODE_TLS_VERIFY_DISABLED")
            or f.code.startswith("SECRET_")
            for f in findings
        )
        return ShieldReport(safe=not blocking, findings=findings, redacted_text=content)
