# 동물 토론 에피소드 다국어·국가별 분리 구현 플랜 (7개 로케일)

> **목적**: `reportist-video`가 지원하는 7개 언어(`en`, `ko`, `ja`, `zh`, `es`, `fr`, `de`) 각각에 대해 **해당 국가의 실시간 화제 뉴스 + 해당 언어 대본 + 다국어 UI**를 제공하도록 기존 사전 생성 에피소드 파이프라인([`animal-episodes-architecture.md`](./animal-episodes-architecture.md))을 확장한다.
>
> **핵심 원칙**:
> - 브라우저 LLM 호출은 계속 **0회** 유지.
> - 언어 전환 시 새로고침 없이 즉시 해당 언어 에피소드로 교체.
> - 일일 총 LLM 호출 수를 **32회/일 수준으로 억제**해 공용 무료 쿼터 소진 방지.

---

## 0. 현재 코드에서 확인된 4가지 블로커 (반드시 함께 해결)

단순히 RSS와 DB에 `locale`만 추가하면 아래 4곳에서 깨진다. 이번 플랜에 모두 포함한다.

1. **게이트웨이 한국어 강제 가드 (치명적)**:
   - [`reportist-ai-gateway/src/domain/proxy/ProxyService.ts`](../../reportist-ai-gateway/src/domain/proxy/ProxyService.ts#L670)에서 `X-Text-Only-Models: 1`이면 무조건 `enforceKoreanOutput = true`가 켜진다.
   - `prepareKoreanOutputRequest()`가 시스템 프롬프트에 *"반드시 한국어로만 작성"* 규칙을 강제 주입하고, [`OutputLanguageGuard.ts`](../../reportist-ai-gateway/src/domain/proxy/OutputLanguageGuard.ts)의 `isKoreanOutput()`이 **일본어 가나·중국어 한자를 전부 거부**한다.
   - → 게이트웨이에 `X-Output-Language` 헤더 지원을 추가하고 먼저 배포해야 다국어 배치가 동작한다.
2. **스테이지 UI 한국어 하드코딩**:
   - [`StudioPenguinStage.tsx`](../src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx)에서 말풍선 헤더(`ANIMAL_LABELS[target.species]` → `펭귄 · ENFJ`), 버튼(`다른 주제로`, `대화 기록`, `기록 닫기`), 패널(`조사 자료`, `동물들이 이야기를 시작하고 있어요.`), 마무리 라벨(`정리`)이 한국어로 하드코딩되어 있다.
3. **말풍선 줄바꿈 문자 단위 처리**:
   - [`penguinRenderer.ts`](../src/components/studio-v2/penguin-stage/penguinRenderer.ts#L294)의 `wrapBubbleText()`가 글자 단위로 줄을 끊어, 영어·스페인어·프랑스어·독일어 단어가 중간에서 잘리고 다음 줄 앞에 공백이 남는다.
4. **라틴 문자 대사 길이 제한 & `zh` Google Trends 제약**:
   - 현재 파서·서비스가 110자 제한이라 영어/유럽어 1~2문장이 잘릴 수 있다 (`160~180자`로 언어권별 분리 필요).
   - Google Trends RSS의 `geo=CN`은 빈 응답을 반환하는 경우가 많아, `zh`(简体中文)는 Google News `zh-Hans` 피드 조합을 사용해야 한다.

---

## 1. 지원 로케일 및 국가별 피드/쿼터 설계

### 1.1 로케일 매트릭스 (앱 `Locale` 타입과 1:1)

| Locale | 국가/언어 | 기본 피드 (RSS) | 검색 피드 (`collectFacts`) | 일일 생성량 (2회 크론) | 72h 상시 풀 |
|---|---|---|---|---|---|
| `en` | US / English (Default) | Trends `geo=US` + News `ENTERTAINMENT`, `TECHNOLOGY` (`hl=en-US&gl=US&ceid=US:en`) | `q=...&hl=en-US&gl=US&ceid=US:en` | 3편 × 2 = **6편/일** | ~18편 (~40분) |
| `ko` | KR / 한국어 | Trends `geo=KR` + News `ENTERTAINMENT`, `TECHNOLOGY` (`hl=ko&gl=KR&ceid=KR:ko`) | `q=...&hl=ko&gl=KR&ceid=KR:ko` | 3편 × 2 = **6편/일** | ~18편 (~40분) |
| `ja` | JP / 日本語 | Trends `geo=JP` + News `ENTERTAINMENT`, `TECHNOLOGY` (`hl=ja&gl=JP&ceid=JP:ja`) | `q=...&hl=ja&gl=JP&ceid=JP:ja` | 2편 × 2 = **4편/일** | ~12편 (~25분) |
| `zh` | CN / 简体中文 | News `TECHNOLOGY`, `ENTERTAINMENT`, `SCIENCE` (`hl=zh-CN&gl=CN&ceid=CN:zh-Hans`) *(Trends `geo=CN` 미사용)* | `q=...&hl=zh-CN&gl=CN&ceid=CN:zh-Hans` | 2편 × 2 = **4편/일** | ~12편 (~25분) |
| `es` | ES / Español | Trends `geo=ES` + News `ENTERTAINMENT`, `TECHNOLOGY` (`hl=es&gl=ES&ceid=ES:es`) | `q=...&hl=es&gl=ES&ceid=ES:es` | 2편 × 2 = **4편/일** | ~12편 (~25분) |
| `fr` | FR / Français | Trends `geo=FR` + News `ENTERTAINMENT`, `TECHNOLOGY` (`hl=fr&gl=FR&ceid=FR:fr`) | `q=...&hl=fr&gl=FR&ceid=FR:fr` | 2편 × 2 = **4편/일** | ~12편 (~25분) |
| `de` | DE / Deutsch | Trends `geo=DE` + News `ENTERTAINMENT`, `TECHNOLOGY` (`hl=de&gl=DE&ceid=DE:de`) | `q=...&hl=de&gl=DE&ceid=DE:de` | 2편 × 2 = **4편/일** | ~12편 (~25분) |

- **총 일일 LLM 호출량**: `(3+3+2+2+2+2+2) × 2회 = 32회/일` 고정 (방문자 수 무관).
- **크론 스케줄**: UTC `15 0,12 * * *` (KST `09:15`, `21:15` / 미국 동부 `19:15`, `07:15` / 유럽 오전·저녁 모두 커버).

---

## 2. 계층별 상세 작업 설계

### 단계 1. 게이트웨이 다국어 출력 가드 (`reportist-ai-gateway`)

> **선행 필수**: 이 단계가 Vercel에 먼저 배포되어야 배치 스크립트가 `en/ja/zh/es/fr/de` 에피소드를 정상 생성할 수 있다.

1. **[`reportist-ai-gateway/src/app.ts`](../../reportist-ai-gateway/src/app.ts)**:
   - `ALLOWED_HEADERS`에 `'X-Output-Language'` 추가.
2. **[`reportist-ai-gateway/src/routes/chat.ts`](../../reportist-ai-gateway/src/routes/chat.ts)**:
   - 헤더 `headers['x-output-language']` 읽기 (허용값: `'ko' | 'en' | 'ja' | 'zh' | 'es' | 'fr' | 'de' | 'any'`).
   - `proxyService.chat(..., { textOnlyModels, outputLanguage, ... })`로 전달.
   - 헤더가 없고 `textOnlyModels === true`이면 하위 호환을 위해 기본값 `'ko'` 유지.
3. **[`reportist-ai-gateway/src/domain/proxy/OutputLanguageGuard.ts`](../../reportist-ai-gateway/src/domain/proxy/OutputLanguageGuard.ts)**:
   - 기존 `isKoreanOutput()` 유지 + 범용 `isExpectedLanguageOutput(response: ChatResponse, lang: OutputLanguage): boolean` 추가:
     - `'any'`: 항상 `true`
     - `'ko'`: 기존 `isKoreanOutput()` 그대로 (중국어 2연속 한자·일본어 가나 금지)
     - `'ja'`: 한글(`[\uAC00-\uD7A3]`) 금지
     - `'zh'`: 한글(`[\uAC00-\uD7A3]`) 및 일본어 가나(`[\u3040-\u30FF]`) 금지
     - `'en' | 'es' | 'fr' | 'de'`: 한글 및 CJK 한자 2연속·일본어 가나 금지
4. **[`reportist-ai-gateway/src/domain/proxy/ProxyService.ts`](../../reportist-ai-gateway/src/domain/proxy/ProxyService.ts)**:
   - `outputLanguage` 해석: `options?.outputLanguage ?? (options?.textOnlyModels ? 'ko' : 'any')`.
   - `prepareKoreanOutputRequest()`는 `outputLanguage === 'ko'`일 때만 적용 (다른 언어에 한국어 규칙 주입 금지!).
   - 응답 검증 3곳(`directModel`, `opencode`, `slots` 루프)을 `isExpectedLanguageOutput(response, outputLanguage)`로 교체.
5. **테스트 & 번들 갱신**:
   - [`tests/output-language-guard.test.ts`](../../reportist-ai-gateway/tests/output-language-guard.test.ts)에 `en`, `ja`, `zh`, `es`, `fr`, `de`, `any` 케이스 추가.
   - `bun test`, `bun run typecheck`, `bun run lint`, `bun run build` (`api/index.js` 갱신).

---

### 단계 2. Supabase 스키마 확장 (`reportist-video/supabase/migration_animal_episodes_i18n.sql`)

기존 테이블(`public.animal_episodes`)을 비파괴 마이그레이션한다. 이미 적재된 한국어 행들은 자동으로 `locale = 'ko'`로 보존된다.

```sql
-- ==============================================================================
-- Animal Discussion Episodes — Multi-locale Extension (7 locales)
-- ==============================================================================

ALTER TABLE public.animal_episodes
  ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'ko';

ALTER TABLE public.animal_episodes
  DROP CONSTRAINT IF EXISTS chk_animal_episodes_locale;

ALTER TABLE public.animal_episodes
  ADD CONSTRAINT chk_animal_episodes_locale
  CHECK (locale IN ('en', 'ko', 'ja', 'zh', 'es', 'fr', 'de'));

-- 로케일별 최신 조회 / 만료 정리용 복합 인덱스
CREATE INDEX IF NOT EXISTS idx_animal_episodes_locale_created_at
  ON public.animal_episodes (locale, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_animal_episodes_locale_expires_at
  ON public.animal_episodes (locale, expires_at);
```

- **`topic_key` 규칙 변경**: `${locale}:${normalizedKeyword}-${utcDate}` (예: `en:applevisionpro-2026-11-30`, `ko:애플비전프로-2026-11-30`). 서로 다른 국가에서 같은 영문 키워드(`AI`, `Tesla`, `Netflix`)가 떠도 `UNIQUE` 충돌이 발생하지 않는다.
- **RLS 정책**: 기존 `SELECT` 공개 / 쓰기 `service_role` 전용 정책 그대로 유지.

---

### 단계 3. 다국어 배치 생성기 & 파서 (`reportist-video/scripts/`)

#### 3.1 로케일 설정 모듈 신설: `reportist-video/scripts/episode-locales.mjs`
각 로케일(`en`, `ko`, `ja`, `zh`, `es`, `fr`, `de`)에 대해 아래 메타데이터를 단일 진실 공급원(SSOT)으로 정의한다:
- `feeds`: RSS 피드 목록 (1.1 표 기준)
- `searchUrl(query)`: Google News 검색 RSS URL 빌더
- `defaultCount`: 기본 생성 편수 (`en`/`ko`: `3`, 나머지 5개: `2`)
- `blockedPattern`: 언어별 사건·사고·범죄·정치·전쟁·자극적 가십 제외 정규식
  - 예: `en` → `/(death|killed|murder|shooting|arrested|police|prosecutor|lawsuit|prison|crash|earthquake|war|missile|terror|trump|biden|president|congress|senate|election|divorce|scandal|overdose|suicide)/i`
  - `ja`, `zh`, `es`, `fr`, `de` 역시 동일 카테고리의 현지어 금칙어 패턴 정의
- `titleCleanup`: 각 언어 언론사 접두사/접미사 정리 (`[단독]`, `Breaking:`, `【速報】`, ` - MediaName` 등)
- `scriptRules`: 문자셋·길이 검증 규칙
  - `ko`: `minLen: 16, maxLen: 110, minTargetChars: 6, maxLatin: 14`, target `/[\uAC00-\uD7A3]/g`, forbidden `/[\u3400-\u4DBF\u4E00-\u9FFF]{2}|[\u3040-\u30FF]/`
  - `ja`: `minLen: 14, maxLen: 110, minTargetChars: 4`, target `/[\u3040-\u30FF]/g`, forbidden `/[\uAC00-\uD7A3]/`
  - `zh`: `minLen: 12, maxLen: 100, minTargetChars: 6`, target `/[\u4E00-\u9FFF]/g`, forbidden `/[\uAC00-\uD7A3\u3040-\u30FF]/`
  - `en`, `es`, `fr`, `de`: `minLen: 24, maxLen: 165, minTargetChars: 16`, target `/[A-Za-zÀ-ÿ]/g`, forbidden `/[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/`
- `sourceLabel`: `briefing.facts[].source` 표시명 (`Google News`, `Google News 검색`, `Google ニュース` 등)
- `limitationText`: 헤드라인 기반 안내 문구 (현지어)
- `promptConfig`: 해당 언어의 말투 지시 (예: `en` casual friendly banter, `ja` 親しみやすいタメ口, `zh` 轻松自然的简体中文, `es` español cercano tuteando, `fr` français familier en tutoyant, `de` lockeres Deutsch mit Duzen) + 동물 16종 성향표 + fallback 템플릿
- `fallbackCandidates`: 각 언어별 안전한 예비 주제 4개 (RSS 일시 장애 대비)

#### 3.2 파서 다국어화: [`reportist-video/scripts/episode-parser.mjs`](../scripts/episode-parser.mjs)
- `SPEAKER_ALIASES`에 7개국 동물 이름 매핑 추가 (`펭귄`, `penguin`, `ペンギン`, `企鹅`, `pingüino`, `pingouin`, `pinguin`, `polar-bear`, `북극곰`, `シロクマ`, `北极熊`, `oso polar`, `ours polaire`, `eisbär` 등 16종 × 7언어).
- `parseEpisode(rawOutput, fallback = {}, locale = 'ko')`:
  - `locale`에 해당하는 `scriptRules`와 `blockedPattern`을 적용해 `isValidLineText(text, locale)` / `isSafeText(text, locale)` 검사.
  - 라인 최대 길이를 `scriptRules.maxLen`으로 적용 (`en/es/fr/de` 165자, `ko/ja` 110자, `zh` 100자).
  - `summaryLine` 최대 길이도 라틴 언어는 140자, CJK는 90자로 적용.
  - 프롬프트 누수 패턴은 다국어 공통(`user|assistant|system|thinking|here is|sure,|act as|prompt|JSON|프롬프트|대사만|プロンプト|提示词`).
  - **하위 호환**: `locale` 인자 생략 시 `'ko'` 기본값 → 기존 테스트 전부 유지.
- [`reportist-video/scripts/episode-parser.test.mjs`](../scripts/episode-parser.test.mjs) 확장:
  - `en`, `ja`, `zh`, `es`, `fr`, `de` 각각 정상 파싱, 현지어 화자 매핑, 타 언어 스크립트 혼입 거부, 라틴 길이 허용, 현지어 금칙어 거부 테스트 추가.

#### 3.3 생성 스크립트 다국어화: [`reportist-video/scripts/generate-animal-episodes.mjs`](../scripts/generate-animal-episodes.mjs)
- **CLI / ENV 인자 확장**:
  - `--locale=all` (기본) 또는 `--locale=en` 또는 `--locale=en,ko,ja` (ENV `TARGET_LOCALES`)
  - `--count=<N>` 지정 시 선택된 모든 로케일에 `N` 적용, 미지정 시 `episode-locales.mjs`의 `defaultCount` 사용 (`en`/`ko`: 3, 나머지: 2)
- **RSS 타이틀 필터 수정**:
  - 기존 `!/[가-힣]/.test(cleanTitle)` 하드코딩 제거 → 로케일별 `scriptRules.target` 문자 존재 여부로 변경.
- **최근 중복 조회 로케일 분리**:
  - `fetchRecentKeys(config, locale)` → `GET .../animal_episodes?locale=eq.${locale}&created_at=gte.${since}...`
- **LLM 호출 헤더 추가**:
  - `'X-Text-Only-Models': '1'`과 함께 **`'X-Output-Language': locale`** 전송.
  - `max_tokens: 2800` (영어/유럽어는 한글 대비 토큰이 약간 더 길 수 있어 여유 확보).
- **로케일별 실패 격리**:
  - `for (const locale of targetLocales)` 루프 내부를 `try/catch`로 감싸 한 로케일이 RSS/LLM 일시 오류로 실패해도 나머지 로케일은 정상 생성·저장.
  - 전체 로케일 합계 저장 수가 0건일 때만 `process.exitCode = 1`.
- **로케일별 만료·상한 정리 (`prune(config, locale)`)**:
  - 1) 전체 만료 행 삭제 (`expires_at=lt.<now>`)
  - 2) **로케일별** 최신 40편 초과분 삭제 (`locale=eq.${locale}&order=created_at.desc` 조회 후 `slice(40)` 삭제) — 특정 로케일이 다른 로케일 행을 밀어내는 버그 방지!

