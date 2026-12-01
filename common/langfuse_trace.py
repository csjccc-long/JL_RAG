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
"""Langfuse helpers shared by the Python chat pipeline.

Two rules govern everything in this module:

* Tracing is best effort. Every helper swallows client/SDK errors, because a
  misconfigured or unreachable Langfuse must never break a chat answer.
* The trace id may come from the caller. The ERP gateway sends its audit
  trace id (a 32-hex UUID) with each completion request, so one id opens both
  the `kb_query_audit` row and the Langfuse trace; otherwise the retrieval
  and generation observations live under an id nobody can look up.
"""

from __future__ import annotations

import logging
import re
from contextlib import contextmanager

logger = logging.getLogger(__name__)

_HEX32 = re.compile(r"^[0-9a-f]{32}$")


def normalize_trace_id(raw):
    """Return *raw* as a Langfuse-compatible 32-hex trace id, or `None`.

    Accepts a bare 32-hex id and a dashed UUID; anything else is rejected so
    a malformed header can never poison the trace.
    """
    if not isinstance(raw, str):
        return None
    candidate = raw.strip().lower().replace("-", "")
    return candidate if _HEX32.match(candidate) else None


def client_from_keys(keys):
    """Build an authenticated Langfuse client from a `tenant_langfuse` row.

    Returns `None` when the tenant has no keys or the deployment cannot be
    reached; callers treat that as "tracing off".
    """
    if not keys:
        return None
    try:
        from langfuse import Langfuse

        client = Langfuse(
            public_key=getattr(keys, "public_key", None),
            secret_key=getattr(keys, "secret_key", None),
            host=getattr(keys, "host", None),
        )
        if client.auth_check():
            return client
    except Exception as exc:  # noqa: BLE001 - tracing must never raise
        logger.debug("Langfuse client unavailable: %s", exc)
    return None


def trace_context_for(client, business_trace_id=None):
    """Return `{"trace_id": ...}`, reusing *business_trace_id* when valid."""
    if client is None:
        return {}
    return {"trace_id": normalize_trace_id(business_trace_id) or client.create_trace_id()}


class _NoopSpan:
    """Stand-in handed out when tracing is off, so call sites stay branch-free."""

    def update(self, **_kwargs):
        return self

    def end(self, **_kwargs):
        return self


@contextmanager
def trace_span(bundle, name, *, as_type="span", input=None, metadata=None):
    """Wrap a block in a Langfuse observation sharing *bundle*'s trace.

    `bundle` is normally an `LLMBundle`; only its `langfuse` and
    `trace_context` attributes are read. The observation is emitted as a
    sibling of the generation on the same trace, since the SDK parents by
    OTel context and asynchronous call chains here do not preserve it.
    """
    client = getattr(bundle, "langfuse", None)
    trace_context = getattr(bundle, "trace_context", None) or {}
    if client is None or not trace_context.get("trace_id"):
        yield _NoopSpan()
        return

    span = None
    try:
        span = client.start_observation(
            as_type=as_type,
            name=name,
            trace_context=trace_context,
            input=input,
            metadata=metadata or None,
        )
    except Exception as exc:  # noqa: BLE001
        logger.debug("Langfuse span %r skipped: %s", name, exc)
        yield _NoopSpan()
        return

    try:
        yield span
    except BaseException as exc:
        try:
            span.update(level="ERROR", status_message=str(exc)[:500])
        except Exception:  # noqa: BLE001
            pass
        raise
    finally:
        try:
            span.end()
        except Exception:  # noqa: BLE001
            pass


def report_score(keys, *, trace_id, name, value, comment=None):
    """Attach a BOOLEAN score to a trace; returns True when it was sent."""
    trace_id = normalize_trace_id(trace_id)
    if not trace_id:
        return False
    client = client_from_keys(keys)
    if client is None:
        return False
    try:
        client.create_score(
            name=name,
            value=value,
            trace_id=trace_id,
            data_type="BOOLEAN",
            comment=comment or None,
        )
        return True
    except Exception as exc:  # noqa: BLE001
        logger.debug("Langfuse score %r skipped: %s", name, exc)
        return False
