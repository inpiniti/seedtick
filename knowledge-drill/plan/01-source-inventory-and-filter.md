# 01. 10대 소스 레포지토리 정밀 인벤토리 & 지식 게이트키퍼 설계

본 문서는 사용자가 지정한 10개 GitHub 레포지토리의 **실제 디렉터리 구조·규모·콘텐츠 성격**을 조사한 결과를 바탕으로, 각 소스를 어떻게 빠짐없이 수집하되 **"단순 라이브러리·도구·채용 정보" 같은 비지식(Noise)을 제거할지** 정의한다.

---

## 1. 10개 소스 레포지토리 실측 인벤토리

> 모든 레포지토리의 실제 구조와 크기를 GitHub API로 확인해 3개 수집 Tier로 분류했다.

### Tier A — 직독형 자체 완결 지식 레포 (Git Sparse-Checkout / 로컬 파싱)

웹 스크래핑 없이 Git으로 직접 받아 100% 손실 없이 파싱할 수 있는 최고 밀도 소스군이다.

| # | 레포지토리 | 기본 브랜치 / 크기 | 실제 구조 (실측) | 추출할 핵심 지식 (KEEP) | 제외할 노이즈 (DROP) |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `huihut/interview` | `master` / ~5.4MB | `README.md`(152KB, 3,468줄) + `Algorithm/`, `DataStructure/`, `DesignPattern/`, `STL/`, `Problems/`, `docs/` | C/C++ 언어 내부(메모리 레이아웃, vtable, RAII, 스마트 포인터), Effective C++, STL 내부 구현, 자료구조/알고리즘, OS(프로세스/스레드/가상메모리/교착상태), 네트워크(TCP/IP, HTTP, epoll), 네트워크 프로그래밍, DB(인덱스/트랜잭션/MVCC), 디자인 패턴, 링커/로더/동적라이브러리 | `书籍`(단순 도서 추천 리스트), `复习刷题网站`(코테 사이트 링크), `面试题目经验`(면접 후기), `招聘时间岗位`(중국 채용 일정), `内推`(추천채용), `贡献者` |
| 2 | `leonardomso/33-js-concepts` | `master` / ~3.0MB | `docs/concepts/`(**33개 MDX**) + `docs/beyond/concepts/`(**29개 MDX**) = **총 62개 심층 문서** + `README.md`(67개 링크) | JS 엔진(V8), Call Stack, Event Loop, Closure, Prototype, `this`, Promise/Async-Await, Generators, Proxy/Reflect, TDZ, Hoisting, GC/메모리 관리, TypedArray/ArrayBuffer, Event Delegation/Bubbling, Observer APIs, Storage/Cookies, Clean Code, Big-O | `TRANSLATIONS.md`, 단순 외부 블로그 중복 링크(본문 MDX에 이미 포함된 경우 원문 보강용으로만 참조) |
| 3 | `yangshun/front-end-interview-handbook` | `main` / ~331MB (히스토리 포함 → `--depth 1` + sparse 필수) | `website/contents/`(14개 핵심 가이드: FE 시스템 디자인, UI 컴포넌트 설계, HTML/CSS/JS, 알고리즘 등) + `questions/`(`html-questions.md`, `css-questions.md`, `javascript-questions.md`) | 프론트엔드 시스템 디자인(RADIO 프레임워크, 뉴스피드/자동완성/채팅/이미지캐러셀 설계), UI 컴포넌트 아키텍처, HTML 시맨틱/접근성, CSS 레이아웃/BFC/렌더링, JS 핵심 원리/유틸 직접 구현, 웹 성능 최적화 | `resume.md`(이력서 팁), `behavioral.md`(인성 면접 일반론 — 선택 옵션), `companies/`(기업별 채용 절차 안내) |
| 4 | `Chalarangelo/30-seconds-of-code` | `master` / ~742MB (히스토리 큼 → `--depth 1` + sparse `content/snippets/`) | `content/snippets/` 하위 9개 디렉터리: `articles`, `js`, `css`, `html`, `react`, `python`, `git`, `demo`, `update-logs` | 핵심 알고리즘/자료구조 패턴, JS/CSS/HTML/React/Python 내부 동작 원리 아티클, Git 내부 구조·워크플로우 원리 | `update-logs`, `demo`, 단순 1줄짜리 트리비얼 헬퍼 스니펫(예: `isEven`, `capitalize` 등 원리 설명 없이 코드만 있는 항목 → 패턴 단위로 묶거나 제외) |
| 5 | `freeCodeCamp/freeCodeCamp` | `main` / ~587MB (거대 모노레포 → **반드시 sparse-checkout으로 `curriculum/challenges/english/blocks/`만** 추출) | `curriculum/challenges/english/blocks/` (**1,000+개 블록**), 각 챌린지 MD에 개념 설명 + 검증 테스트 포함 | HTML/CSS/접근성/레이아웃, JS/함수형/OOP, 자료구조·알고리즘, 관계형 DB/SQL/PostgreSQL, 백엔드 API/HTTP/인증, 정보보안(Helmet/암호화/취약점), Python/과학계산 기초, QA/테스팅 원리 | `client/`, `api/`, `e2e/`(플랫폼 자체 코드), 단순 타이핑 따라하기 단계(동일 개념을 50단계로 쪼갠 워크샵은 **블록 단위 개념 요약**으로 병합!) |
| 6 | `florinpop17/app-ideas` | `master` / ~0.6MB | `Projects/1-Beginner`(37개), `2-Intermediate`(33개), `3-Advanced`(21개) = **총 91개 앱 스펙** | **앱 아이디어 자체를 암기하지 않고**, 그 안에 숨어 있는 **실전 시스템 설계 요구사항·브라우저 API·상태 머신·엣지 케이스·알고리즘 패턴**만 추출 (예: `Bin2Dec`→진법 변환/비트 연산, `Bit-Masks-App`→비트마스크 권한 설계, `Chat-App`→WebSocket/실시간 동기화, `Elevator-App`→스케줄링 상태 머신, `Battleship-Game-Engine`→게임 루프/충돌·탐색 알고리즘, `Markdown-Previewer`→파서/XSS 방어) | 단순 UI 클론 요구사항("버튼 3개 배치", "다크모드 보너스") 및 중복 CRUD 보일러플레이트 |

