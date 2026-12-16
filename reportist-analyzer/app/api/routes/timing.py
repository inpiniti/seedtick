"""타이밍 연습 API 라우트.

모의 매수·매도만 사용하며 브로커/주문 발주는 일체 없다 (docs/rules/safety-rules.md).
비즈니스 로직은 TimingService에만 둔다.
"""
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

from app.domains.timing.errors import TimingError
from app.domains.timing.feedback import check_rate_limit, send_feedback
from app.domains.timing.models import (
    BenchmarkResponse,
    BenchmarksResponse,
    DecisionRequest,
    FeedbackRequest,
    FeedbackResponse,
    GameSession,
    GameStartRequest,
    LeaderboardPeriod,
    LeaderboardResponse,
    MyProfileResponse,
    NicknameCheckResponse,
    NicknameRecoveryRequest,
    NicknameRecoveryResponse,
    PauseRequest,
    PlayerStatsResponse,
    RecordCreateRequest,
    RecordResponse,
    RecordUpdateRequest,
    RoundCreated,
    RoundRequest,
    TierLeaderboardResponse,
    ViewResponse,
)
from app.domains.timing.service import timing_service

router = APIRouter(prefix="/api/timing", tags=["timing"])


def _timing_error(exc: TimingError) -> JSONResponse:
    """도메인 예외를 ``detail`` 문자열 + ``code`` 구조로 응답한다.

    기존 클라이언트는 ``detail``만 읽으므로 하위 호환을 유지하고, 새 클라이언트는
    ``code``로 라운드 소실/세션 만료를 구분해 복구 UX를 결정한다.
    """
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "code": exc.code},
    )


@router.get(
    "/benchmark",
    response_model=BenchmarkResponse,
    summary="S&P 500 기간별 상승률 (최종 승패 기준, 기본 10년)",
)
async def get_benchmark(years: int = 10) -> BenchmarkResponse:
    if years not in (1, 3, 5, 10):
        raise HTTPException(status_code=400, detail="기간은 1 / 3 / 5 / 10년만 선택할 수 있어요.")
    try:
        return await timing_service.benchmark(years)  # type: ignore[arg-type]
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"벤치마크를 불러오지 못했어요: {exc}") from exc


@router.get(
    "/benchmarks",
    response_model=BenchmarksResponse,
    summary="S&P 500 1/3/5/10년 상승률 일괄 조회",
)
async def get_benchmarks() -> BenchmarksResponse:
    try:
        return await timing_service.benchmarks()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"벤치마크를 불러오지 못했어요: {exc}") from exc


@router.post("/games", response_model=GameSession, summary="무로그인 챌린지 게임 세션 시작")
async def start_game(request: GameStartRequest | None = None) -> GameSession:
    years = request.challenge_years if request else 3
    mode = request.mode if request else "1s"
    client_id = request.client_id if request else None
    return timing_service.start_game(years=years, mode=mode, client_id=client_id)


@router.post("/rounds", response_model=RoundCreated, summary="타이밍 연습 라운드 시작 (과거 봉만 제공)")
async def create_round(request: RoundRequest | None = None) -> RoundCreated:
    try:
        interval = request.interval if request else "5m"
        mode = request.mode if request else "1s"
        capital_krw = request.capital_krw if request else None
        game_token = request.game_token if request else None
        return await timing_service.create_round(
            interval=interval,
            capital_krw=capital_krw,
            mode=mode,
            game_token=game_token,
        )
    except TimingError as exc:
        return _timing_error(exc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"라운드를 만들지 못했어요: {exc}") from exc


