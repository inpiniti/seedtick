# 02. 지식 수집·정규화·백과사전형 정리 파이프라인 설계

본 문서는 수집된 원문을 **"최대한 빠지는 것 없이, 탁 치면 바로 억 하고 나올 정도로 세세하게"** 정리하는 ETL 파이프라인과 2계층 지식 저장소(2-Layer Knowledge Base)의 데이터 구조를 정의한다.

---

## 1. 왜 2계층 지식 저장소(2-Layer KB)인가?

단순히 긴 마크다운 문서만 잔뜩 만들면 **문제 출제·간격 반복·약점 추적**이 불가능하고, 반대로 짧은 플래시카드만 만들면 **큰 그림(맥락과 체계)**이 무너진다. 따라서 두 계층을 함께 생성하되 **Layer 2(원자 카드)를 SSOT(Single Source of Truth)**로 두고 Layer 1(백과사전)을 자동 컴파일 + 맥락 해설로 연결한다.

| 계층 | 저장 경로 | 목적 | 소비 주체 |
| :--- | :--- | :--- | :--- |
| **Layer 1: 도메인 백과사전** | `kb/domains/{domain}/{topic}.md` | 교과서/레퍼런스처럼 처음부터 끝까지 흐름대로 읽고, 필요할 때 바로 찾아보는 세밀한 종합 정리서 | 사람(백과 탐색기, 마크다운 뷰어) |
| **Layer 2: 원자적 지식 카드 (Atom)** | `kb/atoms/{domain}/{slug}.md` + SQLite `knowledge_atoms` | 1개의 명확한 개념을 정의·메커니즘·트레이드오프·오개념·코드·선수그래프로 구조화한 학습·인출 단위 | FSRS 스케줄러, 퀴즈 생성기, AI 튜터 |

---

## 2. 표준 도메인 분류 체계 (`kb/taxonomy.yaml`)

10개 레포의 모든 지식을 출처별이 아니라 **CS·엔지니어링 지식 체계별**로 재편성한다. (물론 메타데이터로 원본 레포별 필터링도 100% 지원한다.)

```yaml
domains:
  - id: 01-cs-os-architecture
    name: 컴퓨터 구조 & 운영체제
    subdomains: [cpu-cache-pipeline, process-thread, scheduling, concurrency-sync, virtual-memory, filesystem-io, linker-loader]
    primary_sources: [huihut/interview, papers-we-love, the-book-of-secret-knowledge, awesome-interview-questions]

  - id: 02-network-protocols
    name: 컴퓨터 네트워크 & 프로토콜
    subdomains: [osi-tcp-ip, tcp-congestion-flow, http-1-2-3-quic, dns-tls-https, socket-epoll-io, cdn-load-balancing]
    primary_sources: [huihut/interview, the-book-of-secret-knowledge, papers-we-love, front-end-interview-handbook]

  - id: 03-database-storage
    name: 데이터베이스 & 스토리지 엔진
    subdomains: [b-tree-lsm-index, acid-mvcc-isolation, query-optimizer, replication-sharding, nosql-kv-column, caching-redis]
    primary_sources: [huihut/interview, papers-we-love, freeCodeCamp, awesome-interview-questions]

  - id: 04-data-structures-algorithms
    name: 자료구조 & 알고리즘
    subdomains: [complexity-big-o, arrays-strings-hashing, trees-graphs-heaps, dp-greedy-backtracking, sorting-searching, probabilistic-structures]
    primary_sources: [huihut/interview, freeCodeCamp, 30-seconds-of-code, front-end-interview-handbook, papers-we-love]

  - id: 05-javascript-typescript
    name: JavaScript & TypeScript 내부 원리
    subdomains: [engine-v8-memory-gc, execution-context-scope-closure, event-loop-async, prototype-oop-this, modules-proxy-meta, type-system]
    primary_sources: [33-js-concepts, front-end-interview-handbook, 30-seconds-of-code, freeCodeCamp]

  - id: 06-frontend-browser-web
    name: 브라우저 & 프론트엔드 아키텍처
    subdomains: [browser-rendering-pipeline, dom-events-observers, css-layout-bfc-stacking, web-storage-networking, web-performance-cwv, accessibility-semantics, fe-system-design]
    primary_sources: [front-end-interview-handbook, 33-js-concepts, 30-seconds-of-code, freeCodeCamp, app-ideas]

  - id: 07-backend-distributed-systems
    name: 백엔드 & 분산 시스템
    subdomains: [consensus-raft-paxos, consistency-cap-pacelc, time-clocks-ordering, messaging-queues, resilience-circuit-breaker, api-design-auth, system-design-cases]
    primary_sources: [papers-we-love, awesome-interview-questions, sindresorhus/awesome, app-ideas]

  - id: 08-security-cryptography
    name: 보안 & 암호학
    subdomains: [web-security-xss-csrf-cors, auth-oauth-jwt-session, tls-pki-hashing-crypto, system-linux-hardening, injection-owasp]
    primary_sources: [the-book-of-secret-knowledge, freeCodeCamp, papers-we-love, awesome-interview-questions]

  - id: 09-software-design-patterns
    name: 소프트웨어 공학 & 디자인 패턴
    subdomains: [solid-oop-fp, gof-patterns, concurrency-patterns, testing-tdd-qa, refactoring-clean-code, languages-cpp-python-go]
    primary_sources: [huihut/interview, 33-js-concepts, freeCodeCamp, awesome-interview-questions]

  - id: 10-linux-shell-devops
    name: 리눅스·셸·컨테이너 내부 원리
    subdomains: [linux-kernel-proc-signals, shell-streams-pipelines, container-namespaces-cgroups, git-internals, observability-debugging]
    primary_sources: [the-book-of-secret-knowledge, 30-seconds-of-code, awesome-interview-questions]

  - id: 11-classic-cs-papers
    name: 고전 CS 논문 핵심 해부
    subdomains: [distributed-storage-papers, consensus-papers, os-vm-papers, compiler-pl-papers, networking-papers]
    primary_sources: [papers-we-love]
```