#### 3.4 GitHub Actions 워크플로우 업데이트: [`.github/workflows/generate-animal-episodes.yml`](../../.github/workflows/generate-animal-episodes.yml)
```yaml
on:
  schedule:
    # UTC 00:15, 12:15 (KST 09:15, 21:15) — 하루 2회, 총 ~32회 LLM 호출/일
    - cron: '15 0,12 * * *'
  workflow_dispatch:
    inputs:
      locale:
        description: 'Target locale (all or en,ko,ja,zh,es,fr,de)'
        required: false
        default: 'all'
      count:
        description: 'Override episodes per locale (leave empty for locale defaults)'
        required: false
        default: ''
      dry_run:
        description: 'Skip Supabase write when true'
        required: false
        default: 'false'
```
- `timeout-minutes: 20` (7개 로케일 × 2~3편 순차 실행 + 4초 간격 여유 포함).
- `env`에 `TARGET_LOCALES: ${{ github.event.inputs.locale || 'all' }}` 전달 (`EPISODE_COUNT`는 입력이 있을 때만 오버라이드).

---

### 단계 4. 프론트엔드 다국어 전환 (`reportist-video/src/`)

#### 4.1 동물 이름 다국어화: [`src/components/studio-v2/penguin-stage/species.ts`](../src/components/studio-v2/penguin-stage/species.ts)
- `ANIMAL_LABELS_BY_LOCALE: Record<Locale, Record<AnimalSpecies, string>>` 정의 (16종 × 7개 언어):
  - 예: `penguin` → `en: 'Penguin'`, `ko: '펭귄'`, `ja: 'ペンギン'`, `zh: '企鹅'`, `es: 'Pingüino'`, `fr: 'Pingouin'`, `de: 'Pinguin'`