---

### Tier B — 하이브리드 / 학술 논문 / 시스템 실무 지식 레포 (로컬 MD + 선별 원문 추출)

로컬 마크다운과 외부 PDF/매뉴얼이 혼재해 있으며, **지식 밀도는 최상급이지만 선별이 필수**인 소스군이다.

| # | 레포지토리 | 기본 브랜치 / 크기 | 실제 구조 (실측) | 추출할 핵심 지식 (KEEP) | 제외할 노이즈 (DROP) |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 7 | `papers-we-love/papers-we-love` | `main` / ~231MB | **76개 CS 주제 디렉터리** (`distributed_systems`, `datastores`, `caching`, `concurrency`, `operating_systems`, `networks`, `garbage_collection`, `memory_management`, `cryptography`, `security`, `data_structures`, `languages-theory`, `virtual_machines`, `faults_and_verification` 등) | 각 디렉터리 README + 핵심 고전/현대 CS 논문(Dynamo, Raft, Paxos, MapReduce, Bigtable, Lamport Logical Clocks, Chubby, LSM-Tree, CAP, LMAX Disruptor, B-Tree, Actors, Raft, HTTP/2 등)의 **문제 정의 → 핵심 아이디어 → 아키텍처/알고리즘 → 트레이드오프 → 실무 영향** | `sports_analytics`, `gamification`, `affective_computing`, `computational_creativity` 등 코어 CS 밖 지엽 분야는 **Priority 2(선택)**로 분리; 깨진 외부 PDF 링크는 arXiv/ACM 대체 탐색 후 실패 시 메타데이터만 기록 |
| 8 | `trimstray/the-book-of-secret-knowledge` | `master` / ~1.7MB | `README.md` 단일 파일 (**4,443줄, 1,024개 URL**, 15개 챕터) | ① 파일 내 직접 작성된 `Shell One-liners`, `Shell Tricks`, `Shell functions`(리눅스/네트워크/TLS/프로세스 실전 원리) ② `Manuals/Howtos/Tutorials`, `Other Cheat Sheets` ③ `Systems/Services`, `Networks`, `Containers/Orchestration`, `Hacking/Penetration Testing` 중 **개념서·내부 동작 가이드·RFC/보안 원리 문서** | `CLI Tools`, `GUI Tools`, `Web Tools`(단순 도구 카탈로그), `Your daily knowledge and news`(뉴스 피드 목록), `Blogs/Podcasts/Videos`(단순 채널 디렉터리) |

---

### Tier C — 재귀 링크 큐레이션 레포 (깊이 제한 그래프 크롤링 + 강력한 게이트키퍼)

본문은 링크 인덱스이고 **실제 지식은 1~2홉(hop) 바깥 레포·문서**에 들어 있는 소스군이다. 무작정 크롤링하면 수십만 개의 npm/PyPI 라이브러리 문서로 폭발하므로 **엄격한 깊이·도메인 예산과 게이트키퍼**가 핵심이다.

