from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from persistent_lab.config import LabConfig
from persistent_lab.gateway import (
    GatewayClient,
    GatewayError,
    GatewayResponseError,
    daily_quota,
    extract_json_object,
    is_chat_candidate,
    normalize_gateway_url,
    select_best_model,
)


def _model(
    model_id: str,
    *,
    intelligence: float | None = 20,
    structured: bool | None = True,
    context: int = 128000,
    created: int = 100,
    **extra: Any,
) -> dict[str, Any]:
    item: dict[str, Any] = {"id": model_id, "contextLength": context, "created": created}
    if intelligence is not None:
        item["intelligenceIndex"] = intelligence
    if structured is not None:
        item["supportsStructuredOutput"] = structured
    item.update(extra)
    return item


def _config(**overrides: Any) -> LabConfig:
    base: dict[str, Any] = {
        "gateway_url": "http://gateway.test",
        "gateway_secret": "secret-token",
        "gateway_timeout_s": 5.0,
        "gateway_retries": 0,
        "gateway_retry_backoff_s": 0.5,
        "model_cache_ttl_s": 60.0,
        "output_language": "ko",
    }
    base.update(overrides)
    return LabConfig(**base)


def _json_response(**kwargs: Any) -> httpx.Response:
    return httpx.Response(200, json=kwargs)


def test_normalize_gateway_url() -> None:
    assert normalize_gateway_url("http://x:3000/") == "http://x:3000"
    assert normalize_gateway_url("http://x:3000/v1/") == "http://x:3000"
    assert normalize_gateway_url("http://x:3000/v1/models") == "http://x:3000"
    assert normalize_gateway_url("http://x:3000/v1/chat/completions") == "http://x:3000"
    assert normalize_gateway_url("  ") == ""
    assert normalize_gateway_url(None) == ""


def test_daily_quota_and_candidate_filter() -> None:
    assert daily_quota("1,000 RPD limit") == 1000
    assert daily_quota("no quota") is None
    assert daily_quota(None) is None

    assert is_chat_candidate(_model("good")) is True
    assert is_chat_candidate("nope") is False
    assert is_chat_candidate(_model("")) is False
    assert is_chat_candidate(_model("x", isSpeechGenerationModel=True)) is False
    assert is_chat_candidate(_model("x", isImageGenerationModel=True)) is False
    assert is_chat_candidate(_model("x", isTranscriptionModel=True)) is False
    assert is_chat_candidate(_model("x", outputModalities=["audio"])) is False
    assert is_chat_candidate(_model("x", inputModalities=["text", "audio"])) is False
    assert is_chat_candidate(_model("openai/tts-1")) is False
    assert is_chat_candidate(_model("my-guardrail-model")) is False
    assert is_chat_candidate(_model("x", description="500 RPD")) is False
    assert is_chat_candidate(_model("x", description="1,000 RPD")) is True
    assert is_chat_candidate(_model("x", contextLength=4096)) is False
    assert is_chat_candidate(_model("x", contextLength=8192)) is True
    assert is_chat_candidate(_model("x", contextLength=0)) is True


def test_select_best_model_ranking_and_filters() -> None:
    assert select_best_model([]) is None
    assert select_best_model(None) is None
    assert select_best_model([{"id": "tts-1"}]) is None

    models = [
        _model("low-int", intelligence=10, structured=False, context=1000000),
        _model("smart-unstructured", intelligence=50, structured=False, context=200000),
        _model("smart-structured", intelligence=40, structured=True, context=128000),
        _model("smart-structured-big", intelligence=40, structured=True, context=256000),
        _model("smart-structured-newer", intelligence=40, structured=True, context=256000, created=200),
        _model("tts-but-smart", intelligence=99, structured=True, description="10,000 RPD"),
        _model("excluded-tts", intelligence=100, structured=True, isSpeechGenerationModel=True),
    ]
    assert select_best_model(models) == "smart-structured-newer"

    # 구조화 출력 후보가 없으면 전체 후보에서 지능지수 순으로 고른다.
    only_unstructured = [
        _model("a", intelligence=10, structured=False, context=10000),
        _model("b", intelligence=30, structured=False, context=10000),
    ]
    assert select_best_model(only_unstructured) == "b"

    # 지능지수 없는 모델만 있으면 해당 후보들로 고르고, 구조화 지원을 우선한다.
    no_index = [
        _model("plain", intelligence=None, structured=False, context=500000),
        _model("structured", intelligence=None, structured=True, context=10000),
        _model("not-structured", intelligence=None, structured=False, context=999999),
    ]
    assert select_best_model(no_index) == "structured"


