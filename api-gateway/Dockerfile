FROM oven/bun:1.4-slim AS web-build

WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web ./
RUN bun run build


FROM oven/bun:1.4-slim AS deps

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production


FROM python:3.12-slim

WORKDIR /app

ENV PORT=7860 \
    NODE_ENV=production \
    ANALYZER_ENGINE_URL=http://127.0.0.1:8000 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# curl: HF Space 헬스 확인용, ca-certificates: HTTPS 루트 인증서,
# libstdc++6/libgomp1: Bun 바이너리·numpy/scipy 런타임 라이브러리
RUN apt-get update && apt-get install -y --no-install-recommends \
        curl \
        ca-certificates \
        libstdc++6 \
        libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Bun 런타임(API 게이트웨이 + 분석 엔진 프록시)을 공식 이미지에서 복사한다.
COPY --from=oven/bun:1.4-slim /usr/local/bin/bun /usr/local/bin/bun

# 분석 엔진(engine/)은 같은 컨테이너 안에서 127.0.0.1:8000으로만 뜬다.
COPY engine/requirements.txt ./engine/requirements.txt
RUN pip install --no-cache-dir -r ./engine/requirements.txt

COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock tsconfig.json ./
COPY src ./src
COPY --from=web-build /web/dist ./web/dist
COPY engine ./engine
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 7860

CMD ["/usr/local/bin/docker-entrypoint.sh"]
