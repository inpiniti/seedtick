import type { CuratedAtom } from './types.ts';

export const BACKEND_ATOMS: CuratedAtom[] = [
  {
    id: 'be.cap-pacelc',
    title: 'CAP 정리와 PACELC',
    englishTerm: 'CAP Theorem, Consistency, Availability, Partition Tolerance, PACELC, Latency',
    domain: '07-backend-distributed-systems',
    subdomain: 'consistency-cap-pacelc',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'CAP은 네트워크 분할 시 일관성(C)과 가용성(A)을 동시에 완벽히 보장할 수 없다는 정리이고, PACELC는 분할이 없을 때도 일관성과 지연 시간 사이의 트레이드오프가 존재한다고 확장한다.',
    whyNeeded:
      '분산 시스템 설계에서 “무엇을 포기할 것인가”를 명시해야 한다. CAP을 오해하면 “CA 시스템” 같은 존재하지 않는 선택지를 고르거나, 실제 지연 문제를 놓친다.',
    mechanismMd: `1. **C(Consistency)**: 모든 노드가 같은 시점에 같은 값을 본다(선형화 가능성에 가까운 강한 일관성).
2. **A(Availability)**: 모든 요청이 성공/실패 응답을 받는다. 일부 노드가 죽어도 서비스가 응답한다.
3. **P(Partition Tolerance)**: 노드 간 메시지 손실/지연이 있어도 시스템이 동작한다.
4. 네트워크 분할은 피할 수 없으므로 실제 선택은 P를 전제로 CP(분할 시 일관성 우선, 일부 요청 실패) 또는 AP(분할 시 가용성 우선, 충돌 허용)다.
5. **PACELC**: Partition이 있으면 A/C를, Else(정상)이면 Latency(L)와 Consistency(C)를 선택한다.
6. 예: DynamoDB는 PA/EL 성향(가용성·지연 우선, 조정 가능한 일관성), Spanner는 PC/EC(강한 일관성, 높은 지연).
7. **중요**: CAP의 C는 트랜잭션 ACID의 C와 다르다. CAP의 C는 복제본 간 관측 일관성이다.`,
    comparisonMd: `| 시스템 성향 | 분할 시 | 정상 시 | 예 |
| :--- | :--- | :--- | :--- |
| CP/EC | 일관성 | 일관성 | Spanner, etcd |
| AP/EL | 가용성 | 지연 | DynamoDB, Cassandra |
| AP/EC | 가용성 | 일관성 | 일부 조정 가능 시스템 |`,
    codeExampleMd: `\`\`\`text
쓰기 요청 -> 리더 노드 -> 복제본에 전파
- quorum W + R > N이면 강한 일관성에 가까운 읽기 가능
- W=1, R=1이면 빠르지만 오래된 값 가능
예: N=3, W=2, R=2 => W+R=4 > 3
\`\`\`

동적 quorum으로 읽기/쓰기 일관성과 지연을 조정할 수 있다.`,
    misconceptions: [
      {
        wrong: 'CAP에서 CA 시스템을 선택할 수 있다.',
        actual:
          '분산 시스템에서는 네트워크 분할이 반드시 발생하므로 P를 포기할 수 없다. 단일 노드 시스템에서만 C/A를 논할 수 있다.',
        whyConfusing: '세 가지 중 두 개를 고르는 그림으로 배우기 때문이다.',
      },
      {
        wrong: 'CAP의 C는 ACID의 C와 같다.',
        actual:
          'CAP의 C는 복제본 간 선형화 가능성이고, ACID의 C는 트랜잭션 제약/불변식이다. 이름만 같다.',
        whyConfusing: '둘 다 “일관성”으로 번역되기 때문이다.',
      },
      {
        wrong: '분할이 없으면 CAP 트레이드오프가 없다.',
        actual:
          '정상 상황에서도 강한 일관성을 위해 조정 비용을 지불하면 지연이 늘어난다. PACELC가 이 부분을 다룬다.',
        whyConfusing: 'CAP만 배우면 분할 시에만 고민하면 된다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 선형화 가능성(linearizability)과 직렬화 가능성(serializability)은 다른 개념이다.
- 최종 일관성은 “언젠가 같아진다”는 약한 보장으로, 수렴 시간과 충돌 해결 규칙이 필요하다.
- 읽기-your-writes 같은 세션 보장은 전역 강한 일관성 없이도 구현할 수 있다.`,
    rubric: [
      'CAP의 C와 ACID의 C를 구분했는가',
      '분할 시 CP/AP 선택의 실제 의미를 설명했는가',
      'PACELC로 정상 시 지연-일관성 트레이드오프를 설명했는가',
    ],
    tags: ['backend', 'distributed', 'cap', 'pacelc', 'consistency', 'availability'],
    sources: [
      { repo: 'papers-we-love', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['be.consensus-raft', 'be.consistency-models'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'CAP 정리에 대한 설명으로 가장 정확한 것은?',
        choices: [
          {
            key: '1',
            text: '분산 시스템은 C, A, P 중 두 가지만 항상 선택할 수 있다',
            distractorReason: '분할은 피할 수 없어 P를 전제로 C/A를 선택해요.',
          },
          {
            key: '2',
            text: '네트워크 분할 시 일관성과 가용성 사이에서 선택해야 한다',
            distractorReason: null,
          },
          {
            key: '3',
            text: 'CAP의 C는 ACID의 Consistency와 같다',
            distractorReason: '이름만 같고 의미가 달라요.',
          },
          {
            key: '4',
            text: '최종 일관성은 CAP의 C를 완벽히 만족한다',
            distractorReason: '최종 일관성은 약한 보장이에요.',
          },
          {
            key: '5',
            text: '분할이 없으면 지연과 일관성 트레이드오프가 없다',
            distractorReason: 'PACELC가 이 트레이드오프를 설명해요.',
          },
        ],
        correctAnswer: '2',
        hint: '분할은 선택이 아니라 전제예요.',
        explanationMd:
          '정답은 2번입니다. 네트워크 분할은 불가피하므로 P를 전제로, 분할 시 일관성을 우선할지 가용성을 우선할지 선택합니다.',
      },
    ],
  },
  {
    id: 'be.consensus-raft',
    title: 'Raft 합의 알고리즘',
    englishTerm: 'Raft, Leader Election, Log Replication, Term, Quorum, Commit Index',
    domain: '07-backend-distributed-systems',
    subdomain: 'consensus-raft-paxos',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'Raft는 리더 선출, 로그 복제, 안전한 커밋 규칙을 분리해 이해하기 쉽게 만든 합의 알고리즘으로, 과반수 quorum의 동의로 리더를 정하고 로그를 복제한다.',
    whyNeeded:
      'etcd, Consul, CockroachDB, Kafka KRaft 등 많은 시스템이 Raft를 사용한다. 리더 장애, 분할, 로그 불일치 상황에서 어떻게 안전성을 지키는지 알아야 운영과 장애 분석이 가능하다.',
    mechanismMd: `1. **상태**: 모든 노드는 Follower, Candidate, Leader 중 하나다. 시간은 term(임기)으로 구분된다.
2. **리더 선출**: Follower가 election timeout 동안 heartbeat를 못 받으면 term을 올리고 Candidate가 되어 RequestVote를 보낸다. 과반수의 투표를 받으면 Leader가 된다.
3. **로그 복제**: 클라이언트 요청은 Leader가 로그 엔트리로 append하고, AppendEntries로 Follower에 복제한다. 과반수가 저장하면 commit으로 간주하고 상태 머신에 적용한다.
4. **안전성**: Leader는 자신의 로그에 있는 엔트리만 commit한다. 선거 제한으로 로그가 더 최신인 후보만 리더가 될 수 있다.
5. **로그 불일치**: AppendEntries의 prevLogIndex/prevLogTerm이 맞지 않으면 Follower는 거절하고, Leader는 인덱스를 되돌려 일치 지점을 찾는다.
6. **분할**: 과반수가 없는 쪽은 리더를 선출하지 못하고 쓰기를 받지 않는다. 과반수 쪽만 진행한다.
7. **멤버 변경**: joint consensus 또는 단일 노드 변경으로 quorum이 깨지지 않게 한다.`,
    comparisonMd: `| 구분 | Raft | Paxos |
| :--- | :--- | :--- |
| 이해 난이도 | 상대적으로 쉬움 | 어려움 |
| 리더 | 강한 리더 | 리더 선택적 |
| 로그 | 연속 로그 복제 | 상태 값 합의 |
| 사용 | etcd, Consul | Chubby, Spanner 계열 |`,
    codeExampleMd: `\`\`\`text
N=5 클러스터
- quorum = 3
- 리더 1 + 팔로워 2가 로그를 저장하면 commit
- 리더 장애 시 남은 4대 중 3대가 새 리더 선출
- 2대만 남으면 quorum 미달로 쓰기 불가 (가용성 희생, 일관성 유지)
\`\`\`

운영에서는 홀수 노드(3/5/7)를 사용하고, 리전 간 지연을 고려해 배치한다.`,
    misconceptions: [
      {
        wrong: 'Raft는 리더가 죽어도 즉시 쓰기를 계속 받는다.',
        actual:
          '새 리더가 선출되고 로그를 따라잡을 때까지 쓰기가 중단되거나 실패한다. election timeout 동안 지연이 발생한다.',
        whyConfusing: '복제본이 있으면 무중단이라고 생각하기 쉽다.',
      },
      {
        wrong: '과반수만 있으면 어떤 노드든 리더가 될 수 있다.',
        actual:
          '로그가 최신인 후보만 리더가 될 수 있다. 오래된 로그를 가진 노드가 리더가 되면 커밋된 데이터를 잃을 수 있기 때문이다.',
        whyConfusing: '단순 다수결로 생각하기 쉽다.',
      },
      {
        wrong: 'Raft에서 commit은 모든 복제본에 저장되었다는 뜻이다.',
        actual:
          '과반수에 저장되면 commit이다. 나머지 복제본은 나중에 따라잡는다. 모든 노드 저장을 기다리면 가용성이 크게 떨어진다.',
        whyConfusing: '“복제 = 전부 복사”로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 네트워크 지연이 election timeout보다 크면 불필요한 선거가 반복된다.
- 디스크 fsync 없이 로그를 저장하면 재시작 후 투표/커밋 안전성이 깨질 수 있다.
- ReadIndex/lease read로 리더의 읽기 일관성을 보장한다.`,
    rubric: [
      '리더 선출과 quorum의 역할을 설명했는가',
      '로그 복제와 commit 조건을 설명했는가',
      '분할 시 과반수 쪽만 진행하는 이유를 설명했는가',
    ],
    tags: ['backend', 'distributed', 'raft', 'consensus', 'etcd', 'quorum'],
    sources: [
      { repo: 'papers-we-love', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    prerequisites: ['be.cap-pacelc'],
    related: ['db.replication-sharding', 'be.consistency-models'],
  },
  {
    id: 'be.consistency-models',
    title: '일관성 모델: 선형화 가능성부터 최종 일관성까지',
    englishTerm:
      'Linearizability, Sequential Consistency, Causal Consistency, Eventual Consistency, Session Guarantees',
    domain: '07-backend-distributed-systems',
    subdomain: 'consistency-cap-pacelc',
    difficulty: 5,
    frequency: 3,
    elevatorPitch:
      '일관성 모델은 분산 복제본이 어떤 순서와 시점으로 값을 보여줄지에 대한 계약이며, 강한 모델일수록 조정 비용과 지연이 커진다.',
    whyNeeded:
      '“일관성”을 하나의 개념으로 뭉뚱그리면 요구사항을 잘못 설계한다. 사용자에게 필요한 보장이 read-your-writes인지, 인과 순서인지, 전역 선형화인지 구분해야 한다.',
    mechanismMd: `1. **선형화 가능성(Linearizability)**: 모든 연산이 실시간 순서를 존중하는 단일 순차 실행처럼 보인다. 가장 강한 단일 객체 일관성.
2. **순차 일관성(Sequential Consistency)**: 모든 프로세스가 같은 전역 순서를 보지만, 실시간 순서와 일치할 필요는 없다.
3. **인과 일관성(Causal Consistency)**: 인과적으로 관련된 연산의 순서는 모든 노드가 동일하게 본다. 동시 연산은 순서가 달라도 된다.
4. **최종 일관성(Eventual Consistency)**: 쓰기가 멈추면 언젠가 모든 복제본이 같은 값으로 수렴한다. 수렴 시간과 충돌 해결이 필요하다.
5. **세션 보장**: Read-your-writes, monotonic reads, writes-follow-reads. 사용자 세션 단위로 경험을 보장해 전역 강한 일관성 없이 UX를 지킨다.
6. **구현**: quorum, 리더 기반 순서, 벡터 시계, CRDT, 하이브리드 논리 시계.
7. **비용**: 강한 일관성은 왕복 조정과 가용성 희생을 요구한다. 약한 일관성은 충돌 해결과 복잡한 애플리케이션 로직을 요구한다.`,
    comparisonMd: `| 모델 | 순서 보장 | 비용 | 예 |
| :--- | :--- | :--- | :--- |
| 선형화 | 실시간 전역 순서 | 높음 | Spanner, etcd |
| 순차 | 전역 순서 | 중간 | 일부 공유 메모리 |
| 인과 | 인과 순서 | 중간 | 세션/CRDT |
| 최종 | 수렴만 | 낮음 | Dynamo, Cassandra |`,
    codeExampleMd: `\`\`\`text
사용자 A가 글을 쓰고 바로 자기 글을 읽는 경우:
- 전역 선형화 없이도 read-your-writes를 보장하려면
  쓰기 후 일정 시간 리더에서 읽거나,
  세션 토큰에 마지막 쓰기 버전을 담아 replica가 그 버전 이상을 기다리게 한다.
\`\`\`

제품 요구사항을 “강한 일관성”으로 뭉뚱그리지 말고 세션 보장으로 충분한지 먼저 확인한다.`,
    misconceptions: [
      {
        wrong: '최종 일관성은 데이터가 틀릴 수 있다는 뜻이다.',
        actual:
          '일시적으로 오래된 값을 볼 수 있지만, 쓰기가 멈추면 수렴한다. “영원히 틀린다”가 아니라 “언젠가 맞는다”는 약속이다.',
        whyConfusing: 'eventual을 “아마도”로 해석하기 쉽다.',
      },
      {
        wrong: '인과 일관성은 전역 순서를 보장한다.',
        actual:
          '인과적으로 연결된 연산만 순서를 보장한다. 동시에 발생한 독립 연산은 노드마다 순서가 다를 수 있다.',
        whyConfusing: '“일관성”이라는 단어 때문에 강한 모델로 오해하기 쉽다.',
      },
      {
        wrong: '세션 보장은 전역 일관성과 같은 것이다.',
        actual: '한 사용자 세션의 경험만 보장한다. 다른 사용자나 다른 세션은 다른 값을 볼 수 있다.',
        whyConfusing: '사용자 입장에서 일관되게 보이기 때문이다.',
      },
    ],
    edgeCasesMd: `- 벡터 시계는 인과 관계를 추적하지만 크기가 커질 수 있다.
- CRDT는 수렴을 보장하지만 모든 데이터 타입에 적용하기 어렵다.
- 분산 트랜잭션의 직렬화 가능성과 단일 객체 선형화는 서로 다른 축이다.`,
    rubric: [
      '선형화/순차/인과/최종 일관성을 구분했는가',
      '세션 보장이 전역 일관성과 다른 점을 설명했는가',
      '강한 일관성의 비용과 약한 일관성의 복잡성을 비교했는가',
    ],
    tags: ['backend', 'distributed', 'consistency', 'linearizability', 'crdt', 'session'],
    sources: [{ repo: 'papers-we-love', path: 'README.md' }],
    prerequisites: ['be.cap-pacelc'],
    related: ['be.consensus-raft', 'db.replication-sharding'],
  },
  {
    id: 'be.idempotency-retry',
    title: '멱등성과 안전한 재시도',
    englishTerm:
      'Idempotency, At-least-once, Exactly-once, Idempotency Key, Exponential Backoff, Jitter',
    domain: '07-backend-distributed-systems',
    subdomain: 'resilience-circuit-breaker',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      '멱등성은 같은 요청을 여러 번 처리해도 결과가 한 번 처리한 것과 같은 성질이며, 네트워크 재시도가 필수인 분산 시스템에서 중복 결제·중복 생성을 막는 핵심 설계다.',
    whyNeeded:
      '클라이언트 타임아웃, 메시지 재전달, 리더 failover로 같은 요청이 두 번 도착할 수 있다. “정확히 한 번”은 구현이 매우 어렵기 때문에, 최소 한 번 전달 + 멱등 처리로 정확히 한 번 효과를 만드는 것이 실무적이다.',
    mechanismMd: `1. **멱등 키**: 클라이언트가 고유 키를 생성해 요청에 포함한다. 서버는 키와 처리 결과를 저장하고, 같은 키가 오면 저장된 결과를 반환한다.
2. 저장은 요청 처리와 같은 트랜잭션/원자 연산으로 해야 한다. 키 저장과 결제가 분리되면 중복이 생긴다.
3. **자연 멱등 연산**: \`SET x = 5\`, \`DELETE WHERE id = 1\`는 반복해도 결과가 같다. \`x = x + 1\`, \`INSERT\`는 아니다.
4. **조건부 갱신**: \`UPDATE ... WHERE version = ?\`로 낙관적 락을 구현한다.
5. **메시지 큐**: at-least-once 전달이 일반적이므로 소비자가 멱등해야 한다. 중복 제거 테이블/TTL을 사용한다.
6. **재시도**: 지수 백오프 + jitter로 thundering herd를 피한다. 재시도 가능한 오류(5xx, 타임아웃)와 불가능한 오류(4xx)를 구분한다.
7. **정확히 한 번**: Kafka 트랜잭션처럼 브로커와 소비자 상태를 함께 커밋하는 특수한 경우에만 제한적으로 가능하다.`,
    comparisonMd: `| 전달 보장 | 의미 | 구현 |
| :--- | :--- | :--- |
| At-most-once | 최대 1회, 유실 가능 | 재시도 없음 |
| At-least-once | 최소 1회, 중복 가능 | ACK 후 재전송 |
| Exactly-once | 정확히 1회 | 트랜잭션/멱등성 조합 |`,
    codeExampleMd: `\`\`\`ts
// 멱등 결제 API의 개념적 흐름
async function charge(idempotencyKey: string, amount: number) {
  return db.transaction(async (tx) => {
    const existing = await tx.idempotency.findUnique({ where: { key: idempotencyKey } });
    if (existing) return existing.response;

    const payment = await tx.payment.create({ data: { amount } });
    await tx.idempotency.create({
      data: { key: idempotencyKey, response: payment },
    });
    return payment;
  });
}
\`\`\`

키는 충분히 오래 보관하고, 동시에 같은 키가 들어오면 유니크 제약으로 한쪽만 성공하게 한다.`,
    misconceptions: [
      {
        wrong: '재시도하면 정확히 한 번 처리된다.',
        actual:
          '재시도는 at-least-once를 만들기 쉽다. 정확히 한 번 효과를 얻으려면 멱등성 키나 트랜잭션이 필요하다.',
        whyConfusing: '“재시도 = 안전”으로 생각하기 쉽다.',
      },
      {
        wrong: 'GET은 항상 멱등이고 POST는 항상 비멱등이다.',
        actual:
          'HTTP 메서드의 멱등성은 규약일 뿐 구현이 보장하지 않는다. POST도 멱등 키로 멱등하게 만들 수 있고, GET도 부수 효과가 있으면 멱등이 아니다.',
        whyConfusing: '메서드 의미와 실제 구현을 혼동하기 쉽다.',
      },
      {
        wrong: '멱등 키는 짧은 TTL이면 충분하다.',
        actual:
          '재시도와 재전달이 TTL 이후에 발생하면 중복 처리된다. 비즈니스 허용 기간을 고려해 보관해야 한다.',
        whyConfusing: '캐시 TTL과 같은 감각으로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 동시에 같은 멱등 키가 오면 유니크 제약/락으로 한 요청만 처리해야 한다.
- 응답을 저장할 때 민감 정보는 암호화하거나 최소화한다.
- 재시도 폭주를 막기 위해 서킷 브레이커와 rate limit을 함께 사용한다.`,
    rubric: [
      '멱등성과 at-least-once/exactly-once의 관계를 설명했는가',
      '멱등 키 저장과 처리의 원자성이 왜 중요한지 설명했는가',
      '재시도 가능한 오류와 백오프/jitter를 설명했는가',
    ],
    tags: ['backend', 'idempotency', 'retry', 'queue', 'distributed', 'reliability'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    related: ['be.messaging-queues', 'be.resilience-patterns', 'db.transactions-isolation'],
  },
  {
    id: 'be.messaging-queues',
    title: '메시지 큐와 이벤트 스트리밍',
    englishTerm: 'Message Queue, Kafka, Partition, Consumer Group, Offset, Backpressure, DLQ',
    domain: '07-backend-distributed-systems',
    subdomain: 'messaging-queues',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      '메시지 큐는 생산자와 소비자를 비동기로 분리하고, 파티션과 소비자 그룹으로 처리량과 순서를 조절하며, 백프레셔·재처리·DLQ로 장애를 격리한다.',
    whyNeeded:
      '동기 호출만으로는 트래픽 폭주와 의존성 장애를 견디기 어렵다. 큐를 쓰면 버퍼링과 재처리가 가능하지만, 순서·중복·백프레셔·운영 복잡성이 생긴다.',
    mechanismMd: `1. **모델**: 큐(작업 분배)와 로그/스트림(append-only, 재처리 가능)이 있다. Kafka는 로그 모델이다.
2. **파티션**: 토픽을 파티션으로 나눠 병렬 처리한다. 파티션 내 순서만 보장되고, 파티션 간 순서는 보장되지 않는다.
3. **키 기반 파티셔닝**: 같은 키의 메시지를 같은 파티션에 보내 순서를 보장한다. 키 분포가 치우치면 핫 파티션이 생긴다.
4. **소비자 그룹**: 파티션을 소비자에게 할당한다. 소비자 수가 파티션 수를 넘으면 일부는 유휴 상태가 된다.
5. **오프셋**: 소비자가 어디까지 읽었는지 저장한다. 커밋 시점에 따라 at-least-once/at-most-once가 된다.
6. **백프레셔**: 소비자가 느리면 큐가 쌓인다. lag 모니터링, 오토스케일링, rate limit, 배치 처리가 필요하다.
7. **DLQ**: 반복 실패 메시지를 별도 큐로 보내 메인 흐름을 막지 않고 조사한다. 재처리 정책과 함께 설계한다.
8. **전달 보장**: 대부분 at-least-once이므로 소비자 멱등성이 필수다.`,
    comparisonMd: `| 구분 | 작업 큐 | 이벤트 로그 |
| :--- | :--- | :--- |
| 예 | RabbitMQ, SQS | Kafka, Kinesis |
| 메시지 소비 | 소비 후 삭제 | 오프셋 기반 재처리 |
| 순서 | 큐 단위 | 파티션 단위 |
| 적합 | 작업 분배 | 이벤트 스트리밍/CDC |`,
    codeExampleMd: `\`\`\`ts
// 소비자 멱등 처리의 뼈대
async function handle(message: Message) {
  if (await seen(message.id)) return; // 중복 제거
  await db.transaction(async (tx) => {
    await process(tx, message.payload);
    await markSeen(tx, message.id);
  });
}
\`\`\`

lag가 계속 증가하면 소비자 처리량, 파티션 수, 다운스트림 병목을 순서대로 확인한다.`,
    misconceptions: [
      {
        wrong: 'Kafka는 모든 메시지의 전역 순서를 보장한다.',
        actual:
          '파티션 내 순서만 보장한다. 전역 순서가 필요하면 파티션을 1개로 두거나 별도 순서 보장 계층이 필요하다.',
        whyConfusing: '로그가 순서대로 쌓이는 이미지 때문이다.',
      },
      {
        wrong: '소비자를 늘리면 무조건 처리량이 늘어난다.',
        actual:
          '파티션 수가 상한이다. 소비자가 파티션보다 많으면 유휴 소비자가 생긴다. 다운스트림 병목도 확인해야 한다.',
        whyConfusing: '수평 확장을 만능으로 생각하기 쉽다.',
      },
      {
        wrong: '메시지 큐는 정확히 한 번 전달을 기본 제공한다.',
        actual:
          '대부분 at-least-once다. exactly-once는 특정 브로커/트랜잭션 조합에서 제한적으로 제공되며, 소비자 멱등성이 여전히 중요하다.',
        whyConfusing: '마케팅 문구를 그대로 믿기 쉽다.',
      },
    ],
    edgeCasesMd: `- 소비자 리밸런싱 중에는 파티션 처리가 잠시 중단될 수 있다.
- 오래된 오프셋으로 재처리하면 다운스트림에 중복 부하가 간다.
- 보존 기간이 지난 메시지는 재처리할 수 없으므로 아카이브 정책이 필요하다.`,
    rubric: [
      '파티션과 소비자 그룹의 처리량/순서 관계를 설명했는가',
      'at-least-once와 소비자 멱등성의 필요성을 설명했는가',
      '백프레셔와 DLQ 운영 전략을 설명했는가',
    ],
    tags: ['backend', 'kafka', 'queue', 'streaming', 'consumer-group', 'backpressure'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['be.idempotency-retry', 'be.resilience-patterns'],
  },
  {
    id: 'be.resilience-patterns',
    title: '서킷 브레이커·벌크헤드·타임아웃',
    englishTerm: 'Circuit Breaker, Bulkhead, Timeout, Retry Storm, Fallback, Load Shedding',
    domain: '07-backend-distributed-systems',
    subdomain: 'resilience-circuit-breaker',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '장애 격리 패턴은 느린 의존성이 전체 시스템을 끌어내리지 않도록 타임아웃·재시도 제한·서킷 브레이커·벌크헤드·부하 차단으로 실패를 빠르게 격리한다.',
    whyNeeded:
      '마이크로서비스에서는 한 의존성의 지연이 스레드/커넥션을 고갈시켜 연쇄 장애를 만든다. “빨리 실패하고 격리한다”는 원칙이 없으면 작은 장애가 전체 중단으로 번진다.',
    mechanismMd: `1. **타임아웃**: 모든 원격 호출에 상한을 둔다. 너무 길면 자원이 묶이고, 너무 짧으면 정상 지연도 실패한다. p99를 기준으로 설정한다.
2. **재시도**: 일시 오류만 제한적으로 재시도한다. 지수 백오프 + jitter를 사용하고, 재시도 예산을 둔다. 재시도 폭주는 장애를 악화시킨다.
3. **서킷 브레이커**: Closed(정상) → Open(차단) → Half-Open(탐색) 상태. 연속 실패율이 임계치를 넘으면 Open으로 열어 빠르게 실패하고, 일정 시간 후 소량 요청으로 회복을 확인한다.
4. **벌크헤드**: 의존성/테넌트별로 스레드 풀·커넥션 풀을 분리해 한 곳의 고갈이 다른 곳에 전파되지 않게 한다.
5. **부하 차단(Load Shedding)**: 용량을 초과하면 낮은 우선순위 요청을 거절해 핵심 기능을 보호한다.
6. **Fallback**: 캐시된 값, 기본값, 축소 기능으로 응답한다. 단, 오래된 데이터임을 명시한다.
7. **관찰**: 회로 상태, 재시도 수, 타임아웃 수, 큐 대기를 메트릭으로 노출한다.`,
    comparisonMd: `| 패턴 | 막는 것 | 비용 |
| :--- | :--- | :--- |
| Timeout | 무한 대기 | 정상 요청 실패 가능 |
| Retry | 일시 오류 | 폭주 위험 |
| Circuit Breaker | 연쇄 장애 | 일시 기능 저하 |
| Bulkhead | 자원 고갈 전파 | 자원 분리 비용 |
| Load Shedding | 과부하 붕괴 | 일부 요청 거절 |`,
    codeExampleMd: `\`\`\`ts
const breaker = new CircuitBreaker(callPayment, {
  timeout: 2_000,
  errorThresholdPercentage: 50,
  resetTimeout: 30_000,
});

try {
  const result = await breaker.fire(order);
  return result;
} catch (error) {
  // Open 상태이거나 실패: 캐시된 결과/명시적 오류로 폴백
  return fallbackFromCache(order.id);
}
\`\`\`

서킷 브레이커는 “실패를 숨기는” 도구가 아니라 “빠르게 실패해 회복 시간을 벌는” 도구다.`,
    misconceptions: [
      {
        wrong: '재시도는 항상 가용성을 높인다.',
        actual:
          '과부하 상황에서 재시도는 부하를 증폭시켜 장애를 길게 만든다. 재시도 예산과 백오프가 필요하다.',
        whyConfusing: '일시 오류에는 효과적이기 때문이다.',
      },
      {
        wrong: '서킷 브레이커가 열리면 요청이 사라진다.',
        actual:
          '보통 즉시 실패 응답이나 폴백을 반환한다. 사용자에게 명시적 오류/축소 기능을 제공해야 한다.',
        whyConfusing: '차단을 무응답으로 생각하기 쉽다.',
      },
      {
        wrong: '타임아웃은 길게 잡을수록 안전하다.',
        actual:
          '긴 타임아웃은 느린 의존성이 스레드/커넥션을 오래 붙잡아 연쇄 장애를 만든다. 빠른 실패가 더 안전할 수 있다.',
        whyConfusing: '“기다리면 성공할 수도 있다”는 생각 때문이다.',
      },
    ],
    edgeCasesMd: `- 서킷 브레이커 임계치는 서비스별/의존성별로 달라야 한다. 전역 설정은 오탐을 만든다.
- 재시도와 멱등성이 함께 있어야 중복 부작용을 막을 수 있다.
- 헬스 체크가 의존성까지 확인하면 장애 시 모든 인스턴스가 동시에 빠질 수 있다.`,
    rubric: [
      '타임아웃·재시도·서킷 브레이커의 역할을 구분했는가',
      '재시도 폭주와 백오프/jitter의 필요성을 설명했는가',
      '벌크헤드와 부하 차단으로 장애를 격리하는 방법을 설명했는가',
    ],
    tags: ['backend', 'resilience', 'circuit-breaker', 'timeout', 'retry', 'bulkhead'],
    sources: [{ repo: 'the-book-of-secret-knowledge', path: 'README.md' }],
    related: ['be.idempotency-retry', 'db.redis-caching-patterns'],
  },
  {
    id: 'be.system-design-url-shortener',
    title: '시스템 설계: URL 단축 서비스',
    englishTerm: 'System Design, URL Shortener, Base62, ID Generation, Cache, Analytics',
    domain: '07-backend-distributed-systems',
    subdomain: 'system-design-cases',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      'URL 단축 서비스는 긴 URL을 짧은 키에 매핑하고, 읽기 폭주를 캐시와 CDN으로 흡수하며, 키 생성·충돌·만료·분석을 분리해 설계하는 대표적인 읽기 중심 시스템이다.',
    whyNeeded:
      '면접과 실무 모두에서 요구사항 분해, 읽기/쓰기 비율, 저장소 선택, 캐시, ID 생성, 장애 대응을 한 번에 설명하는 훈련이 된다.',
    mechanismMd: `1. **요구사항**: 짧은 URL 생성, 리다이렉트, 만료, 클릭 분석, 커스텀 별칭. 읽기:쓰기 비율은 보통 100:1 이상이다.
2. **키 생성**: 자동 증가 ID를 Base62로 인코딩하면 짧고 충돌이 없다. 분산 환경에서는 Snowflake/구간 할당으로 노드 간 충돌을 피한다.
3. **저장**: \`short_key -> long_url, owner, created_at, expires_at\` 매핑. 읽기가 많으므로 KV/캐시가 적합하다.
4. **리다이렉트**: 301(영구)은 브라우저가 캐시해 분석이 어렵고, 302(임시)는 매번 서버를 거쳐 분석에 유리하다.
5. **캐시**: 인기 키를 Redis/CDN 엣지에 캐시한다. negative caching으로 없는 키 폭주를 막는다.
6. **만료/삭제**: TTL 인덱스와 배치 정리. 삭제된 키는 404/410으로 응답한다.
7. **분석**: 리다이렉트 경로에서 비동기 이벤트를 큐에 넣어 집계한다. 응답 지연에 분석을 넣지 않는다.
8. **악용 방지**: 오픈 리다이렉트, 피싱 URL, rate limit, 도메인 평판 검사를 고려한다.`,
    comparisonMd: `| 선택 | 장점 | 단점 |
| :--- | :--- | :--- |
| Base62(ID) | 짧고 충돌 없음 | ID 예측 가능 |
| 랜덤 키 | 예측 어려움 | 충돌 확인 필요 |
| 해시(URL) | 같은 URL 재사용 | 충돌/길이 |
| 커스텀 별칭 | 브랜딩 | 중복/악용 |`,
    codeExampleMd: `\`\`\`text
POST /api/links { longUrl }
 -> 201 { shortUrl: "https://sho.rt/aB3xK9" }

GET /aB3xK9
 -> 302 Location: https://example.com/very/long/path

저장 예:
aB3xK9 -> { longUrl, ownerId, expiresAt, createdAt }
\`\`\`

키 충돌 시 재시도하고, 만료 키는 읽기 경로에서 즉시 404 처리한다.`,
    misconceptions: [
      {
        wrong: '301 리다이렉트가 항상 좋다.',
        actual:
          '브라우저/CDN이 캐시해 서버 부하를 줄이지만, 클릭 분석과 URL 변경이 어려워진다. 분석이 중요하면 302를 쓴다.',
        whyConfusing: '영구 리다이렉트가 더 “정석”처럼 보이기 때문이다.',
      },
      {
        wrong: '짧은 키는 해시만 쓰면 충돌이 없다.',
        actual: '해시는 충돌 가능성이 있다. 키 공간을 줄일수록 충돌 확인과 재생성이 필요하다.',
        whyConfusing: '해시를 유일 ID로 오해하기 쉽다.',
      },
      {
        wrong: '읽기 캐시만 있으면 쓰기 확장은 필요 없다.',
        actual:
          '생성 요청도 많아질 수 있고, 키 생성과 저장이 병목이 된다. 쓰기 경로의 확장과 ID 할당을 설계해야 한다.',
        whyConfusing: '읽기 중심이라는 말에 과도하게 집중하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 같은 긴 URL을 여러 사용자가 단축할 때 재사용할지 사용자별로 나눌지 정책이 필요하다.
- 악성 URL 신고/차단 파이프라인과 평판 API를 고려한다.
- 키 공간 고갈은 현실적으로 매우 크지만, 커스텀 별칭 공간은 별도로 관리한다.`,
    rubric: [
      '읽기/쓰기 비율과 캐시 전략을 설명했는가',
      '키 생성 방식과 충돌 처리/예측 가능성을 비교했는가',
      '301/302와 분석, 악용 방지를 함께 고려했는가',
    ],
    tags: ['backend', 'system-design', 'url-shortener', 'cache', 'base62', 'scalability'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
    ],
    related: ['db.redis-caching-patterns', 'be.cap-pacelc', 'net.cdn-load-balancing'],
  },
];
