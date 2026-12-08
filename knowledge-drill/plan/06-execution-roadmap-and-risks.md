# 06. 단계별 구현 로드맵, 규모·비용 추정, 리스크 대응 & 의사결정 포인트

10개 레포를 처음부터 한 번에 크롤링하다가 지치거나 화면도 못 보고 끝나는 함정을 피하기 위해, **수직 슬라이스(Vertical Slice) 우선 전략**으로 구현한다. 즉, **Phase 1에서 고밀도 2개 레포로 끝-대-끝(수집→정리→드릴→이해할 때까지 튜터) 전체 시스템을 먼저 가동**해 직접 써보면서 품질을 검증한 뒤, Phase 2~4에서 나머지 8개 레포로 확장한다.

---

## 1. 단계별 구현 로드맵 (Phase 0 ~ Phase 5)

```mermaid
flowchart LR
    P0["Phase 0<br/>스캐폴딩 &<br/>LLM 어댑터"] --> P1["Phase 1 (MVP)<br/>2개 레포 완주 +<br/>FSRS + 튜터 UI"]
    P1 --> P2["Phase 2<br/>Tier A 전체 6개<br/>레포 완전 수집"]
    P2 --> P3["Phase 3<br/>Tier B 논문·리눅스<br/>PDF/실무 지식"]
    P3 --> P4["Phase 4<br/>Tier C 재귀 크롤러<br/>& 게이트키퍼"]
    P4 --> P5["Phase 5<br/>고급 기능<br/>클리닉·그래프·PWA"]
```

### Phase 0: 프로젝트 스캐폴딩 & "LLM 붙이기" 검증
- `knowledge-drill/` 하위 `pipeline/`, `server/`, `web/` 패키지 구성 (`Bun + Elysia + bun:sqlite + Vite + React 19`).
- SQLite 마이그레이션(`04` 문서의 12개 테이블 + FTS5) 및 단위 테스트 구축.
- `ILLMProvider` 구현: `OpenAICompatibleAdapter`(기존 `reportist-ai-gateway`, OpenAI, Gemini, OpenRouter, Ollama 통합) + `AnthropicAdapter` + Zod 구조화 JSON 재시도 파서.
- **완료 기준**: `bun run dev` 실행 → 설정 화면에서 LLM 키/게이트웨이 입력 후 `[연결 테스트하기]` 초록 불 확인.

### Phase 1: MVP 수직 슬라이스 — "써보면서 체감하는 완성형 루프"
- **대상 소스 (가장 밀도 높고 구조가 깔끔한 2개 레포)**:
  1. `leonardomso/33-js-concepts` (62개 MDX 문서 전체)
  2. `yangshun/front-end-interview-handbook` (`website/contents/` + `questions/`)
- **구현 범위**:
  - Tier A Git Sparse Collector + Chunking + LLM Atom Extractor + Coverage Audit + Layer 1 백과사전 컴파일러.
  - FSRS v5 (`ts-fsrs`) 스케줄러 + Leech 감지 + 4단계 숙달 사다리 + 문제 은행 사전 생성/캐시.
  - **핵심 웹 화면 4종**: 대시보드 / 집중 드릴 화면(5지선다 + 주관식) / 이해할 때까지 소크라테스 튜터(SSE 스트리밍 + 4종 기어 + 확인 문제) / 지식 백과(FTS5 검색).
- **완료 기준**: 약 150~220개의 고밀도 JS/FE Atom 생성(누락률 0%) → 실제로 5지선다·주관식 풀고 틀렸을 때 튜터가 이해할 때까지 설명해 주고, 다음날 FSRS 간격으로 복습이 뜨는 것까지 E2E 검증!

### Phase 2: Tier A 전체 확장 (CS 기초·알고리즘·아키텍처 완성)
- **추가 소스 (4개)**:
  3. `huihut/interview` (중문 → 한국어 + 원어 병기 정제, C/C++, OS, 네트워크, DB, 링커/로더, 디자인 패턴, 자료구조/알고리즘 — 채용/추천서 노이즈 자동 제외)
  4. `Chalarangelo/30-seconds-of-code` (`content/snippets/` 원리 아티클 + Git/React/CSS/Python/Algo)
  5. `freeCodeCamp/freeCodeCamp` (`curriculum/challenges/english/blocks/` sparse-checkout → 블록 단위 개념 집약, 중복 실습 단계 병합)
  6. `florinpop17/app-ideas` (91개 앱 스펙 → **실전 시스템 요구사항·상태 머신·브라우저 API·트레이드오프 시나리오**로 추출해 Stage 4 문제 은행에 결합)
