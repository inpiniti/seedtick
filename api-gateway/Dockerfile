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


FROM oven/bun:1.4-slim

WORKDIR /app

ENV PORT=7860 \
    NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock tsconfig.json ./
COPY src ./src
COPY --from=web-build /web/dist ./web/dist

EXPOSE 7860

CMD ["bun", "run", "src/index.ts"]