def test_extract_json_object_variants() -> None:
    assert extract_json_object('{"a": 1}') == {"a": 1}
    assert extract_json_object('\ufeff{"a": {"b": 2}}') == {"a": {"b": 2}}
    assert extract_json_object('```json\n{"a": 3}\n```') == {"a": 3}
    assert extract_json_object('설명 {"rationale":"x","proposal":{"n":1}} 꼬리') == {
        "rationale": "x",
        "proposal": {"n": 1},
    }
    with pytest.raises(GatewayResponseError):
        extract_json_object("")
    with pytest.raises(GatewayResponseError):
        extract_json_object("[1, 2, 3]")
    with pytest.raises(GatewayResponseError):
        extract_json_object("no json here")


def test_auto_model_selection_and_caching() -> None:
    calls: list[tuple[str, str, dict[str, str], dict[str, Any] | None]] = []
    now = [100.0]

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        calls.append((request.method, request.url.path, dict(request.headers), body))
        if request.url.path == "/v1/models":
            return _json_response(
                data=[_model("best-model", intelligence=90), _model("worse", intelligence=10)]
            )
        return _json_response(
            model="gateway-actual",
            choices=[{"message": {"content": "hello"}}],
            usage={"total_tokens": 12},
        )

    client = GatewayClient(
        _config(), transport=httpx.MockTransport(handler), clock=lambda: now[0], sleep=lambda _: None
    )
    with client:
        first = client.chat_completion([{"role": "user", "content": "hi"}], temperature=0.1)
        second = client.chat_completion([{"role": "user", "content": "again"}])
        now[0] += 61.0
        third = client.chat_completion([{"role": "user", "content": "refresh"}])

    assert first.content == "hello"
    assert first.requested_model == "best-model"
    assert first.response_model == "gateway-actual"
    assert first.auto_selected is True
    assert first.fallback_used is False
    assert first.usage == {"total_tokens": 12}
    assert second.requested_model == "best-model"
    assert third.requested_model == "best-model"
    paths = [c[1] for c in calls]
    assert paths.count("/v1/models") == 2
    assert paths.count("/v1/chat/completions") == 3
    chat_headers = calls[1][2]
    assert chat_headers["authorization"] == "Bearer secret-token"
    assert chat_headers["x-output-language"] == "ko"
    assert calls[1][3]["model"] == "best-model"
    assert calls[1][3]["temperature"] == 0.1
    assert calls[1][3]["max_tokens"] == 2048
    assert calls[1][3]["stream"] is False


