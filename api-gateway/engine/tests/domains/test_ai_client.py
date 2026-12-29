"""
AiGatewayClient (게이트웨이 전용 얇은 클라이언트) 단위 테스트.

구 직접 호출(슬롯 로테이션/모델 로테이션/OpenCode shim 분기) 테스트는
게이트웨이 이관과 함께 제거했고, 게이트웨이 경유 동작만 검증한다.
"""
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

import app.domains.report.ai_client as ai_client_mod
from app.domains.report.ai_client import AiGatewayClient
from app.domains.report.datapack_builder import DataPackBuilder
from app.domains.report.models import BalanceSheetRow, StockDataPack, ValuationRow
from app.domains.report.personas.prompts import GURU_PERSONAS, build_persona_prompt

GW = "https://gw.example.com"


def _json_resp(content: str, finish_reason: str = "stop", status: int = 200) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status
    resp.json.return_value = {
        "choices": [{"message": {"content": content}, "finish_reason": finish_reason}]
    }
    resp.aread = AsyncMock(return_value=b"error-body")
    return resp


def test_ai_client_gateway_mode_selection(monkeypatch):
    monkeypatch.setattr(ai_client_mod.settings, "AI_GATEWAY_URL", GW)
    monkeypatch.setattr(ai_client_mod.settings, "AI_GATEWAY_SECRET", "gw-secret")

    client = AiGatewayClient()
    assert client.use_direct is False
    assert client.base_url == GW
    assert client.url == f"{GW}/v1/chat/completions"
    assert client.secret == "gw-secret"

    # /v1/chat/completions가 붙은 URL로 설정해도 정규화된다
    client2 = AiGatewayClient(base_url=f"{GW}/v1/chat/completions")
    assert client2.base_url == GW
    assert client2.url == f"{GW}/v1/chat/completions"

    # 명시 모델이 우선하고, 없으면 설정 기본 모델
    assert AiGatewayClient(model="m1").model == "m1"
    monkeypatch.setattr(ai_client_mod.settings, "AI_GATEWAY_MODEL", "cfg-model")
    assert AiGatewayClient().model == "cfg-model"


@pytest.mark.asyncio
async def test_ai_client_gateway_chat_success():
    client = AiGatewayClient(base_url=GW, secret="gw-secret", max_tokens=4096)
    resp = _json_resp("성공적인 분석 결과입니다.")

    with patch("httpx.AsyncClient.post", new_callable=AsyncMock, return_value=resp) as mock_post:
        result = await client.chat("종목을 분석해줘", model_override="test-model")

        assert result == "성공적인 분석 결과입니다."
        mock_post.assert_awaited_once()
        url = mock_post.call_args.args[0]
        assert url == f"{GW}/v1/chat/completions"
        payload = mock_post.call_args.kwargs["json"]
        headers = mock_post.call_args.kwargs["headers"]
        assert payload["model"] == "test-model"
        assert payload["max_tokens"] == 4096
        assert payload["stream"] is True
        assert headers["Authorization"] == "Bearer gw-secret"