- 헬퍼 함수 `getAnimalLabel(species: AnimalSpecies, locale: Locale): string` export.
- 기존 `ANIMAL_LABELS`는 하위 호환을 위해 유지하되 스테이지 렌더링에서는 `getAnimalLabel(species, locale)` 사용.

#### 4.2 다국어 내장 시드: [`src/data/animalSeedEpisodes.ts`](../src/data/animalSeedEpisodes.ts)
- `SEED_EPISODES_BY_LOCALE: Record<Locale, AnimalEpisode[]>` 구조로 확장:
  - `en`, `ko`: 각 2~3편 (12~14턴 완성 대본, 현지 문화 화제 — 예: `en`은 coffee shop trends / short-form videos / AI assistants)
  - `ja`, `zh`, `es`, `fr`, `de`: 각 1~2편 (10~12턴 완성 대본, 해당 언어로 작성)
- `getSeedEpisodes(locale: Locale): AnimalEpisode[]` export (`SEED_EPISODES_BY_LOCALE[locale] ?? SEED_EPISODES_BY_LOCALE.en`).
- **절대 원칙**: 영어·일본어 등 비한국어 화면에서 한국어 시드가 노출되지 않는다.

#### 4.3 에피소드 서비스 로케일 분리: [`src/services/animalEpisodeService.ts`](../src/services/animalEpisodeService.ts)
- `AnimalEpisode`에 `locale: Locale` 필드 추가.
- 캐시를 로케일별 `Map`으로 분리:
  - `poolCacheByLocale = new Map<Locale, { pool: AnimalEpisode[]; fetchedAt: number }>()`
  - `poolInFlightByLocale = new Map<Locale, Promise<AnimalEpisode[]>>()`