| # | 레포지토리 | 기본 브랜치 / 크기 | 실제 구조 (실측) | 수집 깊이 & 화이트리스트 (KEEP) | 제외 규칙 (DROP) |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 9 | `DopplerHQ/awesome-interview-questions` | `master` / ~0.5MB | `README.md`(666줄, **357개 링크**, 14개 대분류: Languages/Frameworks, DB, Caching, OS, DevOps, Algorithms, Blockchain, Design Patterns, Data Structures, Networks, Security, Data Science 등) | **Depth 1~2 크롤링**: 링크된 GitHub 인터뷰 Q&A 레포(Markdown) 및 기술 블로그 Q&A 본문 파싱. 현대 코어 영역 우선(OS, Network, DB, Caching, Security, Algorithms, DS, Design Patterns, JS/TS, Python, Go, Rust, Java, C/C++, React, Docker/K8s, SQL/NoSQL, System Design) | 구시대/저활용 프레임워크(`AngularJS 1.x`, `BackboneJS`, `EmberJS`, `KnockoutJS`, `jQuery`, `CoffeeScript`, `Flash`, `Less` 등 — 단, 옵션으로 토글 가능), 유료 강의 랜딩페이지, 404/파킹 도메인 |
| 10 | `sindresorhus/awesome` | `main` / ~1.6MB | `readme.md`(867줄, **690개 하위 Awesome 리스트**, 26개 카테고리) | **엄격한 화이트리스트 카테고리만 Depth 1 진입**: `Computer Science`, `Theory`, `Databases`, `Networking`, `Security`, `Testing`, `Back-End Development`, `Front-End Development`, `Programming Languages`, `Decentralized Systems`, `Learn`, `Books`(무료 오픈 교재). 진입한 하위 Awesome 리스트에서도 **개념 가이드·아키텍처 문서·포스트모템·스펙·치트시트·원리 강좌**만 Depth 2 수집 | **카테고리 단위 전면 제외**: `Gaming`, `Entertainment`, `Media`, `Business`, `Work`, `Health and Social Science`, `Events`, `Miscellaneous`, `Editors`(에디터 플러그인), `CMS`. **항목 단위 전면 제외**: 단순 라이브러리/패키지/SDK/UI 컴포넌트 키트/스타터 템플릿/SaaS 제품 링크 |

---

## 2. "쓸모없는 지식" 제거: 3-Stage Knowledge Gatekeeper

사용자의 핵심 요구사항인 **"단순 라이브러리 같은 쓸모없는 지식은 빼고, 어떤 형태로든 '지식'이라고 불릴 만한 것만 정리"**를 구현하기 위해 3단계 필터 파이프라인을 둔다.

```text
[수집된 후보 URL / 문서]
        │
        ▼
┌──────────────────────────────────────────────────────────┐
│ Stage 1: Deterministic Rule Filter (비용 0원, <1ms)       │
│  - 도메인/패턴 블랙리스트 (npm/pypi/crates/dockerhub 등)  │
│  - 레포 유형 판별 (Awesome 목록에서 package.json/setup.py │
│    라이브러리 코드 위주 레포 vs 문서/가이드/논문 레포)     │
│  - 구시대/비개발 카테고리 차단 + Dead Link(404/410) 제거  │
│  - 상업 광고/유료 강의 랜딩/채용/뉴스 피드 패턴 제거       │
└───────────────────────────┬──────────────────────────────┘
                            │ 통과
                            ▼
┌──────────────────────────────────────────────────────────┐
│ Stage 2: Structural & Density Heuristics (비용 0원)      │
│  - 최소 본문 밀도 검사 (순수 링크 목록/배지 제거 후       │
│    설명 텍스트 >= 400자 또는 코드+해설 쌍 존재)           │
│  - "설치법/API 파라미터 나열" 비중 > 70%면 도구 매뉴얼로  │
│    분류해 제외 (단, 핵심 설계 원리 섹션만 별도 추출)      │
│  - URL 정규화 & SimHash 기반 유사 문서 1차 중복 제거      │
└───────────────────────────┬──────────────────────────────┘
                            │ 통과
                            ▼
┌──────────────────────────────────────────────────────────┐
│ Stage 3: LLM Knowledge Classifier (저비용 고속 모델)      │
│  - 5점 만점 Knowledge Durability Score 판정              │
│  - 반감기(Half-life) 기준: "5년 뒤에도 통하는 원리인가?"   │
└──────────────────────────────────────────────────────────┘
```

### Stage 3 판정 루브릭 (Keep vs Drop 경계선)