- **추가 기능**: Canonical Deduplicator(다중 소스 무손실 병합 + 빈출도 가중치 자동 산출) + 선수 개념 역추적(Prerequisite Injection).

### Phase 3: Tier B 심화 지식 통합 (논문 & 시스템/보안 실무)
- **추가 소스 (2개)**:
  7. `papers-we-love/papers-we-love` (76개 주제 중 코어 CS 우선: 분산시스템, 스토리지, 캐싱, 동시성, OS, 네트워크, 보안, GC 등 — README + 핵심 고전 논문 PDF 텍스트 추출 및 9개 섹션 구조화)
  8. `trimstray/the-book-of-secret-knowledge` (4,443줄 파싱 → Shell/Linux/Network/Security 원리 및 매뉴얼/치트시트 KEEP, CLI/GUI/Web 단순 도구 목록 DROP)
- **완료 기준**: PDF 파이프라인 안정화, 제외 항목 감사 리포트(`dropped_manifest.jsonl`) UI에서 열람·복구 가능.

### Phase 4: Tier C 재귀 크롤러 & 3-Stage Knowledge Gatekeeper 완성
- **추가 소스 (2개)**:
  9. `DopplerHQ/awesome-interview-questions` (357개 링크 → Depth 1~2 크롤링, 구시대 프레임워크 제외, 현대 CS/언어/인프라 Q&A 수집·병합)
  10. `sindresorhus/awesome` (690개 하위 리스트 중 화이트리스트 12개 카테고리 진입 → Depth 2 개념 문서·스펙·아키텍처 가이드만 추출, 라이브러리/패키지 디렉터리 전면 차단)
- **완료 기준**: 전체 10개 레포 통합 지식 베이스 완성 + 도메인별 백과사전(`kb/domains/01~11/`) 자동 컴파일 완료.

### Phase 5: 장기 체화 & 편의 기능 고도화
- **취약 클리닉 & 주간 오개념 리포트**: LLM이 최근 7일간의 `user_misconceptions`를 종합해 "이번 주 가장 흔들린 개념 3가지와 교정 전략" 제공.
- **인터랙티브 지식 그래프 뷰**: 도메인별 선수/연관 개념 맵을 시각화하고 기억력(초록/노랑/빨강) 색상으로 빈 구멍 한눈에 파악.
- **데이터 이식성**: 전체 KB 마크다운 Zip 내보내기, Anki `.apkg` 내보내기, 선택적 Supabase 클라우드 동기화(모바일 PWA 연동).
- **면접 음성 모드 (선택)**: Web Speech API(STT/TTS)로 말로 대답하고 면접관 튜터의 피드백을 받는 실전 연습 모드.

---

## 2. 예상 규모 & LLM 토큰·비용 추정

| 소스 Tier | 예상 원문 청크 수 | Gatekeeper 통과 후 Raw 개념 | 중복 병합 후 최종 Canonical Atoms | 정리(Distill) 예상 토큰 |
| :--- | ---: | ---: | ---: | ---: |
| **Tier A (6개 레포)** | ~2,400 | ~1,600 | **~900 ~ 1,100개** | 입력 ~12M / 출력 ~4M |
| **Tier B (2개 레포)** | ~900 | ~550 | **~350 ~ 450개** | 입력 ~6M / 출력 ~2M |
| **Tier C (2개 레포, 필터 적용)** | ~3,500 | ~900 | **~450 ~ 650개** (기존 Atom 보강 포함) | 입력 ~10M / 출력 ~3M |
| **전체 합계** | ~6,800 | ~3,050 | **약 1,700 ~ 2,200개 핵심 원자 개념** | 입력 ~28M / 출력 ~9M |

### 비용 시뮬레이션 (전체 10개 레포 1회 구축 기준)
- **옵션 1: 기존 `reportist-ai-gateway` (OpenRouter 무료 풀) 사용** → **약 $0** (체크포인트 배치 실행, 속도 제한 시 자동 백오프·이어받기).
- **옵션 2: Gemini 2.5 Flash / GPT-4.1-mini 급 저비용 고속 모델 사용** → 전체 10개 레포 완전 정리 시 **약 $6 ~ $15 내외** (1회 구축 후 영구 캐시!).
- **일상 학습(드릴 + 튜터링) 월간 비용**: 5지선다 사전 캐시 + 하루 20문제·튜터 대화 5회 기준, `smart` 모델 사용 시 **월 $2 ~ $5 수준** (게이트웨이/Ollama 사용 시 **$0**).