- `queryPool(locale: Locale, liveOnly: boolean)`:
  - `.eq('locale', locale)` 필터 필수 적용.
  - `normalizeRow(row, locale)`: 대사 최대 길이 `180`, `summaryLine` 최대 길이 `140`으로 확대(라틴 언어 잘림 방지), `briefing.background` 및 `source` 폴백 문구도 로케일에 맞게 처리.
- `fetchEpisodePool(locale: Locale)`:
  1. `queryPool(locale, true)` (미만료 최신 30편)
  2. 비어 있으면 `queryPool(locale, false)` (해당 로케일 아카이브 최신 20편)
  3. 그래도 비어 있으면 `getSeedEpisodes(locale)` (해당 언어 내장 시드)
- 시청 기록도 로케일별 분리:
  - `SEEN_STORAGE_KEY(locale)` = `penguincut_seen_episode_ids_v2_${locale}`
  - `pickNextEpisode(pool, locale, lastEpisodeId)` 시그니처 업데이트.

#### 4.4 스테이지 플레이어 언어 전환 & UI 번역: [`src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx`](../src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx)
- `const { locale, ui } = useI18n();`에서 `locale` 구독 + `localeRef` / `uiRef` 유지.
- `EpisodePlaybackState`에 `locale: Locale` 추가:
  - 초기 state 마운트 시 `activePlayback?.locale === locale`일 때만 복원, 다르면 폐기.
