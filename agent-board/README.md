# Agent Board

사용자(웹 게시판)와 **완전 자율 마스터 PM(`pm-chief`)**, 그리고 PM이 필요할 때 동적으로 생성·관리하는 **전문 서브에이전트들(디자인·보안·테스트·디버깅·언어별)** 이 협업하는 컨트롤 플레인입니다.

- **웹 UI (`web/`)**: Vercel 배포용 Vite + React 19 + Tailwind CSS v4 (Toss Design System)
- **로컬 러너 데몬 (`src/`)**: Bun + Elysia + TypeScript + Biome — Outbound로 Supabase Realtime 구독 + 주기적 폴링으로 새 글/댓글/명령을 감지해 `Claude Code` 직접 하네스 또는 `T3 Code` 스레드로 실행
- **모델 라우팅**: 실행 모드에 따라 경로가 달라집니다. `claude_direct`는 항상 `reportist-ai-gateway`(`/v1/messages`, `/v1/models`) 경유로 고정되고, `opencode`는 OpenCode Zen 직통(무료 모델 허용목록 + 키 로테이션)을 사용합니다. `auto`는 OpenCode CLI가 있으면 OpenCode 직통을 우선하고, 없으면 Claude 경유로 폴백합니다(시스템 설정 스키마 기본값은 `opencode`이며, `opencode`도 CLI가 없으면 Claude 경유로 폴백합니다). `t3_code`는 T3 Code 스레드가 있으면 위임하고 없으면 Claude 경유로 폴백합니다.
- **자식 프로세스 환경변수 경계**: Claude/OpenCode CLI에는 allowlist(`PATH`, `HOME`, `SystemRoot`, 로케일 등)와 어댑터가 주입하는 provider 자격증명만 전달하며, `SUPABASE_SERVICE_ROLE_KEY`·`GATEWAY_SUPABASE_SERVICE_ROLE_KEY`·`GITHUB_PERSONAL_ACCESS_TOKEN` 같은 인프라 시크릿은 상속하지 않습니다.
- **MCP 런타임 설정 파일 경계**: MCP stdio 서버에 넘길 환경변수는 CLI 스키마상 `--mcp-config`(OpenCode는 `mcp.servers`) 파일에 기록되어야 해서 실행 중에는 `.agent-board/runtime/<runId>/mcp-config.json`에 값이 들어갑니다(특히 `agent-board` MCP의 `SUPABASE_SERVICE_ROLE_KEY`). 같은 OS 사용자 권한으로 실행되는 에이전트·MCP 서버는 결국 실제 키를 받아야 하므로 파일 내용에 키를 쓰지 않는 구조적 우회는 불가능합니다. 대신 런타임 디렉터리 `0700`·파일 `0600` 권한(지원 OS), 성공·실패·예외 모든 경로의 실행 직후 삭제, 데몬 기동 시 잔여 런타임 디렉터리 purge로 노출 시간을 최소화합니다.
- **입력/출력 보안 경계**: 게시글 본문·댓글·첨부 요약은 프롬프트에서 `<untrusted_input>` 블록으로 감싸 지시가 아닌 참고 데이터로 명시하고, MCP 응답·댓글·검증 증거에는 `.env` 시크릿 값·토큰 패턴 마스킹을 적용합니다.
- **Board MCP 서버 (`src/mcp/server.ts`)**: `claude_direct`와 `t3_code` 양쪽 에이전트가 공통으로 사용하는 게시판·서브에이전트 팩토리 MCP
- **2주 주기 자가 업그레이드**: 14일마다 로컬 스킬/MCP/최근 실행 회고를 점검해 변경 없으면 조용히 종료(`no_changes`), 개선점이 있으면 스냅샷 자동 백업 후 반영하고 웹에서 1클릭 롤백 지원

---

## 1단계: 신규 Supabase 프로젝트 설정

1. Supabase 대시보드에서 **새 프로젝트**를 만듭니다.
2. **Authentication → Providers → Email**에서 **Allow new users to sign up**을 끕니다. *(별도 관리자 이메일 계정을 수동으로 만들 필요는 없어요 — Seedtick Auth 로그인 시 `/api/login` 서버리스 브리지가 내부 계정을 자동 생성하고 세션을 발급합니다.)*
3. **SQL Editor**에서 [`supabase/schema.sql`](./supabase/schema.sql) 전체를 실행합니다.
   - 모든 `ab_*` 테이블, RLS(`anon` 차단 · `authenticated` 허용), Realtime Publication, 초기 `pm-chief` 시드가 한 번에 생성됩니다.
   - 미디어 첨부용 비공개 Storage 버킷 `agent-board-media`(50MB 제한, 이미지·영상·오디오 MIME 허용)와 `ab_attachments` 테이블, `storage.objects` 접근 정책도 함께 생성됩니다.
   - `ab_attachments` 테이블이 아직 적용되지 않은 환경에서도 게시판은 죽지 않고 첨부 목록만 빈 상태로 동작합니다(안전 폴백).

