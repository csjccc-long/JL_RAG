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
"""Lightweight Docker-Socket isolated code execution sandbox server.

Compatible with RAGFlow SelfManagedProvider HTTP protocol:
- GET  /healthz
- POST /run  {code_b64, language, arguments}

Runs every execution inside an ephemeral, heavily restricted Docker container:
- NetworkMode=none (no outbound/internal network access)
- ReadonlyRootfs=True
- CapDrop=["ALL"]
- SecurityOpt=["no-new-privileges:true"]
- User=nobody
- Memory=256MB, PidsLimit=64
- Clean allowlisted environment (zero host/app secrets)
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import struct
import time
import uuid
from typing import Any

import aiohttp
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

DOCKER_SOCKET = os.getenv("DOCKER_SOCKET", "/var/run/docker.sock")
SANDBOX_IMAGE = os.getenv("SANDBOX_BASE_IMAGE", "sandbox-base-local:latest")
SANDBOX_MEMORY_BYTES = int(os.getenv("SANDBOX_MEMORY_MB", "256")) * 1024 * 1024
SANDBOX_PIDS_LIMIT = int(os.getenv("SANDBOX_PIDS_LIMIT", "64"))
SANDBOX_DEFAULT_TIMEOUT = int(os.getenv("SANDBOX_TIMEOUT_SECONDS", "15"))
SANDBOX_MAX_OUTPUT = int(os.getenv("SANDBOX_MAX_OUTPUT_BYTES", str(512 * 1024)))
RESULT_MARKER_PREFIX = "__RAGFLOW_RESULT__:"

_PY_MAIN_RE = re.compile(r"(?m)^\s*(?:async\s+)?def\s+main\s*\(")
_JS_MAIN_RE = re.compile(r"(?:function\s+main\s*\(|\bmain\s*=|\bexports\.main\b)")


def _wrap_python(code: str, arguments: dict[str, Any]) -> str:
    if not _PY_MAIN_RE.search(code):
        return code
    args_json = json.dumps(arguments or {}, ensure_ascii=False)
    return (
        f"{code}\n\n"
        'if __name__ == "__main__":\n'
        "    import base64, json\n"
        f"    _res = main(**{args_json})\n"
        '    _payload = json.dumps({"present": True, "value": _res, "type": "json"}, ensure_ascii=False, separators=(",", ":"))\n'
        f'    print("{RESULT_MARKER_PREFIX}" + base64.b64encode(_payload.encode("utf-8")).decode("ascii"))\n'
    )


def _wrap_nodejs(code: str, arguments: dict[str, Any]) -> str:
    if not _JS_MAIN_RE.search(code):
        return code
    args_json = json.dumps(arguments or {}, ensure_ascii=False)
    return (
        f"{code}\n\n"
        f"const __ragflowArgs = {args_json};\n"
        "(async () => {\n"
        "  const __fn = typeof main !== 'undefined' ? main : (module.exports && module.exports.main);\n"
        "  if (typeof __fn === 'function') {\n"
        "    const out = await Promise.resolve(__fn(__ragflowArgs));\n"
        "    const payload = JSON.stringify({ present: true, value: out, type: 'json' });\n"
        f"    console.log('{RESULT_MARKER_PREFIX}' + Buffer.from(payload, 'utf8').toString('base64'));\n"
        "  }\n"
        "})();\n"
    )


def _extract_structured_result(stdout: str) -> tuple[str, dict[str, Any]]:
    if not stdout:
        return "", {}
    cleaned: list[str] = []
    structured: dict[str, Any] = {}
    for line in stdout.splitlines():
        if line.startswith(RESULT_MARKER_PREFIX):
            b64 = line[len(RESULT_MARKER_PREFIX) :].strip()
            try:
                structured = json.loads(base64.b64decode(b64, validate=True).decode("utf-8"))
                continue
            except Exception:
                pass
        cleaned.append(line)
    out = "\n".join(cleaned)
    if stdout.endswith("\n") and out:
        out += "\n"
    return out, structured


def _demux_docker_logs(raw: bytes) -> tuple[str, str]:
    """Decode Docker multiplexed stdout/stderr stream frames."""
    stdout_chunks: list[bytes] = []
    stderr_chunks: list[bytes] = []
    pos = 0
    n = len(raw)
    while pos + 8 <= n:
        stream_type = raw[pos]
        size = struct.unpack(">I", raw[pos + 4 : pos + 8])[0]
        pos += 8
        chunk = raw[pos : pos + size]
        pos += size
        if stream_type == 1:
            stdout_chunks.append(chunk)
        elif stream_type == 2:
            stderr_chunks.append(chunk)
        else:
            stdout_chunks.append(chunk)
    if not stdout_chunks and not stderr_chunks and raw:
        return raw[:SANDBOX_MAX_OUTPUT].decode("utf-8", errors="replace"), ""
    out_b = b"".join(stdout_chunks)[:SANDBOX_MAX_OUTPUT]
    err_b = b"".join(stderr_chunks)[:SANDBOX_MAX_OUTPUT]
    return out_b.decode("utf-8", errors="replace"), err_b.decode("utf-8", errors="replace")


def _docker_session() -> aiohttp.ClientSession:
    connector = aiohttp.UnixConnector(path=DOCKER_SOCKET)
    return aiohttp.ClientSession(connector=connector)


async def _run_in_isolated_container(code: str, language: str, arguments: dict[str, Any], timeout_s: int) -> dict[str, Any]:
    lang = language.lower().strip()
    clean_env_prefix = [
        "/usr/bin/env",
        "-i",
        "HOME=/tmp",
        "TMPDIR=/tmp",
        "PYTHONDONTWRITEBYTECODE=1",
        "PYTHONNOUSERSITE=1",
        "PYTHONIOENCODING=utf-8",
        "MPLBACKEND=Agg",
        "MPLCONFIGDIR=/tmp/matplotlib",
        "PATH=/ragflow/.venv/bin:/usr/local/bin:/usr/bin:/bin",
    ]
    if lang in ("python", "python3"):
        wrapped = _wrap_python(code, arguments)
        script_b64 = base64.b64encode(wrapped.encode("utf-8")).decode("ascii")
        cmd = [
            *clean_env_prefix,
            "/ragflow/.venv/bin/python3",
            "-I",
            "-c",
            (
                "import base64, pathlib, runpy; "
                f"p = pathlib.Path('/workspace/main.py'); "
                f"p.write_bytes(base64.b64decode('{script_b64}')); "
                "runpy.run_path(str(p), run_name='__main__')"
            ),
        ]
    elif lang in ("nodejs", "javascript", "js"):
        wrapped = _wrap_nodejs(code, arguments)
        script_b64 = base64.b64encode(wrapped.encode("utf-8")).decode("ascii")
        cmd = [
            *clean_env_prefix,
            "/usr/bin/node",
            "-e",
            (
                "const fs = require('fs'); "
                f"fs.writeFileSync('/workspace/main.js', Buffer.from('{script_b64}', 'base64')); "
                "require('/workspace/main.js');"
            ),
        ]
    else:
        return {
            "status": "error",
            "stdout": "",
            "stderr": f"Unsupported language: {language}",
            "exit_code": 2,
            "time_used_ms": 0,
            "memory_used_kb": 0,
            "detail": "unsupported_language",
            "artifacts": [],
            "result": {},
        }

    cname = f"jl-sandbox-run-{uuid.uuid4().hex[:12]}"
    payload = {
        "Image": SANDBOX_IMAGE,
        "Cmd": cmd,
        "WorkingDir": "/workspace",
        "User": "nobody",
        "NetworkDisabled": True,
        "AttachStdout": True,
        "AttachStderr": True,
        "Tty": False,
        "Env": [
            "HOME=/tmp",
            "TMPDIR=/tmp",
            "PYTHONDONTWRITEBYTECODE=1",
            "PYTHONNOUSERSITE=1",
            "PYTHONIOENCODING=utf-8",
            "MPLBACKEND=Agg",
            "MPLCONFIGDIR=/tmp/matplotlib",
            "PATH=/ragflow/.venv/bin:/usr/local/bin:/usr/bin:/bin",
        ],
        "HostConfig": {
            "NetworkMode": "none",
            "ReadonlyRootfs": True,
            "CapDrop": ["ALL"],
            "SecurityOpt": ["no-new-privileges:true"],
            "Memory": SANDBOX_MEMORY_BYTES,
            "MemorySwap": SANDBOX_MEMORY_BYTES,
            "PidsLimit": SANDBOX_PIDS_LIMIT,
            "NanoCpus": 1_000_000_000,
            "Tmpfs": {
                "/workspace": "rw,exec,size=64m,uid=65534,gid=65534",
                "/tmp": "rw,noexec,size=32m",
            },
        },
    }

    t0 = time.monotonic()
    container_id: str | None = None
    async with _docker_session() as session:
        try:
            async with session.post(f"http://localhost/containers/create?name={cname}", json=payload) as resp:
                if resp.status not in (200, 201):
                    body = await resp.text()
                    raise RuntimeError(f"Docker create failed ({resp.status}): {body}")
                data = await resp.json()
                container_id = data["Id"]

            async with session.post(f"http://localhost/containers/{container_id}/start") as resp:
                if resp.status not in (204, 304):
                    body = await resp.text()
                    raise RuntimeError(f"Docker start failed ({resp.status}): {body}")

            timed_out = False
            exit_code = 0
            try:
                async with session.post(
                    f"http://localhost/containers/{container_id}/wait",
                    timeout=aiohttp.ClientTimeout(total=timeout_s),
                ) as resp:
                    wait_data = await resp.json()
                    exit_code = int(wait_data.get("StatusCode", 0))
            except asyncio.TimeoutError:
                timed_out = True
                exit_code = 124
                async with session.post(f"http://localhost/containers/{container_id}/kill") as _:
                    pass

            async with session.get(f"http://localhost/containers/{container_id}/logs?stdout=1&stderr=1") as resp:
                raw_logs = await resp.read()

            stdout, stderr = _demux_docker_logs(raw_logs)
            stdout, structured = _extract_structured_result(stdout)
            elapsed_ms = int((time.monotonic() - t0) * 1000)

            if timed_out:
                return {
                    "status": "timeout",
                    "stdout": stdout,
                    "stderr": (stderr + f"\nExecution timed out after {timeout_s}s").strip(),
                    "exit_code": 124,
                    "time_used_ms": elapsed_ms,
                    "memory_used_kb": 0,
                    "detail": "timeout",
                    "artifacts": [],
                    "result": structured,
                }

            return {
                "status": "success" if exit_code == 0 else "error",
                "stdout": stdout,
                "stderr": stderr,
                "exit_code": exit_code,
                "time_used_ms": elapsed_ms,
                "memory_used_kb": 0,
                "detail": "ok" if exit_code == 0 else f"exit_code={exit_code}",
                "artifacts": [],
                "result": structured,
            }
        finally:
            if container_id:
                try:
                    async with session.delete(f"http://localhost/containers/{container_id}?force=1&v=1") as _:
                        pass
                except Exception:
                    pass


async def healthz(_request: Request) -> JSONResponse:
    try:
        async with _docker_session() as session:
            async with session.get("http://localhost/_ping", timeout=aiohttp.ClientTimeout(total=3)) as resp:
                ok = resp.status == 200
        if ok:
            return JSONResponse({"status": "ok", "image": SANDBOX_IMAGE, "isolation": "docker-none-readonly-capdrop"})
        return JSONResponse({"status": "unhealthy"}, status_code=503)
    except Exception as exc:
        return JSONResponse({"status": "error", "detail": str(exc)}, status_code=503)


async def run_code(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        code_b64 = str(body.get("code_b64") or "")
        language = str(body.get("language") or "python")
        arguments = body.get("arguments") or {}
        timeout_s = min(int(body.get("timeout") or SANDBOX_DEFAULT_TIMEOUT), 60)
        code = base64.b64decode(code_b64, validate=True).decode("utf-8")
        result = await _run_in_isolated_container(code, language, arguments, timeout_s)
        return JSONResponse(result)
    except Exception as exc:
        return JSONResponse(
            {
                "status": "error",
                "stdout": "",
                "stderr": str(exc),
                "exit_code": 1,
                "time_used_ms": 0,
                "memory_used_kb": 0,
                "detail": str(exc),
                "artifacts": [],
                "result": {},
            },
            status_code=200,
        )


app = Starlette(
    routes=[
        Route("/healthz", healthz, methods=["GET"]),
        Route("/run", run_code, methods=["POST"]),
    ]
)
