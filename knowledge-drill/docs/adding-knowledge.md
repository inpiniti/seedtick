# 지식 추가·수정 가이드

> 이 문서는 `knowledge-drill`에 새로운 지식을 넣거나 기존 카드를 고치는 방법을 정리한다.

## 0. 지식은 어디에 있나

| 위치 | 내용 | 누가 관리하나 |
| :--- | :--- | :--- |
| `server/src/seed/atoms-*.ts` | 직접 작성한 **큐레이션 카드 94개** | 사람이 편집 (SSOT) |
| `kb/atoms.jsonl.gz` | 10개 저장소에서 추출한 **수집 카드 1,681개** | `bun run export`가 생성 |
| `data/drill.sqlite` | 런타임 DB (위 둘을 시드한 결과) | `bun run seed` / 서버 부팅 시 자동 |
| `kb/domains/*.md` | 사람이 읽는 도메인 백과사전 | `bun run export`가 **DB에서 생성** |

- `kb/domains/*.md`를 직접 고치면 다음 `bun run export` 때 덮어써진다. **지식의 원본은 seed 파일과 JSONL이다.**
- 서버는 부팅할 때 `seedAll()`을 실행한다. seed 파일을 고치고 서버를 재시작하면 바로 반영된다.
- 시드 파일 내용이 지난 부팅과 같으면 재시드를 건너뛴다(배포 환경 콜드 스타트 단축). 강제로 다시 반영하려면 `bun run seed`를 실행한다.

---

## 1. 큐레이션 카드 1개 추가 (가장 품질이 높은 방법)

도메인에 맞는 `server/src/seed/atoms-*.ts` 파일을 열고 배열에 객체를 추가한다.

```ts
// server/src/seed/atoms-js.ts 예시
{
  id: 'js.structured-clone-deep-copy',
  title: 'structuredClone과 깊은 복사',
  englishTerm: 'structuredClone, Deep Copy',
  domain: '05-javascript-typescript',
  subdomain: 'engine-v8-memory-gc',
  difficulty: 2,
  frequency: 3,
  elevatorPitch:
    'structuredClone은 순환 참조를 포함한 객체 그래프를 브라우저/Node 내장 API로 깊은 복사하는 방법이다.',
  whyNeeded:
    'JSON.parse(JSON.stringify())는 Date, Map, Set, undefined, 순환 참조를 잃는다. structuredClone은 이런 손실 없이 복사한다.',
  mechanismMd: `1. Structured Clone Algorithm이 객체 그래프를 순회하며 새 메모리에 복제한다.
2. 순환 참조는 visited map으로 추적해 무한 루프를 막는다.
3. 함수, DOM 노드, WeakMap 같은 transferable하지 않은 값은 DataCloneError를 던진다.`,
  comparisonMd: `| 방법 | 순환 참조 | Date/Map/Set | 함수 | 비고 |
