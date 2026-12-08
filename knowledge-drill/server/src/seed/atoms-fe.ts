import type { CuratedAtom } from './types.ts';

export const FE_ATOMS: CuratedAtom[] = [
  {
    id: 'fe.browser-rendering-pipeline',
    title: '브라우저 렌더링 파이프라인',
    englishTerm: 'Critical Rendering Path, DOM, CSSOM, Render Tree, Layout, Paint, Composite',
    domain: '06-frontend-browser-web',
    subdomain: 'browser-rendering-pipeline',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '브라우저는 HTML을 DOM으로, CSS를 CSSOM으로 파싱한 뒤 두 트리를 합쳐 렌더 트리를 만들고, 레이아웃(위치·크기 계산) → 페인트(픽셀 기록) → 컴포지트(레이어 합성) 순서로 화면을 그린다.',
    whyNeeded:
      '렌더링 파이프라인의 어느 단계를 건드리는지에 따라 성능 비용이 수십 배 달라진다. 레이아웃을 유발하는 CSS와 컴포지트만 유발하는 CSS를 구분하면 애니메이션 끊김과 느린 첫 화면을 줄일 수 있다.',
    mechanismMd: `1. **파싱**: HTML 파서가 DOM을 만들고, \`<link rel="stylesheet">\`와 \`<style>\`은 CSSOM을 만든다. \`<script>\`는 기본적으로 파싱을 차단한다. async/defer로 차단을 완화한다.
2. **스타일 계산**: DOM 노드마다 매칭되는 CSS 규칙을 계산해 계산된 스타일(Computed Style)을 만든다.
3. **렌더 트리**: 화면에 보이는 노드만 대상으로 렌더 트리를 구성한다. \`display: none\`은 제외되고, \`visibility: hidden\`은 레이아웃 공간을 차지하므로 포함된다.
4. **레이아웃(Reflow)**: 뷰포트 기준으로 각 박스의 위치와 크기를 계산한다. 부모→자식 방향으로 전파된다.
5. **페인트**: 각 요소를 어떻게 픽셀로 칠할지 Paint Record를 만든다. 배경·테두리·텍스트·그림자 등이 포함된다.
6. **컴포지트**: 페인트된 레이어를 GPU에서 합성해 최종 화면을 만든다. \`transform\`, \`opacity\` 애니메이션은 레이아웃/페인트를 건너뛰고 컴포지트 단계에서 처리될 수 있다.`,
    comparisonMd: `| 변경 | Layout | Paint | Composite | 예시 |
| :--- | :---: | :---: | :---: | :--- |
| width/height/top/left | ✅ | ✅ | ✅ | 레이아웃 재계산 |
| color/background | ❌ | ✅ | ✅ | 페인트만 다시 |
| transform/opacity | ❌ | ❌ | ✅ | GPU 합성 |
| display: none | ✅ | ✅ | ✅ | 렌더 트리 제외 |`,
    codeExampleMd: `\`\`\`html
<!-- CSS는 head에서, 스크립트는 defer로 파싱 차단 최소화 -->
<link rel="stylesheet" href="/app.css" />
<script src="/app.js" defer></script>

<!-- 중요한 히어로 이미지는 preload -->
<link rel="preload" as="image" href="/hero.webp" fetchpriority="high" />
\`\`\``,
    misconceptions: [
      {
        wrong: 'DOM과 렌더 트리는 같은 것이다.',
        actual:
          '렌더 트리는 화면에 보이는 요소만 포함한다. `display: none` 요소는 DOM에는 있지만 렌더 트리에는 없다.',
        whyConfusing: '둘 다 “트리”라서 같은 구조로 생각하기 쉽다.',
      },
      {
        wrong: 'CSS 변경은 항상 레이아웃을 다시 계산한다.',
        actual:
          '`color`, `background-color`는 페인트만, `transform`, `opacity`는 컴포지트만 유발할 수 있다. 어떤 속성을 바꾸는지가 비용을 결정한다.',
        whyConfusing: '“스타일 변경 = 전체 다시 그리기”로 단순화하기 쉽다.',
      },
      {
        wrong: '스크립트는 항상 CSSOM이 완성된 뒤에만 실행된다.',
        actual:
          '일반 스크립트는 파서를 차단하고, 스타일시트가 로드 중이면 스크립트 실행이 스타일시트를 기다릴 수 있다. defer 스크립트는 DOM 파싱이 끝난 뒤 순서대로 실행된다.',
        whyConfusing: 'async/defer와 일반 script의 차이를 구분하지 않기 때문이다.',
      },
    ],
    edgeCasesMd: `- 웹폰트는 FOIT/FOUT을 유발한다. \`font-display: swap\`과 preload를 고려한다.
- 이미지의 width/height를 지정하지 않으면 레이아웃 시프트(CLS)가 발생한다.
- \`content-visibility: auto\`는 화면 밖 콘텐츠의 렌더링 비용을 줄인다.`,
    rubric: [
      'DOM/CSSOM → 렌더 트리 → 레이아웃 → 페인트 → 컴포지트 순서를 설명했는가',
      'display:none과 visibility:hidden의 렌더 트리 차이를 설명했는가',
      'transform/opacity가 레이아웃을 건너뛰는 이유를 설명했는가',
      '파서 차단 스크립트와 defer/async의 차이를 설명했는가',
    ],
    tags: ['browser', 'rendering', 'dom', 'cssom', 'critical-rendering-path'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/html-questions.md' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/css-questions.md' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/beyond/concepts/browser-rendering.mdx' },
    ],
    related: ['fe.reflow-repaint-compositing', 'fe.web-performance-cwv'],
  },
  {
    id: 'fe.reflow-repaint-compositing',
    title: '리플로우·리페인트·컴포지팅과 레이아웃 스래싱',
    englishTerm: 'Reflow, Repaint, Compositing, Layout Thrashing, Forced Synchronous Layout',
    domain: '06-frontend-browser-web',
    subdomain: 'browser-rendering-pipeline',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '리플로우는 위치·크기 재계산, 리페인트는 픽셀 다시 칠하기, 컴포지팅은 레이어 합성이며, 레이아웃 스래싱은 스타일 변경과 레이아웃 측정을 반복해 강제 동기 레이아웃을 연쇄 발생시키는 성능 안티패턴이다.',
    whyNeeded:
      '스크롤·애니메이션에서 60fps를 유지하려면 한 프레임(16.6ms) 안에 작업을 끝내야 한다. 어떤 DOM 조작이 어느 단계를 유발하는지 알면 불필요한 전체 재계산을 피할 수 있다.',
    mechanismMd: `1. 스타일 변경이 기하 속성(width, height, top, left, margin, font-size 등)에 영향을 주면 레이아웃이 무효화된다.
2. 색·배경·그림자처럼 기하에 영향을 주지 않는 변경은 페인트만 무효화한다.
3. \`transform\`, \`opacity\`는 별도 레이어에서 GPU 합성으로 처리될 수 있어 레이아웃/페인트를 건너뛴다.
4. \`offsetWidth\`, \`getBoundingClientRect()\`, \`scrollTop\` 같은 값을 읽으면 브라우저는 최신 레이아웃을 보장하기 위해 **강제 동기 레이아웃**을 수행한다.
5. 쓰기 → 읽기 → 쓰기 → 읽기를 반복하면 매번 레이아웃이 재계산되는 레이아웃 스래싱이 발생한다.
6. 해결: 읽기를 먼저 모아서 하고, 쓰기를 나중에 배치한다. \`requestAnimationFrame\`으로 프레임 경계를 맞춘다.`,
    comparisonMd: `| 작업 | 유발 단계 | 비용 |
| :--- | :--- | :--- |
| width/height 변경 | Layout → Paint → Composite | 높음 |
| color 변경 | Paint → Composite | 중간 |
| transform/opacity | Composite | 낮음 |
| offsetWidth 읽기 | 강제 Layout | 상황에 따라 높음 |`,
    codeExampleMd: `\`\`\`js
// ❌ 레이아웃 스래싱: 읽기와 쓰기가 교차
for (const el of items) {
  el.style.width = \`\${el.offsetWidth + 10}px\`;
}

// ✅ 읽기를 먼저, 쓰기를 나중에
const widths = items.map((el) => el.offsetWidth);
items.forEach((el, index) => {
  el.style.width = \`\${widths[index] + 10}px\`;
});
\`\`\``,
    misconceptions: [
      {
        wrong: '모든 CSS 변경은 리플로우를 일으킨다.',
        actual:
          '기하에 영향을 주지 않는 속성은 페인트만, transform/opacity는 컴포지트만 유발할 수 있다.',
        whyConfusing: '“스타일 변경 = 레이아웃”으로 뭉뚱그리기 때문이다.',
      },
      {
        wrong: '`will-change`를 많이 쓰면 무조건 빨라진다.',
        actual:
          '레이어를 미리 만들지만 메모리와 컴포지트 비용이 증가한다. 실제로 애니메이션되는 요소에만 제한적으로 사용해야 한다.',
        whyConfusing: 'GPU 가속이라는 키워드만 보고 남용하기 쉽다.',
      },
      {
        wrong: 'DOM 읽기는 항상 공짜다.',
        actual:
          '레이아웃을 무효화한 뒤 읽으면 강제 동기 레이아웃이 발생해 비용이 커진다. 읽기/쓰기 순서를 분리해야 한다.',
        whyConfusing: '단순 프로퍼티 접근처럼 보이기 때문이다.',
      },
    ],
    edgeCasesMd: `- \`position: fixed\`도 스크롤 컨테이너와 변형에 따라 새 레이어/컨테이닝 블록을 만든다.
- \`getComputedStyle\`은 스타일 계산을 강제할 수 있다.
- CSS 애니메이션은 \`transform\`과 \`opacity\` 중심으로 작성하고, \`top/left\` 애니메이션은 피한다.`,
    rubric: [
      '리플로우·리페인트·컴포지트의 유발 조건을 구분했는가',
      '강제 동기 레이아웃과 레이아웃 스래싱을 설명했는가',
      '읽기/쓰기 분리와 transform/opacity 최적화를 설명했는가',
    ],
    tags: ['browser', 'reflow', 'repaint', 'compositing', 'performance'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/css-questions.md' },
      { repo: 'Chalarangelo/30-seconds-of-code', path: 'content/snippets/js/s/force-reflow.md' },
    ],
    prerequisites: ['fe.browser-rendering-pipeline'],
    related: ['fe.web-performance-cwv'],
  },
  {
    id: 'fe.css-bfc',
    title: 'BFC(Block Formatting Context)와 마진 상쇄',
    englishTerm: 'Block Formatting Context, Margin Collapse, Float Containment, Clearfix',
    domain: '06-frontend-browser-web',
    subdomain: 'css-layout-bfc-stacking',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      'BFC는 블록 박스의 레이아웃이 독립적으로 계산되는 격리된 컨텍스트로, 내부 float를 포함하고 외부와의 마진 상쇄를 막아 레이아웃을 예측 가능하게 만든다.',
    whyNeeded:
      'float 레이아웃 붕괴, 부모-자식 마진 상쇄, 인접 형제 마진 겹침 같은 CSS의 직관적이지 않은 동작을 이해하고 제어하려면 BFC 생성 조건과 경계를 알아야 한다.',
    mechanismMd: `1. BFC는 다음 조건 중 하나로 생성된다: \`float: left/right\`, \`position: absolute/fixed\`, \`display: inline-block/table-cell/table-caption/flex/grid\`, \`overflow\`가 visible이 아님, \`contain: layout/paint/content\`, \`display: flow-root\`.
2. BFC 내부의 float는 BFC의 높이 계산에 포함된다. 그래서 부모가 float 자식을 감싸는 “clearfix” 역할을 한다.
3. 서로 다른 BFC에 속한 요소끼리는 마진 상쇄가 일어나지 않는다.
4. 같은 BFC 안에서 인접한 블록의 수직 마진은 더 큰 값으로 합쳐진다. 부모와 첫/마지막 자식의 마진도 상쇄될 수 있다.
5. float 요소는 BFC의 경계를 넘지 않는다. BFC는 float와 겹치지 않는 독립 영역을 만든다.`,
    comparisonMd: `| 방법 | BFC 생성 | 부작용 |
| :--- | :---: | :--- |
| \`overflow: hidden\` | ✅ | 스크롤/오버플로 클리핑 |
| \`display: flow-root\` | ✅ | 부작용 적음 (권장) |
| \`float: left\` | ✅ | 요소 자체가 float됨 |
| \`position: absolute\` | ✅ | 문서 흐름에서 제거됨 |
| \`display: flex/grid\` | ✅ | 자식 레이아웃이 flex/grid로 바뀜 |`,
    codeExampleMd: `\`\`\`css
.parent {
  display: flow-root; /* 부작용 없는 BFC 생성 */
  background: #f7f9fc;
}
.child {
  float: left;
  width: 100px;
  height: 100px;
}
/* parent가 float 자식을 포함해 높이를 계산한다. */
\`\`\``,
    misconceptions: [
      {
        wrong: 'BFC는 무조건 overflow: hidden으로만 만든다.',
        actual:
          'float, position, display, contain, flow-root 등 여러 방법이 있다. 클리핑 부작용이 없는 `display: flow-root`가 현대적인 선택이다.',
        whyConfusing: 'clearfix 예제가 overflow: hidden을 자주 쓰기 때문이다.',
      },
      {
        wrong: '마진 상쇄는 버그이므로 항상 없애야 한다.',
        actual:
          '마진 상쇄는 블록 레이아웃의 의도된 규칙이다. 타이포그래피 간격을 자연스럽게 만들지만, 예측이 어려울 때 BFC나 padding/gap으로 제어한다.',
        whyConfusing: '예상과 다른 간격 때문에 버그로 오해하기 쉽다.',
      },
      {
        wrong: 'BFC를 만들면 모든 마진 상쇄가 사라진다.',
        actual:
          'BFC 경계를 사이에 둔 마진 상쇄만 막는다. 같은 BFC 내부의 인접 형제 마진 상쇄는 그대로 일어난다.',
        whyConfusing: '“BFC = 마진 상쇄 방지”로 과일반화하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`display: contents\`는 요소 박스를 없애 BFC 생성 조건이 사라진다.
- \`overflow: auto\`는 스크롤바를 만들 수 있다. \`flow-root\`가 더 안전하다.
- Flex/Grid 컨테이너의 자식은 익명 flex/grid item이 되어 마진 상쇄가 일어나지 않는다.`,
    rubric: [
      'BFC의 역할(격리, float 포함, 마진 상쇄 경계)을 설명했는가',
      'BFC 생성 조건 3개 이상을 설명했는가',
      'flow-root와 overflow:hidden의 차이를 설명했는가',
    ],
    tags: ['css', 'bfc', 'margin-collapse', 'float', 'layout'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/css-questions.md' },
      { repo: 'Chalarangelo/30-seconds-of-code', path: 'content/snippets/css/s/clearfix.md' },
    ],
    related: ['fe.stacking-context', 'fe.browser-rendering-pipeline'],
  },
  {
    id: 'fe.stacking-context',
    title: '스태킹 컨텍스트와 z-index',
    englishTerm: 'Stacking Context, z-index, Paint Order, Isolation',
    domain: '06-frontend-browser-web',
    subdomain: 'css-layout-bfc-stacking',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '스태킹 컨텍스트는 z-index가 서로 비교되는 독립적인 3D 레이어 그룹이며, 한 컨텍스트의 자식 z-index는 다른 컨텍스트의 값과 직접 비교되지 않는다.',
    whyNeeded:
      '모달·드롭다운·툴팁이 다른 요소 뒤로 숨는 문제, z-index를 9999로 올려도 안 되는 문제를 해결하려면 어떤 속성이 새 스태킹 컨텍스트를 만드는지 알아야 한다.',
    mechanismMd: `1. 스태킹 컨텍스트는 다음 중 하나로 생성된다: 루트 요소, \`position\`이 absolute/relative/fixed/sticky이면서 z-index가 auto가 아님, \`opacity < 1\`, \`transform\`, \`filter\`, \`perspective\`, \`clip-path\`, \`isolation: isolate\`, \`will-change\` 지정, flex/grid item의 z-index 등.
2. 같은 스태킹 컨텍스트 안에서 페인트 순서는 대략 배경 → 음수 z-index → 블록 레벨 → float → 인라인 → z-index 0/auto → 양수 z-index 순이다.
3. 자식의 z-index는 부모 스태킹 컨텍스트 안에서만 유효하다. 부모가 새 컨텍스트를 만들면 자식이 아무리 큰 z-index를 가져도 다른 컨텍스트를 넘지 못한다.
4. \`isolation: isolate\`는 z-index 없이도 새 컨텍스트를 만들어 컴포넌트 격리에 유용하다.
5. \`position: fixed\` 요소도 transform이 있는 조상 안에서는 그 조상이 컨테이닝 블록이 되어 고정 위치가 깨질 수 있다.`,
    comparisonMd: `| 속성 | 스태킹 컨텍스트 생성 | 비고 |
| :--- | :---: | :--- |
| position + z-index | ✅ | z-index가 auto가 아닐 때 |
| opacity < 1 | ✅ | 애니메이션 중에도 생성 |
| transform/filter | ✅ | 흔한 원인 |
| isolation: isolate | ✅ | 격리 목적 |
| z-index만 설정 | ❌ | position 등이 필요 |`,
    codeExampleMd: `\`\`\`css
.modal-root {
  position: fixed;
  inset: 0;
  z-index: 1000;
  isolation: isolate; /* 내부 z-index를 격리 */
}
.card {
  transform: translateZ(0); /* 새 스태킹 컨텍스트 생성 */
}
\`\`\``,
    misconceptions: [
      {
        wrong: 'z-index 숫자가 크면 항상 위에 보인다.',
        actual:
          '서로 다른 스태킹 컨텍스트에 속하면 숫자를 비교하지 않는다. 부모 컨텍스트의 순서가 먼저 결정된다.',
        whyConfusing: '전역 숫자 경쟁처럼 생각하기 쉽다.',
      },
      {
        wrong: 'position: relative만 주면 z-index가 항상 동작한다.',
        actual:
          '`z-index`는 position이 static이 아닌 요소에 적용되지만, 부모가 새 스태킹 컨텍스트를 만들면 그 안에서만 유효하다.',
        whyConfusing: 'position과 z-index의 관계만 외우고 컨텍스트 경계를 놓치기 쉽다.',
      },
      {
        wrong: 'opacity나 transform은 레이아웃과 무관하므로 스태킹에 영향이 없다.',
        actual:
          'opacity < 1, transform, filter 등은 새 스태킹 컨텍스트를 만들어 자식의 z-index 범위를 가둔다.',
        whyConfusing: '시각 효과일 뿐이라고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`will-change: transform\`은 미리 컨텍스트/레이어를 만들어 예상치 못한 z-index 격리를 유발할 수 있다.
- \`isolation: isolate\`는 mix-blend-mode와 함께 쓸 때도 유용하다.
- \`position: fixed\`는 transform 조상 안에서 뷰포트가 아니라 조상 기준이 된다.`,
    rubric: [
      '스태킹 컨텍스트가 z-index 비교의 범위를 가둔다고 설명했는가',
      '스태킹 컨텍스트를 만드는 속성을 3개 이상 설명했는가',
      '모달 z-index 문제의 원인을 컨텍스트 경계로 진단했는가',
    ],
    tags: ['css', 'z-index', 'stacking-context', 'layout', 'modal'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/css-questions.md' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'website/contents/css.md' },
    ],
    related: ['fe.css-bfc', 'fe.reflow-repaint-compositing'],
  },
  {
    id: 'fe.event-delegation-bubbling',
    title: '이벤트 버블링·캡처링과 위임',
    englishTerm: 'Event Bubbling, Capturing, Event Delegation, stopPropagation, preventDefault',
    domain: '06-frontend-browser-web',
    subdomain: 'dom-events-observers',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      'DOM 이벤트는 캡처 단계로 내려갔다가 타깃에서 발생한 뒤 버블 단계로 올라오며, 위임은 부모에 리스너 하나를 두고 event.target으로 자식 이벤트를 처리하는 패턴이다.',
    whyNeeded:
      '동적으로 추가되는 수많은 자식에 각각 리스너를 붙이면 메모리와 성능이 나빠진다. 버블링과 위임을 이해하면 리스너 수를 줄이고, 이벤트 전파와 기본 동작을 정확히 제어할 수 있다.',
    mechanismMd: `1. 이벤트 흐름은 \`window → document → … → target\`의 캡처 단계, target 단계, 다시 올라오는 버블 단계로 구성된다.
2. \`addEventListener(type, handler, true)\` 또는 \`{capture: true}\`는 캡처 단계에서 실행한다.
3. \`event.target\`은 실제 이벤트가 발생한 요소, \`event.currentTarget\`은 현재 리스너가 붙어 있는 요소다.
4. \`stopPropagation()\`은 이후 전파를 막고, \`stopImmediatePropagation()\`은 같은 요소의 다른 리스너까지 막는다.
5. \`preventDefault()\`는 링크 이동·폼 제출 같은 기본 동작을 취소한다. 전파와는 별개다.
6. 이벤트 위임은 부모에 리스너를 두고 \`event.target.closest(selector)\`로 처리 대상을 찾는다.`,
    comparisonMd: `| 메서드 | 역할 | 전파 영향 |
| :--- | :--- | :--- |
| stopPropagation | 상위 전파 중단 | ✅ |
| stopImmediatePropagation | 같은 요소 리스너까지 중단 | ✅✅ |
| preventDefault | 기본 동작 취소 | ❌ |
| return false (jQuery) | 둘 다 수행 | jQuery 한정 |`,
    codeExampleMd: `\`\`\`js
document.querySelector('.list').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-id]');
  if (!button) return;
  console.log('선택:', button.dataset.id);
});
// 자식이 동적으로 추가되어도 위임 리스너 하나로 처리된다.
\`\`\``,
    misconceptions: [
      {
        wrong: 'stopPropagation을 호출하면 기본 동작도 취소된다.',
        actual:
          'stopPropagation은 전파만 막는다. 링크 이동이나 폼 제출을 막으려면 preventDefault를 별도로 호출해야 한다.',
        whyConfusing: '둘 다 “이벤트를 막는다”고 표현하기 때문이다.',
      },
      {
        wrong: '이벤트는 항상 버블링된다.',
        actual:
          '`focus`, `blur`, `mouseenter`, `mouseleave` 등은 버블링되지 않는다. `focusin/focusout`은 버블링된다.',
        whyConfusing: 'click 이벤트만 주로 다루기 때문이다.',
      },
      {
        wrong: '이벤트 위임은 target이 항상 원하는 요소라고 가정해도 된다.',
        actual:
          '자식 내부의 span/icon이 target이 될 수 있다. `closest`로 실제 처리 대상을 찾아야 한다.',
        whyConfusing: '버튼을 클릭하면 항상 button이 target이라고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`passive: true\`는 스크롤 성능을 위해 preventDefault를 금지한다. 터치/휠 리스너에 유용하다.
- React 17+는 이벤트를 루트 컨테이너에 위임한다. 포털과 네이티브 리스너의 전파 순서를 주의한다.
- Shadow DOM 경계를 넘는 이벤트는 composed 속성에 따라 전파가 달라진다.`,
    rubric: [
      '캡처 → target → 버블 흐름을 설명했는가',
      'stopPropagation과 preventDefault의 차이를 설명했는가',
      '이벤트 위임의 장점과 closest 사용 이유를 설명했는가',
    ],
    tags: ['dom', 'event', 'bubbling', 'delegation', 'preventDefault'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/beyond/concepts/event-delegation.mdx' },
    ],
    related: ['fe.browser-rendering-pipeline'],
  },
  {
    id: 'fe.cors',
    title: 'CORS와 동일 출처 정책',
    englishTerm: 'Same-Origin Policy, CORS, Preflight, Access-Control-Allow-Origin',
    domain: '06-frontend-browser-web',
    subdomain: 'web-storage-networking',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '동일 출처 정책은 프로토콜·호스트·포트가 다른 리소스에 대한 브라우저의 읽기 접근을 제한하고, CORS는 서버가 허용 헤더로 그 제한을 완화하는 표준 메커니즘이다.',
    whyNeeded:
      '악성 사이트가 사용자의 쿠키를 이용해 다른 사이트 API를 읽는 것을 막으면서도, 프론트엔드와 API 서버가 다른 도메인에 있는 정상적인 구조를 허용해야 한다. CORS 오해는 “서버는 200인데 브라우저에서만 실패”하는 디버깅 지옥을 만든다.',
    mechanismMd: `1. 출처(Origin)는 \`scheme://host:port\` 조합이다. 하나라도 다르면 교차 출처다.
2. 단순 요청(Simple Request)은 GET/HEAD/POST + 제한된 헤더 + 제한된 Content-Type일 때 preflight 없이 전송된다.
3. 그 외 요청(PUT, DELETE, JSON Content-Type, 커스텀 헤더)은 먼저 \`OPTIONS\` preflight를 보내 서버의 허용 여부를 확인한다.
4. 서버는 \`Access-Control-Allow-Origin\`, \`Access-Control-Allow-Methods\`, \`Access-Control-Allow-Headers\`, \`Access-Control-Max-Age\`로 응답한다.
5. 쿠키·인증 정보를 주고받으려면 클라이언트 \`credentials: 'include'}\`와 서버 \`Access-Control-Allow-Credentials: true\`가 모두 필요하며, \`Allow-Origin\`에 \`*\`를 쓸 수 없다.
6. CORS는 브라우저의 읽기 제한이다. 서버 간 통신이나 curl에는 적용되지 않는다.`,
    comparisonMd: `| 구분 | 단순 요청 | Preflight 요청 |
| :--- | :--- | :--- |
| 사전 OPTIONS | ❌ | ✅ |
| 허용 메서드 | GET/HEAD/POST | 모든 메서드 |
| Content-Type | form/text/plain 등 | application/json 등 |
| 커스텀 헤더 | 제한 | 허용 헤더에 명시 |
| 캐시 | - | Access-Control-Max-Age |`,
    codeExampleMd: `\`\`\`http
OPTIONS /api/profile HTTP/1.1
Origin: https://app.example.com
Access-Control-Request-Method: PUT
Access-Control-Request-Headers: content-type, authorization

HTTP/1.1 204 No Content
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Methods: GET, POST, PUT, DELETE
Access-Control-Allow-Headers: content-type, authorization
Access-Control-Allow-Credentials: true
Access-Control-Max-Age: 86400
\`\`\``,
    misconceptions: [
      {
        wrong: 'CORS 에러는 서버가 요청을 처리하지 못해서 발생한다.',
        actual:
          '서버는 정상 처리했는데 응답 헤더가 없어 브라우저가 응답을 읽지 못하는 경우가 많다. Network 탭에서 실제 응답과 CORS 헤더를 확인해야 한다.',
        whyConfusing: '콘솔에 “CORS policy” 에러만 크게 보이기 때문이다.',
      },
      {
        wrong: 'Access-Control-Allow-Origin: * 이면 쿠키도 함께 전송된다.',
        actual:
          'credentials를 사용할 때 `*`는 허용되지 않는다. 정확한 Origin을 명시하고 Allow-Credentials를 true로 설정해야 한다.',
        whyConfusing: '와일드카드가 모든 것을 허용한다고 생각하기 쉽다.',
      },
      {
        wrong: 'CORS는 서버 간 요청에도 적용된다.',
        actual:
          'CORS는 브라우저가 강제하는 보안 정책이다. 서버·curl·모바일 네이티브 앱에는 적용되지 않는다.',
        whyConfusing: '“교차 출처 요청 제한”을 네트워크 전체 규칙으로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`Origin: null\`은 sandbox iframe, file:// 등에서 발생한다. 허용에 주의한다.
- 프록시(개발 서버 proxy, API gateway)로 동일 출처처럼 우회할 수 있지만 운영 보안 정책과 함께 검토한다.
- preflight 응답은 브라우저 캐시에 저장될 수 있어 헤더 변경이 즉시 반영되지 않을 수 있다.`,
    rubric: [
      '동일 출처의 세 요소(프로토콜/호스트/포트)를 설명했는가',
      '단순 요청과 preflight의 차이를 설명했는가',
      'credentials 사용 시 Allow-Origin 와일드카드 제한을 설명했는가',
      'CORS가 브라우저 보안 정책임을 설명했는가',
    ],
    tags: ['cors', 'same-origin-policy', 'preflight', 'security', 'http'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
      { repo: 'trimstray/the-book-of-secret-knowledge', path: 'README.md' },
    ],
    related: ['fe.csrf', 'net.http1-vs-http2'],
  },
  {
    id: 'fe.csrf',
    title: 'CSRF와 SameSite 쿠키',
    englishTerm: 'Cross-Site Request Forgery, SameSite Cookie, CSRF Token, Double Submit',
    domain: '06-frontend-browser-web',
    subdomain: 'web-storage-networking',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      'CSRF는 사용자가 인증된 사이트에 대해 악성 사이트가 몰래 상태 변경 요청을 보내게 하는 공격이며, SameSite 쿠키·CSRF 토큰·Origin 검증으로 방어한다.',
    whyNeeded:
      '브라우저는 쿠키를 자동으로 첨부하므로, 공격자는 사용자의 세션을 직접 훔치지 않고도 피해자의 권한으로 송금·비밀번호 변경 같은 요청을 보낼 수 있다. 인증만으로는 막을 수 없다.',
    mechanismMd: `1. 사용자가 bank.com에 로그인해 세션 쿠키를 가진다.
2. 공격자의 evil.com 페이지가 \`<form action="https://bank.com/transfer" method="POST">\`를 자동 제출한다.
3. 브라우저는 bank.com에 대한 요청에 세션 쿠키를 자동 첨부한다.
4. 서버가 쿠키만 보고 요청을 승인하면 공격이 성립한다.
5. 방어:
   - \`SameSite=Lax/Strict\`: 교차 사이트 요청에 쿠키를 제한한다.
   - CSRF 토큰: 세션과 묶인 예측 불가능한 토큰을 폼/헤더에 포함해 검증한다.
   - \`Origin\`/\`Referer\` 검증: 허용된 출처에서 온 요청인지 확인한다.
   - 상태 변경은 GET이 아닌 POST/PUT/DELETE로 제한한다.
6. \`SameSite=None\`은 HTTPS와 Secure가 필요하다.`,
    comparisonMd: `| 방어 | 강도 | 비고 |
| :--- | :---: | :--- |
| SameSite=Lax | 중 | 기본값, top-level GET은 허용 |
| SameSite=Strict | 강 | 외부 링크 진입 시 쿠키 미전송 |
| CSRF Token | 강 | 서버 상태/세션과 묶어 검증 |
| Origin 검증 | 중 | 프록시/구형 브라우저 주의 |
| GET으로 상태 변경 금지 | 기본 | 캐시/프리페치 위험 제거 |`,
    codeExampleMd: `\`\`\`http
Set-Cookie: session=abc123; HttpOnly; Secure; SameSite=Lax; Path=/

POST /transfer HTTP/1.1
Origin: https://bank.com
X-CSRF-Token: <session-bound-random-token>
\`\`\``,
    misconceptions: [
      {
        wrong: 'CSRF는 XSS와 같은 공격이다.',
        actual:
          'XSS는 피해 사이트에 스크립트를 주입해 데이터를 읽거나 조작하는 공격이고, CSRF는 인증된 세션을 이용해 요청을 위조하는 공격이다. 방어도 다르다(XSS: 출력 이스케이프/CSP, CSRF: 토큰/SameSite).',
        whyConfusing: '둘 다 “악성 사이트가 사용자 브라우저를 이용한다”는 점이 비슷하다.',
      },
      {
        wrong: 'Authorization 헤더 JWT를 쓰면 CSRF가 불가능하다.',
        actual:
          '쿠키가 아닌 헤더에 토큰을 저장하면 자동 첨부가 없어 CSRF 위험이 줄어든다. 다만 XSS로 토큰을 탈취할 수 있고, 쿠키에 JWT를 저장하면 CSRF 대상이 된다.',
        whyConfusing: 'JWT 자체가 CSRF 방어라고 오해하기 쉽다.',
      },
      {
        wrong: 'SameSite=Strict만 설정하면 모든 CSRF가 완벽히 막힌다.',
        actual:
          'SameSite는 강력하지만 브라우저/구버전/서브도메인/GET 기반 상태 변경 등 우회 가능성이 있다. 토큰과 Origin 검증을 함께 쓰는 심층 방어가 필요하다.',
        whyConfusing: '단일 설정으로 끝낼 수 있다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- OAuth 콜백처럼 외부 도메인에서 돌아오는 흐름은 Strict에서 쿠키가 빠질 수 있어 Lax를 고려한다.
- 서브도메인 간 요청은 SameSite 기준으로 same-site일 수 있다. 사이트 경계를 정확히 이해해야 한다.
- 상태 변경 API는 GET을 금지하고, 프리페치/이미지 태그로 트리거되지 않게 한다.`,
    rubric: [
      'CSRF가 쿠키 자동 첨부를 악용하는 공격임을 설명했는가',
      'SameSite와 CSRF 토큰의 역할 차이를 설명했는가',
      'XSS와 CSRF의 차이를 구분했는가',
    ],
    tags: ['csrf', 'cookie', 'samesite', 'security', 'session'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
      { repo: 'trimstray/the-book-of-secret-knowledge', path: 'README.md' },
    ],
    related: ['fe.cors', 'fe.xss', 'sec.oauth-jwt-session'],
  },
  {
    id: 'fe.xss',
    title: 'XSS(Cross-Site Scripting)와 출력 이스케이프',
    englishTerm: 'Stored/Reflected/DOM XSS, Output Encoding, Sanitization, CSP',
    domain: '06-frontend-browser-web',
    subdomain: 'web-storage-networking',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'XSS는 신뢰할 수 없는 입력이 이스케이프 없이 HTML/JS로 해석되어 공격자 스크립트가 실행되는 취약점이며, 저장형·반사형·DOM 기반으로 나뉜다.',
    whyNeeded:
      'XSS가 성립하면 사용자의 세션·토큰·입력값을 탈취하고 페이지 내용을 변조할 수 있다. React 같은 프레임워크도 `dangerouslySetInnerHTML`, 직접 DOM 조작, URL 파싱에서는 안전하지 않다.',
    mechanismMd: `1. **저장형(Stored)**: 공격자가 DB에 악성 스크립트를 저장하고, 다른 사용자가 페이지를 열 때 실행된다. 게시판·댓글·프로필이 대표적이다.
2. **반사형(Reflected)**: URL 파라미터 등이 서버 응답에 그대로 삽입되어 즉시 실행된다. 피싱 링크와 결합하기 쉽다.
3. **DOM 기반(DOM-based)**: 서버를 거치지 않고 \`innerHTML\`, \`document.write\`, \`location.hash\` 등 클라이언트 코드가 위험하게 DOM을 조작할 때 발생한다.
4. 방어 1순위는 **컨텍스트별 출력 이스케이프**다. HTML 본문, 속성, URL, JS 문자열, CSS마다 안전한 인코딩이 다르다.
5. HTML을 허용해야 하면 신뢰할 수 있는 sanitizer(DOMPurify 등)로 허용 태그/속성만 남긴다.
6. CSP(Content-Security-Policy)로 인라인 스크립트와 외부 도메인을 제한한다. \`HttpOnly\` 쿠키로 세션 탈취 피해를 줄인다.`,
    comparisonMd: `| 유형 | 저장 위치 | 실행 시점 | 대표 진입점 |
| :--- | :--- | :--- | :--- |
| Stored | 서버 DB | 다른 사용자 열람 시 | 게시글, 프로필 |
| Reflected | URL/요청 | 즉시 응답 | 검색어, 에러 페이지 |
| DOM | 브라우저 | 클라이언트 조작 시 | innerHTML, hash |`,
    codeExampleMd: `\`\`\`js
// ❌ 위험: 사용자 입력을 HTML로 해석
element.innerHTML = userInput;

// ✅ 텍스트로만 삽입
element.textContent = userInput;

// ✅ HTML 허용이 필요하면 sanitizer 사용
element.innerHTML = DOMPurify.sanitize(userInput, { ALLOWED_TAGS: ['b', 'i', 'a'] });
\`\`\``,
    misconceptions: [
      {
        wrong: 'React를 쓰면 XSS가 자동으로 완전히 막힌다.',
        actual:
          'React는 JSX 보간에서 기본 이스케이프를 해 주지만, `dangerouslySetInnerHTML`, `href={userInput}`, 직접 DOM API, 서버 렌더링 시 문자열 조합에서는 여전히 취약할 수 있다.',
        whyConfusing: '프레임워크의 기본 보호를 만능으로 생각하기 쉽다.',
      },
      {
        wrong: '입력값 검증(input validation)만 하면 XSS를 막을 수 있다.',
        actual:
          '검증은 보조 수단일 뿐, 출력 컨텍스트에 맞는 이스케이프가 핵심이다. 같은 값이라도 HTML/속성/JS/URL에 따라 안전한 표현이 다르다.',
        whyConfusing: '“위험한 문자를 입력 단계에서 막자”는 발상 때문이다.',
      },
      {
        wrong: 'CSP만 설정하면 XSS가 불가능하다.',
        actual:
          'CSP는 강력한 심층 방어지만 우회 가능성이 있고 기존 코드와 충돌할 수 있다. 출력 이스케이프와 sanitizer가 기본이며 CSP는 보조 계층이다.',
        whyConfusing: '보안 헤더 하나로 끝낼 수 있다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`javascript:\` URL은 \`<a href>\`에 들어갈 때 스크립트를 실행할 수 있다. URL 스킴을 화이트리스트로 검증한다.
- \`innerHTML\`에 삽입된 \`<img onerror>\`는 즉시 실행될 수 있다.
- DOM clobbering은 id/name 속성으로 전역 변수를 덮어써 스크립트 동작을 바꾼다.`,
    rubric: [
      '저장형/반사형/DOM 기반 XSS를 구분했는가',
      '컨텍스트별 출력 이스케이프가 핵심임을 설명했는가',
      'React에서도 위험한 경로(dangerouslySetInnerHTML 등)가 있음을 설명했는가',
      'CSP와 HttpOnly의 보조 역할을 설명했는가',
    ],
    tags: ['xss', 'security', 'sanitization', 'csp', 'output-encoding'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
      { repo: 'trimstray/the-book-of-secret-knowledge', path: 'README.md' },
      {
        repo: 'freeCodeCamp/freeCodeCamp',
        path: 'curriculum/challenges/english/blocks/information-security',
      },
    ],
    related: ['fe.csrf', 'fe.cors'],
  },
  {
    id: 'fe.cookie-storage',
    title: '쿠키·localStorage·sessionStorage·IndexedDB',
    englishTerm: 'Cookie, localStorage, sessionStorage, IndexedDB, Storage Quota',
    domain: '06-frontend-browser-web',
    subdomain: 'web-storage-networking',
    difficulty: 2,
    frequency: 4,
    elevatorPitch:
      '쿠키는 매 HTTP 요청에 자동 전송되는 작은 키-값 저장소이고, Web Storage는 브라우저에만 남는 동기 키-값 저장소이며, IndexedDB는 대용량 비동기 트랜잭션 데이터베이스다.',
    whyNeeded:
      '인증 세션, 사용자 설정, 오프라인 캐시, 대용량 데이터를 어디에 저장하느냐에 따라 보안·성능·수명이 달라진다. 잘못된 저장소 선택은 CSRF/XSS 피해를 키우거나 용량 한계에 부딪힌다.',
    mechanismMd: `1. **쿠키**: 도메인/경로 단위로 저장되고, \`HttpOnly\`면 JS에서 읽을 수 없으며, \`Secure\`면 HTTPS에서만 전송된다. \`SameSite\`로 교차 사이트 전송을 제어한다. 요청마다 헤더에 실려 성능에 영향을 준다.
2. **localStorage**: origin 단위로 영구 저장된다. 동기 API라 대량 데이터에서 메인 스레드를 막을 수 있고, XSS로 읽힐 수 있다. 용량은 보통 5~10MB.
3. **sessionStorage**: 탭 세션 단위로 유지되고 탭을 닫으면 사라진다. 같은 origin이라도 탭 간 공유되지 않는다.
4. **IndexedDB**: 비동기 트랜잭션 기반 객체 저장소다. 인덱스·커서·대용량 Blob을 지원하며 수백 MB까지 가능하다. Service Worker 캐시와 함께 오프라인 앱에 쓰인다.
5. **Cache Storage**: HTTP 응답 캐시를 Service Worker에서 관리한다.`,
    comparisonMd: `| 저장소 | 용량 | 수명 | 동기/비동기 | 서버 전송 | XSS 노출 |
| :--- | :--- | :--- | :--- | :---: | :---: |
| 쿠키 | ~4KB | 설정에 따라 | 동기 | ✅ | HttpOnly로 완화 |
| localStorage | 5~10MB | 영구 | 동기 | ❌ | ✅ |
| sessionStorage | 5~10MB | 탭 세션 | 동기 | ❌ | ✅ |
| IndexedDB | 수백 MB | 영구 | 비동기 | ❌ | ✅ |
| Cache Storage | 큐터에 따라 | 영구 | 비동기 | ❌ | 제한적 |`,
    codeExampleMd: `\`\`\`js
// 민감한 세션 토큰은 HttpOnly 쿠키가 안전하다.
// 설정/캐시는 localStorage, 대용량은 IndexedDB.
localStorage.setItem('theme', 'dark');

const request = indexedDB.open('app-db', 1);
request.onupgradeneeded = () => {
  request.result.createObjectStore('documents', { keyPath: 'id' });
};
\`\`\``,
    misconceptions: [
      {
        wrong: 'localStorage는 쿠키보다 안전하다.',
        actual:
          'localStorage는 JS에서 자유롭게 읽을 수 있어 XSS가 발생하면 토큰이 그대로 탈취된다. HttpOnly 쿠키가 세션 토큰에는 더 안전하다.',
        whyConfusing: '서버로 자동 전송되지 않는다는 점만 보고 안전하다고 오해하기 쉽다.',
      },
      {
        wrong: 'localStorage는 모든 탭과 브라우저에서 동기화된다.',
        actual:
          '같은 origin의 탭에는 공유되지만 브라우저/기기 간 동기화는 없다. storage 이벤트는 다른 탭에 변경을 알릴 뿐이다.',
        whyConfusing: '“로컬 저장소”라는 이름 때문에 클라우드 동기화를 떠올리기 쉽다.',
      },
      {
        wrong: 'IndexedDB는 localStorage의 상위 호환이라 항상 대체할 수 있다.',
        actual:
          'IndexedDB는 비동기·트랜잭션·대용량에 적합하지만 API가 복잡하고 단순 설정 값에는 과하다. 용도에 맞게 선택해야 한다.',
        whyConfusing: '용량이 크면 무조건 좋다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 쿠키 \`Domain\`을 넓게 설정하면 서브도메인에 공유되어 공격面이 커진다.
- localStorage는 시크릿 모드/용량 초과 시 예외가 발생할 수 있다. try/catch로 처리한다.
- IndexedDB는 버전 업그레이드와 마이그레이션을 신중히 설계해야 한다.`,
    rubric: [
      '쿠키와 Web Storage의 서버 전송/수명 차이를 설명했는가',
      '세션 토큰 저장 위치의 보안 트레이드오프를 설명했는가',
      'IndexedDB의 비동기·대용량 특성을 설명했는가',
    ],
    tags: ['cookie', 'localstorage', 'indexeddb', 'storage', 'security'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/beyond/concepts/cookies-storage.mdx' },
    ],
    related: ['fe.csrf', 'fe.xss'],
  },
  {
    id: 'fe.web-performance-cwv',
    title: 'Core Web Vitals와 웹 성능 최적화',
    englishTerm: 'Core Web Vitals, LCP, INP, CLS, TTFB, Critical CSS',
    domain: '06-frontend-browser-web',
    subdomain: 'web-performance-cwv',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'Core Web Vitals는 로딩(LCP), 상호작용 응답성(INP), 시각적 안정성(CLS)을 측정하는 사용자 경험 지표이며, 각 지표는 렌더링 파이프라인의 특정 병목과 연결된다.',
    whyNeeded:
      '체감 속도는 단순 로드 시간이 아니라 “콘텐츠가 언제 보이고, 클릭에 얼마나 빨리 반응하며, 화면이 얼마나 덜 튀는지”로 결정된다. 지표를 알면 최적화 우선순위를 데이터로 정할 수 있다.',
    mechanismMd: `1. **LCP(Largest Contentful Paint)**: 뷰포트에서 가장 큰 콘텐츠(이미지/텍스트 블록)가 렌더링된 시점. 목표 2.5초 이하. TTFB, 리소스 로딩, 렌더 블로킹, 이미지 최적화가 영향.
2. **INP(Interaction to Next Paint)**: 사용자 상호작용 후 다음 프레임이 그려질 때까지의 지연. 목표 200ms 이하. 긴 JS 태스크, 무거운 이벤트 핸들러, 레이아웃 스래싱이 주범.
3. **CLS(Cumulative Layout Shift)**: 예기치 않은 레이아웃 이동의 누적 점수. 목표 0.1 이하. 이미지/광고/폰트의 크기 미지정, 늦게 삽입되는 배너가 원인.
4. **TTFB**: 서버 응답 첫 바이트까지. CDN, 캐시, DB 쿼리, 서버 렌더링 최적화.
5. 최적화: critical CSS 인라인, 중요 이미지 preload, \`loading="lazy"\`, \`fetchpriority\`, 폰트 \`font-display\`, JS 코드 스플리팅, 긴 태스크 분할(\`scheduler.yield\`), \`content-visibility\`.
6. 측정: Lighthouse(실험실), Chrome UX Report(필드), \`PerformanceObserver\`(실사용자).`,
    comparisonMd: `| 지표 | 의미 | 목표 | 주요 원인 |
| :--- | :--- | :---: | :--- |
| LCP | 최대 콘텐츠 표시 | ≤2.5s | TTFB, 이미지, 렌더 블로킹 |
| INP | 상호작용 응답 | ≤200ms | 긴 JS, 이벤트 핸들러 |
| CLS | 레이아웃 이동 | ≤0.1 | 크기 미지정, 늦은 삽입 |
| TTFB | 첫 바이트 | ≤0.8s | 서버/네트워크/CDN |`,
    codeExampleMd: `\`\`\`html
<img src="/hero.webp" width="1200" height="630" fetchpriority="high" alt="" />
<img src="/below.webp" width="800" height="600" loading="lazy" alt="" />
<style>/* critical CSS */ .hero{display:grid}</style>
<link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin />
\`\`\``,
    misconceptions: [
      {
        wrong: 'Lighthouse 점수만 높으면 실제 사용자 경험도 좋다.',
        actual:
          'Lighthouse는 실험실 측정이다. 기기·네트워크·지역에 따른 필드 데이터(CrUX/RUM)와 다를 수 있다. 둘을 함께 봐야 한다.',
        whyConfusing: '점수라는 숫자에 집착하기 쉽다.',
      },
      {
        wrong: 'CLS는 이미지가 늦게 로드될 때만 발생한다.',
        actual:
          '폰트 교체, 동적 배너 삽입, 버튼 크기 변경 등 예기치 않은 레이아웃 변경 전반이 원인이다.',
        whyConfusing: '이미지 예시가 대표적이라서 그렇게 오해하기 쉽다.',
      },
      {
        wrong: 'INP는 서버 응답 속도만 개선하면 좋아진다.',
        actual:
          'INP는 클라이언트 메인 스레드의 긴 태스크와 이벤트 처리 비용에 크게 영향을 받는다. JS 분할과 렌더링 최적화가 필요하다.',
        whyConfusing: '“느리다 = 서버 문제”로 단정하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`transform\` 애니메이션도 메인 스레드에서 계산하면 INP에 영향을 줄 수 있다.
- 웹폰트 \`font-display: optional\`은 FOIT을 줄이지만 폰트 적용이 늦어질 수 있다.
- 서드파티 스크립트(광고/분석)는 통제 밖에서 LCP/INP를 악화시킨다. 지연 로딩과 sandbox를 고려한다.`,
    rubric: [
      'LCP/INP/CLS가 각각 무엇을 측정하는지 설명했는가',
      '각 지표의 대표 원인과 최적화 방법을 연결했는가',
      '실험실 데이터와 필드 데이터의 차이를 설명했는가',
    ],
    tags: ['performance', 'core-web-vitals', 'lcp', 'inp', 'cls', 'ttfb'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'website/contents/performance.md' },
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/javascript-questions.md' },
    ],
    prerequisites: ['fe.browser-rendering-pipeline'],
    related: ['fe.reflow-repaint-compositing', 'fe.virtual-dom-reconciliation'],
  },
  {
    id: 'fe.virtual-dom-reconciliation',
    title: '가상 DOM과 재조정(Reconciliation)',
    englishTerm: 'Virtual DOM, Reconciliation, Diffing, Keys, Fiber, Batching',
    domain: '06-frontend-browser-web',
    subdomain: 'fe-system-design',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      '가상 DOM은 UI를 메모리 객체 트리로 표현하고, 이전 트리와 비교(diff)해 실제 DOM 변경을 최소화하는 기법이며, React Fiber는 렌더링 작업을 작은 단위로 나눠 중단·재개할 수 있게 한다.',
    whyNeeded:
      '직접 DOM을 조작하면 변경 범위를 사람이 관리해야 하고, 큰 트리에서 전체 재렌더링은 비싸다. 가상 DOM은 선언적 UI와 배치 업데이트를 가능하게 하지만, 모든 상황에서 실제 DOM보다 빠른 것은 아니다.',
    mechanismMd: `1. 렌더 단계에서 컴포넌트가 새로운 가상 DOM 트리를 만든다.
2. 재조정 단계에서 이전 트리와 새 트리를 비교한다. 같은 위치·같은 타입이면 갱신하고, 타입이 다르면 서브트리를 교체한다.
3. 리스트에서는 \`key\`로 항목의 정체성을 추적한다. 인덱스를 key로 쓰면 삽입/삭제 시 잘못된 상태 매칭이 발생할 수 있다.
4. React는 변경 사항을 커밋 단계에서 실제 DOM에 반영한다. 여러 상태 업데이트는 자동 배칭되어 한 번의 렌더로 처리될 수 있다.
5. Fiber는 렌더 작업을 작은 단위로 나누고 우선순위를 부여해, 브라우저가 급한 작업(입력/렌더링)을 처리할 수 있게 양보한다.
6. 가상 DOM 비교 자체도 비용이다. 매우 단순한 정적 UI나 세밀한 애니메이션은 직접 DOM이 더 적합할 수 있다.`,
    comparisonMd: `| 구분 | 직접 DOM | 가상 DOM |
| :--- | :--- | :--- |
| 변경 관리 | 수동 | 선언적 diff |
| 배치 업데이트 | 직접 구현 | 프레임워크 지원 |
| 메모리 | 낮음 | 가상 트리 추가 |
| 최적화 | 극한 제어 | 일반적 성능 |
| 적합 | 정적/애니메이션 | 복잡한 상태 UI |`,
    codeExampleMd: `\`\`\`jsx
// key가 안정적인 id여야 상태가 올바르게 유지된다.
{items.map((item) => (
  <Row key={item.id} item={item} />
))}

// ❌ 인덱스 key: 중간 삽입 시 상태가 엉킨다.
{items.map((item, index) => (
  <Row key={index} item={item} />
))}
\`\`\``,
    misconceptions: [
      {
        wrong: '가상 DOM은 항상 실제 DOM보다 빠르다.',
        actual:
          '가상 DOM은 diff 비용이 있고, 단순한 변경에서는 직접 DOM 조작이 더 빠를 수 있다. 복잡한 상태 관리와 선언적 코드의 생산성이 핵심 장점이다.',
        whyConfusing: '“가상”이 붙으면 더 빠르다고 생각하기 쉽다.',
      },
      {
        wrong: 'key는 그냥 경고를 없애기 위한 값이다.',
        actual:
          'key는 리스트 항목의 정체성을 나타내 diff에서 재사용/이동을 결정한다. 잘못된 key는 상태·포커스·애니메이션 버그를 만든다.',
        whyConfusing: '경고 메시지 때문에 형식적으로 넣기 쉽다.',
      },
      {
        wrong: 'React의 setState는 항상 즉시 DOM을 업데이트한다.',
        actual:
          '상태 업데이트는 배칭되어 렌더 단계와 커밋 단계를 거친다. 이벤트 핸들러 밖에서도 자동 배칭되며, DOM 반영은 비동기적으로 일어날 수 있다.',
        whyConfusing: 'setState 호출 직후 DOM을 읽으면 이전 값이 보이는 이유다.',
      },
    ],
    edgeCasesMd: `- \`React.memo\`, \`useMemo\`, \`useCallback\`은 참조 동일성에 의존하므로 무분별한 사용은 오히려 비용을 늘린다.
- Concurrent Rendering에서는 렌더가 중단·재시작될 수 있어 렌더 단계에서 부수 효과를 일으키면 안 된다.
- SSR/hydration에서는 서버 HTML과 클라이언트 트리가 일치해야 한다.`,
    rubric: [
      '가상 DOM의 diff → commit 흐름을 설명했는가',
      'key의 역할과 인덱스 key의 문제를 설명했는가',
      '가상 DOM이 항상 빠르지 않다는 트레이드오프를 설명했는가',
      'Fiber의 중단·재개/우선순위 개념을 설명했는가',
    ],
    tags: ['react', 'virtual-dom', 'reconciliation', 'fiber', 'key'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'website/contents/react.md' },
      { repo: 'leonardomso/33-js-concepts', path: 'docs/beyond/concepts/virtual-dom.mdx' },
    ],
    related: ['fe.browser-rendering-pipeline', 'js.shallow-deep-copy'],
  },
  {
    id: 'fe.accessibility-semantics',
    title: '웹 접근성과 시맨틱 HTML',
    englishTerm: 'Accessibility, Semantic HTML, ARIA, Focus Management, Screen Reader',
    domain: '06-frontend-browser-web',
    subdomain: 'accessibility-semantics',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '웹 접근성은 장애·환경과 무관하게 모든 사용자가 콘텐츠를 인지·운영·이해할 수 있도록 시맨틱 구조, 키보드 동작, 명확한 레이블, 충분한 대비를 보장하는 설계 원칙이다.',
    whyNeeded:
      '스크린 리더·키보드·확대·음성 제어 사용자에게 div만으로 만든 UI는 보이지 않거나 조작할 수 없다. 시맨틱 HTML은 무료로 접근성 트리와 기본 동작을 제공하며, 법적·윤리적 요구사항이기도 하다.',
    mechanismMd: `1. 브라우저는 DOM에서 접근성 트리(Accessibility Tree)를 만든다. 역할(role), 이름(name), 상태(state), 값(value)이 스크린 리더에 전달된다.
2. 시맨틱 요소(\`button\`, \`nav\`, \`main\`, \`label\`, \`table\`)는 기본 역할과 키보드 동작을 제공한다. \`div\`는 아무 의미도 없다.
3. 버튼은 Enter/Space로 활성화되고 포커스를 받는다. 클릭 가능한 \`div\`는 tabindex, keydown, role을 직접 구현해야 하며 빠뜨리기 쉽다.
4. 레이블은 \`<label for>\`, \`aria-label\`, \`aria-labelledby\`로 연결한다. 플레이스홀더는 레이블을 대체하지 못한다.
5. 포커스 순서는 DOM 순서를 따른다. 모달은 포커스 트랩, 열기 전 요소로 복귀, 배경 \`aria-hidden\`/inert 처리가 필요하다.
6. 색 대비는 일반 텍스트 4.5:1, 큰 텍스트 3:1 이상. 색만으로 상태를 구분하지 않는다.`,
    comparisonMd: `| 요소 | 기본 역할/동작 | 접근성 이점 |
| :--- | :--- | :--- |
| \`<button>\` | button, Enter/Space | 키보드/스크린 리더 지원 |
| \`<a href>\` | link, Enter | 탐색/새 탭 등 기본 동작 |
| \`<label for>\` | 폼 레이블 연결 | 클릭 영역/이름 제공 |
| \`<nav>\` | navigation 랜드마크 | 빠른 탐색 |
| \`div onclick\` | 없음 | 직접 구현 필요 |`,
    codeExampleMd: `\`\`\`html
<!-- ✅ 시맨틱 버튼 -->
<button type="button" aria-expanded="false" aria-controls="menu">메뉴</button>
<ul id="menu" hidden>...</ul>

<!-- ❌ 접근성 없는 가짜 버튼 -->
<div class="btn" onclick="toggle()">메뉴</div>

<!-- 폼 레이블 -->
<label for="email">이메일</label>
<input id="email" type="email" autocomplete="email" />
\`\`\``,
    misconceptions: [
      {
        wrong: 'ARIA를 많이 붙이면 접근성이 좋아진다.',
        actual:
          '잘못된 ARIA는 없는 것보다 나쁠 수 있다. “No ARIA is better than bad ARIA.” 시맨틱 HTML을 먼저 쓰고 필요한 경우에만 ARIA를 보완한다.',
        whyConfusing: 'ARIA가 접근성의 전부라고 생각하기 쉽다.',
      },
      {
        wrong: 'placeholder가 있으면 label은 필요 없다.',
        actual:
          'placeholder는 입력 시 사라지고 스크린 리더 지원이 일관되지 않다. 항상 명시적 label을 제공해야 한다.',
        whyConfusing: '시각적으로 안내 문구가 보이기 때문이다.',
      },
      {
        wrong: '키보드 접근성은 tabindex만 추가하면 해결된다.',
        actual:
          'tabindex는 포커스 순서만 바꾼다. 역할, 키보드 이벤트, 포커스 스타일, 상태 전달까지 함께 구현해야 한다.',
        whyConfusing: '포커스만 되면 조작 가능하다고 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`aria-hidden="true"\` 안에 포커스 가능한 요소를 두면 스크린 리더/키보드 사용자가 혼란을 겪는다.
- 모달을 닫을 때 포커스를 트리거 요소로 돌려주지 않으면 키보드 사용자가 길을 잃는다.
- 동영상 자동 재생, 깜빡이는 콘텐츠는 발작/멀미를 유발할 수 있어 제어 수단을 제공해야 한다.`,
    rubric: [
      '시맨틱 HTML이 기본 역할과 키보드 동작을 제공함을 설명했는가',
      '레이블과 포커스 관리의 중요성을 설명했는가',
      'ARIA를 남용하면 오히려 해로울 수 있음을 설명했는가',
    ],
    tags: ['accessibility', 'a11y', 'semantic-html', 'aria', 'keyboard'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/html-questions.md' },
      {
        repo: 'freeCodeCamp/freeCodeCamp',
        path: 'curriculum/challenges/english/blocks/accessibility',
      },
    ],
    related: ['fe.browser-rendering-pipeline'],
  },
];