| 점수 | 판정 | 예시 (KEEP / DROP) |
| :-: | :--- | :--- |
| **5점** | **영구 원리 (KEEP — Core)** | TCP 3-way handshake, MVCC & Isolation Level, Event Loop & Microtask, CAP/PACELC, Virtual Memory & Page Fault, B+Tree vs LSM-Tree, Raft 합의, CORS/CSRF/XSS 메커니즘 |
| **4점** | **실무 아키텍처·패턴 (KEEP — Applied)** | Cache-Aside vs Write-Through, Circuit Breaker, Debounce/Throttle, Virtual DOM Reconciliation, React Fiber 스케줄링 원리, Docker Namespace/cgroups 내부 원리, Zero-Downtime 마이그레이션 |
| **3점** | **언어·플랫폼 고유 메커니즘 (KEEP — Spec)** | JS Prototype Chain & Property Descriptor, C++ vtable & Move Semantics, Python GIL & Descriptor, CSS Stacking Context & BFC, Git Object Graph(Blob/Tree/Commit) |
| **2점** | **특정 프레임워크 API 사용법 (CONDITIONAL)** | "Express 미들웨어 체인 원리"는 4점으로 승격 KEEP, 단순 "Express v4 `app.use()` 파라미터 표"는 DROP |
| **0~1점** | **단순 라이브러리·도구·목록 (DROP)** | "아이콘 라이브러리 50선", "VS Code 테마 추천", "날짜 포맷팅 유틸 패키지", "채용 공고 모음", "개인 포트폴리오 템플릿" |

> **안전장치(Audit Log)**: Stage 1~3에서 DROP된 모든 항목은 `data/raw/dropped_manifest.jsonl`에 **URL + 탈락 단계 + 탈락 사유**를 기록한다. 사용자가 원할 때 언제든 "왜 빠졌지?"를 확인하고 특정 주제를 화이트리스트로 복구할 수 있다.

---

## 3. 크롤링 폭주 방지 (Crawl Budget) & 중복 병합 정책

`sindresorhus/awesome`와 `DopplerHQ/awesome-interview-questions`를 재귀적으로 따라가면 링크가 기하급수적으로 늘어나므로 명확한 한계를 둔다.

### 3.1 재귀 깊이 및 예산 제어
- **Max Depth**:
  - Tier A: `depth = 0` (레포 내부 파일만 완독, 외부 참조 링크는 본문이 빈약할 때만 `depth = 1` 보충)
  - Tier B: `depth = 1` (`papers-we-love`의 PDF 링크, `the-book-of-secret-knowledge`의 매뉴얼/치트시트 링크)
  - Tier C: `depth = 2` (Root Awesome → Sub Awesome 리스트 → 실제 지식 문서/MD 레포. Depth 3 이상은 자동 차단)
- **Rate Limit & Polite Crawling**:
  - GitHub API: `GITHUB_TOKEN`(선택) 지원, 없을 시 `git clone --depth 1` 우선 사용해 API Rate Limit(60 req/hr) 회피!
  - 일반 웹 도메인: 도메인당 동시 요청 1개, 최소 1.0초 딜레이, `robots.txt` 준수, HTML→Markdown 변환 시 Readability/Trafilatura류 본문 추출기 사용.
  - 타임아웃/실패: Exponential Backoff 최대 3회 재시도, 실패 목록은 `failed_urls` 테이블에 기록 후 재실행 시 이어받기.

### 3.2 중복 개념 병합 (Canonical Deduplication)
10개 레포를 다 읽으면 같은 개념이 여러 군데에서 중복 등장한다. (예: `Event Loop`는 `33-js-concepts`, `front-end-interview-handbook`, `30-seconds-of-code`, `freeCodeCamp`, `awesome-interview-questions` 5곳 모두에 나온다!)

- **병합 전략**: 중복을 버리는 것이 아니라 **합쳐서 더 풍부한 단일 Canonical Atom으로 승격**한다!
  1. 각 소스에서 추출한 개념 초안에 표준화된 `canonical_slug` 부여 (예: `js/event-loop-and-task-queues`).
  2. 기존 Atom과 임베딩/키워드 유사도 ≥ 0.85면 LLM **Merge Resolver** 호출:
     - 동일 개념 확인 시 → 누락된 세부 메커니즘·엣지 케이스·코드 예시·흔한 오개념만 **무손실 병합(Union Merge)**하고 `sources[]` 배열에 출처를 모두 추가한다.
     - 서로 다른 관점이면 → **별도 Atom 유지 + `related_to` 엣지 연결** (예: `js/event-loop` ↔ `os/io-multiplexing-epoll`).
  3. **빈출도 자동 가중치**: 여러 권위 있는 레포에서 반복 등장한 개념일수록 `frequency_score`(1~5)가 자동 상승 → 학습 스케줄러에서 **우선 학습 대상**으로 앞세운다.