| :--- | :---: | :---: | :---: | :--- |
| JSON 복사 | ❌ | ❌ | ❌ | 가장 빠르지만 손실 큼 |
| structuredClone | ✅ | ✅ | ❌ | 내장 API, transfer 지원 |`,
  codeExampleMd: `\`\`\`js
const original = { when: new Date(), tags: new Set(['a']) };
original.self = original;
const copy = structuredClone(original);
console.log(copy !== original, copy.self === copy); // true true
\`\`\``,
  misconceptions: [
    {
      wrong: 'structuredClone은 모든 값을 복사한다.',
      actual: '함수, DOM 노드, WeakMap/WeakSet, 프로토타입은 복사하지 못한다.',
      whyConfusing: '깊은 복사라고 해서 무엇이든 될 것처럼 들리기 때문.',
    },
  ],
  edgeCasesMd: `- \`transfer\` 옵션으로 ArrayBuffer 소유권을 옮기면 원본은 detach된다.
- Node.js 17+, 최신 브라우저에서 사용 가능하다.`,
  rubric: [
    'Structured Clone Algorithm이 순환 참조를 어떻게 처리하는지 설명했는가',
    'JSON 복사와의 차이를 Date/Map/Set/함수 기준으로 비교했는가',
  ],
  tags: ['deep-copy', 'structured-clone', 'memory'],
  sources: [
    { repo: 'MDN', path: 'Web/API/structuredClone' },
  ],
  prerequisites: ['js.memory-heap-stack'],
  related: ['js.shallow-copy-spread'],
  questions: [
    {
      stage: 1,
      type: 'mcq5',
      stem: '다음 중 structuredClone으로 복사할 수 없는 값은?',
      choices: [
        { key: 'A', text: 'Date 객체' },
        { key: 'B', text: 'Map 객체' },
        { key: 'C', text: '함수', distractorReason: '함수는 Structured Clone Algorithm 대상이 아니다.' },
        { key: 'D', text: '순환 참조가 있는 객체' },
        { key: 'E', text: 'Set 객체' },
      ],
      correctAnswer: 'C',
      hint: '실행 가능한 코드는 복제할 수 없다.',
      explanationMd: '함수, DOM 노드, WeakMap/WeakSet, 프로토타입은 DataCloneError를 던진다.',
    },
  ],
},
```

추가 후:

```bash
bun run seed          # DB에 반영 (기존 카드는 병합/갱신)
bun run export        # kb/domains/*.md 와 kb/atoms.jsonl.gz 재생성
```

서버가 떠 있으면 재시작하거나, 시드만 다시 돌려도 SQLite를 직접 읽으므로 대부분 바로 보인다. UI는 새로고침하면 된다.

### 기존 카드 수정

- 같은 `id`(또는 같은 `domain` + 같은 제목)로 seed 파일을 고치고 `bun run seed`를 실행한다.
- 큐레이션 카드는 `quality: 'curated'`라서 수집 카드보다 우선한다. 같은 개념이 수집 카드로 이미 있어도 큐레이션 내용이 덮어쓴다.
- 제목을 바꾸면 `canonical_key`가 달라져 **새 카드로 취급될 수 있다.** 기존 카드를 고칠 때는 제목을 유지하는 편이 안전하다.

---

## 2. 새 GitHub 저장소를 통째로 추가

`pipeline/src/registry.ts`의 `SOURCE_REGISTRY`에 항목을 추가한다.

```ts
{
  id: 'owner/repo',
  repo: 'owner/repo',
  name: 'owner/repo — 한 줄 설명',
  tier: 'A',
  repoUrl: 'https://github.com/owner/repo',
  defaultBranch: 'main',
  sparsePaths: ['docs', 'README.md'],       // 필요한 경로만 체크아웃
  domain: '05-javascript-typescript',       // 기본 도메인
  enabled: true,
  language: 'en',
  note: '어떤 지식이 들어 있는지',
  maxDocs: 200,
  extractMode: 'sections',                  // sections | document | fcc
  include: [/^docs\/.*\.md$/i],
  exclude: [/CHANGELOG/i, /CONTRIBUTING/i],
  priorityPrefixes: ['docs/'],
  headingDrop: /^(references?|contributors?|license)$/i,
  titleNoise: /^(references?|contributors?|license)$/i,
  requireTechnical: true,
},
```

그다음:

```bash
export GITHUB_TOKEN=$(gh auth token)   # PowerShell: $env:GITHUB_TOKEN = (gh auth token)
bun run ingest --source=owner/repo
bun run audit
bun run export
bun run seed
```

- `include`/`exclude`로 문서를 거르고, `headingDrop`/`titleNoise`로 섹션을 거른다.
- `extractMode: 'sections'`는 마크다운 헤딩 단위로 원자 카드를 만든다. `'document'`는 문서 전체를 1카드로, `'fcc'`는 freeCodeCamp 커리큘럼 전용 규칙이다.
- 링크 목록·툴 디렉터리처럼 지식이 아닌 문서는 Gatekeeper가 `dropped_items`로 보낸다. 결과는 `bun run audit` 또는 `/api/sources/audit`에서 확인한다.

---

## 3. JSONL로 여러 카드 한 번에 넣기

`kb/atoms.jsonl.gz`와 같은 형식(한 줄 = 카드 1개)이면 `seedFromFile`로 바로 넣을 수 있다. 최소 필드는 `title`, `elevatorPitch`이고, 나머지는 기본값이 있다.

```json
{"id":"js.my-card","title":"내 카드","englishTerm":"My Card","domain":"05-javascript-typescript","subdomain":"general","difficulty":2,"elevatorPitch":"한 줄 정의","whyNeeded":"왜 필요한가","mechanismMd":"메커니즘","rubric":["기준1"],"tags":["tag"],"sources":[{"repo":"me","path":"note"}]}
```

```bash
# my-atoms.jsonl 파일을 현재 DB에 바로 반영 (서버가 떠 있어도 됨)
bun run import:file ./my-atoms.jsonl
```

`scripts/import-file.ts`가 UTF-8 BOM을 자동으로 제거하고, 이미 있는 카드는 병합한다. 결과는 `카드 N개 (생성 … · 병합 …)`로 출력된다.

영구 보존하려면 `kb/atoms.jsonl.gz`에 합쳐야 한다. PowerShell 예시:

```powershell
# 1) 압축 해제
$in  = [System.IO.File]::OpenRead("kb/atoms.jsonl.gz")
$gz  = New-Object System.IO.Compression.GZipStream($in, [System.IO.Compression.CompressionMode]::Decompress)
$out = [System.IO.File]::Create("kb/atoms.jsonl")
$gz.CopyTo($out); $out.Close(); $gz.Close(); $in.Close()