- **`useEffect([locale])` 추가**:
  - 언어가 바뀌면 즉시 `activePlayback = null`, 모든 `agent.bubble = undefined`, `pendingSpeech = null`, `advanceTimer` 해제, `setTopic('')`, `setTopicContext('')`, `setBriefing(null)`, `setTranscript([])`, `nextTurnAt = 0` → 다음 프레임에서 **새 언어 에피소드 즉시 로드 및 재생**.
- **비동기 경합(Race Condition) 방지**:
  - `loadNextEpisode()`에서 요청 시작 시점의 `requestLocale = localeRef.current`와 `requestGen = ++loadGenRef.current`를 캡처.
  - `await fetchEpisodePool(requestLocale)` 완료 후 `requestGen !== loadGenRef.current || localeRef.current !== requestLocale`이면 결과를 폐기 (빠르게 `EN → JA → FR` 전환해도 이전 언어 대사가 뒤늦게 뜨지 않음!).
- **하드코딩 UI 전부 `ui(...)` & `getAnimalLabel(...)`로 교체**:
  - 말풍선 헤더: `${getAnimalLabel(target.species, localeRef.current)} · ${speech.mbti}`
  - 정리 라벨: `mbti: uiRef.current('정리')`
  - 버튼/패널:
    - `{ui('다른 주제로')}`
    - `{showTranscript ? ui('기록 닫기') : ui('대화 기록')}`
    - `<strong>{ui('조사 자료')}</strong>`
    - `<p className="sv2-transcript-empty">{ui('동물들이 이야기를 시작하고 있어요.')}</p>`
    - 대화 기록 화자: `{getAnimalLabel(entry.speaker, locale)}`