---

## 3. Atomic Knowledge Card 표준 포맷 (Layer 2)

"탁 치면 바로 억 하고 나올 정도로 세세하게" 만들기 위해, 모든 원자 카드는 **단순 요약(3줄)이 아니라 아래 9개 필수 섹션**을 빠짐없이 채운다.

```markdown
---
id: js.event-loop-microtask-macrotask
title: 이벤트 루프와 Microtask vs Macrotask 실행 우선순위
english_term: Event Loop, Microtask Queue, Macrotask (Task) Queue
domain: 05-javascript-typescript
subdomain: event-loop-async
difficulty: 3           # 1(입문) ~ 5(심화)
frequency: 5            # 10개 소스 중 출현·중요도 기반 (1~5)
prerequisites:
  - js.call-stack-execution-context
  - js.web-apis-and-concurrency-model
related:
  - fe.browser-rendering-raf-pipeline
  - os.io-multiplexing-epoll
tags: [javascript, runtime, async, promise, browser, nodejs]
sources:
  - repo: leonardomso/33-js-concepts
    path: docs/concepts/event-loop.mdx
    commit: "<sha>"
  - repo: yangshun/front-end-interview-handbook
    path: questions/javascript-questions.md#event-loop
    commit: "<sha>"
verified_grounding: true
updated_at: "2026-12-08"
---

## 1. 한 줄 핵심 정의 (Elevator Pitch)
싱글 스레드 JS 런타임에서 콜 스택이 비었을 때, 대기 중인 비동기 콜백을 **Microtask 전체 → 렌더링(선택) → Macrotask 1개** 순서로 끌어올려 실행하는 조율 루프다.

## 2. 왜 필요한가? (문제 배경 & 설계 의도)
- 브라우저 UI 스레드와 JS 실행 스레드가 공유되므로 동기 블로킹 I/O를 허용하면 화면이 멈춘다.
- 블로킹 작업을 브라우저 Web API / OS 커널(libuv)로 위임하고 완료 이벤트만 큐로 돌려받아 비동기 동시성을 달성한다.

## 3. 내부 동작 메커니즘 (Step-by-Step)
1. 현재 Call Stack의 동기 코드를 끝까지 실행한다 (Run-to-Completion).
2. Call Stack이 완전히 비면 **Microtask Queue**(`Promise.then`, `queueMicrotask`, `MutationObserver`)를 **큐가 완전히 빌 때까지** 전부 비운다. (실행 중 새로 추가된 Microtask도 같은 턴에 연속 실행 → 무한 Microtask는 렌더링 starvation 유발!)
3. 브라우저 환경에서 프레임 주기(~16.6ms)에 도달했다면 `requestAnimationFrame` → Style → Layout → Paint를 수행한다.
4. **Macrotask Queue**(`setTimeout`, `setInterval`, I/O, UI 이벤트)에서 **딱 1개**의 태스크만 꺼내 Call Stack에 올리고 1번으로 돌아간다.

## 4. 비교 및 트레이드오프 (vs 연관 개념)
| 구분 | Microtask Queue | Macrotask Queue | requestAnimationFrame |
| :--- | :--- | :--- | :--- |
| 대표 API | `Promise.then`, `queueMicrotask` | `setTimeout`, `MessageChannel`, DOM 이벤트 | `requestAnimationFrame` |
| 1틱 처리량 | 큐가 **빌 때까지 전부** | **1개**만 실행 후 다시 Microtask 체크 | 다음 페인트 직전 등록분 |
| 위험 요소 | 재귀 호출 시 UI 렌더링 영구 블로킹 | 4ms 중첩 타이머 클램핑, 지연 오차 | 백그라운드 탭에서 중단/스로틀링 |

## 5. 실전 코드 & 실행 추적 예시
(코드 스니펫 + 출력 순서 1→2→3→4 라인별 이유 설명)

## 6. 흔한 오개념 Top 3 (Misconceptions — 퀴즈 오답 선지 & 튜터링 원천!)
1. **오개념**: "`setTimeout(fn, 0)`은 즉시 실행된다."
   - **실제**: 최소 지연 시간(0ms, 중첩 5회 이상 시 브라우저 4ms 클램핑) 이후 Macrotask Queue에 들어갈 뿐, 현재 동기 코드와 모든 Microtask가 끝난 뒤에야 실행된다.
2. **오개념**: "Microtask도 Macrotask처럼 1개씩 번갈아 실행된다."
   - **실제**: Microtask는 큐가 완전히 빌 때까지 연속 드레인된다.
3. **오개념**: "Node.js의 `process.nextTick`과 `Promise.then`은 동일 우선순위다."
   - **실제**: Node.js에서 `nextTickQueue`는 일반 Microtask(`Promise`)보다 먼저 비워진다.

## 7. 엣지 케이스 & 심화 디테일
- 브라우저별/Node.js(libuv 6개 Phase: timers → pending → idle → poll → check(`setImmediate`) → close) 차이점.
- `async/await`에서 `await` 이후 코드는 `Promise.resolve(...).then(...)`의 Microtask로 스케줄링됨.

## 8. 핵심 인출 체크포인트 (Self-Check Rubric)
- [ ] Call Stack, Microtask, Render, Macrotask의 정확한 순서를 설명할 수 있는가?
- [ ] Microtask가 무한 생성될 때 화면이 멈추는 이유를 설명할 수 있는가?
- [ ] `setTimeout(0)` vs `Promise.resolve().then()` vs `rAF`의 출력 순서를 예측할 수 있는가?

## 9. 원문 근거 인용 (Grounding Anchors)
- `33-js-concepts/docs/concepts/event-loop.mdx#L42-L95`
- `front-end-interview-handbook/questions/javascript-questions.md#L120-L155`
```

> **핵심 포인트**: 섹션 6(**흔한 오개념 Top 3**)과 섹션 8(**핵심 인출 체크포인트**)을 정리 단계에서부터 구조화해 두면, 이후 **5지선다 매력적 오답(Distractor) 생성**, **주관식 루브릭 채점**, **오답 원인 진단**의 품질이 압도적으로 높아진다!

---

## 4. 수집·정리 파이프라인 6단계 아키텍처 (Idempotent & Resumable)

10개 레포는 양이 방대하므로 **중간에 멈춰도 이어서 돌릴 수 있는 체크포인트 기반 파이프라인**으로 설계한다.

```text
[Step 1: Acquire]
  ├─ Tier A: git clone --depth 1 --filter=blob:none --sparse (freeCodeCamp 등 거대 레포는 10초 내 필요 폴더만!)
  ├─ Tier B: git clone + papers-we-love PDF 다운로드/텍스트 추출 (pdftotext / pdf.js / PyMuPDF fallback)
  └─ Tier C: Markdown 링크 파서 → URL Queue 적재 (SQLite `crawl_queue`, 상태: pending/fetching/done/failed/dropped)
        │
        ▼
