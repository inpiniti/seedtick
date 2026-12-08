import type { CuratedAtom } from './types.ts';

export const DB_ATOMS: CuratedAtom[] = [
  {
    id: 'db.btree-vs-lsm',
    title: 'B-Tree와 LSM-Tree 인덱스 구조',
    englishTerm: 'B+Tree, LSM-Tree, SSTable, Memtable, Write Amplification, Read Amplification',
    domain: '03-database-storage',
    subdomain: 'b-tree-lsm-index',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'B+Tree는 페이지 단위 균형 트리로 제자리 갱신과 범위 검색에 강하고, LSM-Tree는 쓰기를 메모리 memtable과 정렬된 SSTable로 쌓아 순차 쓰기에 강하지만 compaction 비용을 지불한다.',
    whyNeeded:
      'DB 선택과 인덱스 설계의 근본에는 저장 엔진의 쓰기/읽기 증폭 특성이 있다. 같은 워크로드도 B-Tree와 LSM에서 성능과 지연 분포가 크게 달라진다.',
    mechanismMd: `1. **B+Tree**: 모든 데이터는 리프 페이지에 있고 내부 노드는 키와 자식 포인터만 가진다. 리프는 연결 리스트로 이어져 범위 스캔이 빠르다.
2. B+Tree 갱신은 해당 페이지를 찾아 제자리에서 바꾸고, 필요하면 페이지 분할/병합을 한다. 페이지 하나를 쓰려면 상위 노드 포인터도 갱신될 수 있어 **랜덤 쓰기**가 발생한다.
3. **LSM-Tree**: 쓰기는 WAL과 memtable에 먼저 간다. memtable이 가득 차면 정렬된 SSTable로 flush한다.
4. SSTable은 불변이므로 순차 쓰기만 한다. 대신 같은 키의 여러 버전이 여러 레벨에 존재할 수 있다.
5. 읽기는 memtable → 최신 SSTable → 오래된 SSTable 순으로 찾는다. Bloom filter로 불필요한 파일을 건너뛴다.
6. **Compaction**: 레벨별 SSTable을 병합해 오래된 버전을 제거한다. 쓰기 증폭과 백그라운드 I/O를 유발하지만 읽기 증폭을 줄인다.
7. **트레이드오프**: B-Tree는 읽기 지연이 예측 가능하고 범위 검색이 좋지만 랜덤 쓰기와 페이지 분할이 비싸다. LSM은 쓰기 처리량이 좋지만 compaction과 읽기 증폭, 공간 증폭이 있다.`,
    comparisonMd: `| 구분 | B+Tree | LSM-Tree |
| :--- | :--- | :--- |
| 쓰기 | 제자리 갱신, 랜덤 I/O | 순차 append |
| 읽기 | 트리 높이만큼 | 여러 레벨 탐색 |
| 범위 검색 | 리프 연결로 유리 | SSTable 병합 필요 |
| 공간 | 단편화 가능 | 버전/톰스톤으로 증가 |
| 대표 | MySQL InnoDB, PostgreSQL | RocksDB, Cassandra, ScyllaDB |`,
    codeExampleMd: `\`\`\`sql
-- B+Tree에서 범위 검색은 인덱스 리프를 따라 연속 스캔한다.
EXPLAIN ANALYZE
SELECT * FROM orders
WHERE created_at >= '2026-01-01' AND created_at < '2026-02-01'
ORDER BY created_at;
\`\`\`

LSM 기반 저장소에서는 같은 쿼리가 여러 SSTable을 읽을 수 있어 Bloom filter와 compaction 튜닝이 중요하다.`,
    misconceptions: [
      {
        wrong: 'LSM-Tree는 B-Tree보다 항상 빠르다.',
        actual:
          '쓰기 처리량은 유리하지만 읽기와 범위 스캔, compaction 부하가 불리할 수 있다. 워크로드와 튜닝에 따라 다르다.',
        whyConfusing: '“로그 구조 = 빠르다”는 인상 때문이다.',
      },
      {
        wrong: 'B-Tree는 범위 검색이 불가능하다.',
        actual:
          'B+Tree는 리프 노드가 연결 리스트로 이어져 있어 범위 검색과 정렬 스캔에 오히려 강하다.',
        whyConfusing: '해시 인덱스와 혼동하기 쉽다.',
      },
      {
        wrong: 'Compaction은 공간만 정리하는 백그라운드 작업이다.',
        actual:
          '읽기 증폭을 줄이는 대신 쓰기 증폭과 I/O 경합을 만든다. compaction이 밀리면 읽기 지연과 공간 사용이 증가한다.',
        whyConfusing: '“정리 = 공짜”로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 톰스톤은 삭제 마커로, compaction 전까지 공간을 차지하고 읽기에서 필터링된다.
- B-Tree 페이지 크기와 fill factor는 쓰기 분할과 공간 효율에 영향을 준다.
- LSM의 leveled vs tiered compaction은 쓰기 증폭과 공간 증폭의 트레이드오프다.`,
    rubric: [
      'B+Tree와 LSM의 쓰기 경로 차이를 설명했는가',
      '읽기/쓰기/공간 증폭을 비교했는가',
      'Bloom filter와 compaction의 역할을 설명했는가',
    ],
    tags: ['database', 'index', 'btree', 'lsm', 'storage-engine', 'compaction'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    related: ['db.index-design', 'db.replication-sharding'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'LSM-Tree가 B+Tree에 비해 일반적으로 유리한 워크로드는?',
        choices: [
          { key: '1', text: '대량의 순차 쓰기와 높은 쓰기 처리량', distractorReason: null },
          {
            key: '2',
            text: '단일 행 랜덤 읽기만 많은 워크로드',
            distractorReason: '읽기 증폭 때문에 불리할 수 있어요.',
          },
          {
            key: '3',
            text: '작은 범위의 정렬 스캔',
            distractorReason: 'B+Tree 리프 연결이 더 유리해요.',
          },
          {
            key: '4',
            text: '강한 트랜잭션 격리가 필요한 워크로드',
            distractorReason: '저장 구조와 격리 수준은 별개예요.',
          },
          {
            key: '5',
            text: '페이지 단위 제자리 갱신이 많은 워크로드',
            distractorReason: 'B+Tree가 적합해요.',
          },
        ],
        correctAnswer: '1',
        hint: 'LSM은 append-only SSTable을 쌓아요.',
        explanationMd:
          '정답은 1번입니다. LSM은 memtable과 SSTable에 순차적으로 쓰기 때문에 쓰기 처리량이 높고, 대신 compaction과 읽기 증폭 비용을 지불합니다.',
      },
    ],
  },
  {
    id: 'db.acid-transactions',
    title: 'ACID 트랜잭션',
    englishTerm: 'ACID, Atomicity, Consistency, Isolation, Durability, WAL',
    domain: '03-database-storage',
    subdomain: 'acid-mvcc-isolation',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'ACID는 트랜잭션이 전부 성공하거나 전부 실패하고(원자성), 제약을 지키며(일관성), 동시 실행이 직렬 실행처럼 보이고(격리성), 커밋 결과가 유실되지 않음(지속성)을 보장하는 성질이다.',
    whyNeeded:
      '돈 이체처럼 여러 행을 함께 바꾸는 작업에서 중간 상태가 노출되면 데이터가 깨진다. ACID와 그 구현(WAL, 락, MVCC)을 이해해야 격리 수준과 성능을 조절할 수 있다.',
    mechanismMd: `1. **원자성**: 트랜잭션 로그(WAL/undo log)에 변경 전후를 기록하고, 실패 시 롤백한다. 커밋 전에는 변경이 확정되지 않는다.
2. **일관성**: PK/FK, CHECK, UNIQUE 같은 제약과 애플리케이션 불변식을 트랜잭션 경계 안에서 지킨다. DB가 모든 비즈니스 규칙을 자동 보장하는 것은 아니다.
3. **격리성**: 동시 트랜잭션 간 간섭을 제어한다. 2PL(락), MVCC(스냅샷), SSI(직렬화 가능성 검사) 등이 있다.
4. **지속성**: 커밋 시 WAL을 디스크에 fsync하고, 체크포인트로 데이터 페이지를 반영한다. fsync를 생략하면 OS 캐시에만 남아 장애 시 유실될 수 있다.
5. **WAL 원리**: 변경을 데이터 파일에 바로 쓰지 않고 로그에 먼저 순차 기록한다. 크래시 복구 시 로그를 재생해 일관된 상태로 만든다.
6. **그룹 커밋**: 여러 트랜잭션의 fsync를 묶어 지연을 줄인다.`,
    comparisonMd: `| 성질 | 보장 대상 | 대표 구현 |
| :--- | :--- | :--- |
| Atomicity | 전부 또는 전무 | undo/WAL |
| Consistency | 제약/불변식 | 제약, 트리거 |
| Isolation | 동시성 간섭 | 락, MVCC, SSI |
| Durability | 커밋 유지 | WAL + fsync |`,
    codeExampleMd: `\`\`\`sql
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
UPDATE accounts SET balance = balance + 100 WHERE id = 2;
INSERT INTO transfers(from_id, to_id, amount) VALUES (1, 2, 100);
COMMIT;
-- 중간에 실패하면 ROLLBACK되어 모두 원상복구된다.
\`\`\`

\`synchronous_commit=off\`는 지연을 줄이지만 장애 시 최근 커밋 유실 가능성을 허용한다.`,
    misconceptions: [
      {
        wrong: 'ACID의 Consistency는 애플리케이션 로직과 무관하다.',
        actual:
          'DB 제약은 도와주지만, 비즈니스 불변식(예: 잔액 합계)은 트랜잭션 안에서 애플리케이션이 지켜야 한다.',
        whyConfusing: 'C를 “DB가 알아서”로 오해하기 쉽다.',
      },
      {
        wrong: '커밋하면 항상 디스크에 안전하게 기록된다.',
        actual:
          'fsync 설정과 스토리지 캐시 정책에 따라 유실될 수 있다. `synchronous_commit`, 디스크 write cache를 확인해야 한다.',
        whyConfusing: 'COMMIT 성공 응답을 물리적 기록 완료로 생각하기 쉽다.',
      },
      {
        wrong: '격리 수준이 높을수록 항상 좋다.',
        actual:
          'SERIALIZABLE은 처리량을 줄이고 재시도(직렬화 실패)를 유발할 수 있다. 업무 요구에 맞는 최소 수준을 선택해야 한다.',
        whyConfusing: '“강한 보장 = 좋은 것”으로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 분산 트랜잭션은 2PC 또는 Saga로 구현하며, 네트워크 분할 시 일관성과 가용성 트레이드오프가 생긴다.
- \`READ ONLY\` 트랜잭션은 스냅샷과 최적화에 도움이 된다.
- 대량 배치는 트랜잭션을 너무 크게 잡으면 락과 WAL 증가로 장애를 키운다.`,
    rubric: [
      'ACID 네 성질을 각각의 구현과 연결해 설명했는가',
      'WAL이 원자성과 지속성을 어떻게 돕는지 설명했는가',
      '격리 수준과 처리량의 트레이드오프를 설명했는가',
    ],
    tags: ['database', 'acid', 'transaction', 'wal', 'durability'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    related: ['db.mvcc-isolation', 'db.btree-vs-lsm'],
  },
  {
    id: 'db.mvcc-isolation',
    title: 'MVCC와 트랜잭션 격리 수준',
    englishTerm: 'MVCC, Isolation Levels, Dirty/Non-Repeatable/Phantom Read, Snapshot',
    domain: '03-database-storage',
    subdomain: 'acid-mvcc-isolation',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'MVCC는 데이터의 여러 버전을 유지해 읽기와 쓰기가 서로를 막지 않게 하고, 격리 수준은 어떤 이상 현상(더티/반복 불가능/팬텀 리드)을 허용할지 정하는 규칙이다.',
    whyNeeded:
      '동시성이 높은 서비스에서 락 기반 읽기는 대기와 교착을 만든다. MVCC 스냅샷과 격리 수준을 이해해야 “왜 내 트랜잭션은 최신 값을 못 보는지”, “왜 팬텀이 생기는지”를 정확히 진단할 수 있다.',
    mechanismMd: `1. **MVCC**: 각 행에 생성/삭제 트랜잭션 ID나 커밋 시점을 기록한다. 읽기는 자신의 스냅샷 기준으로 보이는 버전을 고른다.
2. **Read Committed**: 문장마다 새 스냅샷을 본다. 같은 트랜잭션 안에서도 다른 문장이 다른 값을 볼 수 있다(Non-Repeatable Read 허용).
3. **Repeatable Read**: 트랜잭션 시작 시 스냅샷을 고정한다. 같은 행을 다시 읽어도 같은 버전을 본다.
4. **Phantom Read**: 범위 조건에 맞는 새 행이 다른 트랜잭션에서 커밋되어 다시 조회할 때 나타나는 현상이다.
5. **MySQL InnoDB**: RR에서도 일관된 스냅샷 읽기를 제공하고, 갭 락(next-key lock)으로 범위 팬텀을 상당히 막는다. 그러나 잠금 읽기(\`SELECT ... FOR UPDATE\`)는 최신 버전을 본다.
6. **PostgreSQL**: RR(=Snapshot Isolation)에서 쓰기 충돌 시 직렬화 오류가 날 수 있고, SERIALIZABLE은 SSI로 진짜 직렬화를 보장한다.
7. **정리**: 오래된 버전은 vacuum/undo purge로 제거한다. 긴 트랜잭션은 버전을 붙잡아 bloat를 만든다.`,
    comparisonMd: `| 격리 수준 | Dirty Read | Non-Repeatable Read | Phantom Read |
| :--- | :---: | :---: | :---: |
| Read Uncommitted | 가능 | 가능 | 가능 |
| Read Committed | 불가 | 가능 | 가능 |
| Repeatable Read | 불가 | 불가 | DB별 상이 |
| Serializable | 불가 | 불가 | 불가 |`,
    codeExampleMd: `\`\`\`sql
-- MySQL InnoDB: 일관된 스냅샷 읽기
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
START TRANSACTION;
SELECT balance FROM accounts WHERE id = 1;
-- 다른 트랜잭션이 같은 행을 갱신/커밋해도 위 SELECT는 같은 값을 본다.
SELECT balance FROM accounts WHERE id = 1;
COMMIT;
\`\`\`

잠금 읽기는 최신 커밋 값을 본다: \`SELECT ... FOR UPDATE\`를 사용하면 스냅샷이 아니라 현재 행에 락을 건다.`,
    misconceptions: [
      {
        wrong: 'Repeatable Read면 팬텀 리드가 절대 발생하지 않는다.',
        actual:
          '표준상 RR은 팬텀을 허용할 수 있다. MySQL InnoDB는 갭 락으로 상당히 막지만, DB와 쿼리 형태에 따라 다르다.',
        whyConfusing: '표준의 격리 수준 표와 실제 구현을 혼동하기 쉽다.',
      },
      {
        wrong: 'MVCC에서는 읽기가 락을 전혀 잡지 않는다.',
        actual:
          '일반 스냅샷 읽기는 락을 피하지만, 쓰기와 잠금 읽기는 행/갭 락을 잡는다. 쓰기 충돌도 발생한다.',
        whyConfusing: '“MVCC = 락 없음”으로 단순화하기 쉽다.',
      },
      {
        wrong: '오래된 트랜잭션은 성능에 영향이 없다.',
        actual:
          '오래된 스냅샷이 필요 없는 버전의 purge를 막아 테이블 bloat와 스토리지 증가를 만든다. 유휴 트랜잭션도 문제다.',
        whyConfusing: '읽기만 하니 무해하다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- PostgreSQL의 \`idle_in_transaction_session_timeout\`은 버전 붙잡기를 줄인다.
- write skew는 Snapshot Isolation에서 발생할 수 있어 SERIALIZABLE이 필요하다.
- 분산 DB의 스냅샷은 노드 간 시계/타임스탬프 동기화에 의존한다.`,
    rubric: [
      'MVCC가 읽기와 쓰기 충돌을 줄이는 원리를 설명했는가',
      '격리 수준별 이상 현상을 표로 구분했는가',
      'MySQL InnoDB와 PostgreSQL의 RR 동작 차이를 설명했는가',
    ],
    tags: ['database', 'mvcc', 'isolation', 'transaction', 'postgresql', 'mysql'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    prerequisites: ['db.acid-transactions'],
    related: ['db.transactions-isolation', 'be.consistency-models'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'MySQL InnoDB의 Repeatable Read에서 일반 SELECT가 같은 값을 반복해서 보는 이유로 가장 알맞은 것은?',
        choices: [
          {
            key: '1',
            text: '트랜잭션 시작 시 스냅샷을 고정해 그 시점의 버전을 읽기 때문에',
            distractorReason: null,
          },
          {
            key: '2',
            text: 'SELECT가 항상 테이블 전체 락을 잡기 때문에',
            distractorReason: '일반 SELECT는 락을 잡지 않아요.',
          },
          {
            key: '3',
            text: '커밋된 데이터를 무시하기 때문에',
            distractorReason: '스냅샷 기준으로 커밋된 데이터를 읽어요.',
          },
          {
            key: '4',
            text: '모든 SELECT가 SERIALIZABLE로 실행되기 때문에',
            distractorReason: '격리 수준과 문장 실행은 별개예요.',
          },
          {
            key: '5',
            text: '갭 락이 모든 행을 잠그기 때문에',
            distractorReason: '갭 락은 범위 조건과 잠금 읽기에 관련돼요.',
          },
        ],
        correctAnswer: '1',
        hint: '스냅샷과 버전을 떠올려 보세요.',
        explanationMd:
          '정답은 1번입니다. InnoDB의 RR은 트랜잭션 시작 시점의 일관된 스냅샷을 사용해 같은 행을 반복 조회해도 같은 버전을 봅니다.',
      },
      {
        stage: 3,
        type: 'open_ended',
        stem: 'MVCC가 동시성을 높이는 대신 어떤 비용을 만드는지, 긴 트랜잭션이 왜 문제인지 설명해 보세요.',
        correctAnswer:
          '여러 버전을 유지하므로 저장 공간과 purge 비용이 들고, 긴 트랜잭션은 오래된 버전의 정리를 막아 bloat와 스토리지 증가를 만든다.',
        rubric: [
          '버전 유지와 purge/vacuum 비용을 설명했는가',
          '읽기-쓰기 비차단이라는 장점을 설명했는가',
          '긴 트랜잭션이 버전 정리를 막는 이유를 설명했는가',
        ],
      },
    ],
  },
  {
    id: 'db.index-design',
    title: '인덱스 설계와 실행 계획',
    englishTerm: 'Index, Composite Index, Selectivity, Covering Index, EXPLAIN, Cardinality',
    domain: '03-database-storage',
    subdomain: 'query-optimizer',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '인덱스는 검색 비용을 줄이는 대신 쓰기와 저장 공간 비용을 늘리는 자료구조이며, 복합 인덱스의 컬럼 순서·선택도·커버링 여부가 실제 실행 계획을 결정한다.',
    whyNeeded:
      '느린 쿼리의 대부분은 인덱스 부재 또는 잘못된 인덱스에서 온다. 무조건 인덱스를 추가하면 쓰기 지연과 공간 낭비가 생기므로 선택도와 실행 계획을 읽는 능력이 필요하다.',
    mechanismMd: `1. **선택도(Selectivity)**: 전체 행 중 조건이 얼마나 좁혀지는가. 값의 종류가 많을수록 선택도가 높다.
2. **복합 인덱스**: \`(a, b, c)\`는 a, (a,b), (a,b,c) 순서의 조건에 유리하다. 중간 컬럼을 건너뛰면 뒤 컬럼은 인덱스 탐색에 쓰기 어렵다(leftmost prefix).
3. **커버링 인덱스**: SELECT/WHERE에 필요한 컬럼이 모두 인덱스에 있으면 테이블 룩업을 피한다.
4. **실행 계획**: \`EXPLAIN\`의 type(index, range, ref, eq_ref, const), rows, filtered, Extra(Using index, Using filesort, Using temporary)를 본다.
5. **통계 정보**: 옵티마이저는 cardinality/histogram으로 비용을 추정한다. 통계가 오래되면 잘못된 조인 순서를 고를 수 있다.
6. **쓰기 비용**: 인덱스마다 INSERT/UPDATE/DELETE 시 갱신이 필요하다. 불필요한 인덱스는 쓰기 증폭과 캐시 압박을 만든다.
7. **안티패턴**: 컬럼에 함수를 씌우면 인덱스를 못 타는 경우가 많다(\`WHERE DATE(created_at) = ...\`). 범위 검색 뒤 컬럼 정렬도 주의한다.`,
    comparisonMd: `| 인덱스 유형 | 적합한 상황 | 비용 |
| :--- | :--- | :--- |
| 단일 컬럼 | 등호/범위 조건 | 낮음 |
| 복합 | 여러 조건, 정렬 | 중간 |
| 커버링 | SELECT 컬럼 포함 | 저장 공간 |
| 부분/필터 | 특정 조건만 | 낮음 |
| 전문(FTS) | 텍스트 검색 | 색인 크기 |`,
    codeExampleMd: `\`\`\`sql
-- 복합 인덱스 (user_id, created_at)
CREATE INDEX idx_orders_user_created ON orders(user_id, created_at DESC);

-- 왼쪽 접두를 지키는 쿼리
SELECT id, total FROM orders
WHERE user_id = 42 AND created_at >= '2026-01-01'
ORDER BY created_at DESC
LIMIT 20;

-- 함수를 씌우면 인덱스 사용이 어려워진다.
WHERE DATE(created_at) = '2026-01-01'; -- 범위 조건으로 바꾸는 편이 좋다.
\`\`\``,
    misconceptions: [
      {
        wrong: '인덱스는 많을수록 좋다.',
        actual:
          '쓰기마다 모든 인덱스를 갱신해야 하고 저장 공간과 캐시를 차지한다. 실제 쿼리 패턴에 맞는 최소 인덱스가 좋다.',
        whyConfusing: '읽기 성능만 생각하기 쉽다.',
      },
      {
        wrong: '복합 인덱스는 컬럼 순서와 무관하다.',
        actual:
          'leftmost prefix 규칙 때문에 순서가 중요하다. 선택도가 높고 자주 쓰이는 컬럼을 앞에 두는 것이 일반적이다.',
        whyConfusing: 'WHERE 절에 컬럼이 모두 있으면 된다고 생각하기 쉽다.',
      },
      {
        wrong: 'EXPLAIN의 type이 index면 좋은 실행 계획이다.',
        actual:
          'type=index는 인덱스 전체 스캔일 수 있다. 일반적으로 const/eq_ref/ref/range가 더 효율적이며 rows와 filtered를 함께 봐야 한다.',
        whyConfusing: '이름만 보고 인덱스를 탄다고 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`LIKE '%keyword'\`는 앞쪽 와일드카드 때문에 B-Tree 인덱스를 타기 어렵다. FTS/trigram을 고려한다.
- OR 조건은 인덱스 두 개를 각각 타고 union될 수 있지만, 옵티마이저가 포기하기도 한다.
- 정렬과 인덱스 순서가 맞지 않으면 filesort가 발생한다.`,
    rubric: [
      '선택도와 복합 인덱스 순서의 관계를 설명했는가',
      '커버링 인덱스가 테이블 룩업을 줄이는 이유를 설명했는가',
      'EXPLAIN에서 확인할 핵심 지표를 설명했는가',
    ],
    tags: ['database', 'index', 'query-optimizer', 'explain', 'sql'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    related: ['db.btree-vs-lsm', 'db.query-optimizer'],
  },
  {
    id: 'db.query-optimizer',
    title: '쿼리 옵티마이저와 조인 전략',
    englishTerm: 'Query Optimizer, Cost Model, Nested Loop, Hash Join, Sort-Merge Join, Statistics',
    domain: '03-database-storage',
    subdomain: 'query-optimizer',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      '쿼리 옵티마이저는 파싱된 쿼리를 논리/물리 실행 계획으로 바꾸고, 통계 기반 비용 모델로 조인 순서·조인 알고리즘·인덱스 사용을 선택한다.',
    whyNeeded:
      '같은 SQL도 조인 순서와 알고리즘에 따라 수백 배 차이가 난다. 옵티마이저가 왜 느린 계획을 고르는지 이해해야 힌트·인덱스·통계·쿼리 재작성으로 해결할 수 있다.',
    mechanismMd: `1. **파싱/정규화**: SQL을 AST로 바꾸고 뷰/서브쿼리를 펼친다.
2. **논리 최적화**: 조건 푸시다운, 상수 폴딩, 불필요한 조인 제거, 서브쿼리 평탄화.
3. **비용 추정**: 테이블/인덱스 통계(cardinality, histogram, correlation)로 각 연산의 rows와 비용을 추정한다.
4. **조인 알고리즘**
   - Nested Loop: 작은 외부 테이블 + 인덱스가 있는 내부 테이블에 유리.
   - Hash Join: 큰 테이블끼리 등호 조인, 메모리 해시 테이블 사용.
   - Sort-Merge Join: 정렬된 입력/범위 조인에 유리.
5. **조인 순서**: 작은 결과를 먼저 만들수록 유리하지만 통계 오차와 상관관계 때문에 틀릴 수 있다.
6. **실행 계획 캐시**: prepared statement는 계획을 재사용하지만 파라미터 분포가 바뀌면 최적이 아닐 수 있다(parameter sniffing).
7. **적응형 실행**: 실행 중 실제 rows를 보고 계획을 바꾸는 DB도 있다.`,
    comparisonMd: `| 조인 | 유리한 상황 | 비용 |
| :--- | :--- | :--- |
| Nested Loop | 소량, 인덱스 존재 | 내부 반복 |
| Hash Join | 대량 등호 조인 | 해시 메모리 |
| Sort-Merge | 정렬/범위 | 정렬 비용 |`,
    codeExampleMd: `\`\`\`sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT u.name, count(o.id)
FROM users u
JOIN orders o ON o.user_id = u.id
WHERE u.created_at >= '2026-01-01'
GROUP BY u.name;

-- 통계 갱신 (PostgreSQL)
ANALYZE users;
\`\`\`

실행 계획에서 예상 rows와 실제 rows가 크게 다르면 통계/상관관계 문제를 의심한다.`,
    misconceptions: [
      {
        wrong: '옵티마이저는 항상 최적의 계획을 찾는다.',
        actual:
          '비용 모델과 통계의 근사치를 사용한다. 상관관계, 파라미터 분포, 함수, 통계 노후화로 최적이 아닌 계획을 고를 수 있다.',
        whyConfusing: '“optimizer”라는 이름 때문이다.',
      },
      {
        wrong: '조인 순서는 SQL 작성 순서로 결정된다.',
        actual:
          '옵티마이저가 통계와 비용으로 재배열한다. 작성 순서는 가독성에 영향을 줄 뿐 실행 순서를 보장하지 않는다.',
        whyConfusing: 'FROM/JOIN 순서가 그대로 실행된다고 생각하기 쉽다.',
      },
      {
        wrong: '힌트를 쓰면 항상 빨라진다.',
        actual:
          '힌트는 옵티마이저의 판단을 덮어쓴다. 데이터 분포가 바뀌면 오히려 나빠질 수 있어 근거와 재검증이 필요하다.',
        whyConfusing: '특정 시점의 빠른 계획을 영구 해법으로 착각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 통계는 샘플링이라 skew가 심한 컬럼에서 부정확할 수 있다. 확장 통계/히스토그램을 사용한다.
- ORM이 만든 거대한 JOIN은 옵티마이저 탐색 공간을 넘을 수 있다.
- 파티션 프루닝이 안 되면 전체 파티션을 스캔한다.`,
    rubric: [
      '논리 최적화와 물리 계획 선택을 구분했는가',
      '조인 알고리즘별 유리한 상황을 설명했는가',
      '통계 오차가 잘못된 계획을 만드는 과정을 설명했는가',
    ],
    tags: ['database', 'optimizer', 'join', 'explain', 'statistics', 'sql'],
    sources: [{ repo: 'huihut/interview', path: 'README.md' }],
    prerequisites: ['db.index-design'],
    related: ['db.index-design', 'db.btree-vs-lsm'],
  },
  {
    id: 'db.replication-sharding',
    title: '복제와 샤딩',
    englishTerm:
      'Replication, Sharding, Primary/Replica, Lag, Failover, Consistent Hashing, Hot Spot',
    domain: '03-database-storage',
    subdomain: 'replication-sharding',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      '복제는 같은 데이터를 여러 노드에 복사해 읽기 확장과 장애 조치를 제공하고, 샤딩은 데이터를 키 기준으로 나눠 여러 노드에 분산해 쓰기와 저장 한계를 넘는다.',
    whyNeeded:
      '단일 DB는 읽기/쓰기/저장 한계가 있다. 복제 지연, failover, 리샤딩, 핫 스팟을 이해해야 확장성과 일관성 요구를 함께 만족하는 구조를 설계할 수 있다.',
    mechanismMd: `1. **복제 방식**
   - Statement-based: SQL 문을 복제. 비결정 함수에서 불일치.
   - Row-based: 변경된 행을 복제. 안전하지만 로그가 큼.
   - Logical: 변경 스트림을 해석해 다른 버전/시스템에 적용.
2. **동기 vs 비동기**: 동기 복제는 커밋 지연이 커지지만 데이터 유실이 적다. 비동기는 빠르지만 장애 시 최근 커밋 유실과 replica lag가 생긴다.
3. **복제 지연**: replica에서 읽으면 방금 쓴 데이터가 안 보일 수 있다. read-your-writes가 필요하면 primary로 읽거나 세션 일관성을 보장한다.
4. **Failover**: 장애 감지, 새 primary 승격, 클라이언트 라우팅 갱신이 필요하다. split-brain을 막기 위해 quorum/펜싱을 사용한다.
5. **샤딩 키**: 균등 분포, 질의 패턴, 리샤딩 비용을 고려한다. user_id는 사용자별 조회에 좋지만 시간 기반 분석에는 불리하다.
6. **핫 스팟**: celebrity 사용자나 순차 ID는 한 샤드에 몰릴 수 있다. 해시/복합 키/솔트를 사용한다.
7. **리샤딩**: consistent hashing, virtual buckets, dual-write + backfill + cutover로 무중단 이전한다.`,
    comparisonMd: `| 구분 | 복제 | 샤딩 |
| :--- | :--- | :--- |
| 목적 | 가용성/읽기 확장 | 쓰기/저장 확장 |
| 데이터 | 전체 복사 | 키별 분할 |
| 일관성 | lag/failover | 샤드 간 트랜잭션 |
| 난이도 | 상대적 낮음 | 리샤딩/핫스팟 |`,
    codeExampleMd: `\`\`\`sql
-- 샤드 키 기반 라우팅 예: user_id % N
-- 애플리케이션 또는 프록시가 샤드를 선택한다.
SELECT * FROM orders WHERE user_id = ? AND order_id = ?;

-- 샤드 간 조인이 필요하면 애플리케이션 조인 또는 비정규화를 고려한다.
\`\`\`

무중단 리샤딩은 새 샤드에 dual-write → backfill → 검증 → 읽기 전환 → 이전 쓰기 중단 순으로 진행한다.`,
    misconceptions: [
      {
        wrong: '복제하면 자동으로 고가용성이 확보된다.',
        actual:
          'failover 절차, 승격, 클라이언트 라우팅, split-brain 방지가 없으면 복제만으로는 장애 조치가 되지 않는다.',
        whyConfusing: '복사본이 있으면 안전하다고 생각하기 쉽다.',
      },
      {
        wrong: '샤딩하면 모든 쿼리가 빨라진다.',
        actual:
          '샤드 키에 맞는 쿼리는 빨라지지만, 여러 샤드를 훑는 쿼리와 조인은 더 느려지고 복잡해진다.',
        whyConfusing: '수평 확장을 만능으로 생각하기 쉽다.',
      },
      {
        wrong: 'replica에서 읽으면 항상 최신 데이터를 본다.',
        actual:
          '비동기 복제에서는 lag가 있어 방금 커밋한 데이터가 안 보일 수 있다. read-your-writes가 필요하면 primary를 읽어야 한다.',
        whyConfusing: '복제 = 동기화로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 자동 증가 ID를 샤딩하면 노드별 범위를 나누거나 Snowflake 같은 분산 ID를 쓴다.
- 샤드 간 분산 트랜잭션은 2PC/Saga가 필요하다.
- 글로벌 서비스는 지역별 복제와 충돌 해결(CRDT/LWW)을 고려한다.`,
    rubric: [
      '복제와 샤딩의 목적 차이를 설명했는가',
      '복제 지연과 read-your-writes 문제를 설명했는가',
      '샤딩 키 선택과 핫 스팟/리샤딩 전략을 설명했는가',
    ],
    tags: ['database', 'replication', 'sharding', 'scalability', 'failover', 'consistent-hashing'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    related: ['be.consensus-raft', 'be.consistency-models'],
  },
  {
    id: 'db.redis-caching-patterns',
    title: 'Redis 캐싱 패턴과 무효화',
    englishTerm: 'Cache-Aside, Write-Through, Write-Behind, TTL, Stampede, Penetration, Avalanche',
    domain: '03-database-storage',
    subdomain: 'caching-redis',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '캐시는 읽기 비용을 줄이지만 일관성·무효화·장애 전파라는 새로운 문제를 만든다. Cache-Aside, TTL, 단일 비행(single-flight), 무작위 지터로 stampede와 눈사태를 완화한다.',
    whyNeeded:
      '캐시를 붙이면 빨라 보이지만, 만료 순간에 DB로 요청이 몰리거나 캐시 장애가 전체 장애로 번질 수 있다. 패턴별 일관성과 장애 대응을 알아야 안전하게 운영할 수 있다.',
    mechanismMd: `1. **Cache-Aside**: 애플리케이션이 캐시를 먼저 조회하고 miss면 DB에서 읽어 캐시에 쓴다. 가장 흔하며 구현이 단순하다.
2. **Write-Through**: 쓰기 시 캐시와 DB를 함께 갱신한다. 일관성은 좋지만 쓰기 지연이 커진다.
3. **Write-Behind**: 캐시에 먼저 쓰고 비동기로 DB에 반영한다. 빠르지만 유실 위험이 있다.
4. **무효화**: 쓰기 후 삭제(delete)가 일반적이다. update보다 delete가 경쟁 상태에 안전하다. TTL은 최후의 안전장치다.
5. **Cache Stampede**: 인기 키가 만료되면 동시에 많은 요청이 DB로 간다. 락/단일 비행, 조기 재계산, 지터로 완화한다.
6. **Cache Penetration**: 존재하지 않는 키를 계속 조회하면 매번 DB로 간다. negative caching과 Bloom filter를 사용한다.
7. **Cache Avalanche**: 많은 키가 동시에 만료되거나 캐시 노드가 죽어 DB가 과부하된다. TTL 지터, 다중화, 서킷 브레이커, 로컬 캐시를 사용한다.
8. **Hot Key**: 특정 키에 트래픽이 몰리면 샤드 하나가 포화된다. 키 분산/복제/로컬 캐시를 고려한다.`,
    comparisonMd: `| 패턴 | 일관성 | 속도 | 위험 |
| :--- | :--- | :--- | :--- |
| Cache-Aside | 중간 | 빠름 | miss 시 DB 부하 |
| Write-Through | 높음 | 중간 | 쓰기 지연 |
| Write-Behind | 낮음 | 빠름 | 유실 |
| Read-Through | 중간 | 빠름 | 캐시 라이브러리 의존 |`,
    codeExampleMd: `\`\`\`ts
async function getUser(id: string) {
  const key = \`user:\${id}\`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached);

  // single-flight: 같은 키의 동시 miss를 하나로 합친다.
  return inflight(key, async () => {
    const user = await db.user.findUnique({ where: { id } });
    if (!user) {
      await redis.set(key, 'null', 'EX', 30); // negative caching
      return null;
    }
    await redis.set(key, JSON.stringify(user), 'EX', 300 + Math.floor(Math.random() * 60));
    return user;
  });
}
\`\`\``,
    misconceptions: [
      {
        wrong: '캐시를 쓰면 DB 일관성 문제가 사라진다.',
        actual:
          '캐시와 DB 사이의 일관성 문제가 새로 생긴다. 무효화 순서, 동시 쓰기, TTL을 설계해야 한다.',
        whyConfusing: '읽기가 빨라져 문제가 해결된 것처럼 보이기 때문이다.',
      },
      {
        wrong: 'TTL을 길게 잡으면 항상 효율적이다.',
        actual:
          '적중률은 오르지만 오래된 데이터가 남고, 만료가 몰리면 avalanche가 발생한다. 지터와 무효화 전략이 필요하다.',
        whyConfusing: '적중률만 보기 쉽다.',
      },
      {
        wrong: '캐시 장애는 캐시 계층에서만 영향이 있다.',
        actual:
          '캐시가 죽으면 모든 트래픽이 DB로 몰려 연쇄 장애가 발생할 수 있다. 서킷 브레이커와 fallback이 필요하다.',
        whyConfusing: '캐시를 보조 계층으로만 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- Redis Cluster에서 multi-key 연산은 같은 슬롯의 키에만 가능하다. hash tag를 사용한다.
- \`SETNX\` 기반 분산 락은 만료와 fencing token 없이는 안전하지 않다.
- 로컬 캐시는 프로세스마다 달라 무효화가 어렵다. 짧은 TTL과 pub/sub을 조합한다.`,
    rubric: [
      'Cache-Aside와 Write-Through/Behind의 차이를 설명했는가',
      'stampede/penetration/avalanche를 구분하고 완화책을 제시했는가',
      '캐시 장애가 DB로 전파되는 경로와 대응을 설명했는가',
    ],
    tags: ['database', 'redis', 'cache', 'invalidation', 'stampede', 'resilience'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['be.resilience-patterns', 'net.cdn-load-balancing'],
  },
  {
    id: 'db.transactions-isolation',
    title: '트랜잭션 이상 현상과 락',
    englishTerm:
      'Dirty Read, Non-Repeatable Read, Phantom Read, Write Skew, Two-Phase Locking, Gap Lock',
    domain: '03-database-storage',
    subdomain: 'transactions-locks',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      '트랜잭션 이상 현상은 동시 실행이 직렬 실행과 다른 결과를 만드는 현상이며, 2PL·MVCC·SSI는 각각 다른 방식으로 이를 제어한다.',
    whyNeeded:
      '격리 수준을 낮추면 성능은 좋아지지만 중복 결제, 재고 초과 판매, lost update가 생긴다. 이상 현상의 정확한 정의와 락 동작을 알아야 재현과 예방이 가능하다.',
    mechanismMd: `1. **Dirty Read**: 아직 커밋되지 않은 다른 트랜잭션의 변경을 읽는다.
2. **Non-Repeatable Read**: 같은 행을 두 번 읽었는데 그 사이 커밋된 변경 때문에 값이 달라진다.
3. **Phantom Read**: 같은 범위 조건을 두 번 조회했는데 새 행이 나타난다.
4. **Lost Update**: 두 트랜잭션이 같은 값을 읽고 각자 갱신해 한쪽 변경이 덮어써진다.
5. **Write Skew**: 각 트랜잭션은 일관된 스냅샷을 보고 서로 다른 행을 갱신해 전체 불변식이 깨진다. Snapshot Isolation에서 발생할 수 있다.
6. **2PL**: 읽기/쓰기 락을 잡고, 확장 단계에서만 락을 획득하며 축소 단계에서 해제한다. 교착이 생길 수 있다.
7. **Gap Lock/Next-Key Lock**: 인덱스 범위의 빈 공간까지 잠가 팬텀 삽입을 막는다. InnoDB RR에서 사용된다.
8. **SSI**: 읽기/쓰기 의존 그래프에서 직렬화 불가능한 사이클을 감지해 한 트랜잭션을 롤백한다. PostgreSQL SERIALIZABLE이 사용한다.`,
    comparisonMd: `| 이상 현상 | 예시 | 방어 |
| :--- | :--- | :--- |
| Dirty Read | 미커밋 잔액 읽기 | Read Committed+ |
| Non-Repeatable | 같은 행 값 변경 | Repeatable Read+ |
| Phantom | 범위에 새 행 | Serializable/갭 락 |
| Lost Update | 동시 카운터 증가 | 원자 UPDATE/락 |
| Write Skew | 의사 당직 중복 | Serializable/제약 |`,
    codeExampleMd: `\`\`\`sql
-- Lost update 방지: 읽고 쓰지 말고 원자적으로 증가
UPDATE counters SET value = value + 1 WHERE id = 1;

-- 조건부 갱신으로 재고 초과 판매 방지
UPDATE inventory
SET quantity = quantity - 1
WHERE sku = 'A' AND quantity >= 1;
-- affected rows = 0이면 재고 부족
\`\`\`

\`SELECT ... FOR UPDATE\`는 행 락을 잡아 읽은 값을 다른 트랜잭션이 바꾸지 못하게 한다. 범위 조건이면 갭 락이 함께 걸릴 수 있다.`,
    misconceptions: [
      {
        wrong: 'Repeatable Read면 모든 이상 현상이 사라진다.',
        actual:
          '표준 RR은 팬텀을 허용할 수 있고, Snapshot Isolation에서는 write skew가 발생할 수 있다. 진짜 직렬화는 Serializable/SSI가 필요하다.',
        whyConfusing: '격리 수준 이름만 보고 만능으로 생각하기 쉽다.',
      },
      {
        wrong: 'SELECT는 항상 락을 잡지 않는다.',
        actual:
          '일반 SELECT는 MVCC 스냅샷 읽기로 락을 피할 수 있지만, `FOR UPDATE`/`LOCK IN SHARE MODE`는 락을 잡는다.',
        whyConfusing: '“읽기는 논블로킹”이라는 설명을 모든 SELECT에 적용하기 쉽다.',
      },
      {
        wrong: 'Lost Update는 낮은 격리 수준에서만 발생한다.',
        actual:
          '애플리케이션이 읽고-수정-쓰기를 하면 높은 격리 수준에서도 덮어쓰기가 생길 수 있다. 원자적 UPDATE나 버전 필드가 필요하다.',
        whyConfusing: 'DB 격리만 믿기 쉽다.',
      },
    ],
    edgeCasesMd: `- 낙관적 락(version 컬럼)은 충돌 시 재시도가 필요하다.
- 재고 차감은 조건부 UPDATE나 \`SELECT FOR UPDATE\`로 원자성을 확보한다.
- 교착 발생 시 애플리케이션은 지수 백오프로 재시도해야 한다.`,
    rubric: [
      'Dirty/Non-Repeatable/Phantom을 예시로 구분했는가',
      'Lost Update와 Write Skew의 차이를 설명했는가',
      '2PL, 갭 락, SSI의 역할을 설명했는가',
    ],
    tags: ['database', 'transaction', 'isolation', 'lock', 'write-skew', 'mvcc'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    prerequisites: ['db.acid-transactions', 'db.mvcc-isolation'],
    related: ['os.deadlock-conditions', 'be.idempotency-retry'],
  },
];
