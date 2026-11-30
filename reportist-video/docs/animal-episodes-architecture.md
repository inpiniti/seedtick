# 동물 토론 에피소드 사전 생성 및 방송형 재생 아키텍처 설계 (Option 1)

> **목적**: `reportist-video` 설원 스테이지([`StudioPenguinStage.tsx`](../src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx))의 동물 토론 기능을 끄거나 삭제하지 않고, **실시간 턴별 LLM 호출(유저당 ~600회/시간)**을 **사전 생성 공유 에피소드 풀(유저 수 무관 하루 ~16~24회 고정)**로 전환해 공용 AI 쿼터 소진을 사실상 0으로 만든다.

---

## 1. 배경 및 목표

### 기존 구조의 문제
1. 유저가 스튜디오 탭을 열어두면 6.1초마다 `POST /v1/chat/completions`를 호출한다 (1시간 ≈ 590회, 유저 수에 비례해 폭주).
2. 주제 전환마다 `/v1/trends?exclude=...`(CDN `no-store` 우회 + `max_tokens: 6000` LLM 호출)와 `/v1/discussions/prepare`(`max_tokens: 2000` LLM 호출)가 추가 발생한다.
3. 동물 토론은 유저 입력·개인화가 없는 **공개 화제 기반 자율 토론**임에도, 모든 방문자마다 LLM을 중복 호출하고 있다.

### 목표 상태
- **브라우저에서 동물 토론용 LLM 호출 = 0회** (`/v1/chat/completions`, `/v1/trends`, `/v1/discussions/prepare` 호출 완전 제거).
- **GitHub Actions 크론**(하루 4회)이 Google RSS에서 화제를 수집하고, 주제당 **단 1회 LLM 호출**로 브리핑 + 동물 12~16마리의 완성 토론 대본(14~20턴)을 생성·검증해 **Supabase `public.animal_episodes`**에 저장한다.
- **모든 방문자**는 앱 로드 시 Supabase에서 최신 에피소드 목록을 **1회만 조회**해 비디오 자막처럼 6.1초 간격으로 순차 재생한다.
- 영상 분석(`isProcessing`) 중에도 AI 쿼터 경쟁이 없으므로 중단 없이 계속 재생된다.

---

## 2. 전체 아키텍처

```mermaid
flowchart LR
  subgraph Cron ["GitHub Actions Cron (KST 08:15 / 12:15 / 18:15 / 22:15)"]
    RSS["1. Google Trends/News RSS 수집\n안전 필터 + 최근 72h 중복 제거"]
    News["2. 주제별 관련 헤드라인 수집\n(Google News Search RSS, 무료)"]
    Gen["3. 1-Shot 대본 생성\n(주제당 LLM 1회 · 파이프 포맷)"]
    Val["4. 품질 검증기\n(화자·한국어·길이·반복·최소 10턴)"]
    Prune["5. 만료 정리\n(72h 초과 / 최신 80편 초과 삭제)"]
  end

  subgraph DB ["Supabase (PostgreSQL + RLS)"]
    Tbl[("public.animal_episodes\nSELECT: anon 공개\nWRITE: service_role 전용")]
  end

  subgraph Client ["reportist-video (Browser)"]
    Pool["animalEpisodeService.ts\n최신 30편 1회 조회 (TTL 30분)"]
    History["localStorage 시청 기록\n미시청 최신편 우선 선택"]
    Player["StudioPenguinStage.tsx\n6.1초 간격 대본 순차 재생"]
    Seed["내장 시드 에피소드 3편\n(DB 미설정/장애 시 폴백)"]
  end

  RSS --> News --> Gen --> Val --> Tbl
  Val --> Prune --> Tbl
  Tbl -->|"SELECT only (LLM 0회)"| Pool
  Pool --> History --> Player
  Seed -.->|"조회 실패 시"| History
```

---

## 3. 컴포넌트별 상세 설계

### 3.1 Supabase 스키마 및 RLS (`reportist-video/supabase/migration_animal_episodes.sql`)

기존 마이그레이션 컨벤션([`migration_video_shares.sql`](../supabase/migration_video_shares.sql))을 따른다.