[Step 2: Gatekeeper Filter]
  └─ 01 문서의 3-Stage Filter 통과 → 통과 문서만 `raw_documents` 저장 (content_hash로 변경 감지!)
        │
        ▼
[Step 3: Structural Chunking]
  ├─ H2/H3 헤더 기준 의미 단위 분할 (문서 문맥 유지를 위해 상위 헤딩 breadcrumb 주입)
  ├─ 중국어(`huihut/interview`) / 영어 원문을 한국어로 정제하되, `glossary.yaml` 기준 전문용어 원어 병기
  │   (예: "가상 메모리(Virtual Memory)", "교착 상태(Deadlock)", "격리 수준(Isolation Level)")
  └─ freeCodeCamp 같은 다단계 실습 블록은 블록 단위로 묶어 "개념 스펙 + 핵심 코드 패턴" 추출
        │
        ▼
[Step 4: LLM Atomic Extraction & Canonical Merge]
  ├─ 각 청크 → 1~N개의 Atomic Knowledge Card 초안 추출 (JSON Schema 강제)
  ├─ 기존 `knowledge_atoms`와 유사도 검사 → 중복이면 무손실 Union Merge, 신규면 생성
  └─ Coverage Audit: 원문의 모든 H2/H3 하위 주제가 최소 1개 이상의 Atom에 매핑되었는지 누락률 체크!
        │
        ▼