@pytest.mark.asyncio
async def test_ai_client_error_obj_and_empty_choices_retry():
    client = AiGatewayClient(base_url=GW, secret="s")

    resp_error_obj = MagicMock()
    resp_error_obj.status_code = 200
    resp_error_obj.json.return_value = {"error": {"code": 503, "message": "Upstream unavailable"}}

    resp_empty_choices = MagicMock()
    resp_empty_choices.status_code = 200
    resp_empty_choices.json.return_value = {"choices": []}
    resp_empty_choices.text = '{"choices": []}'

    resp_success = _json_resp("재시도 후 성공")

    with (
        patch("httpx.AsyncClient.post", new_callable=AsyncMock, side_effect=[resp_error_obj, resp_empty_choices, resp_success]),
        patch("asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await client.chat("테스트")
        assert result == "재시도 후 성공"


@pytest.mark.asyncio
async def test_ai_client_reasoning_content_fallback():
    client = AiGatewayClient(base_url=GW, secret="s")

    resp = MagicMock()
    resp.status_code = 200
    resp.json.return_value = {
        "choices": [
            {
                "message": {"content": "", "reasoning_content": "사고 과정이지만 응답 본문으로 채택됨"},
                "finish_reason": "stop",
            }
        ]
    }

    with patch("httpx.AsyncClient.post", new_callable=AsyncMock, return_value=resp):
        result = await client.chat("테스트")
        assert result == "사고 과정이지만 응답 본문으로 채택됨"


@pytest.mark.asyncio
async def test_ai_client_wrapped_data_response():
    client = AiGatewayClient(base_url=GW, secret="s")

    resp = MagicMock()
    resp.status_code = 200
    resp.json.return_value = {
        "data": {
            "choices": [{"message": {"content": "언래핑 성공 응답"}, "finish_reason": "stop"}],
            "usage": {"total_tokens": 50},
        }
    }

    with patch("httpx.AsyncClient.post", new_callable=AsyncMock, return_value=resp):
        result = await client.chat("테스트 프롬프트")
        assert result == "언래핑 성공 응답"


@pytest.mark.asyncio
async def test_ai_client_real_streaming_sse_chunks():
    """실시간 SSE 스트리밍 토큰 누적 수집 + on_delta 콜백 검증"""
    import contextlib

    client = AiGatewayClient(base_url=GW, secret="s")

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp._is_stream = True

    sse_lines = [
        'data: {"choices": [{"delta": {"content": "안녕"}, "finish_reason": null}]}',
        'data: {"choices": [{"delta": {"content": "하세요 "}, "finish_reason": null}]}',
        'data: {"choices": [{"delta": {"content": "Reportist!"}, "finish_reason": "stop"}]}',
        'data: [DONE]',
    ]

    async def _mock_aiter():
        for line in sse_lines:
            yield line

    mock_resp.aiter_lines = _mock_aiter

    @contextlib.asynccontextmanager
    async def mock_stream(*args, **kwargs):
        yield mock_resp

    deltas: list[tuple[str, str]] = []
    with patch("httpx.AsyncClient.stream", side_effect=mock_stream) as mock_st:
        result = await client.chat("인사해줘", on_delta=lambda k, t: deltas.append((k, t)))
        assert result == "안녕하세요 Reportist!"
        mock_st.assert_called_once()
        call_kwargs = mock_st.call_args.kwargs
        assert call_kwargs["json"]["stream"] is True
        assert call_kwargs["headers"]["Accept"] == "text/event-stream"
        assert deltas[-1] == ("content", "안녕하세요 Reportist!")


@pytest.mark.asyncio
async def test_ai_client_read_timeout_retry():
    """ReadTimeout 발생 시 백오프 후 재시도해 성공한다 (모델 교체 없음)."""
    import contextlib

    client = AiGatewayClient(base_url=GW, secret="s")

    mock_resp_success = MagicMock()
    mock_resp_success.status_code = 200
    mock_resp_success._is_stream = True

    async def _mock_aiter():
        yield 'data: {"choices": [{"delta": {"content": "재시도 성공"}, "finish_reason": "stop"}]}'
        yield 'data: [DONE]'

    mock_resp_success.aiter_lines = _mock_aiter

    call_count = 0

    @contextlib.asynccontextmanager
    async def mock_stream(method, url, **kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            raise httpx.ReadTimeout("The read operation timed out (20s TTFT)")
        yield mock_resp_success

    with (
        patch("httpx.AsyncClient.stream", side_effect=mock_stream),
        patch("asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await client.chat("분석해줘")
        assert result == "재시도 성공"
        assert call_count == 2


@pytest.mark.asyncio
async def test_ai_client_opencode_model_routes_to_gateway():
    """opencode/* 모델도 analyzer가 아닌 게이트웨이로 전달된다 (브릿지는 gateway가 소유)."""
    import contextlib

    client = AiGatewayClient(base_url=GW, secret="gw-secret")
    calls: list[tuple[str, dict]] = []

    resp_ok = MagicMock()
    resp_ok.status_code = 200
    resp_ok._is_stream = True

    async def _aiter():
        yield 'data: {"choices": [{"delta": {"reasoning": "영상 확인 중"}, "finish_reason": null}]}'
        yield 'data: {"choices": [{"delta": {"content": "{\\"segments\\": []}"}, "finish_reason": "stop"}]}'
        yield "data: [DONE]"

    resp_ok.aiter_lines = _aiter

    @contextlib.asynccontextmanager
    async def mock_stream(method, url, **kwargs):
        calls.append((url, kwargs["headers"]))
        yield resp_ok

    deltas: list[tuple[str, str]] = []
    with patch("httpx.AsyncClient.stream", side_effect=mock_stream):
        result = await client.chat_messages(
            messages=[{"role": "user", "content": [{"type": "text", "text": "분석"}]}],
            model_override="opencode/hy4-flash-free",
            on_delta=lambda k, t: deltas.append((k, t)),
        )

    assert result == '{"segments": []}'
    assert calls == [(f"{GW}/v1/chat/completions", {"Content-Type": "application/json", "Accept": "text/event-stream", "User-Agent": "OpenCode/1.0.0", "Authorization": "Bearer gw-secret"})]
    assert ("reasoning", "영상 확인 중") in deltas
    assert ("content", '{"segments": []}') in deltas


def test_stitch_responses():
    """_stitch_responses의 미사여구 제거, 중복 오버랩 제거, 자연스러운 결합 검증"""
    from app.domains.report.ai_client import _stitch_responses

    # 1. 서두 미사여구 제거
    prev1 = "삼성전자의 3분기 실적은 영업이익이 크게 증가했습니다."
    next1 = "네, 이어서 작성하겠습니다.\n\n또한 파운드리 부문에서도 가시적인 성과가 기대됩니다."
    res1 = _stitch_responses(prev1, next1)
    assert "네, 이어서" not in res1
    assert "파운드리 부문에서도" in res1
    assert res1.startswith("삼성전자의 3분기 실적은 영업이익이 크게 증가했습니다. 또한 파운드리")

    # 2. 접합부 중복(Overlap) 제거
    prev2 = "글로벌 빅테크 기업들의 인공지능 서버 투자 확대로 HBM 수요가 급증하고 있으며,"
    next2 = "HBM 수요가 급증하고 있으며, 이에 따라 공급 부족 현상이 심화되고 있습니다."
    res2 = _stitch_responses(prev2, next2)
    assert res2 == "글로벌 빅테크 기업들의 인공지능 서버 투자 확대로 HBM 수요가 급증하고 있으며, 이에 따라 공급 부족 현상이 심화되고 있습니다."

    # 3. 단어 중간에서 잘린 경우 (단어 쪼개짐)
    prev3 = "주요 제품군으로는 차세대 메모"
    next3 = "리 반도체와 초미세 공정 칩이 있습니다."
    res3 = _stitch_responses(prev3, next3)
    assert res3 == "주요 제품군으로는 차세대 메모리 반도체와 초미세 공정 칩이 있습니다."


@pytest.mark.asyncio
async def test_ai_client_pinned_model_continuation_success():
    """pin_model=True 상태에서 finish_reason=length 발생 시 동일 게이트웨이로 이어받아 완성 검증"""
    client = AiGatewayClient(base_url=GW, secret="s")

    long_part1 = "현재 해당 기업의 영업이익은 전년 동기 대비 25% 이상 성장세를 기록하며 시장 예상치를 상회했습니다. 특히 핵심 사업부의 "
    resp_part1 = _json_resp(long_part1, finish_reason="length")

    part2 = "수익성 개선이 두드러졌으며, 하반기에도 이러한 추세가 이어질 것으로 전망됩니다."
    resp_part2 = _json_resp(part2)

    with patch(
        "httpx.AsyncClient.post",
        new_callable=AsyncMock,
        side_effect=[resp_part1, resp_part2],
    ) as mock_post:
        result = await client.chat("보고서 작성 요청", pin_model=True)

    assert result == long_part1 + part2
    assert mock_post.call_count == 2
    # 이어받기도 같은 모델로 게이트웨이에 재요청한다
    second_payload = mock_post.call_args_list[1].kwargs["json"]
    assert second_payload["model"] == mock_post.call_args_list[0].kwargs["json"]["model"]


@pytest.mark.asyncio
async def test_ai_client_continuation_failure_returns_partial():
    """이어받기가 실패하면 지금까지 누적된 본문을 반환한다 (파이프라인 중단 방지)."""
    client = AiGatewayClient(base_url=GW, secret="s")

    part1 = "충분히 긴 텍스트 " * 10
    resp_part1 = _json_resp(part1, finish_reason="length")
    resp_fail = _json_resp("", status=500)

    calls: list[int] = []

    async def _post_side_effect(*args, **kwargs):
        calls.append(1)
        return resp_part1 if len(calls) == 1 else resp_fail

    with (
        patch("httpx.AsyncClient.post", new_callable=AsyncMock, side_effect=_post_side_effect),
        patch("asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await client.chat("보고서 작성 요청", pin_model=True)

    assert result == part1.strip()


@pytest.mark.asyncio
async def test_ai_client_missing_gateway_url_raises(monkeypatch):
    monkeypatch.setattr(ai_client_mod.settings, "AI_GATEWAY_URL", "")
    client = AiGatewayClient()
    with pytest.raises(RuntimeError, match="AI_GATEWAY_URL"):
        await client.chat("hi")


def test_guru_personas_coverage():
    # 13인의 거장 및 뉴욕주민/찰리멍거가 모두 포함되어 있는지 확인
    expected_gurus = [
        "워런-버핏", "찰리-멍거", "뉴욕주민", "피터-린치", "필립-피셔",
        "벤저민-그레이엄", "세스-클라먼", "조엘-그린블라트", "존-템플턴",
        "앙드레-코스톨라니", "마이클-버리", "모니시-파브라이", "잭-슈웨거",
        "애스워스-다모다란",
    ]
    for guru in expected_gurus:
        assert guru in GURU_PERSONAS
        info = GURU_PERSONAS[guru]
        assert "philosophy" in info
        assert "focus" in info
        assert len(info["focus"]) > 20  # 상세한 체크리스트가 존재하는지 확인

    # 프롬프트 생성 테스트
    prompt = build_persona_prompt("워런-버핏", "# 가상의 데이터팩")
    assert "워런 버핏" in prompt
    assert "경제적 해자" in prompt
    assert "# 가상의 데이터팩" in prompt
    # 300자 제한 규칙이 사라졌는지 확인
    assert "300자 이내로 엄격히 제한" not in prompt


def test_datapack_builder_renders_ir_schedule():
    dp_builder = DataPackBuilder()
    dp = StockDataPack(
        ticker="TSM",
        company_name="Taiwan Semiconductor",
        date="2026-09-29",
        current_price=175.0,
        overview="파운드리 반도체 제조 기업",
        balance_sheet=BalanceSheetRow(),
        valuation=ValuationRow(current_price=175.0),
        ir_schedule={
            "차기 실적 발표 예정일": "2026-10-15",
            "배당 기준일(Ex-Dividend)": "2026-09-12",
        },
        news_items=[
            {"title": "TSMC 2nm 수율 급증 발표", "publisher": "Bloomberg", "published_at": "2026-09-28 10:00"}
        ],
    )
    md = dp_builder._render_markdown(dp)
    assert "## 5. 최신 주요 뉴스 및 IR 일정 (Catalysts & Events)" in md
    assert "차기 실적 발표 예정일" in md
    assert "2026-10-15" in md
    assert "TSMC 2nm 수율 급증 발표" in md