```sql
-- ==============================================================================
-- Animal Discussion Episodes Schema (Supabase)
-- Pre-generated discussion scripts shared across all reportist-video visitors
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.animal_episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 동일 화제 중복 생성 방지 키: normalize(keyword) + YYYY-MM-DD (UTC 또는 KST 기준)
  topic_key TEXT NOT NULL UNIQUE,
  -- 배치 실행 슬롯 식별자 (예: 2026-11-30-08)
  slot_key TEXT NOT NULL,
  keyword TEXT NOT NULL,
  topic TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  -- 기존 DiscussionBriefing 구조와 100% 호환:
  -- { background: string, facts: [{ claim, source, url? }], questions: string[], limitation?: string }
  briefing JSONB NOT NULL,
  -- 완성 토론 대본 배열: [{ speaker: AnimalSpecies, text: string }, ...]
  lines JSONB NOT NULL,
  summary_line TEXT NOT NULL DEFAULT '',
  model_used TEXT,
  source TEXT NOT NULL DEFAULT 'rss+llm',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (timezone('utc', now()) + interval '72 hours'),

  CONSTRAINT chk_animal_episodes_topic_len CHECK (length(trim(topic)) >= 4),
  CONSTRAINT chk_animal_episodes_lines_array CHECK (
    jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) >= 8
  )
);

CREATE INDEX IF NOT EXISTS idx_animal_episodes_created_at
  ON public.animal_episodes (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_animal_episodes_expires_at
  ON public.animal_episodes (expires_at);

-- Row Level Security: 읽기는 공개, 쓰기/삭제는 service_role만 허용
ALTER TABLE public.animal_episodes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Animal episodes are viewable by everyone" ON public.animal_episodes;
CREATE POLICY "Animal episodes are viewable by everyone"
  ON public.animal_episodes FOR SELECT
  USING (true);

-- INSERT / UPDATE / DELETE 정책을 의도적으로 생성하지 않음.
-- GitHub Actions 배치 스크립트만 SUPABASE_SERVICE_ROLE_KEY(RLS 우회)로 쓰기 수행.
```

> **보안 포인트**: `anon` 키는 클라이언트 번들에 노출되므로 `INSERT/UPDATE/DELETE` 정책을 절대 열지 않는다.

---

### 3.2 배치 생성 스크립트 (`reportist-video/scripts/generate-animal-episodes.mjs`)

외부 npm 패키지 의존성 없이 **Node 22+ 내장 `fetch`**만으로 동작하게 작성해 GitHub Actions 실행 시간을 최소화한다. (로컬에서도 `node reportist-video/scripts/generate-animal-episodes.mjs --dry-run`으로 즉시 테스트 가능)

