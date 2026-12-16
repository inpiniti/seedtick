FROM oven/bun:1.4-slim AS deps

WORKDIR /app
COPY package.json bun.lock ./
COPY opencode-shim/package.json opencode-shim/bun.lock ./opencode-shim/
RUN bun install --frozen-lockfile --production \
  && cd opencode-shim && bun install --frozen-lockfile --production


FROM oven/bun:1.4-slim

WORKDIR /app

ENV PORT=7860 \
    OPENCODE_BRIDGE_URL=http://127.0.0.1:4096/v1/chat/completions

COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock tsconfig.json ./
COPY src ./src
COPY opencode-shim ./opencode-shim
COPY --from=deps /app/opencode-shim/node_modules ./opencode-shim/node_modules

EXPOSE 7860

CMD ["bun", "run", "src/index.ts"]
