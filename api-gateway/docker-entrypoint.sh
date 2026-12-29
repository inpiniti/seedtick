#!/bin/sh
# api-gateway 컨테이너 진입점:
#   1) 분석 엔진(FastAPI, engine/)을 127.0.0.1:8000에만 띄운다.
#   2) API 게이트웨이(Bun/Elysia)를 공개 포트(PORT)에 띄운다.
set -eu

ENGINE_PORT="${ANALYZER_ENGINE_PORT:-8000}"
ENGINE_URL="${ANALYZER_ENGINE_URL:-http://127.0.0.1:${ENGINE_PORT}}"

# 엔진은 API 게이트웨이와 다른 이름(AI_GATEWAY_*)의 환경변수를 읽는다.
# Space Secret을 한 번만 설정해도 되도록 게이트웨이 변수에서 기본값을 채운다.
# 시크릿 우선순위는 api-gateway/src/config/env.ts와 동일하게
# REPORTIST_AI_GATEWAY_SECRET → GATEWAY_SECRET 순서로 폴백한다.
if [ -z "${AI_GATEWAY_SECRET:-}" ]; then
  if [ -n "${REPORTIST_AI_GATEWAY_SECRET:-}" ]; then
    AI_GATEWAY_SECRET="$REPORTIST_AI_GATEWAY_SECRET"
  elif [ -n "${GATEWAY_SECRET:-}" ]; then
    AI_GATEWAY_SECRET="$GATEWAY_SECRET"
  fi
  if [ -n "${AI_GATEWAY_SECRET:-}" ]; then
    export AI_GATEWAY_SECRET
  fi
fi
if [ -z "${AI_GATEWAY_URL:-}" ] && [ -n "${REPORTIST_AI_GATEWAY_URL:-}" ]; then
  AI_GATEWAY_URL="$REPORTIST_AI_GATEWAY_URL"
  export AI_GATEWAY_URL
fi
if [ -z "${AI_GATEWAY_MODEL:-}" ] && [ -n "${REPORTIST_AI_GATEWAY_MODEL:-}" ]; then
  AI_GATEWAY_MODEL="$REPORTIST_AI_GATEWAY_MODEL"
  export AI_GATEWAY_MODEL
fi

(
  cd /app/engine
  exec python -m uvicorn app.main:app \
    --host 127.0.0.1 \
    --port "$ENGINE_PORT" \
    --log-level warning
) &
ENGINE_PID=$!

cleanup() {
  kill "$ENGINE_PID" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

export ANALYZER_ENGINE_URL="$ENGINE_URL"
bun run src/index.ts &
BUN_PID=$!

wait "$BUN_PID"
