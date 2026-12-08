import type { CuratedAtom } from './types.ts';

export const DESIGN_ATOMS: CuratedAtom[] = [
  {
    id: 'design.solid-principles',
    title: 'SOLID 원칙',
    englishTerm: 'SOLID: SRP, OCP, LSP, ISP, DIP',
    domain: '09-software-design-patterns',
    subdomain: 'solid-oop-fp',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'SOLID는 변경에 강한 객체 설계를 위해 책임 분리(SRP), 확장 개방·수정 폐쇄(OCP), 치환 가능성(LSP), 인터페이스 분리(ISP), 추상 의존(DIP)을 묶은 다섯 가지 설계 원칙이다.',
    whyNeeded:
      '요구사항은 반드시 바뀌고, 바뀔 때 한 곳만 고치면 되는 구조가 유지보수 비용을 결정한다. SOLID는 “어떤 변경이 어디로 번지는가”를 기준으로 의존 방향과 경계를 정하게 해 주며, 테스트 가능성과 교체 가능성도 함께 끌어올린다.',
    mechanismMd: `1. **SRP(단일 책임)**: 클래스를 “변경 이유” 기준으로 나눈다. 하나의 클래스가 비즈니스 규칙과 저장·표현을 동시에 담으면 서로 다른 이해관계자가 같은 파일을 건드리게 된다.
2. **OCP(개방-폐쇄)**: 새 기능은 기존 코드 수정이 아니라 새 구현 추가로 넣는다. 전략 인터페이스 뒤에 구현을 늘리는 방식이 대표적이다.
3. **LSP(리스코프 치환)**: 하위 타입은 상위 타입이 보장한 계약을 깨지 않아야 한다. 사전조건 강화, 사후조건 약화, 예외 추가는 치환성을 깨뜨린다.
4. **ISP(인터페이스 분리)**: 클라이언트가 쓰지 않는 메서드에 의존하지 않게 작은 인터페이스로 쪼갠다.
5. **DIP(의존 역전)**: 고수준 정책이 저수준 세부사항에 직접 의존하지 않고 추상에 의존한다. DB·HTTP·UI는 어댑터로 밀어낸다.

원칙은 서로 보완적이다. DIP를 적용하면 OCP가 쉬워지고, ISP는 SRP를 인터페이스 수준에서 실현하며, LSP는 다형성 교체의 안전 조건이 된다.`,
    comparisonMd: `| 원칙 | 핵심 질문 | 위반 신호 | 대표 리팩터링 |
| :--- | :--- | :--- | :--- |
| SRP | “이 클래스가 바뀌는 이유가 몇 개인가?” | 한 클래스에 검증·저장·렌더링이 섞임 | 책임별 클래스/모듈 분리 |
| OCP | “새 기능에 기존 분기가 늘어나는가?” | \`if (type === ...)\` 사슬 증가 | 전략·레지스트리·플러그인 |
| LSP | “하위 타입이 상위 계약을 지키는가?” | 하위에서 예외·no-op으로 계약 회피 | 상속 대신 합성, 계약 명시 |
| ISP | “클라이언트가 안 쓰는 메서드에 의존하는가?” | 거대 인터페이스, 빈 구현 | 역할 인터페이스 분리 |
| DIP | “정책이 DB/HTTP에 직접 붙어 있는가?” | 핵심 로직에 SDK import | 포트-어댑터, 주입 |`,
    codeExampleMd: `\`\`\`ts
interface DiscountPolicy {
  discount(amount: number): number;
}

class NoDiscount implements DiscountPolicy {
  discount(amount: number) { return amount; }
}

class CouponDiscount implements DiscountPolicy {
  constructor(private readonly rate: number) {}
  discount(amount: number) { return amount * (1 - this.rate); }
}

class Checkout {
  constructor(private readonly policy: DiscountPolicy) {}
  total(amount: number) { return this.policy.discount(amount); }
}
\`\`\`

할인 정책이 늘어도 \`Checkout\`은 수정하지 않는다(OCP). \`Checkout\`은 구체 클래스가 아니라 인터페이스에 의존한다(DIP).`,
    misconceptions: [
      {
        wrong: 'SOLID는 모든 클래스를 작게 쪼개라는 규칙이다.',
        actual:
          '응집도 있는 책임은 함께 두는 것이 맞다. SRP는 “작게”가 아니라 “변경 이유를 하나로” 만드는 원칙이고, 과도한 분리는 탐색 비용과 간접 호출만 늘린다.',
        whyConfusing: '단일 책임을 “단일 메서드”로 오해하기 쉽다.',
      },
      {
        wrong: '인터페이스만 만들면 DIP를 지킨 것이다.',
        actual:
          '의존 방향이 추상으로 향해야 한다. 고수준 모듈이 저수준 구현을 import하면서 인터페이스를 하나 끼워 넣는 것은 의존 역전이 아니다.',
        whyConfusing: '인터페이스 도입 자체를 목적으로 삼기 때문이다.',
      },
      {
        wrong: '상속이 있으면 LSP를 자동으로 만족한다.',
        actual:
          'LSP는 문법이 아니라 행위 계약의 문제다. 하위 타입이 상위 타입의 사전조건을 강화하거나 예외를 새로 던지면 치환 불가능하다.',
        whyConfusing: '컴파일 성공이 계약 준수로 보이기 때문이다.',
      },
    ],
    edgeCasesMd: `- 성능이 극도로 중요한 hot path에서는 추상화 비용을 측정하고, 필요하면 경계를 좁힌다.
- 프레임워크가 요구하는 상속 구조에서는 LSP 위반 가능성을 문서화하고 합성으로 우회한다.
- 마이크로서비스 경계를 나눌 때 SRP를 서비스 수준에 그대로 적용하면 분산 트랜잭션 비용이 폭발할 수 있다.`,
    rubric: [
      '다섯 원칙을 각각 한 문장으로 구분해 설명했는가',
      'SRP를 “변경 이유” 기준으로 설명했는가',
      'OCP와 DIP가 어떻게 연결되는지 예시로 설명했는가',
      'LSP 위반 사례(사전조건 강화, 예외 추가)를 들었는가',
    ],
    tags: ['solid', 'oop', 'srp', 'ocp', 'lsp', 'isp', 'dip', 'design'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    related: ['design.dependency-injection', 'design.strategy-state', 'design.coupling-cohesion'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: '결제 로직이 “쿠폰 종류가 추가될 때마다 if 문을 수정”하고 있다. 어떤 SOLID 원칙 위반에 가장 가까운가?',
        choices: [
          {
            key: '1',
            text: 'SRP — 결제 클래스가 너무 작다',
            distractorReason: '크기 문제가 아니라 변경 이유와 확장 방식의 문제예요.',
          },
          { key: '2', text: 'OCP — 새 기능마다 기존 분기를 수정하고 있다', distractorReason: null },
          {
            key: '3',
            text: 'LSP — 하위 타입이 계약을 깨고 있다',
            distractorReason: '상속 치환 문제가 아니라 확장 구조 문제예요.',
          },
          {
            key: '4',
            text: 'ISP — 인터페이스가 너무 작다',
            distractorReason: '인터페이스 분리와는 반대 상황이에요.',
          },
          {
            key: '5',
            text: 'DIP — 추상에 의존하고 있다',
            distractorReason: '추상 의존은 오히려 권장되는 방향이에요.',
          },
        ],
        correctAnswer: '2',
        hint: '“새 기능이 기존 코드 수정을 강제하는가”를 떠올려 보세요.',
        rubric: ['OCP 위반임을 식별했는가', '전략/레지스트리로 확장을 분리하는 방향을 설명했는가'],
        explanationMd:
          '정답은 2번입니다. 새 할인 정책마다 기존 조건문을 수정해야 한다면 OCP를 위반합니다. 정책 인터페이스 뒤에 구현을 추가하고, 팩토리/레지스트리에서 선택하게 바꾸면 기존 코드를 닫아 둘 수 있습니다.',
      },
      {
        stage: 3,
        type: 'open_ended',
        stem: '“인터페이스를 도입했는데도 DIP를 지킨 것이 아닌 경우”를 예를 들어 설명해 보세요.',
        correctAnswer:
          '고수준 모듈이 여전히 저수준 구현을 직접 import하거나 생성하면, 인터페이스가 있더라도 의존 방향은 저수준으로 향합니다. 구현 생성과 조립을 외부로 옮겨야 DIP입니다.',
        rubric: [
          '의존 방향이 추상으로 향해야 함을 설명했는가',
          '구현 생성/조립을 외부로 분리해야 함을 설명했는가',
          '인터페이스 존재만으로 DIP가 충족되지 않음을 지적했는가',
        ],
        explanationMd:
          'DIP의 핵심은 “추상이 존재하는가”가 아니라 “누가 누구를 아는가”입니다. 고수준 정책이 저수준 구현을 new 하거나 import하면 의존은 여전히 아래로 향합니다. 조립은 컴포지션 루트로 밀어내야 합니다.',
      },
    ],
  },
  {
    id: 'design.coupling-cohesion',
    title: '결합도와 응집도',
    englishTerm: 'Coupling, Cohesion, Law of Demeter',
    domain: '09-software-design-patterns',
    subdomain: 'solid-oop-fp',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      '응집도는 한 모듈 안의 요소가 하나의 목적에 얼마나 밀접한가, 결합도는 서로 다른 모듈이 얼마나 많이·강하게 얽혀 있는가를 나타내며, 좋은 설계는 높은 응집도와 낮은 결합도를 지향한다.',
    whyNeeded:
      '변경 비용은 코드 줄 수가 아니라 “한 변경이 몇 개의 모듈을 건드리게 하는가”로 결정된다. 결합도를 낮추고 응집도를 높이면 변경 범위가 국소화되고, 테스트·배포·이해가 쉬워진다.',
    mechanismMd: `1. **결합도 강한 순서(나쁜 순)**: 내용 결합(다른 모듈 내부 직접 접근) → 공통 전역 상태 → 제어 결합(플래그로 상대 흐름 제어) → 스탬프 결합(거대 구조체 전달) → 데이터 결합(필요한 값만 전달). 보통 데이터 결합이 가장 낮다.
2. **응집도 높은 순서(좋은 순)**: 기능적 응집(하나의 기능 수행) → 순차적 응집(출력이 다음 입력) → 통신적 응집(같은 데이터 사용) → 일시적 응집(같은 시점 실행) → 논리적 응집(비슷한 분류) → 우연적 응집(아무 관련 없음).
3. **의존성 역전과 경계**: 모듈이 서로의 내부를 알지 않게 인터페이스와 이벤트로 소통한다. 디미터 법칙은 “낯선 자에게 말하지 말라”로, \`a.getB().getC().do()\` 같은 기차 충돌을 경계한다.
4. **균형**: 응집도를 높이려고 모든 것을 한 모듈에 넣으면 결합도가 올라간다. 변경 축을 기준으로 경계를 긋는 것이 핵심이다.`,
    comparisonMd: `| 구분 | 응집도(Cohesion) | 결합도(Coupling) |
| :--- | :--- | :--- |
| 의미 | 한 모듈 내부 요소의 목적 일치도 | 모듈 간 상호 의존 정도 |
| 목표 | 높을수록 좋음 | 낮을수록 좋음 |
| 높이는 방법 | 변경 이유가 같은 코드를 모은다 | 인터페이스·이벤트·데이터 계약으로 소통 |
| 나쁜 신호 | 한 파일에 무관한 기능이 섞임 | 전역 상태, 내부 구현 직접 참조 |
| 과유의 | god module | anemic, 조각난 모듈 |`,
    codeExampleMd: `\`\`\`ts
// 나쁨: 내부 구현을 연쇄적으로 탐색 (디미터 위반, 강한 결합)
const city = order.getCustomer().getAddress().getCity();

// 좋음: 필요한 정보를 캡슐화한 메서드에 요청
const city = order.shippingCity();
\`\`\``,
    misconceptions: [
      {
        wrong: '결합도는 무조건 낮을수록 좋다.',
        actual:
          '결합이 전혀 없으면 기능을 합성할 수 없다. 목표는 “필요한 최소 계약”으로 결합하는 것이며, 안정적인 인터페이스에 대한 결합은 오히려 바람직하다.',
        whyConfusing: '낮은 결합도를 0으로 착각하기 쉽다.',
      },
      {
        wrong: '파일을 많이 나누면 응집도가 높아진다.',
        actual:
          '응집도는 파일 수가 아니라 한 모듈의 요소가 하나의 목적을 향하는 정도다. 무작정 나누면 관련 코드가 흩어져 응집도가 낮아지고 탐색 비용이 커진다.',
        whyConfusing: '모듈화 = 좋은 설계라는 공식으로 단순화하기 때문이다.',
      },
      {
        wrong: '디미터 법칙은 getter를 절대 쓰지 말라는 규칙이다.',
        actual:
          '핵심은 객체의 내부 구조를 연쇄적으로 드러내지 않는 것이다. 자신의 직접 협력자에게만 메시지를 보내고, 중간 구조를 캡슐화하면 된다.',
        whyConfusing: 'getter 자체를 금지하는 규칙으로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- DTO/직렬화 경계에서는 데이터 결합이 불가피하며, 계약 스키마 버전 관리가 중요하다.
- 성능상 이유로 내부 필드를 직접 읽어야 한다면 경계임을 명시하고 접근을 좁힌다.
- 모노레포에서 패키지 경계를 잘못 나누면 “분산 모놀리스”처럼 결합도만 높아질 수 있다.`,
    rubric: [
      '응집도와 결합도를 각각 정의로 구분했는가',
      '결합도가 강한 순서와 약한 순서를 예시로 설명했는가',
      '디미터 법칙의 목적을 캡슐화 관점에서 설명했는가',
      '변경 축을 기준으로 경계를 긋는 이유를 설명했는가',
    ],
    tags: ['coupling', 'cohesion', 'modularity', 'demeter', 'design'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'sindresorhus/awesome', path: 'readme.md' },
    ],
    related: ['design.solid-principles', 'design.hexagonal-architecture'],
  },
  {
    id: 'design.strategy-state',
    title: '전략 패턴과 상태 패턴',
    englishTerm: 'Strategy Pattern, State Pattern',
    domain: '09-software-design-patterns',
    subdomain: 'gof-patterns',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '전략 패턴은 알고리즘을 교체 가능한 객체로 캡슐화하고, 상태 패턴은 객체의 내부 상태를 별도 객체로 만들어 상태 전이에 따라 행동을 바꾸는 패턴이다.',
    whyNeeded:
      '조건문이 늘어나는 코드는 새 규칙이 추가될 때마다 기존 분기를 수정하게 만든다. 두 패턴 모두 “변하는 부분”을 객체로 분리해 OCP를 실현하지만, 전략은 외부에서 알고리즘을 주입하고 상태는 내부 전이에 따라 스스로 바뀐다는 차이가 있다.',
    mechanismMd: `1. **전략(Strategy)**: 컨텍스트가 \`Strategy\` 인터페이스를 보유하고, 호출 시 위임한다. 선택은 클라이언트/팩토리가 담당하며, 컨텍스트는 전략이 바뀌는지 모른다.
2. **상태(State)**: 컨텍스트가 현재 상태 객체를 보유하고, 상태 객체가 다음 상태로 전이를 결정할 수 있다. 상태별 허용 행동이 다르며, 잘못된 전이를 상태 객체가 거부할 수 있다.
3. **공통점**: 다형성으로 분기 제거, 새 변형 추가 시 기존 코드 수정 최소화.
4. **차이**: 전략은 “같은 일을 다르게 하는 알고리즘”이고, 상태는 “객체가 처한 상황에 따라 허용 행동 자체가 달라지는 것”이다. 상태 전이 규칙이 복잡하면 상태 머신/FSM 라이브러리로 승격한다.`,
    comparisonMd: `| 구분 | 전략 | 상태 |
| :--- | :--- | :--- |
| 목적 | 알고리즘 교체 | 상태에 따른 행동·전이 |
| 전이 주체 | 외부(클라이언트/팩토리) | 상태 객체 또는 컨텍스트 |
| 인터페이스 | 보통 하나의 실행 메서드 | 상태별 여러 행동 + 전이 |
| 사용 예 | 정렬·할인·압축 | 주문·세션·연결·FSM |
| 위험 | 전략 폭발 | 전이 누락·무한 루프 |`,
    codeExampleMd: `\`\`\`ts
interface PricingStrategy { price(base: number): number; }
class Regular implements PricingStrategy { price(base: number) { return base; } }
class Member implements PricingStrategy { price(base: number) { return base * 0.9; } }

class Cart {
  constructor(private strategy: PricingStrategy) {}
  setStrategy(strategy: PricingStrategy) { this.strategy = strategy; }
  total(base: number) { return this.strategy.price(base); }
}
\`\`\``,
    misconceptions: [
      {
        wrong: '전략 패턴과 상태 패턴은 이름만 다르고 같다.',
        actual:
          '구조는 비슷하지만 책임이 다르다. 전략은 외부에서 선택되고, 상태는 내부 전이 규칙에 따라 바뀌며 허용 행동을 제한한다.',
        whyConfusing: '둘 다 인터페이스 + 구현체 구조라서 같아 보인다.',
      },
      {
        wrong: '패턴을 쓰면 if 문이 완전히 사라진다.',
        actual:
          '분기 자체는 팩토리·레지스트리·전이표로 이동할 뿐이다. 다만 변경이 한 곳에 모이고 새 변형 추가가 기존 코드 수정 없이 가능해진다.',
        whyConfusing: '“분기 제거”를 문자 그대로 받아들이기 때문이다.',
      },
    ],
    edgeCasesMd: `- 전략이 상태를 갖지 않으면 싱글턴/공유 인스턴스로 메모리를 아낄 수 있다.
- 상태 전이가 많고 복잡하면 if/switch보다 전이 테이블이 디버깅에 유리하다.
- 전략이 2개뿐이고 앞으로 늘지 않는다면 단순 분기가 더 읽기 쉬울 수 있다.`,
    rubric: [
      '전략과 상태의 목적 차이를 설명했는가',
      '전이 주체가 누구인지 구분했는가',
      '패턴 적용 후 분기가 어디로 이동하는지 설명했는가',
    ],
    tags: ['strategy', 'state', 'gof', 'patterns', 'ocp'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'freeCodeCamp/freeCodeCamp', path: 'curriculum/challenges/english' },
    ],
    related: ['design.solid-principles', 'design.observer-pubsub'],
  },
  {
    id: 'design.observer-pubsub',
    title: '옵저버 패턴과 발행-구독',
    englishTerm: 'Observer Pattern, Publish-Subscribe, EventEmitter',
    domain: '09-software-design-patterns',
    subdomain: 'gof-patterns',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '옵저버 패턴은 주체(Subject)가 상태 변화 시 등록된 옵저버들에게 직접 알리는 1:N 의존 관계이고, 발행-구독은 중간 브로커/이벤트 버스를 통해 발행자와 구독자를 완전히 분리한 변형이다.',
    whyNeeded:
      'UI 이벤트, 데이터 변경 전파, 알림 시스템처럼 “한 사건에 여러 반응”이 필요한 곳에서 직접 호출을 나열하면 결합도가 폭발한다. 옵저버/ pub-sub은 관찰 대상과 반응을 분리해 확장과 테스트를 쉽게 만든다.',
    mechanismMd: `1. **옵저버**: Subject가 옵저버 목록을 유지하고 \`subscribe/unsubscribe\`를 제공한다. 상태 변경 시 \`notify()\`가 각 옵저버의 \`update()\`를 호출한다. Subject와 Observer는 보통 서로를 직접 안다.
2. **발행-구독**: Publisher는 토픽에 메시지를 발행하고, Broker(이벤트 버스, 메시지 큐)가 구독자에게 전달한다. 양쪽은 서로를 모르며 토픽/메시지 계약에만 의존한다.
3. **동기 vs 비동기**: 옵저버는 보통 동기 호출이라 예외가 발행자에게 전파된다. Pub-sub은 큐를 통해 비동기·재시도·버퍼링이 가능하지만 순서·중복·전달 보장을 설계해야 한다.
4. **정리**: 구독 해제를 빠뜨리면 메모리 누수와 유령 호출이 발생한다. React의 \`useEffect\` cleanup, DOM \`removeEventListener\`가 같은 문제를 다룬다.`,
    comparisonMd: `| 구분 | 옵저버 | 발행-구독 |
| :--- | :--- | :--- |
| 결합 | Subject ↔ Observer 직접 | Broker를 통한 간접 |
| 전달 | 보통 동기 | 동기/비동기 모두 |
| 장점 | 단순, 즉시성 | 느슨한 결합, 확장성 |
| 단점 | 결합·누수 위험 | 순서/중복/전달 보장 복잡 |
| 예 | DOM 이벤트, RxJS Subject | Kafka, Redis Pub/Sub, EventBus |`,
    codeExampleMd: `\`\`\`ts
type Listener<T> = (value: T) => void;

class Emitter<T> {
  private listeners = new Set<Listener<T>>();
  on(listener: Listener<T>) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(value: T) {
    for (const listener of [...this.listeners]) listener(value);
  }
}

const changes = new Emitter<string>();
const off = changes.on((value) => console.log(value));
changes.emit('saved');
off();
\`\`\`

구독 해제 함수를 반환하면 누수를 줄일 수 있다.`,
    misconceptions: [
      {
        wrong: '옵저버 패턴은 항상 비동기다.',
        actual:
          '고전적 옵저버는 동기 호출이 기본이다. 비동기 전달은 큐/스케줄러를 추가한 변형이며, 그때 전달 보장과 순서 문제가 새로 생긴다.',
        whyConfusing: '이벤트 = 비동기라는 이미지 때문이다.',
      },
      {
        wrong: '구독 해제는 선택 사항이다.',
        actual:
          '장수명 Subject가 단명 컴포넌트를 참조하면 GC가 회수하지 못해 메모리 누수가 발생한다. 등록과 해제는 한 쌍으로 설계해야 한다.',
        whyConfusing: '작은 앱에서는 티가 나지 않기 때문이다.',
      },
      {
        wrong: 'Pub-sub을 쓰면 결합도가 0이 된다.',
        actual:
          '토픽 이름·메시지 스키마·전달 시점에 의존한다. 계약이 바뀌면 구독자들이 깨지므로 스키마 버전 관리가 필요하다.',
        whyConfusing: '직접 참조가 없다는 것을 의존 없음으로 착각한다.',
      },
    ],
    edgeCasesMd: `- 발행 중 구독/해제가 일어나면 순회 중 컬렉션이 바뀔 수 있으므로 스냅샷 순회가 안전하다.
- 동기 옵저버에서 예외가 나면 나머지 옵저버가 실행되지 않을 수 있다. 격리 정책을 정한다.
- 메시지 큐 기반이면 at-least-once 전달을 가정하고 소비자 멱등성을 확보한다.`,
    rubric: [
      '옵저버와 pub-sub의 결합 구조 차이를 설명했는가',
      '동기/비동기 전달의 트레이드오프를 설명했는가',
      '구독 해제 누수 위험을 설명했는가',
    ],
    tags: ['observer', 'pubsub', 'events', 'eventbus', 'patterns'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/event-loop.mdx' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    related: ['design.strategy-state', 'fe.dom-events-delegation'],
  },
  {
    id: 'design.decorator-proxy-adapter',
    title: '데코레이터·프록시·어댑터 구분',
    englishTerm: 'Decorator, Proxy, Adapter',
    domain: '09-software-design-patterns',
    subdomain: 'gof-patterns',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '데코레이터는 같은 인터페이스에 행동을 덧입히고, 프록시는 접근을 제어하며, 어댑터는 호환되지 않는 인터페이스를 변환한다.',
    whyNeeded:
      '세 패턴 모두 “객체를 감싼다”는 형태라 혼동하기 쉽지만 의도가 다르다. 의도를 구분하면 로깅·캐싱·권한·외부 API 연동을 어디에 둘지 결정할 수 있고, 무분별한 래핑으로 인한 복잡도도 피할 수 있다.',
    mechanismMd: `1. **데코레이터**: 원본과 동일한 인터페이스를 구현하고, 원본 호출 전후에 부가 행동을 추가한다. 여러 겹으로 조합할 수 있으며 클라이언트는 감싸진 사실을 모른다.
2. **프록시**: 대리 객체가 원본 접근을 제어한다. 지연 로딩, 접근 권한, 캐싱, 원격 호출, 참조 카운팅 등이 목적이다. 인터페이스는 같지만 “제어”가 핵심이다.
3. **어댑터**: 클라이언트가 기대하는 인터페이스로 변환한다. 기존 클래스의 메서드 시그니처·데이터 형식이 다를 때 중간에서 번역한다.
4. **판별 질문**: “기능을 더하는가?” → 데코레이터, “접근을 통제하는가?” → 프록시, “인터페이스를 바꾸는가?” → 어댑터.`,
    comparisonMd: `| 구분 | 데코레이터 | 프록시 | 어댑터 |
| :--- | :--- | :--- | :--- |
| 의도 | 행동 추가 | 접근 제어 | 인터페이스 변환 |
| 인터페이스 | 원본과 동일 | 원본과 동일 | 클라이언트 기대 인터페이스 |
| 대상 | 보통 내가 제어하는 객체 | 원본 접근 경로 | 외부/레거시 구현 |
| 예 | 로깅, 압축, 암호화 | 지연 로딩, 권한, 캐시 | 결제 SDK 래퍼 |
| 조합 | 다중 래핑 | 보통 단일 | 보통 단일 |`,
    codeExampleMd: `\`\`\`ts
interface Repository { find(id: string): string | null; }

class DbRepository implements Repository {
  find(id: string) { return id === '1' ? 'row' : null; }
}

class CachedRepository implements Repository {
  private cache = new Map<string, string | null>();
  constructor(private readonly inner: Repository) {}
  find(id: string) {
    if (this.cache.has(id)) return this.cache.get(id) ?? null;
    const value = this.inner.find(id);
    this.cache.set(id, value);
    return value;
  }
}
\`\`\`

\`CachedRepository\`는 접근을 제어하므로 프록시에 가깝고, 로깅을 덧입히면 데코레이터에 가깝다.`,
    misconceptions: [
      {
        wrong: '감싸기만 하면 데코레이터다.',
        actual:
          '데코레이터는 원본과 같은 인터페이스로 행동을 확장하는 것이 목적이다. 접근 제어나 인터페이스 변환이 목적이면 프록시/어댑터다.',
        whyConfusing: '구조가 동일하기 때문이다.',
      },
      {
        wrong: '프록시는 항상 원본보다 느리다.',
        actual:
          '캐싱·지연 로딩·배치 프록시는 오히려 전체 비용을 줄인다. 다만 간접 호출 자체의 오버헤드는 존재한다.',
        whyConfusing: '“한 겹 더 감싼다”는 이미지 때문이다.',
      },
    ],
    edgeCasesMd: `- 데코레이터 순서가 의미를 바꾼다(암호화 후 압축 vs 압축 후 암호화).
- 프록시가 원본과 동일한 예외 계약을 지켜야 LSP를 깨지 않는다.
- 어댑터에 비즈니스 로직을 넣으면 번역 계층이 비대해진다. 변환만 담당하게 한다.`,
    rubric: [
      '세 패턴의 의도 차이를 한 문장씩 구분했는가',
      '데코레이터와 프록시가 같은 인터페이스를 쓰는 이유를 설명했는가',
      '어댑터가 해결하는 인터페이스 불일치를 예시로 설명했는가',
    ],
    tags: ['decorator', 'proxy', 'adapter', 'gof', 'patterns'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'sindresorhus/awesome', path: 'readme.md' },
    ],
    related: ['design.strategy-state', 'design.dependency-injection'],
  },
  {
    id: 'design.dependency-injection',
    title: '의존성 주입과 제어 역전',
    englishTerm: 'Dependency Injection, Inversion of Control, Composition Root',
    domain: '09-software-design-patterns',
    subdomain: 'solid-oop-fp',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '의존성 주입은 객체가 필요한 협력자를 직접 생성하지 않고 외부에서 전달받는 설계로, 제어 역전을 통해 생성·수명·구현 선택을 조립 계층으로 분리한다.',
    whyNeeded:
      '객체가 `new Database()`처럼 구체 구현을 직접 만들면 테스트에서 교체할 수 없고, 설정·수명·환경 분기가 비즈니스 로직에 스며든다. DI는 경계를 명확히 해 테스트 가능성과 교체 가능성을 높인다.',
    mechanismMd: `1. **생성자 주입**: 필수 의존성을 생성자에서 받는다. 불변성과 명시성이 좋아 가장 권장된다.
2. **세터/메서드 주입**: 선택적 의존성이나 순환 의존을 끊을 때 사용하지만, 미설정 상태가 생길 수 있다.
3. **인터페이스 분리**: 소비자는 필요한 메서드만 담은 포트에 의존한다. 구현은 어댑터가 담당한다.
4. **조립 루트(Composition Root)**: 앱 시작 지점에서 구현을 선택하고 그래프를 조립한다. 프레임워크 컨테이너는 이 조립을 자동화할 뿐, DI의 본질은 아니다.
5. **수명 관리**: 싱글턴/스코프/트랜지언트 수명을 정하고, 요청 스코프 리소스가 누수되지 않게 한다.`,
    comparisonMd: `| 방식 | 장점 | 단점 |
| :--- | :--- | :--- |
| 생성자 주입 | 명시적, 불변, 테스트 쉬움 | 의존성 많으면 생성자 비대 |
| 세터 주입 | 선택적 의존성 유연 | 미설정 상태 위험 |
| 서비스 로케이터 | 사용 편함 | 숨은 의존성, 테스트 어려움 |
| 컨테이너 | 자동 조립 | 학습·디버깅 비용, 매직 |`,
    codeExampleMd: `\`\`\`ts
interface Clock { now(): Date; }
interface UserRepo { save(name: string): Promise<void>; }

class SignupService {
  constructor(
    private readonly users: UserRepo,
    private readonly clock: Clock
  ) {}
  async signup(name: string) {
    await this.users.save(name);
    return { name, at: this.clock.now() };
  }
}

// 테스트에서는 fake Clock/Repo를 주입한다.
\`\`\``,
    misconceptions: [
      {
        wrong: 'DI 컨테이너를 써야만 의존성 주입이다.',
        actual:
          '생성자 인자로 협력자를 전달하는 것만으로도 DI다. 컨테이너는 조립 자동화 도구일 뿐이며, 작은 앱에서는 수동 조립이 더 명확하다.',
        whyConfusing: '프레임워크 용어와 원리가 섞여 쓰이기 때문이다.',
      },
      {
        wrong: '모든 것을 인터페이스로 추상화해야 한다.',
        actual:
          '변경 가능성·테스트 필요성·경계가 있는 곳에만 추상화한다. 모든 클래스에 인터페이스를 붙이면 탐색 비용만 늘어난다.',
        whyConfusing: 'DIP를 기계적으로 적용하기 때문이다.',
      },
      {
        wrong: '서비스 로케이터는 DI의 한 종류로 항상 좋다.',
        actual:
          '서비스 로케이터는 의존성이 숨겨져 테스트와 추적이 어려워진다. 명시적 주입이 원칙이고, 로케이터는 레거시 탈출용 임시 수단으로 제한한다.',
        whyConfusing: '전역에서 꺼내 쓰는 편리함 때문이다.',
      },
    ],
    edgeCasesMd: `- 순환 의존은 설계 신호다. 인터페이스 분리나 이벤트로 끊는 것이 우선이다.
- 요청 스코프 의존성을 싱글턴에 주입하면 다른 요청 데이터가 섞인다.
- DI 그래프가 너무 깊으면 경계가 잘못 잡혔을 수 있다. 모듈 경계를 재검토한다.`,
    rubric: [
      'DI와 IoC의 관계를 설명했는가',
      '생성자 주입의 장점과 한계를 설명했는가',
      '조립 루트의 역할을 설명했는가',
      '서비스 로케이터의 위험을 설명했는가',
    ],
    tags: ['di', 'ioc', 'dependency-injection', 'composition-root', 'testability'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'freeCodeCamp/freeCodeCamp', path: 'curriculum/challenges/english' },
    ],
    related: ['design.solid-principles', 'design.hexagonal-architecture'],
  },
  {
    id: 'design.testing-pyramid',
    title: '테스트 피라미드와 테스트 더블',
    englishTerm: 'Testing Pyramid, Test Doubles, Arrange-Act-Assert',
    domain: '09-software-design-patterns',
    subdomain: 'testing-tdd-qa',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '테스트 피라미드는 빠르고 안정적인 단위 테스트를 다수, 통합 테스트를 중간, 느린 E2E 테스트를 소수 두는 전략이며, 테스트 더블은 실제 의존성을 대신해 검증을 고립시키는 객체다.',
    whyNeeded:
      'E2E만 많으면 피드백이 느리고 불안정하며, 단위 테스트만 많으면 실제 조립에서 깨지는 문제를 놓친다. 피라미드는 비용·속도·신뢰도의 균형을 잡고, 테스트 더블은 외부 시스템 없이도 규칙을 검증하게 한다.',
    mechanismMd: `1. **단위 테스트**: 하나의 동작/함수/모듈을 고립해 빠르게 검증한다. 외부 I/O는 더블로 대체한다.
2. **통합 테스트**: DB·HTTP·메시지 큐 등 실제 경계를 연결해 계약과 조립을 검증한다. Testcontainers/인메모리 DB를 활용한다.
3. **E2E 테스트**: 사용자 관점의 핵심 시나리오만 소수 유지한다. 느리고 불안정하므로 핵심 경로에 집중한다.
4. **테스트 더블**: Stub(정해진 응답), Mock(호출 기대 검증), Fake(간단한 실제 구현), Spy(호출 기록), Dummy(자리 채우기). 행위 검증보다 상태/결과 검증을 우선하면 리팩터링에 강하다.
5. **AAA 패턴**: Arrange(준비) → Act(실행) → Assert(검증). 한 테스트에 하나의 이유만 둔다.`,
    comparisonMd: `| 계층 | 속도 | 신뢰도 | 수량 | 깨질 때 의미 |
| :--- | :--- | :--- | :--- | :--- |
| 단위 | 매우 빠름 | 규칙 검증 | 많음 | 로직 회귀 |
| 통합 | 중간 | 계약/조립 검증 | 중간 | 경계 불일치 |
| E2E | 느림 | 사용자 흐름 | 적음 | 핵심 기능 장애 |
| Stub | 빠름 | 응답 고정 | - | 시나리오 누락 |
| Mock | 빠름 | 상호작용 검증 | - | 구현 결합 위험 |`,
    codeExampleMd: `\`\`\`ts
// Fake: 실제처럼 동작하는 단순 구현
class InMemoryUserRepo {
  private users = new Map<string, string>();
  async save(id: string, name: string) { this.users.set(id, name); }
  async find(id: string) { return this.users.get(id) ?? null; }
}

test('signup stores user', async () => {
  const repo = new InMemoryUserRepo();
  await repo.save('1', 'kim');
  expect(await repo.find('1')).toBe('kim');
});
\`\`\``,
    misconceptions: [
      {
        wrong: '커버리지 100%면 버그가 없다.',
        actual:
          '커버리지는 실행된 줄을 나타낼 뿐, 모든 입력·경계·동시성 시나리오를 검증하지 않는다. 의미 있는 단언과 경계값 테스트가 더 중요하다.',
        whyConfusing: '숫자가 품질을 대표한다고 믿기 쉽다.',
      },
      {
        wrong: 'Mock을 많이 쓰면 좋은 테스트다.',
        actual:
          '구현 세부에 결합된 Mock 테스트는 리팩터링마다 깨진다. 가능하면 Fake/실제 경계를 쓰고, 상호작용 검증은 꼭 필요한 곳에만 한다.',
        whyConfusing: '의존성을 모두 대체하는 것이 격리라고 생각하기 때문이다.',
      },
      {
        wrong: 'E2E 테스트가 가장 신뢰할 수 있으니 많이 쓰면 된다.',
        actual:
          '느리고 플래키하며 실패 원인 파악이 어렵다. 핵심 사용자 여정에 집중하고, 세부 규칙은 하위 계층에서 검증한다.',
        whyConfusing: '실제 사용자와 가장 가깝다는 이유 때문이다.',
      },
    ],
    edgeCasesMd: `- 비동기/시간 의존 코드는 가짜 시계(fake timer)로 결정적으로 만든다.
- DB 통합 테스트는 트랜잭션 롤백 또는 임시 스키마로 격리한다.
- 스냅샷 테스트는 의도치 않은 변경을 놓치거나 무의미한 갱신이 쌓이므로 핵심 UI에만 제한한다.`,
    rubric: [
      '테스트 피라미드의 계층별 역할과 수량 전략을 설명했는가',
      'Stub/Mock/Fake의 차이를 설명했는가',
      '행위 검증보다 결과 검증이 리팩터링에 강한 이유를 설명했는가',
    ],
    tags: ['testing', 'tdd', 'test-double', 'mock', 'fake', 'quality'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'freeCodeCamp/freeCodeCamp', path: 'curriculum/challenges/english' },
    ],
    related: ['design.hexagonal-architecture', 'design.solid-principles'],
  },
  {
    id: 'design.hexagonal-architecture',
    title: '헥사고날 아키텍처와 포트-어댑터',
    englishTerm: 'Hexagonal Architecture, Ports and Adapters, Clean Architecture',
    domain: '09-software-design-patterns',
    subdomain: 'refactoring-clean-code',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      '헥사고날 아키텍처는 비즈니스 핵심을 포트(인터페이스)로 둘러싸고, DB·HTTP·UI 같은 외부 기술을 어댑터로 연결해 핵심이 기술 세부사항에 의존하지 않게 하는 구조다.',
    whyNeeded:
      '프레임워크·DB·외부 API가 바뀔 때 비즈니스 규칙까지 흔들리면 테스트와 마이그레이션 비용이 커진다. 포트-어댑터 경계를 두면 핵심 규칙을 순수하게 유지하고, 입출력 기술을 교체·모킹할 수 있다.',
    mechanismMd: `1. **도메인/애플리케이션 코어**: 엔티티, 값 객체, 유스케이스가 외부 SDK를 import하지 않는다.
2. **인바운드 포트**: 유스케이스가 제공하는 인터페이스. HTTP 컨트롤러, CLI, 메시지 소비자가 어댑터로 붙는다.
3. **아웃바운드 포트**: 코어가 필요로 하는 저장소·결제·알림 인터페이스. 구현은 DB/외부 API 어댑터가 담당한다.
4. **의존 방향**: 모든 의존이 코어를 향한다. 어댑터가 코어를 알고, 코어는 어댑터를 모른다.
5. **조립**: 컴포지션 루트에서 어댑터를 주입한다. 테스트에서는 인메모리 어댑터로 교체한다.`,
    comparisonMd: `| 계층 | 책임 | 의존 가능 대상 |
| :--- | :--- | :--- |
| 도메인 | 규칙·불변식 | 표준 라이브러리 |
| 유스케이스 | 흐름·트랜잭션 경계 | 도메인, 포트 |
| 어댑터 | 기술 변환 | 코어, 외부 SDK |
| 프레임워크 | 부팅·설정 | 어댑터 |
| 테스트 | 계약 검증 | 포트, fake 어댑터 |`,
    codeExampleMd: `\`\`\`ts
// 코어는 포트만 안다.
interface OrderRepository { save(order: Order): Promise<void>; }

class PlaceOrder {
  constructor(private readonly orders: OrderRepository) {}
  async execute(input: OrderInput) {
    const order = Order.create(input);
    await this.orders.save(order);
    return order.id;
  }
}

// 어댑터가 기술을 담당한다.
class SqlOrderRepository implements OrderRepository {
  constructor(private readonly db: Database) {}
  async save(order: Order) { /* SQL */ }
}
\`\`\``,
    misconceptions: [
      {
        wrong: '헥사고날은 폴더를 6개로 나누는 규칙이다.',
        actual:
          '핵심은 의존 방향과 포트 계약이다. 폴더 구조는 결과일 뿐이며, 코어가 외부 기술을 import하면 구조와 무관하게 위반이다.',
        whyConfusing: '육각형 모양과 레이어 폴더가 눈에 띄기 때문이다.',
      },
      {
        wrong: '모든 유스케이스에 인터페이스를 만들어야 한다.',
        actual:
          '포트는 외부와 교체·격리가 필요한 경계에만 둔다. 내부 협력자까지 전부 인터페이스화하면 추적 비용만 커진다.',
        whyConfusing: 'DIP를 과잉 적용하기 때문이다.',
      },
    ],
    edgeCasesMd: `- 작은 CRUD 앱에 풀 헥사고날을 적용하면 보일러플레이트가 이득을 넘을 수 있다.
- 트랜잭션 경계는 유스케이스에 두고, 어댑터가 트랜잭션 세부를 캡슐화한다.
- 도메인 이벤트를 쓰면 코어가 인프라를 모르면서도 후속 작업을 트리거할 수 있다.`,
    rubric: [
      '포트와 어댑터의 역할을 구분했는가',
      '의존 방향이 코어를 향해야 하는 이유를 설명했는가',
      '테스트에서 어댑터 교체가 주는 이점을 설명했는가',
      '과잉 적용의 비용을 언급했는가',
    ],
    tags: ['hexagonal', 'ports-adapters', 'clean-architecture', 'architecture'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love/papers-we-love', path: 'README.md' },
    ],
    related: ['design.dependency-injection', 'design.coupling-cohesion', 'be.api-design-auth'],
  },
];
