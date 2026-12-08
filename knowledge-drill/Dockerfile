# syntax=docker/dockerfile:1

# ── 의존성 (개발 포함) ─────────────────────────────────
FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# ── 웹 빌드 ───────────────────────────────────────────
FROM deps AS build
WORKDIR /app
COPY tsconfig.json ./
COPY shared ./shared
COPY server ./server
COPY pipeline ./pipeline
COPY web ./web
RUN bun run build:web

# ── 런타임 의존성만 ───────────────────────────────────
FROM oven/bun:1 AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# ── 실행 이미지 ───────────────────────────────────────
FROM oven/bun:1 AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json bun.lock tsconfig.json ./
COPY --from=build /app/web/dist ./web/dist
COPY server ./server
COPY pipeline ./pipeline
COPY shared ./shared
COPY kb ./kb

# Railway는 PORT를 주입한다. 서버는 0.0.0.0에 바인딩한다.
EXPOSE 4100

CMD ["bun", "server/src/index.ts"]