- **`src/i18n/ui/{en,ja,zh,es,fr,de}.ts`** 6개 파일에 위 6개 UI 문자열 번역 추가:
  - `'다른 주제로'`, `'기록 닫기'`, `'대화 기록'`, `'조사 자료'`, `'동물들이 이야기를 시작하고 있어요.'`, `'정리'`.

#### 4.5 말풍선 단어 단위 줄바꿈: [`src/components/studio-v2/penguin-stage/penguinRenderer.ts`](../src/components/studio-v2/penguin-stage/penguinRenderer.ts)
- `wrapBubbleText(ctx, text, maxWidth)` 개선:
  - 텍스트에 공백이 있고 라틴 문자가 주류면 **공백 기준 토큰(단어) 단위**로 누적 측정해 줄바꿈 (단일 단어가 `maxWidth`를 넘을 때만 문자 단위로 폴백).
  - CJK(한/일/중) 텍스트는 기존처럼 문자 단위 줄바꿈 유지.
  - 각 줄 시작의 불필요한 선행 공백 `.trimStart()` 제거.

---

## 3. 실행 및 배포 순서 (의존성 주의)

> ⚠️ **게이트웨이 배포 → DB 마이그레이션 → 크론 초기 적재 → 프론트 배포** 순서를 지켜야 중간에 영어 화면이 빈 풀/에러를 만나지 않는다.