@router.post(
    "/rounds/{round_id}/advance",
    response_model=ViewResponse,
    summary="수동 모드에서 다음 봉 직접 진행",
)
async def advance_round(round_id: str) -> ViewResponse:
    try:
        return await timing_service.advance(round_id)
    except TimingError as exc:
        return _timing_error(exc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/rounds/{round_id}/pause",
    response_model=ViewResponse,
    summary="자동 진행 시계 일시정지/재개 (정지 중에는 매매 불가)",
)
async def pause_round(round_id: str, request: PauseRequest) -> ViewResponse:
    try:
        return await timing_service.set_paused(round_id, request.paused)
    except TimingError as exc:
        return _timing_error(exc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/rounds/{round_id}/view", response_model=ViewResponse, summary="서버 시계 기준 새 봉 조회")
async def view_round(round_id: str) -> ViewResponse:
    try:
        return await timing_service.view(round_id)
    except TimingError as exc:
        return _timing_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/rounds/{round_id}/decision",
    response_model=ViewResponse,
    summary="매수·매도·패스 결정 (매도·패스 시에만 해답 공개)",
)
async def decide_round(round_id: str, request: DecisionRequest) -> ViewResponse:
    try:
        return await timing_service.decide(
            round_id, request.action, elapsed_bars=request.elapsed_bars
        )
    except TimingError as exc:
        return _timing_error(exc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post(
    "/rounds/{round_id}/ai-step",
    response_model=ViewResponse,
    summary="AI 플레이어 한 걸음 (모델이 매수·매도·대기 판단, 일봉 전용)",
)
async def ai_step_round(round_id: str) -> ViewResponse:
    try:
        return await timing_service.ai_step(round_id)
    except TimingError as exc:
        return _timing_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/records", response_model=RecordResponse, summary="완주 기록 등록 (승·패 모두, 자동)")
async def create_record(request: RecordCreateRequest) -> RecordResponse:
    try:
        return await timing_service.save_record(request.game_token, request.nickname)
    except TimingError as exc:
        return _timing_error(exc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"기록을 저장하지 못했어요: {exc}") from exc


@router.patch("/records/{game_id}", response_model=RecordResponse, summary="완주 기록 닉네임 수정")
async def patch_record(game_id: str, request: RecordUpdateRequest) -> RecordResponse:
    try:
        return await timing_service.update_nickname(game_id, request.game_token, request.nickname)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"닉네임을 수정하지 못했어요: {exc}") from exc


@router.get("/leaderboard", response_model=LeaderboardResponse, summary="기간별 타이밍 드릴 순위표")
async def get_leaderboard(
    years: int = 3,
    period: LeaderboardPeriod = "all",
    game_id: str | None = None,
) -> LeaderboardResponse:
    if years not in (1, 3, 5, 10):
        raise HTTPException(status_code=400, detail="기간은 1 / 3 / 5 / 10년만 선택할 수 있어요.")
    try:
        return timing_service.leaderboard(years, period, game_id)  # type: ignore[arg-type]
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"순위표를 불러오지 못했어요: {exc}") from exc


@router.get(
    "/rank/me",
    response_model=MyProfileResponse,
    summary="기기에 연결된 누적 티어 프로필",
)
async def get_my_rank(client_id: str | None = None) -> MyProfileResponse:
    return timing_service.my_profile(client_id)


@router.get(
    "/rank/leaderboard",
    response_model=TierLeaderboardResponse,
    summary="누적 LP 기준 티어 순위표",
)
async def get_tier_leaderboard(
    client_id: str | None = None,
    limit: int = 100,
) -> TierLeaderboardResponse:
    return timing_service.tier_leaderboard(client_id, limit)


@router.get(
    "/nickname/check",
    response_model=NicknameCheckResponse,
    summary="닉네임 사용 가능 여부",
)
async def check_nickname(nickname: str, client_id: str | None = None) -> NicknameCheckResponse:
    return timing_service.nickname_check(nickname, client_id)


@router.post(
    "/nickname/recover",
    response_model=NicknameRecoveryResponse,
    summary="복구 코드로 닉네임 누적 티어를 새 기기에 연결",
)
async def recover_nickname(request: NicknameRecoveryRequest) -> NicknameRecoveryResponse:
    return timing_service.recover_nickname(
        request.nickname, request.recovery_code, request.client_id
    )


@router.get(
    "/players/{nickname}",
    response_model=PlayerStatsResponse,
    summary="닉네임별 공개 통계 (로그인 없이 누구나 열람 가능)",
)
async def get_player_stats(nickname: str, years: int | None = None) -> PlayerStatsResponse:
    if years is not None and years not in (1, 3, 5, 10):
        raise HTTPException(status_code=400, detail="기간은 1 / 3 / 5 / 10년만 선택할 수 있어요.")
    try:
        return timing_service.player_stats(nickname, years)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"통계를 불러오지 못했어요: {exc}") from exc


@router.post("/feedback", response_model=FeedbackResponse, summary="개발자 피드백 전송 (이메일·Discord)")
async def post_feedback(request: Request, payload: FeedbackRequest) -> FeedbackResponse:
    # 숨겨진 입력칸이 채워지면 봇으로 보고 조용히 성공 처리한다.
    if payload.website.strip():
        return FeedbackResponse(ok=True, delivered=False, message="피드백을 보냈어요.")
    check_rate_limit(request.client.host if request.client else "unknown")
    delivered = await send_feedback(payload)
    return FeedbackResponse(ok=True, delivered=delivered, message="소중한 의견을 보냈어요!")