# 2) 카드 추가 (UTF-8, BOM 없이)
Add-Content -Path "kb/atoms.jsonl" -Value '{"title":"...","elevatorPitch":"..."}' -Encoding utf8

# 3) 다시 압축
$src  = [System.IO.File]::OpenRead("kb/atoms.jsonl")
$dst  = [System.IO.File]::Create("kb/atoms.jsonl.gz")
$gzip = New-Object System.IO.Compression.GZipStream($dst, [System.IO.Compression.CompressionMode]::Compress)
$src.CopyTo($gzip); $gzip.Close(); $dst.Close(); $src.Close()
Remove-Item "kb/atoms.jsonl"
```

그다음 `bun run seed`와 `bun run export`.

> `seedFromFile`은 `title` + `elevatorPitch`가 없는 줄을 조용히 건너뛴다. JSON이 깨져도 마찬가지다. 대량 추가 후에는 `/api/health`의 `atoms` 수가 기대만큼 늘었는지 확인한다.

---

## 4. 새 도메인 추가

`server/src/domain/taxonomy.ts`의 `DOMAINS`에 항목을 추가한다.

```ts
{
  id: '12-mobile-native',
  prefix: 'mobile',
  name: '모바일 네이티브',
  shortName: 'Mobile',
  subdomains: ['ios', 'android', 'react-native'],
},
```

그다음 카드의 `domain`에 새 id를 쓰고 `bun run seed` → `bun run export`. `kb/domains/12-mobile-native.md`가 새로 생긴다.

---

## 5. 삭제

`upsertAtom`은 추가·갱신만 하고 삭제는 하지 않는다. seed 파일에서 빼도 DB에는 남는다. 직접 지울 때:

```powershell
bun -e "import { getDb } from './server/src/db/index.ts'; getDb().query('DELETE FROM knowledge_atoms WHERE id = ?').run('js.my-card'); console.log('삭제 완료')"
```

bash에서는 바깥을 작은따옴표로 바꾸면 된다.

`review_states`, `questions`, `atom_relations`, `user_misconceptions`, `tutor_sessions` 등은 `ON DELETE CASCADE`로 함께 정리된다.

---

## 6. 확인 체크리스트

```bash
bun run seed
bun run export
bun run typecheck
bun test
```

- `/api/health` → `stats.atoms` 증가 확인
- `/api/kb/search?q=키워드` → 새 카드 검색
- UI 지식 백과 → 카드 상세·문제 확인
- `bun run smoke`는 **임시 DB**를 쓰므로 새 카드가 아닌 기본 시드만 검증한다. 새 카드 자체는 위 API로 확인하는 편이 정확하다.