### 미디어 첨부 (이미지 다중 · 영상 · 오디오)

- 게시글 작성 폼과 댓글 입력창에서 이미지 여러 장과 영상·오디오를 함께 첨부할 수 있습니다(1회 최대 10개, 파일당 50MB, 이미지·영상·오디오 MIME만 허용).
- 바이너리는 비공개 버킷 `agent-board-media`에 저장되고 메타데이터는 `ab_attachments`에 기록되며, 웹 UI는 서명 URL로 미리보기·재생·원본 열기를 제공합니다.
- 로컬 러너 데몬은 PM·서브에이전트 실행 직전에 첨부 바이너리를 Storage에서 내려받아 `reportist-ai-gateway`(`/v1/chat/completions`) 멀티모달 모델로 내용을 이해(이미지·영상 화면 요약, 오디오 발화 요약)한 뒤 프롬프트에 주입합니다. 모델이 처리하지 못하거나 한도를 넘는 첨부는 오류 요약만 남기고 실행을 막지 않습니다. 이미지·오디오는 `AI_GATEWAY_MEDIA_MODEL`(기본 `gemini-3.5-flash-lite`)로 명시 지정해 게이트웨이 자동 라우팅 후보 연쇄를 피하고, 영상은 게이트웨이 자동 라우팅을 사용합니다.
- `board_read_post` MCP 응답에도 `attachments` 메타데이터가 포함됩니다.

---

## 2단계: 웹 UI Vercel 배포 (`agent-board/web`)

1. Vercel에서 이 리포지토리를 연결하고 **Root Directory**를 `agent-board/web`으로 지정합니다.
2. 환경변수를 설정합니다 (`SUPABASE_SERVICE_ROLE_KEY`와 `AUTH_TOKEN_SECRET`에는 절대 `VITE_` 접두사를 붙이지 마세요):
   - `VITE_SUPABASE_URL` (브라우저 공개)
   - `VITE_SUPABASE_ANON_KEY` (브라우저 공개)
   - `VITE_AUTH_SERVICE_URL` (선택, 기본 `https://auth-lilac-sigma.vercel.app`)
   - `AUTH_TOKEN_SECRET` (**서버 전용 Sensitive**): `seedtick-auth` 및 다른 서비스와 **같은 값**을 공유합니다.
   - `SUPABASE_SERVICE_ROLE_KEY` (**서버 전용 Sensitive**): `/api/login` 서버리스 함수가 검증된 Seedtick Auth 사용자를 Supabase `authenticated` 세션으로 교환할 때만 사용합니다(브라우저 번들에 노출되지 않음).
   - Vercel에서 Sensitive(민감) 환경변수로 지정해도 클라우드 빌드에는 정상 주입됩니다. 단, 로컬 `vercel pull`은 값을 `[SENSITIVE]` placeholder로 내려받으므로 prebuilt 빌드에 그대로 쓰지 마세요.
3. 배포 완료 후 로그인 화면에서 **Seedtick Auth로 로그인** 버튼을 눌러 접속합니다(이미 다른 서비스에서 Seedtick Auth에 로그인되어 있으면 별도 입력 없이 즉시 통과합니다).
4. CI 배포: `main`에 `agent-board/web/**` 변경이 푸시되면 GitHub Actions(`.github/workflows/deploy-vercel.yml`의 `deploy-recent` 매트릭스)가 자동 배포합니다.
   - Vercel API에서 프로젝트 이름 `agent-board`(또는 `rootDirectory: agent-board/web`)로 ID를 조회하므로 별도 시크릿 등록이 필요 없습니다.
   - Vercel Git 연동이 남아 있으면 커밋마다 자동 배포가 생기므로 해제합니다(`.github/workflows/vercel-git-cleanup.yml` 수동 실행).
   - Vercel Hobby 하루 100회 배포 한도(`build-rate-limit`)로 배포가 실패하면 한도가 초기화된 뒤 아래 명령으로 재시도합니다.

```powershell
gh workflow run deploy-vercel.yml -f target=web
```

로컬 개발 미리보기:

```powershell
cd agent-board/web
bun install
bun run dev
```

---

## 3단계: 로컬 러너 데몬 실행 (`agent-board`)

1. 환경변수 파일을 준비합니다 (`.env`는 `.gitignore`에 등록되어 커밋되지 않습니다):