def test_pinned_model_never_falls_back() -> None:
    calls: list[tuple[str, str, dict[str, Any] | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        calls.append((request.method, request.url.path, body))
        return httpx.Response(400, text="bad model")

    client = GatewayClient(
        _config(gateway_model="pinned-1"), transport=httpx.MockTransport(handler)
    )
    with client:
        assert client.select_best_model() == "pinned-1"
        with pytest.raises(GatewayError):
            client.chat_completion([{"role": "user", "content": "hi"}])
    assert len(calls) == 1
    assert calls[0][0] == "POST"
    assert calls[0][1] == "/v1/chat/completions"
    assert calls[0][2]["model"] == "pinned-1"


def test_explicit_model_argument_overrides_config() -> None:
    seen: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return _json_response(choices=[{"message": {"content": '{"answer": 7}'}}])

    client = GatewayClient(
        _config(gateway_model="pinned-1"), transport=httpx.MockTransport(handler)
    )
    with client:
        result = client.chat_json([{"role": "user", "content": "hi"}], model="explicit-2")
    assert result[0] == {"answer": 7}
    assert seen[0]["model"] == "explicit-2"
    assert seen[0]["response_format"] == {"type": "json_object"}


def test_catalog_failure_omits_model() -> None:
    calls: list[tuple[str, str, dict[str, Any] | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        calls.append((request.method, request.url.path, body))
        if request.url.path == "/v1/models":
            return httpx.Response(500, text="down")
        return _json_response(choices=[{"message": {"content": "ok"}}])

    client = GatewayClient(_config(), transport=httpx.MockTransport(handler))
    with client:
        result = client.chat_completion([{"role": "user", "content": "hi"}])
    assert result.content == "ok"
    assert result.requested_model is None
    assert result.auto_selected is True
    assert [c[1] for c in calls] == ["/v1/models", "/v1/chat/completions"]
    assert "model" not in calls[1][2]


def test_auto_selected_failure_falls_back_without_model() -> None:
    calls: list[dict[str, Any] | None] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/models":
            return _json_response(data=[_model("best-model")])
        body = json.loads(request.content)
        calls.append(body)
        if "model" in body:
            return httpx.Response(500, text="model failure")
        return _json_response(choices=[{"message": {"content": "fallback ok"}}])

    client = GatewayClient(_config(), transport=httpx.MockTransport(handler))
    with client:
        result = client.chat_completion([{"role": "user", "content": "hi"}])
    assert result.content == "fallback ok"
    assert result.fallback_used is True
    assert result.auto_selected is True
    assert result.requested_model is None
    assert len(calls) == 2
    assert calls[0]["model"] == "best-model"
    assert "model" not in calls[1]


def test_fallback_failure_raises_gateway_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/models":
            return _json_response(data=[_model("best-model")])
        return httpx.Response(503, text="down")

    client = GatewayClient(_config(), transport=httpx.MockTransport(handler))
    with client, pytest.raises(GatewayError):
        client.chat_completion([{"role": "user", "content": "hi"}])


def test_retries_on_retryable_status_and_network_error() -> None:
    sleeps: list[float] = []
    attempts = {"n": 0}
    requests_seen = {"n": 0}

    def handler_429(request: httpx.Request) -> httpx.Response:
        requests_seen["n"] += 1
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(429, text="rate limited")
        if attempts["n"] == 2:
            return httpx.Response(503, text="busy")
        return _json_response(choices=[{"message": {"content": "finally"}}])

    client = GatewayClient(
        _config(gateway_model="pinned-1", gateway_retries=2),
        transport=httpx.MockTransport(handler_429),
        sleep=sleeps.append,
    )
    with client:
        result = client.chat_completion([{"role": "user", "content": "hi"}])
    assert result.content == "finally"
    assert requests_seen["n"] == 3
    assert sleeps == [0.5, 1.0]

    net_attempts = {"n": 0}

    def handler_network(request: httpx.Request) -> httpx.Response:
        net_attempts["n"] += 1
        if net_attempts["n"] == 1:
            raise httpx.ConnectError("connect failed", request=request)
        return _json_response(choices=[{"message": {"content": "recovered"}}])

    client = GatewayClient(
        _config(gateway_model="pinned-1", gateway_retries=1),
        transport=httpx.MockTransport(handler_network),
        sleep=lambda _: None,
    )
    with client:
        result = client.chat_completion([{"role": "user", "content": "hi"}])
    assert result.content == "recovered"
    assert net_attempts["n"] == 2


def test_non_retryable_status_raises_immediately() -> None:
    seen = {"n": 0}
    slept: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen["n"] += 1
        return httpx.Response(401, text="unauthorized")

    client = GatewayClient(
        _config(gateway_model="pinned-1", gateway_retries=3),
        transport=httpx.MockTransport(handler),
        sleep=slept.append,
    )
    with client, pytest.raises(GatewayError):
        client.chat_completion([{"role": "user", "content": "hi"}])
    assert seen["n"] == 1
    assert slept == []


def test_chat_response_error_shapes() -> None:
    def empty_choices(_request: httpx.Request) -> httpx.Response:
        return _json_response(choices=[])

    client = GatewayClient(_config(), transport=httpx.MockTransport(empty_choices))
    with client, pytest.raises(GatewayError):
        client.chat_completion([{"role": "user", "content": "hi"}])

    def empty_content(_request: httpx.Request) -> httpx.Response:
        return _json_response(choices=[{"message": {"content": "  "}}])

    client = GatewayClient(_config(), transport=httpx.MockTransport(empty_content))
    with client, pytest.raises(GatewayResponseError):
        client.chat_completion([{"role": "user", "content": "hi"}])

    def bad_json(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="not json")

    client = GatewayClient(_config(), transport=httpx.MockTransport(bad_json))
    with client, pytest.raises(GatewayResponseError):
        client.chat_completion([{"role": "user", "content": "hi"}])


def test_chat_json_and_list_models_list_shape() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/models":
            return httpx.Response(200, json=[_model("m1")])
        return _json_response(choices=[{"message": {"content": '{"answer": 42}'}}])

    client = GatewayClient(
        _config(gateway_model="m1"), transport=httpx.MockTransport(handler)
    )
    with client:
        assert [m["id"] for m in client.list_models()] == ["m1"]
        payload, result = client.chat_json([{"role": "user", "content": "json plz"}])
    assert payload == {"answer": 42}
    assert result.content == '{"answer": 42}'
