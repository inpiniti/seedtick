"""타이밍 드릴 도메인 예외.

라우터가 상태코드와 에러 코드를 구조화해 응답할 수 있도록 한다.
KeyError를 그대로 던지면 ``str(exc)``에 작은따옴표가 붙어 사용자에게 노출되므로
도메인 예외는 항상 사람이 읽을 수 있는 메시지를 직접 보관한다.
"""
from __future__ import annotations


class TimingError(Exception):
    """타이밍 드릴 예외의 공통 조상. ``code``로 클라이언트 분기를 돕는다."""

    status_code: int = 400
    code: str = "TIMING_ERROR"
    default_message: str = "요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요."

    def __init__(self, message: str | None = None) -> None:
        self.message = message if message is not None else self.default_message
        super().__init__(self.message)


class RoundNotFoundError(TimingError):
    status_code = 404
    code = "ROUND_NOT_FOUND"
    default_message = "라운드를 찾지 못했어요. 새 라운드를 시작해 주세요."


class RoundAlreadyEndedError(TimingError):
    status_code = 400
    code = "ROUND_ALREADY_ENDED"
    default_message = "이미 끝난 라운드예요. 다음 라운드를 시작해 주세요."


class RoundStateError(TimingError):
    status_code = 400
    code = "ROUND_STATE_ERROR"
    default_message = "지금은 그 요청을 할 수 없어요."


class RoundCreationError(TimingError):
    """후보 종목·차트를 모두 찾지 못해 라운드를 만들지 못했다 (일시적 장애)."""

    status_code = 502
    code = "ROUND_CREATION_FAILED"
    default_message = "라운드를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요."


class AiModelUnavailableError(TimingError):
    """AI 플레이어 모델(pickle/의존성)이 서버에 준비되지 않았다."""

    status_code = 503
    code = "AI_MODEL_UNAVAILABLE"
    default_message = "AI 모델이 아직 서버에 준비되지 않았어요. 직접 플레이해 주세요."


class GameSessionExpiredError(TimingError):
    status_code = 400
    code = "SESSION_EXPIRED"
    default_message = "게임 세션이 만료됐어요. 새 챌린지를 시작해 주세요."