---

## 3. 핵심 리스크 7종 및 방어 전략

| # | 리스크 | 발생 가능성 | 방어 및 대응 전략 |
| :-: | :--- | :---: | :--- |
| 1 | **Tier C 크롤링 폭발** (`sindresorhus/awesome`이 수만 개 라이브러리로 번짐) | 높음 | Max Depth=2 하드캡 + 화이트리스트 12개 카테고리 제한 + 도메인별 페이지 예산(Budget) + Stage 1~3 Gatekeeper로 라이브러리 레포 자동 차단 |
| 2 | **LLM 환각 및 기술 오류** (잘못된 CS 지식을 머리에 넣는 최악의 사고) | 중간 | **Source-Grounding 강제**(모든 Atom은 원문 스냅샷과 인용 앵커 필수) + Step 5 교차 검증 + 코드 스니펫 구문 파싱 검사 + UI에서 `[원문 보기]` 원클릭 대조 |
| 3 | **중국어/영어 혼합 용어 번역 혼선** (`huihut/interview` 등) | 높음 | `kb/glossary.yaml` 표준 용어집 선구축 및 모든 핵심 용어에 **한국어(English)** 병기 강제 (예: "스핀락(Spinlock)", "가상 함수 테이블(vtable)") |
| 4 | **복습 폭탄 & 학습 번아웃** (1,800개 카드가 한꺼번에 밀려 포기) | 높음 | 하루 신규 카드 기본 10개 제한 + 하루 최대 복습 상한(기본 40개) + 3일 이상 쉬었을 때 자동 "밀린 복습 부드럽게 분산(Catch-up Mode)" + FSRS Fuzz |
| 5 | **주관식 채점 일관성 흔들림** | 중간 | 자유 채점 금지 → 반드시 Atom의 **고정 체크포인트 루브릭(3~5개 항목)**별 `met/partial/missing/wrong` 구조화 채점 + 사용자가 "이건 맞은 것 같아요" 이의 제기 시 튜터와 즉시 재검토 |
| 6 | **저작권·라이선스 이슈** | 낮음(개인용) | 100% 로컬 개인 학습 DB로 운용, 원문 무단 복제가 아닌 **원리 재서술(Distillation)** 방식, 모든 Atom에 원본 레포·경로·커밋 SHA 출처 명시 (`data/` 및 원문은 공개 배포 금지) |
| 7 | **장시간 배치 파이프라인 중단** (네트워크/Rate Limit) | 높음 | 모든 단계를 SQLite 상태(`pending/done/failed`) + `content_hash` 기반 **Idempotent 체크포인트**로 설계하여 언제 끊겨도 `bun run pipeline:resume`으로 정확히 이어받기 |

---

## 4. 구현 착수 전 확인(의사결정) 포인트

설계 플랜을 검토하신 뒤 아래 4가지만 정해 주시면 바로 **Phase 0 + Phase 1(MVP)** 구현에 착수할 수 있습니다.

1. **기본 LLM 연결 방식**:
   - (추천) 모노레포에 이미 있는 **`reportist-ai-gateway`를 기본값**으로 연결하고, 설정 화면에서 OpenAI / Claude / Gemini / Ollama도 자유롭게 바꿀 수 있게 갈까요?
2. **Phase 1(MVP) 첫 타깃 레포**:
   - 계획대로 `33-js-concepts` + `front-end-interview-handbook` 2개로 먼저 수직 슬라이스를 완성할까요, 아니면 `huihut/interview`(CS 기초: OS/네트워크/DB/C++)부터 먼저 시작할까요?
3. **문제 출제 기본 스타일**:
   - (추천) **자동 숙달 사다리**(처음엔 5지선다 → 익숙해지면 단답/코드예측 → 주관식 서술 → 설계 시나리오)로 갈까요, 아니면 처음부터 **5지선다 + 주관식 반반**으로 갈까요?
4. **`sindresorhus/awesome` & `DopplerHQ` 수집 범위**:
   - (추천) 구시대 프레임워크(jQuery, BackboneJS, AngularJS 1.x 등)와 단순 라이브러리/툴 목록은 자동 제외하고 **CS 원리·현대 언어·웹·백엔드·인프라·보안·아키텍처**에 집중할까요?
