import type { CuratedAtom } from './types.ts';

export const PAPER_ATOMS: CuratedAtom[] = [
  {
    id: 'paper.mapreduce',
    title: 'MapReduce: 대규모 데이터 처리 모델',
    englishTerm: 'MapReduce, Map, Shuffle, Reduce, Combiner, Straggler',
    domain: '11-classic-cs-papers',
    subdomain: 'distributed-storage-papers',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'MapReduce는 대규모 데이터를 map(키-값 생성) → shuffle(키별 그룹화) → reduce(집계)로 나눠 수천 대의 머신에서 병렬 처리하고, 실패한 태스크를 재실행해 내결함성을 얻는 프로그래밍 모델이다.',
    whyNeeded:
      '데이터가 단일 머신을 넘어서면 “어떻게 분할하고, 어떻게 실패를 견디고, 어떻게 네트워크를 덜 쓰는가”가 핵심이 된다. MapReduce는 이 복잡성을 런타임에 숨기고, 사용자는 map/reduce 함수만 작성하게 해 준다.',
    mechanismMd: `1. **입력 분할**: 입력을 보통 64MB 블록 단위로 나눠 map 태스크에 할당한다. 데이터 지역성(같은 머신의 블록)을 활용한다.
2. **Map**: 각 레코드를 \`(k1, v1) → [(k2, v2)]\`로 변환한다. 중간 결과는 로컬 디스크에 파티션별로 기록된다.
3. **Shuffle**: 파티션 함수 \`hash(k2) mod R\`로 reduce 태스크를 정하고, 네트워크로 중간 결과를 전송한다. 정렬·그룹화로 같은 키가 한 reduce로 모인다.
4. **Combine**: map 측에서 같은 키의 값을 미리 집계해 네트워크 전송량을 줄인다. 단, 연산이 결합법칙/교환법칙을 만족해야 한다.
5. **Reduce**: 키별 값 리스트를 집계해 최종 출력을 만든다.
6. **내결함성**: map 태스크가 죽으면 재실행하고, reduce는 완료된 map 결과를 다시 읽는다. 느린 머신의 straggler는 speculative execution으로 중복 실행한다.`,
    comparisonMd: `| 구성 | 역할 | 네트워크 비용 | 실패 처리 |
| :--- | :--- | :--- | :--- |
| Map | 레코드 변환 | 낮음(로컬) | 재실행 |
| Combine | map 측 사전 집계 | 감소 | 없음(최적화) |
| Shuffle | 키별 파티션 전송 | 큼 | 재전송 |
| Reduce | 키별 집계 | 입력 수신 | 재실행 |
| Master | 스케줄·상태 | 제어만 | 재스케줄 |`,
    codeExampleMd: `\`\`\`text
map(doc):
  for word in doc.split():
    emit(word, 1)

combine(word, values):
  emit(word, sum(values))

reduce(word, values):
  emit(word, sum(values))
\`\`\`

“단어 수 세기”에서 combine이 없으면 같은 단어의 1이 모두 네트워크로 전송된다.`,
    misconceptions: [
      {
        wrong: 'MapReduce는 실시간 저지연 처리에 적합하다.',
        actual:
          '배치 지향이며 중간 결과를 디스크에 쓰고 shuffle 네트워크 비용이 크다. 저지연 스트리밍에는 Spark/Flink/스토리지 엔진이 더 적합하다.',
        whyConfusing: '“분산 처리”라는 공통점 때문이다.',
      },
      {
        wrong: 'Combine은 항상 적용할 수 있다.',
        actual:
          '평균처럼 결합법칙이 성립하지 않는 연산은 단순 combine이 불가능하다. (sum, count) 쌍을 유지하는 식으로 설계해야 한다.',
        whyConfusing: 'sum 예시만 보고 모든 집계에 통한다고 생각하기 쉽다.',
      },
      {
        wrong: 'Task 실패 시 전체 job을 처음부터 다시 실행한다.',
        actual:
          '완료된 map 결과는 유지되고 실패한 태스크만 재실행한다. 다만 reduce가 map 출력을 잃으면 해당 map을 다시 실행할 수 있다.',
        whyConfusing: '단순한 재시도 모델로 상상하기 때문이다.',
      },
    ],
    edgeCasesMd: `- 데이터 skew로 특정 reduce 키에 값이 몰리면 파티션 함수를 바꾸거나 salting을 적용한다.
- Speculative execution은 클러스터 자원을 낭비할 수 있어 튜닝이 필요하다.
- map 출력이 큰 job은 디스크 I/O가 병목이 된다.`,
    rubric: [
      'map/shuffle/reduce의 데이터 흐름을 순서대로 설명했는가',
      'combiner가 네트워크 비용을 줄이는 조건을 설명했는가',
      '태스크 실패와 straggler 대응을 설명했는가',
      '배치 모델의 한계(지연, 디스크)를 설명했는가',
    ],
    tags: ['mapreduce', 'batch', 'distributed', 'shuffle', 'paper', 'hadoop'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/map-reduce.md' }],
    prerequisites: ['algo.complexity-big-o'],
    related: ['paper.gfs', 'paper.spanner', 'db.replication-sharding'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'MapReduce에서 combiner를 사용하는 주된 목적은?',
        choices: [
          {
            key: '1',
            text: 'reduce 태스크 수를 늘리기 위해',
            distractorReason: 'reduce 수를 늘리는 기능이 아니에요.',
          },
          {
            key: '2',
            text: 'map 측에서 미리 집계해 shuffle 네트워크 전송량을 줄이기 위해',
            distractorReason: null,
          },
          {
            key: '3',
            text: '입력 데이터를 압축 해제하기 위해',
            distractorReason: '압축 해제와는 무관해요.',
          },
          {
            key: '4',
            text: 'map 태스크의 실패를 복구하기 위해',
            distractorReason: '실패 복구는 재실행이 담당해요.',
          },
          {
            key: '5',
            text: 'reduce 결과를 정렬하기 위해',
            distractorReason: '정렬은 shuffle/reduce 과정의 일부예요.',
          },
        ],
        correctAnswer: '2',
        hint: 'shuffle 단계에서 무엇이 비싼지 생각해 보세요.',
        rubric: ['combiner의 네트워크 절감 목적을 식별했는가'],
        explanationMd:
          '정답은 2번입니다. combiner는 map 머신에서 같은 키의 값을 미리 합쳐 shuffle로 전송되는 데이터 양을 줄입니다. 결합법칙이 성립하는 연산에만 안전합니다.',
      },
      {
        stage: 3,
        type: 'open_ended',
        stem: 'MapReduce가 “느린 머신(straggler)” 때문에 전체 job이 지연되는 문제를 어떻게 완화하는지 설명해 보세요.',
        correctAnswer:
          '마지막에 남은 태스크를 다른 머신에서 중복 실행(speculative execution)하고, 먼저 끝난 결과를 채택해 꼬리 지연을 줄입니다.',
        rubric: [
          'straggler가 전체 완료 시간을 지배함을 설명했는가',
          'speculative execution의 중복 실행과 결과 채택을 설명했는가',
          '자원 낭비라는 트레이드오프를 언급했는가',
        ],
        explanationMd:
          'MapReduce는 느린 태스크를 발견하면 동일 태스크를 다른 노드에서 중복 실행합니다. 먼저 완료된 결과를 사용해 tail latency를 줄이며, 대신 클러스터 자원을 추가로 소비합니다.',
      },
    ],
  },
  {
    id: 'paper.gfs',
    title: 'GFS: 대규모 분산 파일시스템',
    englishTerm: 'Google File System, Chunk, Chunkserver, Master, Lease, Record Append',
    domain: '11-classic-cs-papers',
    subdomain: 'distributed-storage-papers',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      'GFS는 단일 마스터가 메타데이터를 관리하고, 64MB 청크를 여러 chunkserver에 3중 복제하며, lease로 쓰기 순서를 정하고 record append로 대규모 순차 쓰기를 최적화한 분산 파일시스템이다.',
    whyNeeded:
      '수천 대 머신에서 장애는 일상이고, 파일은 GB~TB 단위다. GFS는 “값싼 하드웨어의 장애를 소프트웨어로 견디고, 큰 순차 I/O를 최적화”하는 설계로 이후 Bigtable·Hadoop HDFS에 큰 영향을 주었다.',
    mechanismMd: `1. **청크**: 파일을 고정 64MB 청크로 나누고, 각 청크를 3개 chunkserver에 복제한다. 청크 핸들은 마스터가 부여한다.
2. **마스터**: 네임스페이스, 청크→서버 매핑, lease, 가비지 컬렉션을 관리한다. 데이터 경로는 마스터를 거치지 않아 병목을 피한다.
3. **읽기**: 클라이언트가 마스터에서 위치를 받아 chunkserver에서 직접 읽는다. 캐시는 클라이언트가 보관한다.
4. **쓰기/lease**: 마스터가 primary replica에 lease를 부여하고, primary가 secondary에 쓰기 순서를 전파한다. 원자적 append는 record append로 처리한다.
5. **일관성**: 동시 쓰기 영역은 “defined/undefined but consistent/inconsistent”로 완화된 모델을 제공한다. 애플리케이션이 중복·패딩을 감내하도록 설계한다.
6. **복구**: chunkserver 장애 시 복제본을 재복제하고, checksum으로 손상을 감지한다. 마스터는 operation log와 snapshot으로 복구한다.`,
    comparisonMd: `| 구성 | 책임 | 병목/한계 |
| :--- | :--- | :--- |
| Master | 메타데이터, lease, 배치 | 단일 마스터 확장성 |
| Chunkserver | 64MB 청크 저장 | 디스크/네트워크 |
| Client | 위치 캐시, 직접 I/O | 캐시 일관성 |
| Lease | 쓰기 순서 보장 | primary 장애 시 재발급 |
| Record Append | 원자적 추가 | 중복/패딩 가능 |`,
    codeExampleMd: `\`\`\`text
파일 /logs/app → 청크 0, 1, 2 ...
청크 1 → [cs-A, cs-B, cs-C] (3 replicas)
쓰기: client → master(lease 위치) → primary(cs-A)
primary: 순서 부여 → cs-B, cs-C 전파 → ack
\`\`\``,
    misconceptions: [
      {
        wrong: 'GFS는 강한 일관성을 제공한다.',
        actual:
          '동시 쓰기와 failover 상황에서 완화된 일관성 모델을 제공한다. 애플리케이션이 중복 레코드·패딩·undefined 영역을 처리해야 한다.',
        whyConfusing: '파일시스템이라고 하면 POSIX 강한 일관성을 떠올리기 쉽다.',
      },
      {
        wrong: '모든 읽기/쓰기가 마스터를 거친다.',
        actual:
          '마스터는 메타데이터와 lease만 관여하고, 실제 데이터는 클라이언트가 chunkserver와 직접 주고받는다.',
        whyConfusing: '네임노드/마스터가 모든 것을 중개한다고 상상하기 쉽다.',
      },
      {
        wrong: '작은 랜덤 쓰기에 최적화되어 있다.',
        actual:
          '큰 순차 읽기·append에 최적화되어 있다. 작은 랜덤 쓰기는 lease·복제·일관성 비용 때문에 비효율적이다.',
        whyConfusing: '범용 파일시스템과 같은 사용 패턴을 가정하기 때문이다.',
      },
    ],
    edgeCasesMd: `- 마스터 메모리는 파일 수·청크 수에 비례해 한계가 된다. 샤딩/멀티 마스터가 필요해진다.
- 느린 chunkserver(straggler)는 tail latency를 키운다.
- 삭제는 즉시 지우지 않고 lazy garbage collection으로 처리한다.`,
    rubric: [
      '마스터와 chunkserver의 역할 분담을 설명했는가',
      'lease를 통한 쓰기 순서 보장을 설명했는가',
      '완화된 일관성 모델과 애플리케이션 책임을 설명했는가',
      '큰 순차 I/O 최적화 설계 의도를 설명했는가',
    ],
    tags: ['gfs', 'distributed-filesystem', 'chunk', 'replication', 'paper', 'hdfs'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/gfs.md' }],
    related: ['paper.mapreduce', 'paper.bigtable', 'db.replication-sharding'],
  },
  {
    id: 'paper.bigtable',
    title: 'Bigtable: 희소 정렬 분산 맵',
    englishTerm: 'Bigtable, Sparse Sorted Map, Column Family, Tablet, SSTable, Chubby',
    domain: '11-classic-cs-papers',
    subdomain: 'distributed-storage-papers',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      'Bigtable은 로우 키 기준으로 정렬된 희소·분산·다차원 맵으로, 데이터를 tablet으로 나눠 GFS에 SSTable 형태로 저장하고 Chubby로 메타데이터와 리더를 조정하는 NoSQL 저장소다.',
    whyNeeded:
      '웹 규모 데이터는 스키마가 유연하고 로우 키 범위 스캔이 중요하다. Bigtable은 “행 키 정렬 + 컬럼 패밀리 + 타임스탬프 버전”이라는 단순한 모델로 높은 처리량과 범위 질의를 제공하며, HBase·Cassandra의 사상적 기반이 되었다.',
    mechanismMd: `1. **데이터 모델**: \`(row, column, timestamp) → value\`. 로우는 사전순 정렬되고, 컬럼은 \`family:qualifier\`로 묶인다. 값은 여러 타임스탬프 버전을 가질 수 있다.
2. **Tablet**: 테이블을 로우 키 범위로 수평 분할한 단위다. 각 tablet은 하나의 서버가 서빙하고, 크기가 커지면 split된다.
3. **저장 형식**: 메모리의 memtable + 디스크의 SSTable(정렬된 불변 파일). 쓰기는 로그에 append 후 memtable에 반영하고, flush 시 SSTable이 된다. 읽기는 memtable + SSTable 병합.
4. **메타데이터**: Chubby가 루트 tablet 위치·서버 leases·스키마를 조정한다. METADATA tablet이 실제 tablet 위치를 가리킨다.
5. **압축/필터**: SSTable 블록 압축과 Bloom filter로 불필요한 디스크 읽기를 줄인다.
6. **일관성**: 단일 로우 원자성, tablet 단위 복제/복구. 다중 로우 트랜잭션은 제공하지 않는다.`,
    comparisonMd: `| 구성 | 역할 | 특징 |
| :--- | :--- | :--- |
| Row key | 정렬·분할 기준 | 범위 스캔 최적 |
| Column family | 컬럼 묶음·저장 단위 | 미리 정의 |
| Timestamp | 버전 | GC 정책 필요 |
| Tablet | 로우 범위 샤드 | split/merge |
| SSTable | 불변 정렬 파일 | 압축·Bloom |
| Chubby | 조정·리더 election | 강한 일관성 |`,
    codeExampleMd: `\`\`\`text
row: user#123
  info:name      @t3 = "kim"
  info:email     @t2 = "kim@example.com"
  stats:visits   @t1 = "42"

row key 정렬 → user#100, user#123, user#200 범위 스캔
\`\`\``,
    misconceptions: [
      {
        wrong: 'Bigtable은 관계형 조인과 다중 행 트랜잭션을 지원한다.',
        actual:
          '단일 로우 원자성만 제공하며 조인·다중 로우 트랜잭션은 없다. 애플리케이션이 데이터 모델을 비정규화해 설계해야 한다.',
        whyConfusing: '“테이블”이라는 용어 때문에 RDB를 떠올리기 쉽다.',
      },
      {
        wrong: '로우 키 순서는 성능과 무관하다.',
        actual:
          '로우 키가 정렬 기준이자 tablet 분할 기준이다. 핫스팟을 피하려면 키 설계(해시 prefix, 시간 역순 등)가 중요하다.',
        whyConfusing: '일반 KV처럼 키가 단순 식별자라고 생각하기 때문이다.',
      },
      {
        wrong: 'SSTable은 수정 가능한 파일이다.',
        actual:
          'SSTable은 불변이다. 업데이트는 새 버전을 append하고 compaction으로 병합한다. LSM-tree 계열의 공통 특성이다.',
        whyConfusing: 'B-tree처럼 제자리 갱신을 상상하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 로우 키가 순차 증가하면 마지막 tablet에 쓰기가 몰리는 hot spot이 발생한다.
- 컬럼 패밀리 수가 많으면 compaction 비용이 커진다.
- 타임스탬프 버전은 GC 정책을 정하지 않으면 저장량이 폭증한다.`,
    rubric: [
      'Bigtable의 데이터 모델(row/column/timestamp)을 설명했는가',
      'tablet과 SSTable의 관계를 설명했는가',
      '로우 키 정렬이 범위 스캔과 핫스팟에 미치는 영향을 설명했는가',
      '단일 로우 원자성의 한계를 설명했는가',
    ],
    tags: ['bigtable', 'nosql', 'sstable', 'tablet', 'lsm', 'paper', 'hbase'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/bigtable.md' }],
    related: ['db.b-tree-vs-lsm', 'paper.gfs', 'paper.dynamo'],
  },
  {
    id: 'paper.dynamo',
    title: 'Dynamo: 고가용성 키-값 저장소',
    englishTerm:
      'Dynamo, Consistent Hashing, Vector Clock, Sloppy Quorum, Hinted Handoff, Merkle Tree',
    domain: '11-classic-cs-papers',
    subdomain: 'distributed-storage-papers',
    difficulty: 5,
    frequency: 4,
    elevatorPitch:
      'Dynamo는 일관된 해싱으로 키를 노드에 분산하고, 벡터 클록으로 인과 관계를 추적하며, sloppy quorum·hinted handoff·Merkle tree anti-entropy로 항상 쓰기 가능한 AP 저장소를 구현한다.',
    whyNeeded:
      '장바구니처럼 “쓰기 실패보다는 항상 받아들이고 나중에 조정”이 중요한 워크로드가 있다. Dynamo는 CAP에서 가용성과 파티션 내성을 우선하는 eventual consistency 설계의 교과서다.',
    mechanismMd: `1. **일관된 해싱**: 키의 해시를 링에 매핑하고, 시계 방향으로 다음 N개 노드에 복제한다. 가상 노드(vnode)로 부하를 균등화한다.
2. **벡터 클록**: 각 버전에 \`(node, counter)\`를 붙여 인과 관계를 판단한다. 동시 버전은 충돌로 남기고 애플리케이션이 병합한다.
3. **Quorum**: \`R + W > N\`이면 읽기/쓰기 쿼럼이 겹쳐 최신 버전을 볼 가능성이 높다. Dynamo는 \`W=1\` 같은 sloppy quorum도 허용한다.
4. **Hinted handoff**: 장애 노드 대신 다른 노드가 임시로 쓰기를 받고, 복구되면 전달한다.
5. **Anti-entropy**: Merkle tree로 replica 간 차이를 효율적으로 찾아 동기화한다.
6. **Gossip**: 노드 멤버십과 장애를 gossip으로 전파한다.`,
    comparisonMd: `| 기법 | 해결 문제 | 비용/한계 |
| :--- | :--- | :--- |
| Consistent hashing | 키 분산·노드 추가 |
| Vnode | 부하 균등 | 메타데이터 증가 |
| Vector clock | 인과 관계 | 버전 폭증 |
| Sloppy quorum | 가용성 | 일관성 약화 |
| Hinted handoff | 일시 장애 | 전달 지연 |
| Merkle tree | replica 차이 | 트리 유지 비용 |`,
    codeExampleMd: `\`\`\`text
N=3, R=2, W=2 → R+W=4 > N=3 (쿼럼 겹침)
쓰기: coordinator → replica A, B (C는 다운)
A는 C 대신 hinted replica로 저장 → C 복구 시 전달
읽기: A, B에서 버전 수집 → 벡터 클록으로 인과 비교
\`\`\``,
    misconceptions: [
      {
        wrong: 'Dynamo는 강한 일관성을 제공한다.',
        actual:
          '가용성과 파티션 내성을 우선하는 eventual consistency 모델이다. 충돌 버전을 애플리케이션이 병합해야 한다.',
        whyConfusing: '“quorum”이 강한 일관성을 보장한다고 오해하기 쉽다.',
      },
      {
        wrong: '벡터 클록은 전역 시간 순서를 제공한다.',
        actual:
          '인과 관계만 판단한다. 동시 이벤트는 순서를 정하지 않으므로 충돌 해결은 별도 정책(Last-Write-Wins, CRDT, 앱 병합)이 필요하다.',
        whyConfusing: '타임스탬프와 혼동하기 때문이다.',
      },
      {
        wrong: '일관된 해싱은 노드 추가 시 모든 키를 재배치한다.',
        actual:
          '링에서 인접한 키만 이동하므로 평균적으로 `K/N`만 재배치된다. vnode를 쓰면 균등성이 좋아진다.',
        whyConfusing: '일반 해시 테이블의 resize와 혼동하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 벡터 클록이 커지면 버전 수가 폭증해 저장·전송 비용이 커진다. 주기적 pruning이 필요하다.
- Sloppy quorum은 장애 중에도 쓰기를 받지만, 읽기 시 최신 버전을 못 볼 수 있다.
- Merkle tree는 키 범위별로 유지해야 하며, 범위가 바뀌면 재구축 비용이 발생한다.`,
    rubric: [
      '일관된 해싱과 vnode의 역할을 설명했는가',
      '벡터 클록이 인과 관계만 판단함을 설명했는가',
      'sloppy quorum과 hinted handoff의 가용성/일관성 트레이드오프를 설명했는가',
      'Merkle tree anti-entropy의 목적을 설명했는가',
    ],
    tags: ['dynamo', 'cassandra', 'consistent-hashing', 'vector-clock', 'quorum', 'paper', 'cap'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/dynamo.md' }],
    prerequisites: ['be.consistency-cap-pacelc'],
    related: ['paper.bigtable', 'db.replication-sharding', 'be.consensus-raft'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'Dynamo에서 벡터 클록(vector clock)의 주된 역할은?',
        choices: [
          {
            key: '1',
            text: '전역적으로 정확한 물리 시간을 제공한다',
            distractorReason: '물리 시계가 아니라 인과 관계를 표현해요.',
          },
          {
            key: '2',
            text: '버전 간 인과 관계를 판단해 동시 업데이트를 식별한다',
            distractorReason: null,
          },
          {
            key: '3',
            text: '키를 노드에 균등 분배한다',
            distractorReason: '그건 일관된 해싱의 역할이에요.',
          },
          {
            key: '4',
            text: 'replica 간 Merkle tree를 만든다',
            distractorReason: 'Merkle tree는 anti-entropy에 쓰여요.',
          },
          { key: '5', text: '쿼럼 크기를 자동 조정한다', distractorReason: '쿼럼은 설정값이에요.' },
        ],
        correctAnswer: '2',
        hint: '“동시에 쓴 두 버전을 어떻게 구분할까”를 생각해 보세요.',
        rubric: ['벡터 클록의 인과 관계 판단 목적을 식별했는가'],
        explanationMd:
          '정답은 2번입니다. 벡터 클록은 어떤 버전이 다른 버전을 알고 있는지(인과 관계)를 표현합니다. 서로를 모르는 동시 버전은 충돌로 남고, 애플리케이션이 병합합니다.',
      },
    ],
  },
  {
    id: 'paper.raft',
    title: 'Raft: 이해하기 쉬운 합의 알고리즘',
    englishTerm: 'Raft, Leader Election, Term, Log Replication, Commit Index, Log Matching',
    domain: '11-classic-cs-papers',
    subdomain: 'consensus-papers',
    difficulty: 5,
    frequency: 5,
    elevatorPitch:
      'Raft는 리더 선출, 로그 복제, 안전성의 세 문제로 합의를 분해해, 과반수 쿼럼과 term·로그 인덱스 규칙으로 분산 노드의 상태 기계를 일관되게 복제하는 알고리즘이다.',
    whyNeeded:
      '분산 시스템에서 여러 노드가 같은 순서로 같은 명령을 적용해야 장애 후에도 상태가 일치한다. Paxos는 강력하지만 이해·구현이 어려워, Raft는 명확한 규칙과 리더 중심 설계로 실무 구현(etcd, Consul, TiKV)을 가능하게 했다.',
    mechanismMd: `1. **상태**: 모든 노드는 Follower, Candidate, Leader 중 하나다. 시간은 단조 증가하는 term으로 구분한다.
2. **선출**: Follower가 election timeout 동안 heartbeat를 못 받으면 term을 올리고 Candidate가 되어 과반수 투표를 요청한다. 과반수를 얻으면 Leader가 된다. split vote는 랜덤 timeout으로 완화한다.
3. **로그 복제**: Leader가 클라이언트 명령을 로그에 append하고 \`AppendEntries\`로 follower에 전파한다. 과반수가 저장하면 commit하고 상태 기계에 적용한다.
4. **로그 매칭**: \`(term, index)\`가 같은 엔트리는 그 앞의 로그도 모두 같다. Leader는 follower의 로그를 덮어써 불일치를 복구한다.
5. **안전성**: Leader는 자신의 term에서 commit된 엔트리만 commit 후보로 삼고, 선거 제한으로 로그가 뒤처진 후보는 당선되기 어렵다.
6. **멤버 변경**: joint consensus 또는 single-server 변경으로 과반수 안전성을 유지한다.`,
    comparisonMd: `| 역할 | 책임 | 핵심 규칙 |
| :--- | :--- | :--- |
| Follower | 수동 복제 | heartbeat 대기 |
| Candidate | 선출 요청 | 과반수 필요 |
| Leader | 로그 append/전파 | term당 1명 |
| Term | 논리 시간 | 높은 term 우선 |
| Commit index | 적용 지점 | 과반수 저장 |
| Log matching | 일관성 | term+index 동일 → prefix 동일 |`,
    codeExampleMd: `\`\`\`text
Leader(term=5) log: [1,2,3,4]
Follower log:       [1,2,9]
AppendEntries(prev=2, entries=[3,4]) → follower가 9를 덮어씀
과반수 ack → commit index 4 → 상태 기계 적용
\`\`\``,
    misconceptions: [
      {
        wrong: 'Raft는 리더가 있으므로 단일 장애점이다.',
        actual:
          '리더 장애 시 election timeout 후 새 리더를 선출한다. 다만 선출 동안 쓰기 지연이 발생한다. 읽기는 리더 확인/lease로 일관성을 유지한다.',
        whyConfusing: '리더 중심 구조를 SPOF로 오해하기 쉽다.',
      },
      {
        wrong: '과반수 저장 없이도 commit할 수 있다.',
        actual:
          '과반수 쿼럼이 저장해야 commit한다. 그래야 리더 교체 후에도 해당 엔트리가 살아남을 가능성이 보장된다.',
        whyConfusing: '단일 노드 로그 append와 commit을 혼동하기 때문이다.',
      },
      {
        wrong: 'term이 높으면 로그도 최신이다.',
        actual:
          'term이 높아도 로그가 짧을 수 있다. 선거 제한은 “후보의 마지막 로그가 적어도 유권자만큼 최신”일 것을 요구한다.',
        whyConfusing: 'term을 타임스탬프처럼 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 네트워크 분할에서 소수파 리더는 commit하지 못하고, 새 리더가 선출되면 이전 미커밋 엔트리는 덮어써질 수 있다.
- PreVote/CheckQuorum은 불안정한 네트워크에서 불필요한 선거를 줄인다.
- 멤버 변경 중 과반수 계산을 잘못하면 split-brain 위험이 생긴다.`,
    rubric: [
      'Raft의 세 하위 문제(선출, 복제, 안전성)를 설명했는가',
      '과반수 쿼럼과 commit 조건을 설명했는가',
      '로그 매칭 속성과 불일치 복구를 설명했는가',
      '리더 장애 시 동작과 선거 제한을 설명했는가',
    ],
    tags: ['raft', 'consensus', 'leader-election', 'log-replication', 'paper', 'etcd'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/raft.md' }],
    prerequisites: ['be.consensus-raft-paxos', 'be.time-clocks-ordering'],
    related: ['paper.paxos', 'paper.spanner', 'be.idempotency-retry'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'Raft에서 Leader가 로그 엔트리를 commit할 수 있는 조건으로 가장 알맞은 것은?',
        choices: [
          {
            key: '1',
            text: '자신의 로컬 디스크에 저장했을 때',
            distractorReason: '로컬 저장만으로는 장애 시 사라질 수 있어요.',
          },
          { key: '2', text: '과반수 노드가 해당 엔트리를 저장했을 때', distractorReason: null },
          {
            key: '3',
            text: '모든 노드가 응답했을 때',
            distractorReason: '모든 노드가 필요하지 않고 과반수면 돼요.',
          },
          {
            key: '4',
            text: '다음 term이 시작됐을 때',
            distractorReason: 'term 시작과 commit은 별개예요.',
          },
          {
            key: '5',
            text: '클라이언트가 ack를 보냈을 때',
            distractorReason: '클라이언트 ack는 commit 조건이 아니에요.',
          },
        ],
        correctAnswer: '2',
        hint: '장애를 견디려면 몇 개의 복제본이 필요할까요?',
        rubric: ['과반수 쿼럼 저장이 commit 조건임을 식별했는가'],
        explanationMd:
          '정답은 2번입니다. 과반수가 엔트리를 저장해야 commit할 수 있습니다. 그래야 리더가 교체되어도 과반수 교집합으로 해당 엔트리가 남습니다.',
      },
      {
        stage: 3,
        type: 'open_ended',
        stem: 'Raft가 “로그가 뒤처진 후보”의 당선을 막는 이유를 안전성 관점에서 설명해 보세요.',
        correctAnswer:
          '뒤처진 후보가 당선되면 이미 commit된 엔트리를 덮어쓸 수 있어 상태 기계 일관성이 깨집니다. 그래서 유권자는 자신보다 최신 로그를 가진 후보에게만 투표합니다.',
        rubric: [
          'commit된 엔트리 보존이 핵심임을 설명했는가',
          '선거 제한(최신 로그 조건)을 설명했는가',
          '상태 기계 일관성과 연결했는가',
        ],
        explanationMd:
          'Raft의 선거 제한은 후보의 마지막 로그 term/index가 유권자보다 최신일 때만 투표하게 합니다. 이 규칙이 없으면 뒤처진 리더가 과반수를 얻어 commit된 로그를 덮어쓸 수 있습니다.',
      },
    ],
  },
  {
    id: 'paper.paxos',
    title: 'Paxos: 분산 합의의 원형',
    englishTerm: 'Paxos, Proposer, Acceptor, Learner, Quorum, Multi-Paxos',
    domain: '11-classic-cs-papers',
    subdomain: 'consensus-papers',
    difficulty: 5,
    frequency: 4,
    elevatorPitch:
      'Paxos는 제안자(Proposer)·수락자(Acceptor)·학습자(Learner) 역할과 과반수 쿼럼의 2단계(Prepare/Accept)로, 일부 노드 장애에도 하나의 값에 합의하게 하는 분산 합의 알고리즘이다.',
    whyNeeded:
      '복제 상태 기계, 분산 락, 리더 선출의 핵심은 “여러 노드가 하나의 값/순서에 동의”하는 것이다. Paxos는 이 문제의 안전성 증명과 한계를 이해하는 기준점이며, Raft·Zab·Spanner의 이론적 토대다.',
    mechanismMd: `1. **역할**: Proposer가 값을 제안하고, Acceptor가 투표하며, Learner가 결정된 값을 학습한다. 한 노드가 여러 역할을 겸할 수 있다.
2. **Prepare 단계**: Proposer가 \`(n)\`을 보내면 Acceptor는 \`n\`보다 큰 제안만 약속하고, 이미 수락한 값이 있으면 함께 반환한다.
3. **Accept 단계**: Proposer가 과반수의 약속을 받으면 \`(n, value)\`를 제안한다. Acceptor는 약속을 깨지 않는 선에서 수락한다. 과반수가 수락하면 결정된다.
4. **안전성**: 두 개의 서로 다른 값이 결정될 수 없도록, 과반수 교집합과 “더 높은 제안 번호” 규칙을 사용한다.
5. **Liveness**: 두 Proposer가 번갈아 더 높은 번호를 내면 livelock이 발생할 수 있다. 랜덤 백오프나 리더( distinguished proposer)로 완화한다.
6. **Multi-Paxos**: 리더를 선출해 Prepare를 생략하고 연속된 로그 슬롯에 Accept만 반복해 처리량을 높인다.`,
    comparisonMd: `| 단계 | 메시지 | 목적 |
| :--- | :--- | :--- |
| Prepare | \`(n)\` | 더 높은 번호 약속, 기수락 값 수집 |
| Promise | \`(n, accepted?)\` | 이전 제안 차단 |
| Accept | \`(n, value)\` | 값 수락 요청 |
| Accepted | \`(n)\` | 과반수 확인 |
| Learn | 결정 값 전파 | 상태 기계 적용 |
| Multi-Paxos | 리더 + 연속 슬롯 | 처리량 향상 |`,
    codeExampleMd: `\`\`\`text
Proposer A: Prepare(5) → 과반수 Promise
Proposer B: Prepare(6) → 과반수 Promise (A보다 높음)
A: Accept(5, X) → Acceptor는 6을 약속했으므로 거부
B: Accept(6, Y) → 과반수 Accepted → Y 결정
A는 Y를 학습하고 재시도
\`\`\``,
    misconceptions: [
      {
        wrong: 'Paxos는 리더가 없어도 항상 빠르게 결정된다.',
        actual:
          '안전성은 보장하지만 경쟁하는 Proposer가 많으면 livelock으로 지연될 수 있다. Multi-Paxos는 리더로 이 문제를 완화한다.',
        whyConfusing: '“합의 알고리즘”이면 항상 종료된다고 생각하기 쉽다.',
      },
      {
        wrong: '과반수가 아니라 모든 Acceptor가 동의해야 한다.',
        actual:
          '과반수 쿼럼이면 충분하다. 모든 노드를 요구하면 가용성이 떨어지고, 한 노드 장애로 진행이 막힌다.',
        whyConfusing: '강한 일관성 = 전원 동의로 오해하기 쉽다.',
      },
      {
        wrong: 'Paxos는 로그 순서까지 자동으로 정해 준다.',
        actual:
          '기본 Paxos는 단일 값 합의다. 연속된 로그/명령 순서는 Multi-Paxos의 슬롯 설계가 필요하다.',
        whyConfusing: 'Raft와 같은 로그 복제 알고리즘으로 생각하기 때문이다.',
      },
    ],
    edgeCasesMd: `- 네트워크 분할에서 과반수가 없는 쪽은 결정을 진행할 수 없다(가용성 희생).
- Acceptor의 영속 저장이 깨지면 안전성이 위협받으므로 fsync가 중요하다.
- 구성 변경 중 쿼럼이 겹치지 않으면 두 결정이 생길 수 있어 joint configuration이 필요하다.`,
    rubric: [
      'Prepare/Accept 2단계와 과반수 역할을 설명했는가',
      '더 높은 제안 번호 규칙이 안전성을 지키는 이유를 설명했는가',
      'livelock과 Multi-Paxos 리더의 필요성을 설명했는가',
      '단일 값 합의와 로그 복제의 차이를 설명했는가',
    ],
    tags: ['paxos', 'consensus', 'quorum', 'multi-paxos', 'paper', 'distributed'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/paxos.md' }],
    prerequisites: ['be.consensus-raft-paxos'],
    related: ['paper.raft', 'paper.spanner'],
  },
  {
    id: 'paper.spanner',
    title: 'Spanner: TrueTime과 외부 일관성',
    englishTerm: 'Spanner, TrueTime, Externally Consistent, Paxos Group, Two-Phase Commit',
    domain: '11-classic-cs-papers',
    subdomain: 'consensus-papers',
    difficulty: 5,
    frequency: 4,
    elevatorPitch:
      'Spanner는 TrueTime API가 제공하는 불확실성 구간을 이용해 전 세계 분산 데이터베이스에서 외부 일관성(linearizability) 있는 트랜잭션과 스냅샷 읽기를 구현한다.',
    whyNeeded:
      '지리적으로 분산된 DB에서 “내가 쓴 값을 다음 읽기에서 반드시 본다”를 보장하려면 시계 오차를 다뤄야 한다. Spanner는 시계 불확실성을 숨기지 않고 트랜잭션 대기로 흡수해 강한 일관성을 달성하는 설계를 보여 준다.',
    mechanismMd: `1. **TrueTime**: \`TT.now()\`가 \`[earliest, latest]\` 구간을 반환한다. GPS/원자시계로 구간을 작게 유지하고, \`TT.after(t)\`로 “t가 확실히 과거”인지 확인한다.
2. **Paxos 그룹**: 데이터를 tablet으로 나누고 각 tablet을 Paxos 복제 그룹으로 관리한다. 리더가 쓰기를 조정한다.
3. **읽기-쓰기 트랜잭션**: 여러 Paxos 그룹에 걸치면 2PC를 사용한다. 커밋 타임스탬프 \`s = TT.now().latest\`를 정하고, \`TT.after(s)\`가 true가 될 때까지 기다린 뒤 커밋을 노출한다(commit-wait).
4. **외부 일관성**: 커밋 대기로 인해 이후 시작하는 트랜잭션은 반드시 \`s\` 이후 시간을 가지므로, 인과 순서가 전 세계적으로 보장된다.
5. **스냅샷 읽기**: \`s\` 시점의 consistent snapshot을 읽을 수 있어 잠금 없는 읽기와 백업이 가능하다.
6. **비용**: commit-wait 지연(수 ms~수십 ms)과 시계 인프라 비용을 지불한다.`,
    comparisonMd: `| 기능 | 구현 | 트레이드오프 |
| :--- | :--- | :--- |
| 단일 tablet 쓰기 | Paxos 리더 | 리더 장애 시 선출 |
| 다중 tablet 쓰기 | 2PC + Paxos | 조정자 장애 복구 |
| 외부 일관성 | TrueTime + commit-wait | 지연 증가 |
| 스냅샷 읽기 | 타임스탬프 | 오래된 스냅샷 GC |
| 글로벌 순서 | 시계 구간 | 인프라 의존 |`,
    codeExampleMd: `\`\`\`text
TT.now() = [100, 107]  // 7ms 불확실성
commit timestamp s = 107
TT.after(107)가 true가 될 때까지 대기 (약 7ms)
→ 이후 트랜잭션은 s보다 큰 타임스탬프를 받음
→ “쓴 뒤 읽으면 반드시 보인다” 보장
\`\`\``,
    misconceptions: [
      {
        wrong: 'Spanner는 시계가 완벽히 동기화되어 있어 강한 일관성을 얻는다.',
        actual:
          '시계는 여전히 오차가 있다. TrueTime이 오차 구간을 명시하고, commit-wait로 그 구간을 기다려 안전성을 얻는다.',
        whyConfusing: '“원자시계를 쓴다”는 설명만 듣기 때문이다.',
      },
      {
        wrong: 'Spanner는 CAP에서 CA다.',
        actual:
          '네트워크 분할 시 일관성과 가용성 중 일관성을 선택하는 CP 계열이다. 분할된 소수 쪽은 쓰기를 진행할 수 없다.',
        whyConfusing: '강한 일관성과 높은 가용성을 동시에 얻는 것처럼 홍보되기 때문이다.',
      },
      {
        wrong: '모든 읽기가 commit-wait 지연을 겪는다.',
        actual:
          '쓰기 커밋 경로가 주로 지연을 겪고, 읽기는 스냅샷/리더 읽기로 지연을 줄일 수 있다. 트랜잭션 특성에 따라 비용이 다르다.',
        whyConfusing: '“외부 일관성”을 모든 작업의 동일 비용으로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- TrueTime 구간이 커지면 commit-wait가 길어져 처리량이 떨어진다.
- 2PC 조정자 장애 시 참여자가 락을 오래 잡을 수 있어 복구 설계가 중요하다.
- 글로벌 스냅샷은 오래된 버전 GC 정책과 충돌할 수 있다.`,
    rubric: [
      'TrueTime의 불확실성 구간과 commit-wait를 설명했는가',
      'Paxos 그룹과 2PC의 역할 분담을 설명했는가',
      '외부 일관성과 인과 순서의 관계를 설명했는가',
      '지연·인프라 비용 트레이드오프를 설명했는가',
    ],
    tags: ['spanner', 'truetime', 'external-consistency', '2pc', 'paxos', 'paper', 'newsql'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'distributed_systems/spanner.md' }],
    prerequisites: ['paper.paxos', 'db.acid-mvcc-isolation'],
    related: ['paper.raft', 'db.replication-sharding'],
  },
  {
    id: 'paper.end-to-end-argument',
    title: 'End-to-End Argument',
    englishTerm: 'End-to-End Argument, Function Placement, Reliability, Checksum',
    domain: '11-classic-cs-papers',
    subdomain: 'networking-papers',
    difficulty: 3,
    frequency: 3,
    elevatorPitch:
      'End-to-End Argument는 어떤 기능(신뢰성·보안·중복 제거 등)은 네트워크 중간이 아니라 통신의 양 끝점에서 완전하게 구현해야 한다는 설계 원칙이다.',
    whyNeeded:
      '중간 계층이 모든 것을 보장한다고 가정하면, 그 가정이 깨질 때 애플리케이션이 데이터 손상·중복·보안 문제를 겪는다. 이 원칙은 “어디에 기능을 둘 것인가”를 판단하는 기준을 제공한다.',
    mechanismMd: `1. **기본 논리**: 파일 전송의 신뢰성을 예로 들면, 중간 노드가 패킷을 재전송해도 최종 호스트의 디스크 쓰기·애플리케이션 처리까지 보장하지 못한다. 결국 양 끝점이 checksum과 재시도로 완전성을 확인해야 한다.
2. **중간 기능의 가치**: 완전한 end-to-end 검사가 있어도 중간 계층의 checksum/재전송은 성능·비용을 줄이는 보조 수단이 될 수 있다. 원칙은 “중간 기능을 없애라”가 아니라 “최종 보장을 중간에 위임하지 말라”이다.
3. **보안**: 암호화는 중간 프록시가 아니라 통신 당사자 간에 종단간으로 해야 중간자·프록시 신뢰 문제를 줄인다.
4. **중복 제거/압축**: 중간에서 최적화할 수 있지만, 끝점이 최종 무결성을 검증해야 한다.
5. **설계 질문**: “이 기능이 실패하면 누가 최종적으로 책임지는가?” → 그 주체가 끝점이면 끝점에 완전한 검사를 둔다.`,
    comparisonMd: `| 기능 | 중간 계층 | 끝점 |
| :--- | :--- | :--- |
| 재전송 | 성능 최적화 | 최종 신뢰성 |
| 체크섬 | 빠른 감지 | 최종 무결성 |
| 암호화 | 홉 보안 | 종단간 보안 |
| 중복 제거 | 대역폭 절감 | 정확성 보장 |
| 인증 | 프록시 인증 | 사용자 인증 |`,
    codeExampleMd: `\`\`\`text
[송신 앱] --checksum--> [라우터/프록시] --재전송--> [수신 앱]
수신 앱: checksum 검증 + 중복 제거 + 순서 복원
→ 중간이 실패해도 최종 데이터 무결성 보장
\`\`\``,
    misconceptions: [
      {
        wrong: 'End-to-End 원칙은 중간 계층의 모든 기능을 제거하라는 뜻이다.',
        actual:
          '중간 기능은 성능·비용 최적화로 유용할 수 있다. 다만 최종 보장은 끝점에 두어야 한다는 원칙이다.',
        whyConfusing: '“end-to-end로만 구현하라”로 과격하게 해석하기 쉽다.',
      },
      {
        wrong: 'TCP가 신뢰성을 보장하므로 애플리케이션 검증은 필요 없다.',
        actual:
          'TCP는 전송 구간의 바이트 순서·무결성을 보장하지만, 애플리케이션 수준의 의미·중복·재시작·프록시 변조까지 보장하지 않는다. 필요한 경우 앱 체크섬/멱등성이 필요하다.',
        whyConfusing: 'TCP의 신뢰성을 end-to-end 전체 보장으로 확장하기 때문이다.',
      },
      {
        wrong: 'TLS를 종료하는 프록시가 있어도 종단간 보안은 그대로다.',
        actual:
          '프록시가 TLS를 종료하면 그 지점에서 평문이 노출된다. 진짜 종단간 보안이 필요하면 프록시가 내용을 볼 수 없어야 한다.',
        whyConfusing: 'TLS라는 이름만 보고 경로 전체가 암호화된다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- CDN/프록시 캐시는 end-to-end 무결성 검증과 충돌할 수 있어 캐시 키·서명 설계가 필요하다.
- IoT/저전력 환경에서는 끝점 검증 비용이 커 중간 최적화와 균형을 잡는다.
- 규제 환경에서는 중간 감사 로그가 필요해 종단간 암호화와 충돌할 수 있다.`,
    rubric: [
      'End-to-End 원칙의 핵심 질문(최종 보장 주체)을 설명했는가',
      '중간 기능이 보조 최적화로 유효함을 설명했는가',
      'TCP 신뢰성과 애플리케이션 수준 보장의 차이를 설명했는가',
      'TLS 종료 프록시의 보안 함의를 설명했는가',
    ],
    tags: ['end-to-end', 'design-principle', 'reliability', 'security', 'paper', 'networking'],
    sources: [{ repo: 'papers-we-love/papers-we-love', path: 'networking/end-to-end-argument.md' }],
    related: ['net.tcp-reliability-flow-control', 'sec.tls-handshake'],
  },
];