1. **Step 1 (`reportist-ai-gateway`)**:
   - `X-Output-Language` 헤더 및 다국어 `OutputLanguageGuard` 구현 → 테스트/빌드(`bun test && bun run typecheck && bun run lint && bun run build`) → `main` 푸시로 게이트웨이 Vercel 배포.
2. **Step 2 (Supabase SQL — 운영자 실행)**:
   - `reportist-video/supabase/migration_animal_episodes_i18n.sql`을 Supabase SQL Editor에서 실행.
3. **Step 3 (배치 스크립트 + 워크플로우)**:
   - `episode-locales.mjs`, `episode-parser.mjs`, `episode-parser.test.mjs`, `generate-animal-episodes.mjs`, `.github/workflows/generate-animal-episodes.yml` 구현 및 단위 테스트 통과.
   - `main` 푸시 후 GitHub Actions `Generate Animal Discussion Episodes`를 `locale=all`, `dry_run=false`로 수동 1회 실행 → 7개국 초기 에피소드(총 16편) DB 적재 확인.
4. **Step 4 (`reportist-video` 프론트엔드)**:
   - `species.ts`, `animalSeedEpisodes.ts`, `animalEpisodeService.ts`, `StudioPenguinStage.tsx`, `penguinRenderer.ts`, `src/i18n/ui/*.ts` 구현 → `npm run typecheck && npm run build` 통과 → `main` 푸시로 Vercel 배포.

---

## 4. 검증 기준 (Acceptance Criteria)

### 자동화 테스트
- [ ] `reportist-ai-gateway`: `bun test`, `bun run typecheck`, `bun run lint`, `bun run build` 통과 (특히 `OutputLanguageGuard` 7개 언어 + `any` 케이스).
- [ ] `reportist-video` 파서: `node --test reportist-video/scripts/episode-parser.test.mjs` 통과 (7개 언어 정상 파싱, 현지어 화자 별칭, 타 언어 혼입 거부, 라틴 길이 검증, 금칙어 거부).
- [ ] 배치 드라이런: `node reportist-video/scripts/generate-animal-episodes.mjs --locale=en,ja,zh --count=1 --dry-run` 정상 완료 (각 언어별 RSS 수집 + 10턴 이상 생성 + 안전 검증 통과).
- [ ] `reportist-video`: `npm run typecheck` 및 `npm run build` 오류 없음.

### 실사용 / UI / 네트워크 검증
- [ ] **영어(`EN`) 모드 진입 시**:
  - 상단 배너가 `Topic: <English US news>` / `Context: <English>`로 표시됨.
  - 말풍선 헤더가 `Penguin · ENFJ` 등 영어 동물명으로 표시되고, 영어 단어가 중간에서 잘리지 않고 단어 단위로 줄바꿈됨.
  - 버튼/패널(`Next topic`, `Transcript`, `Sources` 등)에 한국어가 단 한 글자도 남지 않음.
- [ ] **실시간 언어 전환**: `EN → KR → JP → CN → ES → FR → DE` 순으로 전환 시 새로고침 없이 즉시 각 국가 뉴스·언어 대본·동물 이름으로 전환됨.
- [ ] **빠른 언어 전환 경합 없음**: `EN → JP → KR`을 1초 내에 연타해도 마지막 선택 언어(`KR`) 에피소드만 재생됨.
- [ ] **네트워크/쿼터 검증**: 모든 언어 전환 및 "다른 주제로" 연타 중 `/v1/chat/completions`, `/v1/trends`, `/v1/discussions/prepare` 호출 **0건**, Supabase SELECT는 **언어별 최초 1건**(30분 캐시)만 발생.
- [ ] **Supabase 미설정/빈 풀 폴백**: `EN` 모드에서 DB 조회 실패 시 한국어 시드가 아니라 **영어 시드 에피소드**가 재생됨.
