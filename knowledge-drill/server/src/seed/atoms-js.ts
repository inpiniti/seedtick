import type { CuratedAtom } from './types.ts';

export const JS_ATOMS: CuratedAtom[] = [
  {
    id: 'js.event-loop-microtask-macrotask',
    title: '이벤트 루프와 Microtask vs Macrotask',
    englishTerm: 'Event Loop, Microtask Queue, Macrotask (Task) Queue',
    domain: '05-javascript-typescript',
    subdomain: 'event-loop-async',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      '싱글 스레드 JS 런타임이 콜 스택이 빈 순간 Microtask 큐를 전부 비운 뒤, 필요하면 렌더링을 수행하고, Macrotask 큐에서 1개만 꺼내 실행하는 것을 반복하는 실행 조율 루프다.',
    whyNeeded:
      '브라우저의 UI 스레드와 JS 실행 스레드는 사실상 같은 스레드를 공유한다. 동기 블로킹 I/O를 허용하면 화면이 멈추므로, 네트워크·타이머·DOM 이벤트 같은 작업을 Web API나 OS 커널에 위임하고 완료 콜백만 큐로 돌려받아 비동기 동시성을 만든다.',
    mechanismMd: `1. 현재 콜 스택의 동기 코드를 끝까지 실행한다(Run-to-Completion). 실행 중에는 다른 콜백이 끼어들지 않는다.
2. 콜 스택이 완전히 비면 **Microtask Queue**를 확인한다. \`Promise.then\`, \`queueMicrotask\`, \`MutationObserver\` 콜백이 여기에 들어가며, **큐가 빌 때까지 전부** 실행한다. 실행 중 새로 추가된 Microtask도 같은 턴에 연속 실행된다.
3. 브라우저라면 프레임 주기(~16.6ms)에 맞춰 \`requestAnimationFrame\` → Style → Layout → Paint → Composite를 수행할 수 있다. 렌더링은 매 턴 반드시 일어나는 것이 아니라 브라우저가 필요하다고 판단할 때 일어난다.
4. **Macrotask(Task) Queue**에서 태스크를 **딱 1개** 꺼내 콜 스택에 올린다. \`setTimeout\`, \`setInterval\`, I/O 완료, UI 이벤트, \`MessageChannel\` 등이 여기에 해당한다. 이후 다시 1번으로 돌아가 Microtask를 먼저 확인한다.

Node.js는 libuv 기반으로 timers → pending callbacks → idle/prepare → poll → check(\`setImmediate\`) → close callbacks의 6개 페이즈를 돌며, 각 페이즈 사이와 \`process.nextTick\` 큐를 별도로 처리한다.`,
    comparisonMd: `| 구분 | Microtask Queue | Macrotask Queue | requestAnimationFrame |
| :--- | :--- | :--- | :--- |
| 대표 API | \`Promise.then\`, \`queueMicrotask\`, \`MutationObserver\` | \`setTimeout\`, \`setInterval\`, DOM 이벤트, I/O | \`requestAnimationFrame\` |
| 한 턴 처리량 | 큐가 빌 때까지 전부 | 1개만 실행 후 다시 Microtask 확인 | 다음 페인트 직전 등록분 |
| 위험 요소 | 재귀 생성 시 렌더링 기아(starvation) | 4ms 중첩 타이머 클램핑, 지연 오차 | 백그라운드 탭 스로틀링 |
| 실행 시점 | 동기 코드 직후, 렌더링 전 | Microtask를 모두 비운 뒤 | 페인트 직전 |`,
    codeExampleMd: `\`\`\`js
console.log('A');
setTimeout(() => console.log('B'), 0);
Promise.resolve().then(() => console.log('C'));
console.log('D');
// 출력: A → D → C → B
\`\`\`

- A, D는 동기 코드라 콜 스택에서 즉시 실행된다.
- setTimeout 콜백 B는 Macrotask 큐로, Promise.then 콜백 C는 Microtask 큐로 들어간다.
- 동기 코드가 끝나면 Microtask인 C가 먼저 실행되고, 그 다음 Macrotask인 B가 실행된다.`,
    misconceptions: [
      {
        wrong: '`setTimeout(fn, 0)`은 즉시 실행된다.',
        actual:
          '최소 지연 시간 이후 Macrotask 큐에 들어갈 뿐이며, 현재 동기 코드와 모든 Microtask가 끝난 뒤에야 실행된다. 중첩 타이머가 5회 이상이면 브라우저가 최소 4ms로 클램핑하기도 한다.',
        whyConfusing: '0ms라는 숫자 때문에 “즉시”로 착각하기 쉽다.',
      },
      {
        wrong: 'Microtask와 Macrotask는 1개씩 번갈아 실행된다.',
        actual:
          'Microtask는 큐가 완전히 빌 때까지 연속 실행된다. 그 사이에 새 Microtask가 추가되면 그것까지 같은 턴에서 처리하므로, 무한 Microtask 체인은 렌더링을 영구히 막을 수 있다.',
        whyConfusing: '두 큐가 공평하게 한 번씩 교대한다고 상상하기 쉽다.',
      },
      {
        wrong: 'Node.js의 `process.nextTick`과 `Promise.then`은 같은 우선순위다.',
        actual:
          'Node.js에서 `nextTickQueue`는 일반 Microtask(Promise)보다 먼저 비워진다. 각 페이즈가 끝난 직후 nextTick → Microtask 순서로 처리된다.',
        whyConfusing: '둘 다 “Microtask 같은 것”으로 뭉뚱그려 배우기 때문이다.',
      },
    ],
    edgeCasesMd: `- \`async/await\`에서 \`await\` 뒤의 코드는 \`await\`한 값이 준비되면 Microtask로 스케줄링된다.
- \`queueMicrotask\`는 예외가 밖으로 던져지면 전역 에러로 처리되므로 \`try/catch\` 위치를 주의해야 한다.
- Node.js의 \`setImmediate\`는 check 페이즈, \`setTimeout(0)\`은 timers 페이즈에서 실행되어 실행 순서가 환경에 따라 달라질 수 있다.`,
    rubric: [
      'Call Stack → Microtask 전체 드레인 → 렌더링(선택) → Macrotask 1개 순서를 설명했는가',
      'Microtask가 무한 생성될 때 렌더링이 막히는 이유를 설명했는가',
      'setTimeout(0), Promise.then, requestAnimationFrame의 상대적 실행 순서를 예측했는가',
      '브라우저와 Node.js의 차이(렌더링 단계, nextTick, libuv 페이즈)를 구분했는가',
    ],
    tags: ['javascript', 'event-loop', 'promise', 'async', 'microtask', 'macrotask', 'nodejs'],
    sources: [
      {
        repo: 'leonardomso/33-js-concepts',
        path: 'docs/concepts/event-loop.mdx',
      },
      {
        repo: 'yangshun/front-end-interview-handbook',
        path: 'questions/javascript-questions.md',
      },
    ],
    prerequisites: ['js.call-stack-execution-context', 'js.promise-async-await'],
    related: ['fe.browser-rendering-pipeline', 'js.generators-iterators'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: '다음 JavaScript 코드의 콘솔 출력 순서로 올바른 것은?',
        codeSnippet: `console.log('A');
setTimeout(() => console.log('B'), 0);
Promise.resolve().then(() => console.log('C'));
console.log('D');`,
        choices: [
          {
            key: '1',
            text: 'A → B → C → D',
            distractorReason: 'setTimeout(0)을 즉시/우선 실행으로 착각한 경우예요.',
          },
          {
            key: '2',
            text: 'A → D → B → C',
            distractorReason: 'Macrotask가 Microtask보다 먼저라고 착각한 경우예요.',
          },
          { key: '3', text: 'A → D → C → B', distractorReason: null },
          {
            key: '4',
            text: 'A → C → D → B',
            distractorReason: 'Promise.then을 동기 실행으로 착각한 경우예요.',
          },
          {
            key: '5',
            text: 'C → A → D → B',
            distractorReason: 'Microtask가 Call Stack보다 우선한다고 착각한 경우예요.',
          },
        ],
        correctAnswer: '3',
        hint: '동기 코드가 모두 끝난 뒤, Microtask 큐와 Macrotask 큐 중 어느 쪽이 먼저 비워질까요?',
        rubric: [
          '동기 코드(A, D)가 Call Stack에서 먼저 완료됨',
          'Microtask(Promise.then → C)가 Macrotask보다 먼저 비워짐',
          'Macrotask(setTimeout → B)가 마지막에 실행됨',
        ],
        explanationMd:
          '정답은 3번입니다. 동기 코드 A, D가 먼저 실행되고, 콜 스택이 비면 Microtask 큐의 C가 실행된 뒤 Macrotask 큐의 B가 실행됩니다.',
      },
      {
        stage: 3,
        type: 'open_ended',
        stem: '“Promise 콜백이 setTimeout(0)보다 항상 먼저 실행되는 이유”를 이벤트 루프의 큐 구조와 한 턴의 처리 순서로 설명해 보세요.',
        correctAnswer:
          '콜 스택이 비면 Microtask 큐를 전부 비운 뒤 Macrotask를 1개 처리하기 때문입니다. Promise.then은 Microtask, setTimeout은 Macrotask에 들어갑니다.',
        rubric: [
          'Promise.then은 Microtask, setTimeout은 Macrotask 큐에 들어간다고 설명했는가',
          '한 턴에서 Microtask를 전부 드레인한 뒤 Macrotask 1개를 처리한다고 설명했는가',
          '렌더링이 두 큐 사이에 끼어들 수 있음을 언급했는가',
        ],
        explanationMd:
          'Microtask는 “큐가 빌 때까지” 처리되고, Macrotask는 “한 턴에 1개”만 처리됩니다. 그래서 Promise 체인이 길어도 setTimeout(0)보다 먼저 끝나며, 반대로 무한 Microtask는 렌더링을 막습니다.',
      },
    ],
  },
  {
    id: 'js.call-stack-execution-context',
    title: '콜 스택과 실행 컨텍스트',
    englishTerm: 'Call Stack, Execution Context, Variable Environment, Lexical Environment',
    domain: '05-javascript-typescript',
    subdomain: 'execution-context-scope-closure',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      '실행 컨텍스트는 함수가 실행되는 데 필요한 변수 환경·렉시컬 환경·this 바인딩을 담은 추상 단위이고, 콜 스택은 그 컨텍스트를 LIFO로 쌓아 현재 실행 위치를 추적하는 자료구조다.',
    whyNeeded:
      'JS는 싱글 스레드지만 함수 호출이 중첩되고 비동기 콜백이 나중에 실행된다. 어느 변수·스코프·this를 참조해야 하는지 결정하고, 호출이 끝나면 정확히 정리하기 위해 실행 컨텍스트와 콜 스택이 필요하다.',
    mechanismMd: `1. 스크립트가 시작되면 전역 실행 컨텍스트가 생성된다. 전역 렉시컬 환경, 전역 객체, this 바인딩이 만들어진다.
2. 함수를 호출하면 새 실행 컨텍스트가 생성되어 콜 스택에 push된다. 이때 Function Environment Record, this 바인딩, outer 참조(스코프 체인)가 설정된다.
3. 함수 본문의 변수 선언이 환경 레코드에 등록된다. \`var\`는 undefined로 초기화되고, \`let/const\`는 TDZ 상태로 등록된다.
4. 함수가 반환되면 컨텍스트가 pop되고, 참조가 남지 않은 환경은 GC 대상이 된다.
5. 콜 스택 깊이를 초과하면 \`Maximum call stack size exceeded\`(스택 오버플로)가 발생한다.`,
    comparisonMd: `| 구분 | 실행 컨텍스트 | 콜 스택 | 스코프 체인 |
| :--- | :--- | :--- | :--- |
| 역할 | 실행에 필요한 환경 묶음 | 현재 실행 중인 컨텍스트 추적 | 변수 이름을 바깥 환경까지 탐색 |
| 생성 시점 | 함수 호출/스크립트 시작 | 컨텍스트 push 시 | 컨텍스트 생성 시 outer 참조로 연결 |
| 단위 | 추상 레코드 | LIFO 스택 | 환경 레코드의 연결 리스트 |`,
    codeExampleMd: `\`\`\`js
function outer() {
  const x = 1;
  function inner() {
    const y = 2;
    console.log(x + y); // outer 환경을 스코프 체인으로 참조
  }
  inner();
}
outer();
// 호출 순서: 전역 → outer → inner → (inner 종료) → (outer 종료)
\`\`\``,
    misconceptions: [
      {
        wrong: '콜 스택은 함수 호출을 FIFO로 처리하는 큐다.',
        actual: '콜 스택은 LIFO 스택이다. 가장 나중에 호출된 함수가 먼저 반환된다.',
        whyConfusing: '이벤트 루프의 태스크 큐와 이름이 비슷해 혼동하기 쉽다.',
      },
      {
        wrong: '실행 컨텍스트는 함수 스코프와 완전히 같은 개념이다.',
        actual:
          '실행 컨텍스트는 변수 환경, 렉시컬 환경, this 바인딩, outer 참조를 포함하는 더 넓은 실행 단위다. 스코프는 그중 이름 해석 규칙에 해당한다.',
        whyConfusing: '입문 자료가 둘을 거의 같은 뜻으로 설명하는 경우가 많다.',
      },
      {
        wrong: '콜 스택에는 변수 값 자체가 모두 저장된다.',
        actual:
          '콜 스택은 실행 컨텍스트를 가리키는 프레임을 쌓고, 실제 변수 저장 위치는 엔진 구현에 따라 스택 프레임·히든 클래스·힙 객체 등으로 나뉜다.',
        whyConfusing: '“스택에 지역 변수가 쌓인다”는 단순화된 설명 때문이다.',
      },
    ],
    edgeCasesMd: `- 재귀 호출이 깊어지면 스택 오버플로가 발생한다. 꼬리 호출 최적화는 ES2015 명세에 있지만 V8 등 주요 엔진은 기본적으로 지원하지 않는다.
- \`eval\`이나 \`with\`는 렉시컬 환경을 동적으로 바꿔 최적화를 방해한다.
- async 함수도 호출 시점에는 동기적으로 실행되어 첫 \`await\` 전까지 콜 스택을 사용한다.`,
    rubric: [
      '실행 컨텍스트가 담는 구성 요소(환경 레코드, outer, this)를 설명했는가',
      '콜 스택이 LIFO이며 함수 반환 시 pop된다고 설명했는가',
      '스택 오버플로가 발생하는 조건을 설명했는가',
    ],
    tags: ['javascript', 'call-stack', 'execution-context', 'scope'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/call-stack.mdx' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/execution-context.mdx' },
    ],
    related: ['js.closure', 'js.hoisting-tdz', 'js.event-loop-microtask-macrotask'],
  },
  {
    id: 'js.closure',
    title: '클로저(Closure)',
    englishTerm: 'Closure, Lexical Environment, Captured Variable',
    domain: '05-javascript-typescript',
    subdomain: 'execution-context-scope-closure',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '클로저는 함수가 정의된 렉시컬 환경을 기억해, 그 함수가 정의 스코프 밖에서 호출되어도 원래 스코프의 변수에 접근할 수 있는 함수와 환경의 조합이다.',
    whyNeeded:
      '상태를 안전하게 은닉하고, 콜백이 생성 당시의 문맥을 유지하게 하며, 함수형 프로그래밍의 커링·부분 적용·메모이제이션을 가능하게 한다. 모듈 패턴과 React Hook의 상태 유지도 클로저 위에 서 있다.',
    mechanismMd: `1. 함수가 생성될 때 [[Environment]] 내부 슬롯에 현재 렉시컬 환경의 참조가 저장된다.
2. 함수가 호출되면 새 실행 컨텍스트가 만들어지고, outer 참조가 [[Environment]]를 가리킨다.
3. 변수 조회는 현재 환경 → outer → … → 전역 환경 순으로 스코프 체인을 따라간다.
4. 바깥 함수가 반환되어도 내부 함수가 환경을 참조하면 그 환경은 GC되지 않는다. 이것이 상태가 유지되는 이유다.
5. 참조가 완전히 끊기면 환경은 가비지 컬렉션 대상이 된다.`,
    comparisonMd: `| 구분 | 클로저 | 일반 지역 변수 | 전역 변수 |
| :--- | :--- | :--- | :--- |
| 수명 | 참조가 남는 한 유지 | 함수 호출 종료 시 소멸 | 앱 종료까지 유지 |
| 접근 범위 | 정의된 함수와 그 내부 함수 | 함수 내부 | 어디서나 |
| 위험 | 의도치 않은 메모리 유지 | 접근 불가 | 이름 충돌/오염 |`,
    codeExampleMd: `\`\`\`js
function createCounter() {
  let count = 0;
  return {
    increment() { count += 1; return count; },
    current() { return count; },
  };
}
const counter = createCounter();
console.log(counter.increment()); // 1
console.log(counter.increment()); // 2
console.log(counter.current());   // 2
// count는 외부에서 직접 접근할 수 없지만 두 메서드가 같은 환경을 공유한다.
\`\`\``,
    misconceptions: [
      {
        wrong: '클로저는 내부 함수를 반환할 때만 만들어진다.',
        actual:
          '함수가 자신의 정의 스코프를 참조하면 언제든 클로저가 만들어진다. 반환하지 않고 콜백으로 넘기거나 비동기 작업에서 참조해도 클로저다.',
        whyConfusing: '카운터 예제가 “return 내부 함수” 형태라서 그렇게 오해하기 쉽다.',
      },
      {
        wrong: '클로저는 변수 값을 복사해 저장한다.',
        actual:
          '값을 복사하는 것이 아니라 환경 레코드에 대한 참조를 유지한다. 그래서 여러 클로저가 같은 변수를 공유하고, 변경 사항이 서로에게 보인다.',
        whyConfusing: '스냅샷처럼 값이 고정된다고 생각하기 쉽다.',
      },
      {
        wrong: '클로저를 쓰면 항상 메모리 누수가 발생한다.',
        actual:
          '참조가 남아 있으면 환경이 유지될 뿐, 참조가 끊기면 정상적으로 수거된다. 문제는 전역 리스너·타이머·캐시처럼 의도치 않게 참조를 오래 붙잡는 경우다.',
        whyConfusing: '“클로저 = 메모리 누수”라는 단편적인 속설 때문이다.',
      },
    ],
    edgeCasesMd: `- 반복문에서 \`var\`로 선언한 변수를 클로저가 공유하면 모두 마지막 값을 본다. \`let\`은 반복마다 새 바인딩을 만든다.
- React의 함수형 컴포넌트에서 이벤트 핸들러가 이전 렌더의 상태를 캡처하는 “stale closure” 문제가 대표적이다.
- 큰 객체를 캡처한 클로저가 오래 살아 있으면 메모리 사용량이 커질 수 있다.`,
    rubric: [
      '클로저가 함수 + 렉시컬 환경의 조합임을 설명했는가',
      '바깥 함수가 끝나도 변수가 유지되는 이유를 환경 참조로 설명했는가',
      '값 복사가 아니라 환경 참조 공유임을 설명했는가',
      '메모리 누수와의 관계를 과장 없이 설명했는가',
    ],
    tags: ['javascript', 'closure', 'scope', 'lexical-environment', 'memory'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/closure.mdx' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    prerequisites: ['js.call-stack-execution-context'],
    related: ['js.hoisting-tdz', 'js.this-binding', 'js.v8-garbage-collection'],
  },
  {
    id: 'js.prototype-chain',
    title: '프로토타입 체인과 상속',
    englishTerm: 'Prototype Chain, [[Prototype]], Object.create, Constructor.prototype',
    domain: '05-javascript-typescript',
    subdomain: 'prototype-oop-this',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '프로토타입 체인은 객체가 자신의 프로퍼티를 찾지 못할 때 [[Prototype]] 링크를 따라 상위 객체로 거슬러 올라가며 프로퍼티를 탐색하는 JS의 상속 메커니즘이다.',
    whyNeeded:
      'JS는 클래스 기반 언어처럼 인스턴스마다 메서드를 복사하지 않고, 공통 메서드를 프로토타입에 두어 메모리를 절약한다. `class` 문법도 결국 이 프로토타입 체인 위에 얹힌 문법적 설탕이다.',
    mechanismMd: `1. 모든 일반 객체는 \`[[Prototype]]\` 내부 슬롯을 가진다. \`Object.getPrototypeOf(obj)\`로 확인할 수 있고, \`Object.create(proto)\`로 지정할 수 있다.
2. 프로퍼티를 읽을 때 자신의 프로퍼티 → \`[[Prototype]]\` → 그 상위 프로토타입 → … → \`null\`까지 탐색한다.
3. 함수 객체는 \`prototype\` 프로퍼티를 별도로 가진다. \`new F()\`로 만든 인스턴스의 \`[[Prototype]]\`은 \`F.prototype\`이 된다.
4. \`F.prototype.constructor\`는 기본적으로 \`F\`를 가리키지만, 프로토타입을 통째로 교체하면 이 연결이 깨질 수 있다.
5. 체인 어디에도 없으면 \`undefined\`를 반환한다. \`in\` 연산자는 체인 전체를, \`hasOwnProperty\`는 자기 프로퍼티만 검사한다.`,
    comparisonMd: `| 구분 | \`prototype\` | \`[[Prototype]]\` / \`__proto__\` | \`class\` |
| :--- | :--- | :--- | :--- |
| 소유 | 함수 객체 | 모든 객체 | 문법적 설탕 |
| 의미 | 생성자 함수의 인스턴스 원형 | 객체의 실제 상속 링크 | 프로토타입 체인을 사용하는 선언 |
| 변경 | \`F.prototype = {...}\` | \`Object.setPrototypeOf(obj, proto)\` | \`extends\`로 체인 구성 |`,
    codeExampleMd: `\`\`\`js
function Animal(name) { this.name = name; }
Animal.prototype.speak = function () { return \`\${this.name} makes a sound\`; };

const dog = new Animal('Dog');
console.log(dog.speak()); // Dog makes a sound
console.log(Object.getPrototypeOf(dog) === Animal.prototype); // true
console.log(dog.hasOwnProperty('speak')); // false (프로토타입에 있음)
\`\`\``,
    misconceptions: [
      {
        wrong: '인스턴스의 `__proto__`와 생성자 함수의 `prototype`은 항상 같은 객체다.',
        actual:
          '`instance.__proto__`는 `Constructor.prototype`을 가리키는 것이 일반적이지만, `Object.create`나 `Object.setPrototypeOf`로 직접 바꾸면 달라진다. `__proto__`는 접근자이고 `prototype`은 함수의 일반 프로퍼티다.',
        whyConfusing: '이름이 비슷하고 콘솔에서 같은 객체처럼 보이기 때문이다.',
      },
      {
        wrong: '`class`는 프로토타입과 무관한 완전히 새로운 상속 시스템이다.',
        actual:
          'ES6 `class`는 프로토타입 체인을 사용하는 문법적 설탕이다. 메서드는 `Class.prototype`에 정의되고, `extends`는 체인을 연결한다.',
        whyConfusing: 'Java/C++ 같은 클래스 기반 언어와 문법이 비슷해 보이기 때문이다.',
      },
      {
        wrong: '프로토타입을 바꾸면 이미 만들어진 인스턴스에는 영향이 없다.',
        actual:
          '`Constructor.prototype`을 교체하면 이후 `new`로 만드는 인스턴스만 새 프로토타입을 본다. 기존 인스턴스는 생성 당시의 프로토타입 참조를 그대로 유지한다.',
        whyConfusing: '“프로토타입은 공유된다”는 설명을 모든 시점에 적용한다고 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`Object.create(null)\`로 만든 객체는 프로토타입이 없어 \`toString\` 같은 기본 메서드도 없다. 순수 딕셔너리로 유용하다.
- \`for...in\`은 상속된 enumerable 프로퍼티까지 순회하므로 \`Object.hasOwn\`으로 걸러야 한다.
- \`Object.setPrototypeOf\`는 성능 최적화를 깨뜨릴 수 있어 핫 패스에서 피한다.`,
    rubric: [
      '프로퍼티 탐색이 자기 자신 → 프로토타입 체인 → null 순서임을 설명했는가',
      '`Constructor.prototype`과 인스턴스 `[[Prototype]]`의 관계를 구분했는가',
      '`class`가 프로토타입 체인의 문법적 설탕임을 설명했는가',
    ],
    tags: ['javascript', 'prototype', 'inheritance', 'oop'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/prototype-inheritance.mdx' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    related: ['js.this-binding', 'js.closure'],
  },
  {
    id: 'js.this-binding',
    title: 'this 바인딩 규칙',
    englishTerm: 'this Binding, Implicit/Explicit Binding, Arrow Function this',
    domain: '05-javascript-typescript',
    subdomain: 'prototype-oop-this',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'this는 함수가 “어떻게 호출되었는지”에 따라 결정되는 실행 컨텍스트의 바인딩이며, 일반 호출·메서드 호출·call/apply/bind·new·화살표 함수에서 서로 다른 규칙을 따른다.',
    whyNeeded:
      '같은 함수라도 메서드로 호출되면 객체를, 생성자로 호출되면 새 인스턴스를 가리켜야 한다. 이 유연성이 프로토타입 메서드 재사용과 객체 지향 패턴을 가능하게 하지만, 콜백에서 this를 잃는 문제도 만든다.',
    mechanismMd: `1. **new 바인딩**: \`new F()\`는 새 객체를 만들고 \`this\`를 그 객체에 묶는다. 반환값이 객체가 아니면 새 객체가 반환된다.
2. **명시적 바인딩**: \`fn.call(obj)\`, \`fn.apply(obj, args)\`, \`fn.bind(obj)\`가 this를 직접 지정한다. bind는 새 함수를 반환한다.
3. **암시적 바인딩**: \`obj.method()\`는 \`obj\`를 this로 사용한다. 메서드를 변수에 꺼내 \`fn()\`으로 호출하면 이 바인딩이 사라진다.
4. **기본 바인딩**: 일반 함수 호출에서 strict mode면 \`undefined\`, 아니면 전역 객체다.
5. **화살표 함수**: own this가 없고, 정의된 렉시컬 스코프의 this를 캡처한다. \`call/apply/bind\`로 바꿀 수 없다.
6. 우선순위는 new > 명시적 > 암시적 > 기본이며, 화살표 함수는 이 규칙에서 예외다.`,
    comparisonMd: `| 호출 형태 | this | 예시 |
| :--- | :--- | :--- |
| \`obj.method()\` | obj | 암시적 바인딩 |
| \`fn.call(obj)\` | obj | 명시적 바인딩 |
| \`new F()\` | 새 인스턴스 | new 바인딩 |
| \`fn()\` | undefined(strict) / 전역 | 기본 바인딩 |
| 화살표 함수 | 정의 시점의 렉시컬 this | own this 없음 |`,
    codeExampleMd: `\`\`\`js
const counter = {
  count: 0,
  increment() { this.count += 1; return this.count; },
};
const increment = counter.increment;
// increment(); // strict mode: TypeError (this === undefined)
console.log(counter.increment()); // 1
console.log(counter.increment.call({ count: 10 })); // 11

const obj = {
  value: 42,
  getValue: () => this.value,
};
console.log(obj.getValue()); // undefined (화살표는 obj를 this로 쓰지 않음)
\`\`\``,
    misconceptions: [
      {
        wrong: 'this는 함수가 정의된 위치에 따라 결정된다.',
        actual:
          '일반 함수의 this는 호출 방식에 따라 결정된다. 화살표 함수만 정의 시점의 렉시컬 this를 캡처한다.',
        whyConfusing: '“렉시컬 스코프”와 “this 바인딩”을 같은 규칙으로 생각하기 쉽다.',
      },
      {
        wrong: '화살표 함수도 call/apply로 this를 바꿀 수 있다.',
        actual:
          '화살표 함수는 own this가 없어 call/apply/bind의 this 인자를 무시한다. 첫 번째 인자는 일반 인자로 전달된다.',
        whyConfusing: '모든 함수가 같은 바인딩 규칙을 따른다고 오해하기 쉽다.',
      },
      {
        wrong: '메서드를 변수에 할당해도 this는 원래 객체를 유지한다.',
        actual:
          '`const fn = obj.method; fn()`은 기본 바인딩으로 호출되어 this를 잃는다. 필요하면 `bind`하거나 화살표로 감싸야 한다.',
        whyConfusing: '함수와 객체의 연결이 값에 복사된다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`setTimeout(obj.method, 0)\`도 this를 잃는다. \`setTimeout(() => obj.method(), 0)\` 또는 bind를 사용한다.
- DOM 이벤트 핸들러에서 일반 함수의 this는 이벤트를 발생시킨 요소다. 화살표 함수는 상위 스코프의 this를 쓴다.
- \`bind\`된 함수를 \`new\`로 호출하면 new 바인딩이 우선한다.`,
    rubric: [
      'this가 호출 방식에 따라 결정됨을 설명했는가',
      'new/명시적/암시적/기본 바인딩의 우선순위를 설명했는가',
      '화살표 함수가 렉시컬 this를 캡처하며 call/apply로 바꿀 수 없음을 설명했는가',
    ],
    tags: ['javascript', 'this', 'binding', 'arrow-function'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/this.mdx' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    prerequisites: ['js.call-stack-execution-context'],
    related: ['js.prototype-chain', 'js.closure'],
  },
  {
    id: 'js.hoisting-tdz',
    title: '호이스팅과 TDZ',
    englishTerm: 'Hoisting, Temporal Dead Zone, var/let/const, Function Declaration',
    domain: '05-javascript-typescript',
    subdomain: 'execution-context-scope-closure',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      '호이스팅은 선언이 스코프의 최상단으로 “끌어올려지는” 것처럼 동작하는 현상이고, TDZ는 let/const가 선언되기 전까지 접근할 수 없는 구간이다.',
    whyNeeded:
      'JS 엔진은 실행 전에 스코프를 스캔해 선언을 미리 등록한다. 이 동작을 이해해야 “왜 선언 전에 함수는 호출되는데 변수는 에러가 나는지”를 정확히 설명하고, 초기화 순서 버그를 피할 수 있다.',
    mechanismMd: `1. 실행 컨텍스트 생성 시 스코프의 선언들을 환경 레코드에 등록한다. 이것을 선언적 환경 레코드 설정 단계라고 본다.
2. \`var\` 선언은 등록과 동시에 \`undefined\`로 초기화된다. 그래서 선언 전에 읽어도 \`undefined\`가 나온다.
3. 함수 선언문은 함수 객체까지 함께 초기화되어 선언 전에 호출할 수 있다.
4. \`let\`/\`const\`/\`class\`는 등록되지만 초기화되지 않는다. 선언문에 도달하기 전까지 접근하면 ReferenceError가 발생하며, 이 구간이 TDZ다.
5. \`typeof\`도 TDZ 변수에는 예외 없이 ReferenceError를 던진다.`,
    comparisonMd: `| 선언 | 호이스팅 | 선언 전 접근 | 스코프 |
| :--- | :--- | :--- | :--- |
| \`var\` | 등록 + undefined 초기화 | \`undefined\` | 함수 스코프 |
| 함수 선언문 | 함수 객체까지 초기화 | 호출 가능 | 함수/블록 |
| \`let\`/\`const\` | 등록만, TDZ | ReferenceError | 블록 스코프 |
| \`class\` | 등록만, TDZ | ReferenceError | 블록 스코프 |`,
    codeExampleMd: `\`\`\`js
console.log(a); // undefined
// console.log(b); // ReferenceError: Cannot access 'b' before initialization
var a = 1;
let b = 2;

sayHi(); // 가능
function sayHi() { console.log('hi'); }

// sayBye(); // TypeError: sayBye is not a function
var sayBye = function () { console.log('bye'); };
\`\`\``,
    misconceptions: [
      {
        wrong: '모든 선언은 호이스팅되어 선언 전에도 사용할 수 있다.',
        actual:
          '`var`는 undefined로 초기화되어 읽을 수 있지만, `let/const/class`는 TDZ 때문에 선언 전 접근 시 ReferenceError가 난다.',
        whyConfusing:
          '“호이스팅 = 끌어올리기”라는 비유가 “사용 가능”까지 의미한다고 오해하기 쉽다.',
      },
      {
        wrong: '`let`과 `const`는 호이스팅되지 않는다.',
        actual:
          '호이스팅은 되지만 초기화가 되지 않아 TDZ에 놓인다. 선언 자체가 스코프 전체에서 유효하다는 증거다.',
        whyConfusing: 'TDZ 에러를 “호이스팅 안 됨”으로 표현하는 자료가 많다.',
      },
      {
        wrong: '함수 표현식도 함수 선언문처럼 선언 전에 호출할 수 있다.',
        actual:
          '함수 표현식은 변수에 할당되는 값이다. `var`라면 선언 전에 undefined라 호출 시 TypeError가, `let/const`라면 TDZ ReferenceError가 발생한다.',
        whyConfusing: '함수 선언문과 함수 표현식의 차이를 구분하지 않기 때문이다.',
      },
    ],
    edgeCasesMd: `- 블록 스코프 안의 함수 선언문은 strict mode에서 블록 스코프를 따른다.
- \`typeof undeclaredVariable\`은 \`undefined\`지만, TDZ 변수에 \`typeof\`를 쓰면 ReferenceError다.
- 매개변수와 같은 이름의 \`let\`을 함수 본문에서 선언하면 SyntaxError가 난다.`,
    rubric: [
      'var와 let/const의 호이스팅 차이를 TDZ로 설명했는가',
      '함수 선언문과 함수 표현식의 차이를 설명했는가',
      'TDZ에서 typeof도 에러가 남을 설명했는가',
    ],
    tags: ['javascript', 'hoisting', 'tdz', 'scope'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/hoisting.mdx' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/tdz.mdx' },
    ],
    prerequisites: ['js.call-stack-execution-context'],
    related: ['js.closure', 'js.event-loop-microtask-macrotask'],
  },
  {
    id: 'js.promise-async-await',
    title: 'Promise와 async/await',
    englishTerm: 'Promise, Thenable, async/await, Microtask',
    domain: '05-javascript-typescript',
    subdomain: 'event-loop-async',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'Promise는 비동기 작업의 최종 완료/실패를 나타내는 상태 머신 객체이고, async/await는 Promise를 동기 코드처럼 읽히게 감싸는 문법적 설탕이다.',
    whyNeeded:
      '콜백 중첩(콜백 지옥) 없이 비동기 흐름을 위에서 아래로 읽고, 성공·실패·정리 작업을 일관된 방식으로 조합하기 위해 Promise가 필요하다. async/await는 에러 전파와 순차 실행을 직관적으로 만든다.',
    mechanismMd: `1. Promise는 \`pending → fulfilled\` 또는 \`pending → rejected\`로 한 번만 전이한다. 이미 결정된 Promise의 상태는 바뀌지 않는다.
2. \`new Promise(executor)\`의 executor는 동기적으로 즉시 실행된다. resolve/reject를 호출해 상태를 결정한다.
3. \`.then(onFulfilled, onRejected)\`는 새 Promise를 반환하며, 콜백은 항상 Microtask로 스케줄링된다.
4. \`async\` 함수는 항상 Promise를 반환한다. 함수 안에서 던진 예외는 rejected Promise가 된다.
5. \`await value\`는 value가 Promise가 아니면 그대로 통과하고, Promise면 settled될 때까지 함수 실행을 일시 중단한다. 재개는 Microtask로 이루어진다.
6. \`try/catch\`는 await에서 발생한 rejection을 잡을 수 있다.`,
    comparisonMd: `| 구분 | 콜백 | Promise | async/await |
| :--- | :--- | :--- | :--- |
| 가독성 | 중첩되기 쉬움 | 체이닝 | 동기 코드와 유사 |
| 에러 처리 | 각 콜백에서 처리 | .catch | try/catch |
| 병렬 실행 | 수동 조합 | Promise.all/allSettled | Promise.all + await |
| 지연 평가 | 즉시 실행 | 즉시 시작 | 즉시 시작 |`,
    codeExampleMd: `\`\`\`js
async function loadUser(id) {
  try {
    const response = await fetch(\`/api/users/\${id}\`);
    if (!response.ok) throw new Error(\`HTTP \${response.status}\`);
    return await response.json();
  } catch (error) {
    console.error('사용자 로드 실패', error);
    throw error;
  }
}

// 병렬 실행
const [user, posts] = await Promise.all([loadUser(1), fetch('/api/posts').then(r => r.json())]);
\`\`\``,
    misconceptions: [
      {
        wrong: 'async 함수는 별도 스레드에서 실행된다.',
        actual:
          'async 함수도 JS 메인 스레드에서 실행된다. 첫 await 전까지는 동기적으로 실행되고, await 이후 재개가 Microtask로 스케줄링될 뿐이다.',
        whyConfusing: '“비동기 = 다른 스레드”라는 일반적인 이미지 때문이다.',
      },
      {
        wrong: 'await는 메인 스레드를 블로킹한다.',
        actual:
          'await는 async 함수의 실행만 일시 중단하고 콜 스택을 반환한다. 그동안 다른 태스크와 렌더링이 진행될 수 있다.',
        whyConfusing: '동기 코드처럼 “기다린다”고 표현하기 때문이다.',
      },
      {
        wrong: 'Promise executor 안의 코드도 비동기로 실행된다.',
        actual:
          'executor는 `new Promise` 시점에 동기적으로 즉시 실행된다. resolve/reject 이후 연결된 콜백만 Microtask로 실행된다.',
        whyConfusing: 'Promise 전체가 비동기라고 뭉뚱그려 이해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`Promise.all\`은 하나라도 reject되면 즉시 reject되지만, 이미 시작된 다른 Promise는 취소되지 않는다.
- \`Promise.allSettled\`는 모든 결과를 기다려 성공/실패를 배열로 돌려준다.
- \`await\`를 루프 안에서 순차적으로 쓰면 병렬화 기회를 놓칠 수 있다. 독립 작업은 \`Promise.all\`로 묶는다.
- \`.then\`에 전달한 콜백에서 예외가 나면 반환된 새 Promise가 rejected된다.`,
    rubric: [
      'Promise의 세 상태와 한 번만 전이한다는 성질을 설명했는가',
      'then/await 콜백이 Microtask로 실행됨을 설명했는가',
      'async 함수가 항상 Promise를 반환하고 예외가 rejection이 됨을 설명했는가',
      'await가 메인 스레드를 블로킹하지 않음을 설명했는가',
    ],
    tags: ['javascript', 'promise', 'async-await', 'microtask', 'error-handling'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/promise.mdx' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/async-await.mdx' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    prerequisites: ['js.event-loop-microtask-macrotask'],
    related: ['js.generators-iterators', 'js.event-loop-microtask-macrotask'],
  },
  {
    id: 'js.generators-iterators',
    title: '제너레이터와 이터레이터 프로토콜',
    englishTerm: 'Generator, Iterator Protocol, Iterable Protocol, yield',
    domain: '05-javascript-typescript',
    subdomain: 'modules-proxy-meta',
    difficulty: 4,
    frequency: 3,
    elevatorPitch:
      '제너레이터는 yield에서 실행을 일시 중단하고 재개할 수 있는 함수이며, 이터레이터 프로토콜을 구현해 for...of·전개 연산자와 자연스럽게 결합한다.',
    whyNeeded:
      '무한 시퀀스, 지연 평가, 비동기 흐름 제어, 대용량 데이터 스트리밍을 메모리 효율적으로 표현하기 위해 필요하다. 내부적으로는 상태를 가진 코루틴처럼 동작한다.',
    mechanismMd: `1. \`function*\`로 선언된 함수를 호출하면 본문이 즉시 실행되지 않고 제너레이터 객체(이터레이터)가 반환된다.
2. \`next()\`를 호출하면 본문이 다음 \`yield\`까지 실행되고 \`{ value, done }\`을 반환한다.
3. \`yield\`는 값을 밖으로 내보내고 실행 위치와 지역 상태를 보존한다. 다음 \`next(arg)\`의 인자는 \`yield\` 표현식의 결과가 된다.
4. \`return value\`는 \`{ value, done: true }\`로 종료한다. \`throw(error)\`는 제너레이터 내부에 예외를 주입한다.
5. \`yield*\`는 다른 이터러블의 yield를 위임받아 이어 붙인다.
6. 제너레이터 객체는 \`Symbol.iterator\`를 구현하므로 for...of, 전개, 구조 분해에 사용할 수 있다.`,
    comparisonMd: `| 구분 | 일반 함수 | 제너레이터 | async 제너레이터 |
| :--- | :--- | :--- | :--- |
| 실행 | 호출 시 끝까지 | yield마다 중단/재개 | await + yield |
| 반환 | 값 | 이터레이터 | async 이터레이터 |
| 사용 | 즉시 계산 | 지연 평가/무한 시퀀스 | 스트리밍 비동기 데이터 |`,
    codeExampleMd: `\`\`\`js
function* idGenerator() {
  let id = 0;
  while (true) {
    yield ++id;
  }
}
const ids = idGenerator();
console.log(ids.next().value); // 1
console.log(ids.next().value); // 2
for (const id of idGenerator()) {
  if (id > 3) break;
  console.log(id); // 1, 2, 3
}
\`\`\``,
    misconceptions: [
      {
        wrong: '제너레이터 함수를 호출하면 본문이 즉시 실행된다.',
        actual:
          '호출 시에는 제너레이터 객체만 반환되고, 첫 `next()`가 호출되어야 본문이 첫 yield까지 실행된다.',
        whyConfusing: '일반 함수 호출의 습관 때문이다.',
      },
      {
        wrong: 'yield는 값을 반환하고 제너레이터를 완전히 종료한다.',
        actual:
          'yield는 일시 중단일 뿐이다. 다음 next() 호출 시 이어서 실행되며, return이나 본문 끝에서만 done이 true가 된다.',
        whyConfusing: 'return과 yield를 같은 종료 의미로 생각하기 쉽다.',
      },
      {
        wrong: '제너레이터는 비동기 작업을 자동으로 처리한다.',
        actual:
          '제너레이터 자체는 동기 실행 흐름을 중단/재개할 뿐이다. 비동기 처리는 yield된 Promise를 밖에서 await하거나 async 제너레이터를 써야 한다.',
        whyConfusing: 'async/await 이전에 제너레이터로 비동기 흐름을 제어했던 역사 때문이다.',
      },
    ],
    edgeCasesMd: `- 제너레이터는 한 번 소진되면 재사용할 수 없다. 새 이터레이터가 필요하면 제너레이터 함수를 다시 호출한다.
- \`for...of\`는 done이 true가 되면 자동으로 종료하고, 중간 break 시 \`return()\`을 호출해 정리할 수 있다.
- async 제너레이터는 \`for await...of\`로 소비한다.`,
    rubric: [
      '제너레이터 호출 시 본문이 즉시 실행되지 않음을 설명했는가',
      'yield에서 상태가 보존되고 next로 재개됨을 설명했는가',
      '이터레이터 프로토콜({ value, done })과 for...of의 관계를 설명했는가',
    ],
    tags: ['javascript', 'generator', 'iterator', 'lazy-evaluation'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/generators.mdx' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/iterators.mdx' },
    ],
    related: ['js.promise-async-await', 'js.event-loop-microtask-macrotask'],
  },
  {
    id: 'js.proxy-reflect',
    title: 'Proxy와 Reflect 메타프로그래밍',
    englishTerm: 'Proxy, Trap, Reflect, Meta-programming',
    domain: '05-javascript-typescript',
    subdomain: 'modules-proxy-meta',
    difficulty: 4,
    frequency: 3,
    elevatorPitch:
      'Proxy는 객체의 기본 동작(get/set/has/deleteProperty 등)을 가로채는 래퍼를 만들고, Reflect는 그 기본 동작을 안전하게 호출할 수 있는 표준 API다.',
    whyNeeded:
      '객체 접근을 관찰·검증·변환해야 하는 반응형 상태 관리, ORM 지연 로딩, 접근 로깅, 유효성 검사, 불변 객체 구현에 필요하다. Reflect를 함께 쓰면 프록시 트랩에서 원래 동작을 보존할 수 있다.',
    mechanismMd: `1. \`new Proxy(target, handler)\`는 target을 감싼 새 객체를 반환한다.
2. handler의 트랩이 해당 연산을 가로챈다. 예: \`get(target, prop, receiver)\`, \`set(target, prop, value, receiver)\`, \`has\`, \`deleteProperty\`, \`ownKeys\`.
3. 트랩에서 \`Reflect.get(target, prop, receiver)\`를 호출하면 기본 동작을 그대로 수행한다. receiver는 getter의 this를 올바르게 전달하는 데 중요하다.
4. \`set\` 트랩은 성공 여부를 boolean으로 반환해야 한다. strict mode에서 false를 반환하면 TypeError가 난다.
5. Proxy는 target의 불변 조건(invariant)을 위반할 수 없다. 예: non-configurable 프로퍼티를 \`ownKeys\`에서 숨길 수 없다.
6. Proxy는 투명한 래퍼가 아니므로 \`=== target\` 비교, 내장 슬롯 접근, 성능에 주의한다.`,
    comparisonMd: `| 구분 | Proxy | Object.defineProperty | Reflect |
| :--- | :--- | :--- | :--- |
| 대상 | 객체 전체 연산 | 특정 프로퍼티 | 기본 연산 호출 |
| 동적 키 | 가능 | 키를 미리 알아야 함 | 가능 |
| 용도 | 반응형/검증/로깅 | getter/setter 정의 | 트랩 기본 동작 위임 |`,
    codeExampleMd: `\`\`\`js
const target = { age: 20 };
const proxy = new Proxy(target, {
  get(obj, prop, receiver) {
    if (prop === 'isAdult') return Reflect.get(obj, 'age', receiver) >= 18;
    return Reflect.get(obj, prop, receiver);
  },
  set(obj, prop, value) {
    if (prop === 'age' && (typeof value !== 'number' || value < 0)) {
      throw new RangeError('age는 0 이상의 숫자여야 해요');
    }
    return Reflect.set(obj, prop, value);
  },
});
console.log(proxy.isAdult); // true
proxy.age = 30;
console.log(target.age); // 30
\`\`\``,
    misconceptions: [
      {
        wrong: 'Proxy는 대상 객체를 복사한 새 객체다.',
        actual:
          'Proxy는 target을 감싸는 별도의 객체이며, 기본 동작은 target에 위임된다. target을 직접 수정하면 프록시를 통한 관찰 없이도 반영된다.',
        whyConfusing: '“새 객체가 만들어진다”는 점 때문에 복사본으로 오해하기 쉽다.',
      },
      {
        wrong: 'Proxy와 Object.defineProperty는 완전히 같은 기능이다.',
        actual:
          'defineProperty는 특정 프로퍼티의 getter/setter를 정의하는 데 그치고, Proxy는 get/set/has/delete/ownKeys 등 객체 전체 연산을 동적으로 가로챈다.',
        whyConfusing: '둘 다 “접근을 가로챈다”고 설명되기 때문이다.',
      },
      {
        wrong: 'Reflect는 Proxy의 폴리필이다.',
        actual:
          'Reflect는 기본 객체 연산을 함수 형태로 제공하는 표준 내장 객체다. Proxy 트랩에서 기본 동작을 위임할 때 주로 함께 사용한다.',
        whyConfusing: '이름과 사용 맥락이 항상 붙어 다니기 때문이다.',
      },
    ],
    edgeCasesMd: `- Proxy를 통한 \`this\`는 receiver로 전달된다. getter에서 올바른 this를 유지하려면 Reflect.get의 세 번째 인자를 사용한다.
- \`Object.keys\`는 ownKeys + getOwnPropertyDescriptor 트랩을 함께 호출한다.
- Proxy는 성능 오버헤드가 있으므로 핫 패스에서 남용하지 않는다. Vue 3의 reactivity도 Proxy 비용을 최적화해 사용한다.`,
    rubric: [
      'Proxy가 객체 연산을 가로채는 래퍼임을 설명했는가',
      'Reflect가 기본 동작을 위임하는 표준 API임을 설명했는가',
      'set 트랩의 boolean 반환과 불변 조건을 설명했는가',
    ],
    tags: ['javascript', 'proxy', 'reflect', 'metaprogramming', 'reactivity'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/proxy.mdx' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/reflect.mdx' },
    ],
    related: ['js.prototype-chain', 'fe.virtual-dom-reconciliation'],
  },
  {
    id: 'js.v8-garbage-collection',
    title: 'V8 가비지 컬렉션과 메모리 관리',
    englishTerm: 'V8 Garbage Collection, Young/Old Generation, Scavenge, Mark-Sweep-Compact',
    domain: '05-javascript-typescript',
    subdomain: 'engine-v8-memory-gc',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      'V8은 세대별 가설에 따라 새 객체를 Young Generation에서 빠르게 수거하고, 살아남은 객체를 Old Generation으로 승격해 Mark-Sweep-Compact로 관리하는 가비지 컬렉터를 사용한다.',
    whyNeeded:
      'JS는 개발자가 직접 free를 호출하지 않아도 메모리가 회수되어야 한다. GC 동작을 이해하면 메모리 누수, GC pause, 대량 객체 할당으로 인한 성능 저하를 진단할 수 있다.',
    mechanismMd: `1. V8 힙은 Young Generation(Scavenger)과 Old Generation(Mark-Sweep-Compact)으로 나뉜다. 대부분의 객체는 Young에서 태어나 빠르게 죽는다는 세대별 가설을 이용한다.
2. Young Generation은 from/to 두 세미스페이스로 구성된다. 살아 있는 객체를 to로 복사하고 from을 비우는 Scavenge를 수행한다.
3. 여러 번 살아남은 객체는 Old Generation으로 승격된다.
4. Old Generation은 Mark(도달 가능성 표시) → Sweep(죽은 객체 제거) → Compact(단편화 정리)로 수거한다.
5. Incremental/Concurrent Marking으로 메인 스레드 정지 시간을 줄인다.
6. 도달 가능성이 기준이므로, 전역 변수·클로저·타이머·DOM 리스너가 객체를 붙잡고 있으면 수거되지 않는다.`,
    comparisonMd: `| 구분 | Young Generation | Old Generation |
| :--- | :--- | :--- |
| 대상 | 새로 생성된 객체 | 여러 번 살아남은 객체 |
| 알고리즘 | Scavenge(복사) | Mark-Sweep-Compact |
| 속도 | 빠름 | 상대적으로 느림 |
| 목표 | 단명 객체 빠른 회수 | 장수 객체 안정적 관리 |`,
    codeExampleMd: `\`\`\`js
// 도달 가능성이 있으면 GC되지 않는다.
const cache = new Map();
function remember(key, value) {
  cache.set(key, value); // 전역 캐시가 참조를 유지
}

// WeakMap은 키 객체가 다른 곳에서 도달 불가능해지면 엔트리도 수거된다.
const weak = new WeakMap();
function attach(obj, metadata) {
  weak.set(obj, metadata);
}
\`\`\``,
    misconceptions: [
      {
        wrong: '변수에 null을 할당하면 즉시 GC가 실행된다.',
        actual:
          'null 할당은 도달 가능성 참조를 하나 끊을 뿐이고, GC는 엔진이 필요하다고 판단할 때 비동기적으로 실행된다.',
        whyConfusing: '수동 해제처럼 보이기 때문이다.',
      },
      {
        wrong: 'V8은 참조 카운팅만으로 메모리를 회수한다.',
        actual:
          'V8의 주된 알고리즘은 도달 가능성 기반 Mark-Sweep 계열이다. 순환 참조도 외부에서 도달할 수 없으면 수거된다.',
        whyConfusing: '초기 브라우저 엔진의 참조 카운팅 방식과 혼동하기 쉽다.',
      },
      {
        wrong: '클로저를 사용하면 무조건 메모리 누수가 생긴다.',
        actual:
          '클로저는 참조가 남는 동안 환경을 유지할 뿐이며, 참조가 끊기면 정상적으로 수거된다. 전역·타이머·리스너가 오래 붙잡는 경우가 진짜 누수다.',
        whyConfusing: '클로저와 누수를 같은 것으로 가르치는 자료가 많다.',
      },
    ],
    edgeCasesMd: `- \`WeakMap\`/\`WeakSet\`은 키/값을 약하게 참조해 캐시나 메타데이터에 적합하다.
- 대량의 단명 객체는 Young GC를 자주 유발해 처리량을 떨어뜨릴 수 있다. 객체 풀링은 항상 정답이 아니다.
- GC 로그(--trace-gc)와 힙 스냅샷으로 누수 지점을 찾는다.`,
    rubric: [
      'Young/Old 세대 구분과 세대별 가설을 설명했는가',
      'Scavenge와 Mark-Sweep-Compact의 차이를 설명했는가',
      '도달 가능성 기준과 흔한 메모리 누수 원인을 설명했는가',
    ],
    tags: ['javascript', 'v8', 'garbage-collection', 'memory-leak', 'performance'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/memory-life-cycle.mdx' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/garbage-collection.mdx' },
    ],
    prerequisites: ['js.closure'],
    related: ['js.event-loop-microtask-macrotask'],
  },
  {
    id: 'js.modules-esm-cjs',
    title: 'ESM과 CommonJS 모듈 시스템',
    englishTerm: 'ES Modules, CommonJS, Live Binding, Tree Shaking',
    domain: '05-javascript-typescript',
    subdomain: 'modules-proxy-meta',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      'ESM은 정적 import/export와 live binding을 사용하는 표준 모듈 시스템이고, CommonJS는 require/module.exports를 런타임에 동기 실행하는 Node.js 전통 방식이다.',
    whyNeeded:
      '모듈은 전역 오염을 막고 의존성을 명시하며, 번들러가 사용하지 않는 코드를 제거(tree shaking)하도록 돕는다. ESM과 CJS의 차이를 이해해야 순환 의존성·번들 크기·실행 시점 문제를 피할 수 있다.',
    mechanismMd: `1. ESM은 모듈 그래프를 정적으로 분석한다. import/export는 최상위에 있어야 하고, 경로는 문자열 리터럴이어야 한다.
2. ESM의 import는 **live binding**이다. 내보낸 변수의 복사본이 아니라 원본 바인딩을 참조하므로, 모듈 내부에서 값이 바뀌면 import한 쪽에서도 갱신된 값이 보인다.
3. ESM 모듈은 한 번만 평가되고 캐시된다. 순환 의존성에서는 이미 평가 중인 모듈의 바인딩이 TDZ일 수 있다.
4. CommonJS의 require는 동기적으로 모듈을 실행하고 module.exports를 반환한다. exports는 값의 복사본이므로 구조 분해하면 나중 변경이 반영되지 않는다.
5. ESM은 top-level await를 지원하고, CJS는 기본적으로 지원하지 않는다.
6. 번들러는 ESM의 정적 구조를 이용해 tree shaking을 수행한다. CJS의 동적 require는 정적 분석이 어렵다.`,
    comparisonMd: `| 구분 | ESM | CommonJS |
| :--- | :--- | :--- |
| 문법 | import/export | require/module.exports |
| 로딩 | 비동기 그래프, 정적 | 동기, 런타임 |
| 바인딩 | live binding | 값 복사 |
| Tree shaking | 유리 | 불리 |
| Top-level await | 지원 | 미지원 |`,
    codeExampleMd: `\`\`\`js
// counter.mjs
export let count = 0;
export function increment() { count += 1; }

// main.mjs
import { count, increment } from './counter.mjs';
console.log(count); // 0
increment();
console.log(count); // 1 (live binding)
\`\`\``,
    misconceptions: [
      {
        wrong: 'ESM import는 값을 복사해 온다.',
        actual:
          'ESM은 live binding이다. 원본 모듈의 변수가 바뀌면 import한 쪽에서도 바뀐 값이 보인다. 단, import한 바인딩에 직접 재할당할 수는 없다.',
        whyConfusing: '일반 변수 대입처럼 보이기 때문이다.',
      },
      {
        wrong: 'require와 import는 언제든 서로 바꿔 쓸 수 있다.',
        actual:
          'ESM은 정적 분석·비동기 로딩·top-level await 등 실행 의미가 다르다. CJS에서 ESM을 require하면 최신 Node에서도 제약이 있고, 번들러 설정에 따라 동작이 달라진다.',
        whyConfusing: 'Babel/Webpack이 문법을 변환해 주는 경우가 많기 때문이다.',
      },
      {
        wrong: '모듈은 import할 때마다 새로 실행된다.',
        actual:
          '모듈은 최초 평가 후 캐시된다. 같은 경로를 여러 번 import해도 동일한 인스턴스를 공유한다. 캐시를 피하려면 쿼리 문자열 등을 사용해야 한다.',
        whyConfusing: '“import = 파일 읽기”로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- ESM과 CJS를 한 프로젝트에서 섞으면 \`__dirname\`, \`require\`, \`module\` 부재 문제가 생긴다.
- package.json의 \`"type": "module"\`은 .js 파일을 ESM으로 해석하게 한다.
- 순환 의존성은 ESM에서 TDZ ReferenceError로 나타날 수 있다.`,
    rubric: [
      'ESM의 정적 구조와 live binding을 설명했는가',
      'CommonJS의 동기 실행과 값 복사 차이를 설명했는가',
      '모듈 캐시와 tree shaking의 관계를 설명했는가',
    ],
    tags: ['javascript', 'modules', 'esm', 'commonjs', 'bundler'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/modules.mdx' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    related: ['js.proxy-reflect'],
  },
  {
    id: 'js.debounce-throttle',
    title: '디바운스와 스로틀',
    englishTerm: 'Debounce, Throttle, Leading/Trailing Edge',
    domain: '05-javascript-typescript',
    subdomain: 'event-loop-async',
    difficulty: 2,
    frequency: 4,
    elevatorPitch:
      '디바운스는 연속 호출이 멈춘 뒤 일정 시간이 지나 한 번만 실행하고, 스로틀은 일정 시간 동안 최대 한 번만 실행하도록 호출 빈도를 제한하는 기법이다.',
    whyNeeded:
      '스크롤·리사이즈·입력·마우스 이동처럼 짧은 시간에 폭발적으로 발생하는 이벤트에서 불필요한 계산과 네트워크 요청을 줄여 렌더링 성능과 서버 부하를 지키기 위해 필요하다.',
    mechanismMd: `1. **디바운스**: 호출될 때마다 타이머를 초기화한다. 마지막 호출 후 \`wait\`ms 동안 추가 호출이 없으면 콜백을 실행한다. leading 옵션을 주면 첫 호출 즉시 실행할 수도 있다.
2. **스로틀**: 첫 호출을 즉시 실행하고, \`wait\`ms 동안 들어오는 호출은 무시한다. trailing 옵션을 주면 제한 구간이 끝날 때 마지막 호출을 실행한다.
3. 디바운스는 “끝날 때까지 기다렸다가 1번”, 스로틀은 “일정 주기마다 최대 1번”이다.
4. 검색어 자동완성은 디바운스, 무한 스크롤 위치 계산은 스로틀이 일반적이다.
5. 취소(flush/cancel) 기능을 제공하면 컴포넌트 언마운트 시 타이머를 정리할 수 있다.`,
    comparisonMd: `| 구분 | 디바운스 | 스로틀 |
| :--- | :--- | :--- |
| 실행 시점 | 연속 호출이 멈춘 뒤 | 일정 주기마다 |
| 호출량 | 마지막 1회 | 주기당 최대 1회 |
| 적합한 곳 | 검색 입력, 폼 검증 | 스크롤, 리사이즈, 드래그 |
| 위험 | 응답 지연 | 마지막 이벤트 누락 가능 |`,
    codeExampleMd: `\`\`\`js
function debounce(fn, wait) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function throttle(fn, wait) {
  let last = 0;
  return (...args) => {
    const now = Date.now();
    if (now - last >= wait) {
      last = now;
      fn(...args);
    }
  };
}
\`\`\``,
    misconceptions: [
      {
        wrong: '디바운스는 호출마다 wait만큼 지연 실행한다.',
        actual:
          '호출이 있을 때마다 타이머를 취소하고 다시 시작한다. 연속 호출 중에는 실행되지 않고, 마지막 호출 후 wait이 지나야 한 번 실행된다.',
        whyConfusing: 'setTimeout 지연과 비슷해 보이기 때문이다.',
      },
      {
        wrong: '스로틀과 디바운스는 같은 것이다.',
        actual:
          '스로틀은 주기마다 최대 1회를 보장하지만, 디바운스는 조용해질 때까지 기다린다. 연속 이벤트에서 실행 횟수와 시점이 다르다.',
        whyConfusing: '둘 다 “호출을 줄인다”는 목적이 같기 때문이다.',
      },
      {
        wrong: '디바운스/스로틀은 네트워크 요청에만 쓰인다.',
        actual:
          'DOM 측정, 레이아웃 계산, 캔버스 렌더링, 상태 업데이트 등 메인 스레드 작업 전반에 쓰인다.',
        whyConfusing: '검색 자동완성 예제가 대표적이라서 그렇게 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 컴포넌트 언마운트 시 타이머를 정리하지 않으면 메모리 누수와 언마운트 후 setState 경고가 생길 수 있다.
- React에서는 useMemo/useCallback으로 디바운스 함수를 안정화해야 매 렌더마다 새 타이머가 생기지 않는다.
- leading/trailing 옵션 조합에 따라 첫 호출과 마지막 호출의 실행 여부가 달라진다.`,
    rubric: [
      '디바운스와 스로틀의 실행 시점 차이를 설명했는가',
      '각각이 적합한 실제 사용 사례를 구분했는가',
      '타이머 정리와 leading/trailing 옵션을 설명했는가',
    ],
    tags: ['javascript', 'debounce', 'throttle', 'performance', 'event'],
    sources: [
      { repo: 'Chalarangelo/30-seconds-of-code', path: 'content/snippets/js/s/debounce.md' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    related: ['fe.web-performance-cwv', 'js.event-loop-microtask-macrotask'],
  },
  {
    id: 'js.shallow-deep-copy',
    title: '얕은 복사와 깊은 복사',
    englishTerm: 'Shallow Copy, Deep Copy, structuredClone, Reference Copy',
    domain: '05-javascript-typescript',
    subdomain: 'execution-context-scope-closure',
    difficulty: 2,
    frequency: 4,
    elevatorPitch:
      '얕은 복사는 최상위 프로퍼티만 새로 만들고 중첩 객체는 참조를 공유하며, 깊은 복사는 중첩 구조까지 재귀적으로 복제해 완전히 독립된 값을 만든다.',
    whyNeeded:
      'React 상태 불변성, 설정 객체 병합, 캐시 스냅샷에서 참조 공유로 인한 의도치 않은 변경을 막으려면 복사 깊이를 정확히 알아야 한다. 잘못된 복사는 원본까지 오염시키는 버그를 만든다.',
    mechanismMd: `1. \`{ ...obj }\`, \`Object.assign({}, obj)\`, \`arr.slice()\`는 얕은 복사다. 최상위 프로퍼티/원소만 새 컨테이너에 담고, 값이 객체면 같은 참조를 복사한다.
2. 깊은 복사는 중첩 객체·배열을 재귀적으로 새로 만든다. \`structuredClone(obj)\`가 표준 API다.
3. \`JSON.parse(JSON.stringify(obj))\`는 함수, undefined, Symbol, BigInt, Date(문자열화), Map/Set, 순환 참조를 제대로 보존하지 못한다.
4. \`structuredClone\`은 Date, Map, Set, ArrayBuffer, 순환 참조를 지원하지만 함수·DOM 노드·프로토타입은 복제하지 못한다.
5. 불변 업데이트는 깊은 복사보다 경로상의 객체만 새로 만드는 방식이 효율적이다.`,
    comparisonMd: `| 방법 | 깊이 | 지원 | 한계 |
| :--- | :--- | :--- | :--- |
| spread / Object.assign | 얕음 | 일반 객체/배열 | 중첩 참조 공유 |
| JSON 직렬화 | 깊음 | JSON 호환 값 | Date/Map/Set/함수/순환 손실 |
| structuredClone | 깊음 | Date/Map/Set/순환 | 함수/DOM/프로토타입 불가 |
| 재귀 구현 | 깊음 | 직접 제어 | 성능/순환 처리 직접 구현 |`,
    codeExampleMd: `\`\`\`js
const original = { user: { name: 'Kim' }, tags: ['a'] };
const shallow = { ...original };
shallow.user.name = 'Lee';
console.log(original.user.name); // Lee (참조 공유)

const deep = structuredClone(original);
deep.user.name = 'Park';
console.log(original.user.name); // Lee (독립)
\`\`\``,
    misconceptions: [
      {
        wrong: '스프레드 연산자는 깊은 복사다.',
        actual: '스프레드는 최상위 프로퍼티만 복사한다. 중첩 객체는 같은 참조를 공유한다.',
        whyConfusing: '새 객체가 만들어져 원본과 분리된 것처럼 보이기 때문이다.',
      },
      {
        wrong: 'JSON.parse(JSON.stringify(obj))는 모든 값을 완벽히 복사한다.',
        actual:
          'Date는 문자열이 되고, undefined/함수/Symbol은 사라지며, Map/Set은 빈 객체가 되고, 순환 참조는 에러가 난다.',
        whyConfusing: '간단한 객체에서는 잘 동작하기 때문이다.',
      },
      {
        wrong: '깊은 복사가 항상 얕은 복사보다 안전하다.',
        actual:
          '깊은 복사는 비용이 크고, 함수·DOM·프로토타입 같은 값을 잃을 수 있다. 상태 불변성은 경로 복사나 불변 라이브러리로 해결하는 편이 효율적이다.',
        whyConfusing: '“원본 보호 = 무조건 깊은 복사”로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`Object.freeze\`는 얕게만 동결한다. 중첩 객체는 여전히 변경 가능하다.
- 순환 참조가 있는 객체는 JSON 복사가 실패하지만 structuredClone은 처리한다.
- class 인스턴스는 structuredClone 후 프로토타입을 잃어 일반 객체가 된다.`,
    rubric: [
      '얕은 복사가 중첩 참조를 공유함을 설명했는가',
      'structuredClone과 JSON 복사의 한계를 비교했는가',
      '불변 업데이트에서 비용과 안전성의 트레이드오프를 설명했는가',
    ],
    tags: ['javascript', 'copy', 'immutability', 'structured-clone', 'reference'],
    sources: [
      { repo: 'leonardomso/33-js-concepts', path: 'docs/concepts/shallow-copy-deep-copy.mdx' },
      { repo: 'Chalarangelo/30-seconds-of-code', path: 'content/snippets/js/s/clone-object.md' },
    ],
    related: ['js.v8-garbage-collection', 'fe.virtual-dom-reconciliation'],
  },
];