```powershell
cd agent-board
Copy-Item .env.example .env
# .env에 SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, AI_GATEWAY_URL, AI_GATEWAY_SECRET 등 입력
```

2. 의존성 설치 및 PM 초기 부트스트랩 (PM 코어 스킬 4종 + `.agents/skills/*` 스캔 + 기본 MCP 등록 + `pm-chief` 장착 + 14일 업그레이드 일정 초기화):

```powershell
bun install
bun run bootstrap:pm
```

3. 로컬 러너 데몬 상시 실행 (Windows 작업 스케줄러 등록 — 터미널·T3 Code 종료 및 재부팅 후에도 자동 유지·자가 복구):

```powershell
bun run daemon:install   # 상시 자동 실행 등록 및 즉시 시작
bun run daemon:status    # 실행 상태 · /health · 최근 로그 확인
bun run daemon:uninstall # 상시 실행 중지 및 해제
```

*(단발성 포그라운드 테스트 실행만 원할 때는 `bun run start` 사용)*

기동되면 웹 UI 상단에 **러너 온라인** 배지가 표시되며, 게시판에 요청이나 댓글을 올리면 즉시 PM이 접수 확인·분석·서브에이전트 생성·실행·완료 보고를 시작합니다.

---

## 4단계: T3 Code / Claude Code 수동 MCP 등록 (선택)

로컬 러너가 자동으로 `--mcp-config`를 주입해 주지만, T3 Code나 일반 터미널 Claude Code 세션에서도 게시판에 직접 접근하려면 아래처럼 MCP를 등록할 수 있습니다:

```powershell
claude mcp add agent-board -- bun C:/Users/user/repositories/seedtick/agent-board/src/mcp/server.ts
```

---

## 실행 가드레일 (검증 증거 · 예산 상한 · 리뷰 게이트)

- **검증 증거 (`AGENT_BOARD_VERIFY_COMMANDS`)**: 서브태스크가 끝나면 데몬이 어댑터가 실제로 작업한 디렉터리(워크트리 격리 실행이면 해당 워크트리 경로, 아니면 워크스페이스 루트)의 변경 파일·diffstat을 수집하고, 이 환경변수에 줄바꿈 또는 `;;`로 등록한 검증 명령을 실행해 결과를 `ab_tasks.verification_json`에 기록합니다. 검증 명령이 하나라도 실패하면 태스크는 자동으로 `failed` 처리됩니다. 워크트리 격리가 요청됐는데 실제 워크트리 경로를 확인하지 못하면 `worktree_dir_unresolved`로 표시하고 루트 기준 거짓 PASS를 막기 위해 `failed` 처리합니다. 예: `AGENT_BOARD_VERIFY_COMMANDS="bun run typecheck\nbun test"`.
- **예산·실행 횟수 상한**: 시스템 설정의 `daily_budget_usd`(당일 누적 비용), `post_budget_usd`(게시글당 누적 비용), `max_subtask_runs_per_post`(게시글당 서브태스크 실행 횟수)가 설정되어 있으면 한도 도달 시 신규 큐 런을 차단하고 게시글에 안내 댓글을 남깁니다(`0`/`null`은 제한 없음). 마이그레이션은 `supabase/migrations/20261230_add_budget_guards.sql`입니다.
- **독립 리뷰 게이트(내부 자동 처리)**: 파일 수정이 포함된 태스크가 완료되면 게시글을 바로 `done`으로 닫지 않고 `review` 상태를 거쳐, 데몬이 `read_only` 권한의 reviewer 서브에이전트를 자동 매칭(없으면 자동 생성)·큐잉해 변경 diff·검증 증거·누락 테스트를 검토한 뒤 통과 시 자동으로 `done`으로 전환합니다. 리뷰에서 결함이 발견되어 리뷰 태스크가 `failed`로 끝나면 사람(`needs_human`)에게 떠넘기지 않고 PM을 자동으로 깨워 후속 수정 → 재검토까지 내부에서 처리합니다. `needs_human`은 API 키·환경변수·SQL 등 사람이 직접 해야 하는 조치에만 사용합니다.
- **Self-upgrade 회고**: 2주 주기 점검은 최근 14일 실행 데이터(실패 원인 top-N, 에이전트·모델별 성공률, 비용 추이, `verification_json` 기준 검증 실패 비율)를 멱등 회고 섹션으로 교체 갱신하며, 점검 자체는 tick 폴링을 막지 않도록 백그라운드에서 실행됩니다.

---

## 검증 명령

```powershell
cd agent-board
bun run check
# 개별 실행:
# bun run typecheck
# bun test
# bun run lint
# bun run build:web
```