[Step 5: Grounding & Hallucination Check]
  ├─ 각 Atom의 핵심 주장/코드/수치가 `raw_documents` 원문과 모순되지 않는지 교차 검증
  ├─ 코드 예시는 가능 시 AST/구문 파싱 검증 (JS/TS/SQL/Python syntax check)
  └─ `verified_grounding: true` 마킹 후 `kb/atoms/` 저장
        │
        ▼
[Step 6: Domain Encyclopedia Compilation & Graph Indexing]
  ├─ 도메인별 Atom들을 선수 지식 순서(Topological Sort)로 정렬해 `kb/domains/{domain}/` 백과사전 마크다운 자동 컴파일
  ├─ 각 Atom 간 `prerequisite_of` / `related_to` / `contrasts_with` 그래프 구축 (순환 의존성 자동 탐지·제거)
  └─ SQLite FTS5 전문 검색 인덱스 및 학습 큐 동기화
```

---

## 5. 누락 방지 (Zero-Omission Coverage Audit) 메커니즘

사용자가 강조한 **"최대한 내용이 빠지는게 없어야 함"**을 말로만 보장하지 않고 정량적 감사 파이프라인으로 강제한다.

1. **Heading Coverage Matrix**:
   - Tier A/B 원문 마크다운의 모든 `##`, `###` 헤딩을 파싱해 `source_outline` 테이블에 등록한다.
   - 추출 완료 후 각 헤딩이 `mapped_atom_ids`에 연결되었거나 명시적 `dropped_reason`(예: 채용 공고, 도구 목록)을 갖고 있어야 완료(`100% accounted`) 처리한다.
   - 미매핑 헤딩이 남으면 리포트에 리스트업되고 자동으로 재추출 큐에 들어간다.
2. **소스별 커버리지 대시보드**:
   - 예: `huihut/interview` — 총 248개 섹션 중 212개 Atom화(85.5%), 36개 Noise 제외(채용/추천서/링크모음), **미처리 0개(누락 0%)**.
   - 예: `leonardomso/33-js-concepts` — 62개 MDX 문서 → 62/62 매핑 완료(100%), 총 118개 세분화 Atom 생성.
3. **논문 원문 손실 방지 (`papers-we-love`)**:
   - PDF 텍스트 추출 시 2단 레이아웃 깨짐을 방지하기 위해 컬럼 순서 보존 파서 사용 + 수식/다이어그램이 중요한 논문은 Abstract·Section 1(Motivation)·Core Algorithm·Evaluation·Limitations 섹션을 별도 슬롯으로 추출한다.