#### 환경 변수
| 변수명 | 필수 | 설명 |
|---|---|---|
| `SUPABASE_URL` | 실행 시 필수 (`--dry-run` 제외) | Supabase 프로젝트 URL (`https://chlnkringpqsqtozuvah.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | 실행 시 필수 (`--dry-run` 제외) | Supabase Service Role Key (RLS 우회 쓰기용) |
| `GATEWAY_BASE_URL` | 필수 | 배포된 `reportist-ai-gateway` 베이스 URL |
| `GATEWAY_SECRET` | 필수 | 게이트웨이 `Authorization: Bearer ...` 시크릿 |
| `EPISODE_COUNT` | 선택 (기본 `4`) | 1회 배치당 생성 목표 에피소드 수 (CLI `--count=4`로 오버라이드 가능) |
| `DRY_RUN` | 선택 (기본 `false`) | `true` 또는 `--dry-run`이면 DB 저장 없이 stdout으로 결과 요약 출력 |

#### 실행 파이프라인 (5단계)

1. **기존 최근 화제 조회 (중복 방지)**
   - Supabase REST API(`GET /rest/v1/animal_episodes?select=topic_key,keyword&created_at=gte.<72시간전>&order=created_at.desc&limit=100`)로 최근 72시간 내 다룬 `topic_key`와 `keyword` 집합 확보. (`--dry-run`이고 Supabase env 없으면 빈 집합)

2. **RSS 화제 후보 수집 및 안전 필터링 (LLM 0회)**
   - 기존 [`TrendsService.ts`](../../reportist-ai-gateway/src/domain/trends/TrendsService.ts#L34-L54)의 피드 3종 + `BLOCKED_PATTERN` + `BLOCKED_URL_PATTERN` 그대로 적용:
     - `https://trends.google.com/trending/rss?geo=KR`
     - `https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=ko&gl=KR&ceid=KR:ko`
     - `https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=ko&gl=KR&ceid=KR:ko`
   - 최근 72시간 내 이미 다룬 키워드와 겹치는 후보 제외.
   - 상위 후보 풀(최대 12개) 확보.

3. **주제별 근거 헤드라인 수집 (LLM 0회)**
   - 후보 주제 선정 후, 각 후보에 대해 Google News 검색 RSS(`https://news.google.com/rss/search?q=<keyword>&hl=ko&gl=KR&ceid=KR:ko`)에서 안전 필터를 통과한 관련 헤드라인 3~4건(`headline`, `url`) 수집.
   - 이 헤드라인들로 `briefing.facts`를 **결정론적**으로 구성한다 (기존 `/v1/discussions/prepare` LLM 호출 제거).

4. **주제당 1-Shot 에피소드 생성 (주제당 LLM 1회 호출)**
   - 엔드포인트: `POST ${GATEWAY_BASE_URL}/v1/chat/completions`
   - 헤더: `Authorization: Bearer ${GATEWAY_SECRET}`, `X-Text-Only-Models: 1`, `Content-Type: application/json`
   - 바디: `temperature: 0.85`, `max_tokens: 2200`, `reasoning_effort: 'none'`, `stream: false` (모델 미지정 → 게이트웨이 자동 선택 활용)
   - 호출 간격: 각 에피소드 생성 사이에 **4초 대기** (`sleep(4000)`)해 OpenRouter 무료 티어 RPM 제한 회피.
   - **중요 — JSON 대신 파이프(`|`) 기반 라인 포맷 사용**:
     무료 모델은 긴 JSON 배열에서 따옴표/중괄호가 깨지거나 토큰 한도로 잘려 전체 응답을 버리는 빈도가 높다. 라인 기반 포맷은 파싱이 단순하고, 중간에 잘려도 앞의 12~16턴을 그대로 살릴 수 있다.

   **권장 출력 프로토콜**:
   ```text
   TOPIC|<배경 1문장 + 친구에게 묻는 자연스러운 질문 1문장, 60~140자, '?'로 끝냄>
   CONTEXT|<원인·수치·관전 포인트 한 줄, 25~70자>
   BG|<주제 배경 요약 2문장, 60~180자>
   Q|<토론 쟁점 질문 1>
   Q|<토론 쟁점 질문 2>
   LINE|penguin|<40~95자 한국어 반말 대사>
   LINE|cat|<앞 발언을 받아치는 40~95자 한국어 반말 대사>
   LINE|dog|<...>
   ... (16~20줄, 16종 동물 중 10종 이상 골고루 참여, 연속 동일 화자 금지)
   SUMMARY|<전체 토론을 한 줄로 정리하는 마무리 멘트, 30~90자>
   ```

   **프롬프트에 반드시 포함할 요소**:
   - [`species.ts`](../src/components/studio-v2/penguin-stage/species.ts)의 16종 동물 ID·한글명·MBTI·성향 요약표 (`penguin`, `cat`, `dog`, `rabbit`, `bear`, `fox`, `panda`, `koala`, `squirrel`, `raccoon`, `polar-bear`, `owl`, `deer`, `elephant`, `hedgehog`, `frog`).
   - RSS 헤드라인 목록(근거 없는 수치·날짜 창작 금지, 확인 안 된 부분은 추측/질문으로 표현).
   - 대화 전개 구조 지시: 도입(1~3턴) → 근거·배경 짚기(4~8턴) → 반박·다른 시각(9~14턴) → 마무리·정리(15~18턴).
   - 100% 한국어 반말, 마크다운/따옴표/이모지/코드블록 금지, 지정 포맷 외 설명 금지.

5. **파싱 · 검증 · 저장 · 만료 정리**
   - **파싱 로직** (별도 순수 모듈 `reportist-video/scripts/episode-parser.mjs`로 분리해 단위 테스트 가능하게 구성):
     - `LINE|<speaker>|<text>`: 영문 `AnimalSpecies` ID와 한글 라벨(`펭귄`→`penguin`, `북극곰`→`polar-bear` 등) 모두 허용 매핑.
     - 각 `text` 정제: 앞뒤 따옴표 제거, 연속 공백/문장부호 정리, 110자 제한.
     - 각 `text` 유효성:
       - 길이 `16 <= text.length <= 110`
       - 한글 문자 6자 이상, 영문 알파벳 14자 이하
       - 메타/프롬프트 누수 패턴 금지 (`/(user|assistant|system|thinking|sure,|here is|act as|prompt|프롬프트|대사만|JSON)/i`)
       - 직전 유효 라인과 동일 `speaker`면 스킵
       - 앞 12자 정규화 키가 이전 라인과 중복되면 스킵
     - **에피소드 통과 기준**:
       - 유효 `lines.length >= 10` (목표 14~20)
       - 고유 화자 수 `>= 6`
       - `TOPIC`이 비어 있으면 RSS 헤드라인 기반 결정론적 topic 사용
       - `BG`가 비어 있으면 `context` 기반 기본 배경 생성
       - `TOPIC` / `BG` / `lines` 전체에 `BLOCKED_PATTERN` 안전 재검사 통과
   - 실패 시 해당 후보 1회 재시도 → 그래도 실패하면 다음 후보로 넘어감 (최대 시도 횟수: `EPISODE_COUNT * 2`, 무한 루프 방지).
   - **Supabase Upsert**:
     - `POST ${SUPABASE_URL}/rest/v1/animal_episodes?on_conflict=topic_key`
     - 헤더: `apikey: ${SUPABASE_SERVICE_ROLE_KEY}`, `Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, `Prefer: resolution=merge-duplicates,return=minimal`
   - **만료 정리**:
     - 1) `DELETE /rest/v1/animal_episodes?expires_at=lt.<now ISO>`
     - 2) 최신 80편을 초과하는 오래된 행 삭제 (`id` 목록 조회 후 80번 이후 삭제).

---

### 3.3 GitHub Actions 워크플로우 (`.github/workflows/generate-animal-episodes.yml`)

```yaml
name: Generate Animal Discussion Episodes

on:
  schedule:
    # KST 08:15, 12:15, 18:15, 22:15 (정각 큐 지연 회피)
    - cron: '15 23,3,9,13 * * *'
  workflow_dispatch:
    inputs:
      count:
        description: 'Number of episodes to generate'
        required: false
        default: '4'
      dry_run:
        description: 'Skip Supabase write when true'
        required: false
        default: 'false'

concurrency:
  group: generate-animal-episodes
  cancel-in-progress: false

jobs:
  generate:
    name: Generate and store episodes
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Generate animal episodes
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
          GATEWAY_BASE_URL: ${{ secrets.GATEWAY_BASE_URL }}
          GATEWAY_SECRET: ${{ secrets.GATEWAY_SECRET }}
          EPISODE_COUNT: ${{ github.event.inputs.count || '4' }}
          DRY_RUN: ${{ github.event.inputs.dry_run || 'false' }}
        run: node reportist-video/scripts/generate-animal-episodes.mjs
```

#### 필요한 수동 설정 (운영자 체크리스트)
1. Supabase SQL Editor에서 `reportist-video/supabase/migration_animal_episodes.sql` 실행.
2. GitHub Repository Settings → Secrets and variables → Actions에 4개 시크릿 등록:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GATEWAY_BASE_URL`
   - `GATEWAY_SECRET`
3. Actions 탭에서 `Generate Animal Discussion Episodes` 수동 실행(`workflow_dispatch`) 1회 실행해 Supabase에 초기 4편 적재 확인.

---

### 3.4 프론트엔드 변경 (`reportist-video`)

#### 1) 새 내장 시드 파일: `reportist-video/src/data/animalSeedEpisodes.ts`
- Supabase 미설정(로컬 개발) 또는 네트워크 장애 시 즉시 재생할 **완성형 에피소드 3편**(각 12~14턴, 16종 동물 고루 배치, `briefing` + `summaryLine` 포함)을 정적 데이터로 정의한다.
- 기존 `animalChatService.ts`의 어색한 1줄짜리 `FALLBACK_LINES` / `FALLBACK_TOPICS`를 대체한다.

#### 2) 서비스 전환: `reportist-video/src/services/animalEpisodeService.ts` (기존 `animalChatService.ts` 대체)
- **제거 대상**:
  - `requestDiscussionTopic` (`/v1/trends` 호출)
  - `requestDiscussionBriefing` (`/v1/discussions/prepare` 호출)
  - `requestAnimalLine` (`/v1/chat/completions` 호출)
  - `animalChatService.ts`는 삭제하거나 타입만 re-export하지 말고 [`StudioPenguinStage.tsx`](../src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx)의 import를 `animalEpisodeService.ts`로 직접 교체한다. (다른 참조처 없음 검증 완료)
- **데이터 타입**:
  ```ts
  export interface DiscussionEntry {
    speaker: AnimalSpecies;
    text: string;
  }

  export interface DiscussionFact {
    claim: string;
    source: string;
    url?: string;
  }

  export interface DiscussionBriefing {
    background: string;
    facts: DiscussionFact[];
    questions: string[];
    limitation?: string;
  }

  export interface AnimalEpisode {
    id: string;
    keyword: string;
    topic: string;
    context: string;
    briefing: DiscussionBriefing;
    lines: DiscussionEntry[];
    summaryLine?: string;
    createdAt: string;
  }
  ```
- **풀 조회 및 캐시 (`fetchEpisodePool`)**:
  - 메모리 캐시 TTL: **30분** (`EPISODE_POOL_TTL_MS = 30 * 60 * 1000`), in-flight Promise 공유.
  - `supabase`([`supabaseClient.ts`](../src/services/supabaseClient.ts))가 존재하면:
    1. 1차 쿼리: `from('animal_episodes').select('id, keyword, topic, context, briefing, lines, summary_line, created_at').gt('expires_at', nowIso).order('created_at', { ascending: false }).limit(30)`
    2. 1차 결과가 빈 배열이면(크론 일시 장애 대비) `expires_at` 조건을 빼고 최신 20편을 2차 조회해 **아카이브라도 재생**한다.
  - 응답 row 정규화: `lines`의 `speaker`가 `ANIMAL_SPECIES`에 속하는 항목만 필터링하고, 유효 라인이 4개 미만인 손상 row는 제외.
  - Supabase 미설정/에러/빈 결과 시 `SEED_EPISODES` 반환.
- **시청 이력 & 다음 편 선택 (`pickNextEpisode`)**:
  - `localStorage` 키: `penguincut_seen_episode_ids_v1` (JSON 문자열 배열, 최대 80개 유지).
  - 미시청 에피소드 목록(`!seen.has(ep.id)`) 중 **최신 상위 5편 안에서 랜덤 선택** (방문할 때마다 항상 1번 편만 보지 않으면서도 최신성 유지).
  - 전부 시청했다면 현재 재생 중인 ID만 제외하고 `seen`을 초기화한 뒤 재순환.
  - 선택 즉시 `markEpisodeSeen(ep.id)` 호출.

#### 3) 재생기 전환: [`reportist-video/src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx`](../src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx)
- 기존 `DiscussionState`를 에피소드 플레이어 상태(`EpisodePlaybackState`)로 교체:
  ```ts
  interface EpisodePlaybackState {
    episode: AnimalEpisode;
    cursor: number;            // 다음 재생할 episode.lines 인덱스
    history: DiscussionEntry[]; // 대화 기록 패널에 누적 표시할 발화 목록
    ended: boolean;
  }
  ```
- 모듈 레벨 `activePlayback: EpisodePlaybackState | null = null` 유지 (리마운트 시 진행 중인 에피소드 위치 보존).
- **재생 루프 (`stepEpisodePlayback`)**:
  1. `activePlayback`이 없으면 `loadNextEpisode()` 호출 → `fetchEpisodePool()`(최초 1회만 Supabase SELECT, 이후 메모리 히트 0ms) → `pickNextEpisode(pool, lastEpisodeId)`로 새 `EpisodePlaybackState` 생성 → `setTopic`, `setTopicContext`, `setBriefing`, `setTranscript([])` 즉시 반영.
  2. `cursor >= episode.lines.length`이면 `finishEpisode()` 호출:
     - `episode.summaryLine` (없으면 마지막 발언 요약)을 첫 화자 말풍선으로 `mbti: '정리'` 표시.
     - `scheduleAdvance(TURN_DISPLAY_MS + TURN_GAP_MS + 600)` 예약 → 자동으로 다음 에피소드 시작.
  3. 아직 남은 대사가 있으면:
     - `const line = episode.lines[cursor]`
     - `agents.find((a) => a.species === line.speaker) ?? agents[cursor % agents.length]`에 `pendingSpeech` 할당 (`text: line.text`, `mbti: ANIMAL_MBTI[target.species]`).
     - `cursor += 1`, `history.push(line)` (최근 20개까지 유지), `setTranscript([...history])`.
     - 기존과 동일하게 `frame()`에서 `pendingSpeech`를 말풍선으로 띄우고 `nextTurnAt = now + TURN_DISPLAY_MS + TURN_GAP_MS` (6.1초) 설정.
- **"다른 주제로" 버튼 (`advanceTopic`)**:
  - 기존 `AbortController` 취소·네트워크 대기 없이 `activePlayback = null`, 말풍선 초기화, `nextTurnAt = 0`만 실행 → 다음 프레임에서 **0ms로 즉시 다음 에피소드 시작** (버튼 연타 방지를 위해 300ms 쿨다운만 적용).
- **유지해야 할 기존 UI/UX 동작**:
  - 말풍선 최근 5개 투명도 페이드아웃 (`MAX_VISIBLE_BUBBLES = 5`, `BUBBLE_OPACITIES`).
  - 발화 중인 동물로 자동 선택 전환 (`onSelectSpeciesRef`).
  - `document.hidden` / `isExporting` 시 애니메이션·타이머 일시정지, 복귀 시 이어서 재생.
  - **`isProcessing`(영상 분석 중)에는 멈추지 않고 계속 재생** (LLM 호출 0회이므로 쿼터 경쟁 없음).
  - 상단 주제/배경 배너, "다른 주제로", "대화 기록" 토글, 조사 자료(`briefing`) 표시 UI 유지.

---

### 3.5 게이트웨이 누수 차단 (`reportist-ai-gateway`)

구버전 브라우저 탭이 남아있거나 외부에서 기존 엔드포인트를 호출하더라도 LLM 쿼터가 새지 않도록 최소 방어 패치를 함께 적용한다.

1. [`reportist-ai-gateway/src/routes/trends.ts`](../../reportist-ai-gateway/src/routes/trends.ts#L16-L20):
   - `?exclude=...`가 들어와도 `getTrendsExcluding()`으로 RSS+LLM(`max_tokens: 6000`)을 매번 새로 부르지 않도록 변경.
   - 대신 기본 30분 캐시된 `trendsService.getTrends()` 결과에서 `exclude` 키워드만 메모리 필터링해 반환하고, CDN 캐시도 정상 적용한다.
2. [`reportist-ai-gateway/src/domain/discussions/DiscussionPrepService.ts`](../../reportist-ai-gateway/src/domain/discussions/DiscussionPrepService.ts#L290-L303):
   - `refresh()`에서 `this.curate()`(LLM `max_tokens: 2000`) 호출을 제거하고 `this.deterministic()`(Google News RSS 헤드라인 기반)만 사용하도록 변경.
3. 기존 테스트([`tests/trends-route.test.ts`](../../reportist-ai-gateway/tests/trends-route.test.ts), [`tests/discussions-route.test.ts`](../../reportist-ai-gateway/tests/discussions-route.test.ts))를 변경된 계약에 맞게 업데이트하고 `bun run build`로 `api/index.js` 번들을 갱신한다.

---

## 4. 구현 작업 목록 (에이전트 실행 순서)

1. **DB 마이그레이션 작성**: `reportist-video/supabase/migration_animal_episodes.sql` 생성.
2. **배치 파서 & 생성기 작성**:
   - `reportist-video/scripts/episode-parser.mjs` (파이프 포맷 파싱, 화자 매핑, 한국어/길이/안전/중복 검증)
   - `reportist-video/scripts/generate-animal-episodes.mjs` (RSS 수집 → 중복 제외 → 근거 헤드라인 → 1-Shot LLM 생성 → 검증 → Supabase upsert + 만료 정리)
   - 파서 단위 테스트 (`node --test reportist-video/scripts/episode-parser.test.mjs`)
3. **GitHub Actions 워크플로우 추가**: `.github/workflows/generate-animal-episodes.yml` 생성.
4. **프론트엔드 전환**:
   - `reportist-video/src/data/animalSeedEpisodes.ts` 생성 (완성 대본 3편)
   - `reportist-video/src/services/animalEpisodeService.ts` 생성 (Supabase 조회 + 30분 캐시 + 시청 기록 + 폴백)
   - `reportist-video/src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx` 플레이어 방식 리팩터링
   - 미사용 `reportist-video/src/services/animalChatService.ts` 삭제
5. **게이트웨이 방어 패치**:
   - `reportist-ai-gateway/src/routes/trends.ts` & `TrendsService.ts` (`exclude` 캐시 우회 LLM 호출 제거)
   - `reportist-ai-gateway/src/domain/discussions/DiscussionPrepService.ts` (브리핑 LLM 제거)
   - 테스트 수정 + `bun run build` (`api/index.js` 갱신)
6. **검증 실행** (아래 5장 기준 모두 통과).

---

## 5. 검증 기준 (Acceptance Criteria)

### 자동화 검증
- [ ] `node --test reportist-video/scripts/episode-parser.test.mjs` 통과:
  - 정상 파이프 출력 파싱 (`TOPIC`, `CONTEXT`, `BG`, `Q`, `LINE`, `SUMMARY`)
  - 한글 화자명(`북극곰`, `고슴도치` 등) → `AnimalSpecies` 매핑
  - 토큰 잘림(마지막 줄 미완성) 시 앞 유효 라인 복원
  - 연속 동일 화자 / 중복 대사 / 영어 과다 / 프롬프트 누수 필터링
  - 유효 라인 10개 미만 또는 고유 화자 6종 미만 시 `null` 반환(거부)
  - `BLOCKED_PATTERN` 포함 에피소드 거부
- [ ] `node reportist-video/scripts/generate-animal-episodes.mjs --count=1 --dry-run` 정상 실행 (네트워크/게이트웨이 접근 가능 환경에서 RSS 수집·생성·검증 로그 확인)
- [ ] `reportist-video`: `npm run typecheck` 및 `npm run build` 오류 없음
- [ ] `reportist-ai-gateway`: `bun test`, `bun run typecheck`, `bun run lint`, `bun run build` 모두 통과

### 런타임 / 네트워크 검증
- [ ] 스튜디오 진입 후 2분 이상 대기 및 "다른 주제로" 10회 연속 클릭 시 브라우저 Network 탭에서:
  - `/v1/chat/completions` 호출 **0건**
  - `/v1/trends` 호출 **0건**
  - `/v1/discussions/prepare` 호출 **0건**
  - Supabase `animal_episodes` SELECT 요청 **최초 1건**만 발생 (30분 캐시 유지)
- [ ] Supabase 미설정(`VITE_SUPABASE_ANON_KEY` 빈 값) 환경에서도 `SEED_EPISODES`로 말풍선·주제 배너·조사 자료·대화 기록이 오류 없이 순차 재생됨
- [ ] 에피소드 끝까지 재생되면 정리 말풍선 후 다음 에피소드로 자동 전환됨

---

## 6. 예상 쿼터 절감 효과

| 지표 | 변경 전 | 변경 후 |
|---|---|---|
| 브라우저발 동물 토론 LLM 호출 | 유저당 ~590회/시간 | **0회** |
| 전체 서비스 일일 동물 토론 LLM 호출 | 유저 50명 기준 수만~수십만 회/일 | **하루 16~20회 고정** (4회 크론 × 4~5편) |
| 에피소드 전환 응답 시간 | 3~15초 (네트워크 + LLM 대기) | **0ms** (로컬 메모리 풀) |
| 영상 분석 중 쿼터 경합 | 발생 | **완전 제거** |
