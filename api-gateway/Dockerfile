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

EXPOSE 7860

CMD ["bun", "run", "src/index.ts"]
