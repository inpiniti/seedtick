# Seedtick Monorepo — Agent Guide

Multi-service monorepo for US stock screening, 13-guru investment reports, LLM gateway, and web apps.

## Services & Verification Commands

After modifying code in any service, run its verification commands yourself and confirm passing output before reporting done.

| Folder | Stack | Verify Commands (run inside folder) |
| :--- | :--- | :--- |
| `reportist-admin/` | Next.js 16, React 19, TS, Vitest | `npm run typecheck && npm test` (+ `npx eslint <changed-files>`) |
| `reportist-ai-gateway/` | Bun, Elysia, TS, Biome | `bun run typecheck && bun test` (+ `npx biome check <changed-files>`) |
| `reportist-vault/` | Bun, Elysia, TS, Biome (독립 Vercel 계정 볼트) | `bun run typecheck && bun test` (+ `npx biome check <changed-files>`) |
| `api-gateway/` | Bun, Elysia, TS, Biome + React Flow/shadcn 웹 (HF Space Docker, 잡 실행 서버) | `bun run typecheck && bun test && bun run build:web` (+ `npx biome check <changed-files>`) |
| `reportist-analyzer/` | Python 3.11+, FastAPI, pytest, Ruff | `pytest -q` (+ `ruff check <changed-files>`) |
| `reportist-ai-model/` | Python 3.11+, FastAPI, pytest, Ruff (모델 저장·예측만) | `pytest -q` (+ `ruff check <changed-files>`) |
| `persistent-lab/` | Python 3.11+, pytest, Ruff (reportist-ai-gateway 지속 연구 루프, 분석 전용) | `python -m pytest -q && ruff check .` |
| `reportist-chat/` | Vite, React 19, TS, oxlint | `npm run lint && npm run typecheck` |
| `reportist-game/` | Vite, React 19, TS | `npm run typecheck` |
| `reportist-video/` | Vite, React 19, TS | `npm run typecheck` |
| `reportist-ai-stock/` | Vite, React 19, TS | `npm run typecheck && npm run build` |
| `timing-drill/` | Vite, React 19, TS | `npm run typecheck && npm run build` |
| `hype-archive/` | Vite, React 19, TS (유튜브 하이프 일별 스냅샷, 수집은 api-gateway 잡) | `npm run typecheck && npm run build` |
| `toss-broker/` | Bun, Elysia, TS, Biome (로컬 PC 전용·비배포) | `bun run typecheck && bun test` (+ `bun run lint`) |
| `partners/` | Vite, React 19, TS, Bun API (네이버 쇼핑인사이트 키워드 폴더 트리 × 쿠팡 파트너스 상품, 로컬 전용) | `bun run check` |
| `kids-music-studio/` | Tauri 2 (Rust 백엔드 axum + React 19/Vite, FFmpeg 번들) (만 2세 키즈 음악·이미지 슬라이드쇼 영상 데스크탑 앱) | `bun run check && cargo test -p kids-music-backend` |
| `agent-board/` | Bun, Elysia, TS, Biome + Vite/React 19 웹 (PM·동적 서브에이전트 협업 게시판, Board MCP, 로컬 러너 데몬) | `bun run typecheck && bun test && bun run lint && bun run build:web` |
| `promo-penguincut/` | HyperFrames | Read `promo-penguincut/AGENTS.md`; run `npm run check` |
| `service-hub/` | Vite, React 19, TS + Vercel 서버리스 상태 API (서비스 아이콘 바탕화면·아키텍처 맵) | `npm run typecheck && npm run build` |

## Self-Verification Loop

- Run tests, typechecks, and linters directly in the shell — never ask the user to run them on your behalf.
- Fix failures introduced by your changes until all checks pass. If a pre-existing failure is unrelated, report it verbatim with file and error details.
- Local commits run `.githooks/pre-commit` (secret guard + staged lint/typecheck). Enable once per clone with `git config core.hooksPath .githooks`.

## Worktree & One-Shot Finish Workflow (Default)

When the user asks to implement, fix, or modify code (anything other than a read-only question, review, or plan-only request), complete the entire loop end-to-end automatically **without pausing to ask for commit/push confirmation**:

1. **Work in the thread's worktree**: If `node_modules` is missing, run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/worktree-setup.ps1`.
2. **Self-verify**: Run the modified service's verification commands above and confirm they pass.
3. **Commit**: Stage only your task's files and commit using the repo's Korean Conventional Commit format (`<type>(<scope>): <한글 제목>`, see `docs/rules/git-convention.md`).
4. **Merge to `main`, push, and delete the finished worktree**:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/worktree-finish.ps1
   ```
   If it exits with a rebase conflict (exit code 2), run `git rebase main`, resolve conflicts, re-run verification checks, and re-run `scripts/worktree-finish.ps1`.
5. Keep the primary `main` checkout clean so parallel worktrees merge without blocking.

## Hard Guardrails

- **Analysis & screening only (Web/Deployed services)**: Keep broker integrations, order execution, and trading logic out of all web/deployed services (`reportist-admin`, `reportist-analyzer`, `reportist-ai-gateway`, `reportist-ai-stock`, etc.). Only the non-deployed local PC package `toss-broker/` is permitted as a private execution exception (`docs/rules/safety-rules.md`), guarded by `BROKER_API_TOKEN`, deterministic Risk Constitution (`R1~R10`), and `AI_SWING_KILL_SWITCH`.
- **Secrets**: Keep `.env*` files, API keys, and private keys out of git commits and client bundles; use environment variables only.
- **Production branch (`main`)**: Pushing `main` auto-deploys to Vercel and Hugging Face Spaces. Always finish self-verification before committing and running `scripts/worktree-finish.ps1`, using Korean Conventional Commits (`docs/rules/git-convention.md`).

## Context Pointers (Read On Demand)

- **System architecture / data pipeline** → `docs/architecture/overview.md`
- **TS / Python coding standards** → `docs/rules/coding-standards.md`
- **Linter / typecheck / CI setup** → `docs/rules/lint-config.md`
- **Issue triage (UI / bug / complex change)** → `.agents/skills/handle-issue/SKILL.md`
- **Korean UI / UX copy & layout** → `.agents/skills/toss-design/SKILL.md`
- **Security / Supabase RLS / auth audit** → `.agents/skills/security-audit/SKILL.md`
- **Sub-project overrides** → read `reportist-admin/AGENTS.md` (Next.js 16 docs notice) or `promo-penguincut/AGENTS.md` when editing inside those folders.
