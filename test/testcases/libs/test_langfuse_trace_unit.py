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

import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

pytestmark = pytest.mark.p2

MODULE_PATH = Path(__file__).resolve().parents[3] / "common" / "langfuse_trace.py"
VALID_TRACE_ID = "0123456789abcdef0123456789abcdef"


def _load_module():
    spec = importlib.util.spec_from_file_location("langfuse_trace_under_test", MODULE_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


trace = _load_module()


class _FakeSpan:
    def __init__(self, name):
        self.name = name
        self.updates = []
        self.ended = False

    def update(self, **kwargs):
        self.updates.append(kwargs)
        return self

    def end(self, **kwargs):
        self.ended = True
        return self


class _FakeClient:
    def __init__(self, fail_start=False):
        self.start_calls = []
        self.spans = []
        self.scores = []
        self.fail_start = fail_start

    def start_observation(self, **kwargs):
        if self.fail_start:
            raise RuntimeError("langfuse down")
        self.start_calls.append(kwargs)
        span = _FakeSpan(kwargs["name"])
        self.spans.append(span)
        return span

    def create_trace_id(self):
        return "f" * 32

    def create_score(self, **kwargs):
        self.scores.append(kwargs)


def _bundle(client=None, trace_id=VALID_TRACE_ID):
    return SimpleNamespace(langfuse=client, trace_context={"trace_id": trace_id} if trace_id else {})


def test_normalize_accepts_hex_and_dashed_uuid():
    assert trace.normalize_trace_id(VALID_TRACE_ID) == VALID_TRACE_ID
    assert trace.normalize_trace_id("01234567-89ab-cdef-0123-456789abcdef") == VALID_TRACE_ID
    assert trace.normalize_trace_id("  " + VALID_TRACE_ID.upper() + " ") == VALID_TRACE_ID


@pytest.mark.parametrize("raw", [None, "", "abc", "z" * 32, VALID_TRACE_ID[:-1], 12345])
def test_normalize_rejects_malformed_ids(raw):
    assert trace.normalize_trace_id(raw) is None


def test_trace_context_prefers_business_id_and_falls_back():
    client = _FakeClient()
    assert trace.trace_context_for(client, VALID_TRACE_ID) == {"trace_id": VALID_TRACE_ID}
    assert trace.trace_context_for(client, "not-a-trace") == {"trace_id": "f" * 32}
    assert trace.trace_context_for(None, VALID_TRACE_ID) == {}


def test_span_is_noop_without_client_or_trace_id():
    with trace.trace_span(_bundle(None), "retrieval", input={"q": "x"}) as span:
        span.update(output={"chunks": 0})
        span.end()
    with trace.trace_span(_bundle(_FakeClient(), trace_id=None), "retrieval") as span:
        span.update(output={"chunks": 0})


def test_span_creates_observation_on_the_bundle_trace():
    client = _FakeClient()
    with trace.trace_span(_bundle(client), "retrieval", as_type="retriever", input={"q": "x"}, metadata={"k": "v"}) as span:
        span.update(output={"chunk_count": 3})

    assert client.start_calls[0]["trace_context"] == {"trace_id": VALID_TRACE_ID}
    assert client.start_calls[0]["as_type"] == "retriever"
    assert client.start_calls[0]["name"] == "retrieval"
    assert client.start_calls[0]["input"] == {"q": "x"}
    assert client.start_calls[0]["metadata"] == {"k": "v"}
    assert client.spans[0].updates == [{"output": {"chunk_count": 3}}]
    assert client.spans[0].ended is True


def test_span_ends_and_marks_error_when_block_raises():
    client = _FakeClient()
    with pytest.raises(ValueError):
        with trace.trace_span(_bundle(client), "rerank"):
            raise ValueError("boom")

    assert client.spans[0].updates[0]["level"] == "ERROR"
    assert "boom" in client.spans[0].updates[0]["status_message"]
    assert client.spans[0].ended is True


def test_span_does_not_break_call_site_when_start_fails():
    client = _FakeClient(fail_start=True)
    with trace.trace_span(_bundle(client), "retrieval") as span:
        span.update(output={"ok": True})
    assert client.start_calls == []


def test_report_score_sends_boolean_score(monkeypatch):
    client = _FakeClient()
    monkeypatch.setattr(trace, "client_from_keys", lambda keys: client)

    assert trace.report_score(
        object(), trace_id=VALID_TRACE_ID, name="user_feedback", value=1.0, comment="helpful"
    )
    assert client.scores == [
        {
            "name": "user_feedback",
            "value": 1.0,
            "trace_id": VALID_TRACE_ID,
            "data_type": "BOOLEAN",
            "comment": "helpful",
        }
    ]


def test_report_score_skips_invalid_trace_id(monkeypatch):
    client = _FakeClient()
    monkeypatch.setattr(trace, "client_from_keys", lambda keys: client)

    assert trace.report_score(object(), trace_id="nope", name="user_feedback", value=1.0) is False
    assert client.scores == []


def test_report_score_swallows_client_errors(monkeypatch):
    class _Boom(_FakeClient):
        def create_score(self, **kwargs):
            raise RuntimeError("ingestion down")

    monkeypatch.setattr(trace, "client_from_keys", lambda keys: _Boom())
    assert trace.report_score(object(), trace_id=VALID_TRACE_ID, name="user_feedback", value=0.0) is False
