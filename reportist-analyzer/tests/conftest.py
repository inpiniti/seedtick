import logging
import os
import sys

import pytest

# 프로젝트 루트를 sys.path에 추가
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))


@pytest.fixture(autouse=True)
def default_legacy_timing_ai_model(monkeypatch):
    """기존 AI 플레이어 테스트는 레거시 모델 스텁을 전제로 하므로 기본값을 legacy로 둔다.

    ratio5 경로를 검증하는 테스트는 monkeypatch.setenv("TIMING_AI_MODEL", "ratio5")로 덮어쓴다.
    """
    if "TIMING_AI_MODEL" not in os.environ:
        monkeypatch.setenv("TIMING_AI_MODEL", "legacy")


@pytest.fixture(autouse=True)
def suppress_supabase_log_handler():
    """테스트 실행 중 SupabaseLogHandler를 루트 로거에서 제거하여
    실제 Supabase DB로 테스트 로그가 전송되지 않도록 격리한다."""
    from app.domains.error_log.handlers import SupabaseLogHandler

    root_logger = logging.getLogger()
    removed: list[tuple[logging.Logger, logging.Handler]] = []

    # 루트 로거 및 모든 하위 로거에서 SupabaseLogHandler 수집 후 제거
    for _name, lgr in list(logging.Logger.manager.loggerDict.items()):
        if not isinstance(lgr, logging.Logger):
            continue
        for handler in list(lgr.handlers):
            if isinstance(handler, SupabaseLogHandler):
                lgr.removeHandler(handler)
                removed.append((lgr, handler))

    for handler in list(root_logger.handlers):
        if isinstance(handler, SupabaseLogHandler):
            root_logger.removeHandler(handler)
            removed.append((root_logger, handler))

    yield

    # 테스트 종료 후 핸들러 복원
    for lgr, handler in removed:
        lgr.addHandler(handler)

