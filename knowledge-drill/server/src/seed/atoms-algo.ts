import type { CuratedAtom } from './types.ts';

export const ALGO_ATOMS: CuratedAtom[] = [
  {
    id: 'algo.big-o-complexity',
    title: '시간 복잡도와 Big-O 표기',
    englishTerm: 'Big-O, Time Complexity, Space Complexity, Amortized Analysis, Asymptotic Growth',
    domain: '04-data-structures-algorithms',
    subdomain: 'complexity-big-o',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      'Big-O는 입력 크기가 커질 때 알고리즘 비용이 어떤 상한으로 증가하는지를 나타내는 점근 표기이며, 상수와 낮은 차수는 무시한다.',
    whyNeeded:
      '작은 입력에서는 모든 알고리즘이 빨라 보인다. 확장성을 비교하려면 증가율을 봐야 하며, 평균/최악/분할 상환을 구분해야 실제 성능을 오판하지 않는다.',
    mechanismMd: `1. **O(f(n))**: 충분히 큰 n에서 실행 시간이 f(n)의 상수배를 넘지 않는 상한.
2. **Θ(f(n))**: 상한과 하한이 같은 차수. **Ω(f(n))**: 하한.
3. 대표 증가율: O(1) < O(log n) < O(n) < O(n log n) < O(n²) < O(2ⁿ) < O(n!).
4. 최고차항만 남기고 상수 계수는 버린다. \`3n² + 2n + 1\`은 O(n²).
5. **최악/평균**: 퀵정렬은 평균 O(n log n), 최악 O(n²). 해시 테이블은 평균 O(1), 최악 O(n).
6. **분할 상환**: 동적 배열 push는 대부분 O(1)이지만 재할당 시 O(n)이므로 분할 상환 O(1)이다.
7. 공간 복잡도도 함께 봐야 한다. 재귀는 호출 스택 O(depth)를 사용한다.`,
    comparisonMd: `| 표기 | 의미 | 예 |
| :--- | :--- | :--- |
| O | 상한 | 최악 실행 시간 |
| Θ | 상한=하한 | 정확한 차수 |
| Ω | 하한 | 최소 비용 |
| o | 엄격한 상한 | 작은 차수 |`,
    codeExampleMd: `\`\`\`ts
// O(n): 입력 크기에 비례
function sum(arr: number[]) {
  let total = 0;
  for (const value of arr) total += value;
  return total;
}

// O(n log n): 정렬 후 선형 순회
function sortedPairs(arr: number[]) {
  return [...arr].sort((a, b) => a - b);
}

// O(n²): 중첩 루프
function pairs(arr: number[]) {
  const result: [number, number][] = [];
  for (let i = 0; i < arr.length; i += 1)
    for (let j = i + 1; j < arr.length; j += 1) result.push([arr[i], arr[j]]);
  return result;
}
\`\`\``,
    misconceptions: [
      {
        wrong: 'O(n) 알고리즘이 항상 O(log n)보다 느리다.',
        actual:
          '점근적 증가율은 큰 n에서 의미가 있다. 작은 입력과 상수 계수에 따라 역전될 수 있다. 캐시 지역성도 영향을 준다.',
        whyConfusing: '표만 외우면 절대 순위처럼 보이기 때문이다.',
      },
      {
        wrong: 'Big-O는 실제 실행 시간을 초 단위로 알려 준다.',
        actual:
          '증가율의 상한을 나타낼 뿐이다. 하드웨어, 언어, 입력 분포, 캐시에 따라 실제 시간은 달라진다.',
        whyConfusing: '성능 등급처럼 해석하기 쉽다.',
      },
      {
        wrong: '해시 테이블 조회는 항상 O(1)이다.',
        actual:
          '평균 O(1)이지만 충돌이 심하거나 adversarial 입력이면 O(n)까지 나빠질 수 있다. 좋은 해시 함수와 로드 팩터가 필요하다.',
        whyConfusing: '평균만 보고 최악을 무시하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 재귀의 공간 복잡도는 호출 스택 깊이를 포함한다.
- 정렬 알고리즘의 안정성(stability)은 복잡도와 별개로 중요하다.
- 입출력 비용이 지배적이면 CPU 복잡도보다 I/O 복잡도를 봐야 한다.`,
    rubric: [
      'O/Θ/Ω의 차이를 설명했는가',
      '평균·최악·분할 상환 복잡도를 구분했는가',
      '점근 표기가 실제 성능과 다른 이유를 설명했는가',
    ],
    tags: ['algorithm', 'complexity', 'big-o', 'amortized', 'performance'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: '동적 배열(ArrayList)의 끝에 push할 때의 분할 상환 시간 복잡도는?',
        choices: [
          { key: '1', text: 'O(1)', distractorReason: null },
          { key: '2', text: 'O(log n)', distractorReason: '재할당은 선형 복사예요.' },
          {
            key: '3',
            text: 'O(n)',
            distractorReason: '재할당 때만 O(n)이고 분할 상환은 O(1)이에요.',
          },
          { key: '4', text: 'O(n log n)', distractorReason: '정렬과 관련된 복잡도예요.' },
          { key: '5', text: 'O(n²)', distractorReason: '중첩 순회와 관련된 복잡도예요.' },
        ],
        correctAnswer: '1',
        hint: '재할당 비용을 여러 번의 push에 나눠 보세요.',
        explanationMd:
          '정답은 1번입니다. 용량이 가득 찰 때만 O(n) 복사가 일어나고, 그 비용을 이전 push들에 분산하면 분할 상환 O(1)입니다.',
      },
    ],
  },
  {
    id: 'algo.hash-table',
    title: '해시 테이블의 동작과 충돌 해결',
    englishTerm: 'Hash Table, Hash Function, Collision, Chaining, Open Addressing, Load Factor',
    domain: '04-data-structures-algorithms',
    subdomain: 'arrays-strings-hashing',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '해시 테이블은 키를 해시 함수로 버킷 인덱스에 매핑해 평균 O(1) 조회를 제공하며, 충돌은 체이닝이나 개방 주소법으로 해결한다.',
    whyNeeded:
      '캐시, 집합, 카운터, 인덱스 등 거의 모든 소프트웨어에 쓰인다. 충돌과 로드 팩터, 최악의 경우를 이해해야 성능과 보안(해시 플러딩)을 다룰 수 있다.',
    mechanismMd: `1. 키를 해시 함수로 32/64비트 정수로 바꾸고, 버킷 수로 나눈 나머지로 인덱스를 정한다.
2. **체이닝**: 같은 버킷의 항목을 연결 리스트/트리로 저장한다. 로드 팩터가 높아지면 조회가 O(n)에 가까워진다. Java 8+는 버킷이 길어지면 레드-블랙 트리로 바꾼다.
3. **개방 주소법**: 충돌 시 다른 빈 버킷을 찾는다. 선형 탐사는 클러스터링, 이차 탐사는 규칙적 점프, 이중 해싱은 다른 해시 함수를 쓴다.
4. **삭제**: 개방 주소법에서는 tombstone이 필요하다. 그냥 비우면 탐사 체인이 끊긴다.
5. **로드 팩터**: 항목 수/버킷 수. 보통 0.7을 넘으면 리사이즈한다. 리사이즈는 O(n)이지만 분할 상환 O(1)이다.
6. **좋은 해시 함수**: 균등 분포, 빠른 계산, adversarial 입력에 대한 저항. 문자열 해시는 FNV-1a, SipHash 등.
7. **순서**: 해시 테이블은 키 순서를 보장하지 않는다. 정렬이 필요하면 별도 구조를 쓴다.`,
    comparisonMd: `| 충돌 해결 | 장점 | 단점 |
| :--- | :--- | :--- |
| 체이닝 | 삭제 단순, 로드 팩터 유연 | 포인터/메모리 오버헤드 |
| 선형 탐사 | 캐시 친화적 | 클러스터링 |
| 이중 해싱 | 분포 좋음 | 계산 비용 |
| 트리화 | 최악 완화 | 구현 복잡 |`,
    codeExampleMd: `\`\`\`ts
// 간단한 체이닝 해시 맵
class HashMap<K, V> {
  private buckets: Array<Array<[K, V]>> = Array.from({ length: 16 }, () => []);
  private size = 0;

  private index(key: K): number {
    return hash(key) % this.buckets.length;
  }

  set(key: K, value: V): void {
    const bucket = this.buckets[this.index(key)];
    const entry = bucket.find(([k]) => Object.is(k, key));
    if (entry) entry[1] = value;
    else bucket.push([key, value]);
    this.size += 1;
    if (this.size / this.buckets.length > 0.7) this.resize();
  }
}
\`\`\``,
    misconceptions: [
      {
        wrong: '해시 테이블은 키를 정렬된 순서로 저장한다.',
        actual:
          '일반 해시 테이블은 순서를 보장하지 않는다. 순서가 필요하면 트리 기반 맵이나 별도 정렬을 사용한다.',
        whyConfusing: '일부 언어의 Map이 삽입 순서를 유지하기 때문이다.',
      },
      {
        wrong: '해시 충돌은 해시 함수가 틀렸을 때만 발생한다.',
        actual:
          '비둘기집 원리 때문에 키가 많아지면 충돌은 필연적이다. 좋은 해시 함수는 충돌 확률을 낮출 뿐 없애지 못한다.',
        whyConfusing: '“좋은 해시 = 충돌 없음”으로 오해하기 쉽다.',
      },
      {
        wrong: '해시 테이블 조회는 항상 O(1)이다.',
        actual: '평균 O(1)이고 최악은 O(n)이다. 로드 팩터와 공격자 입력에 따라 달라진다.',
        whyConfusing: '평균 복잡도만 외우기 쉽다.',
      },
    ],
    edgeCasesMd: `- 해시 플러딩 공격은 충돌을 유도해 O(n)으로 만든다. 무작위 시드/SipHash로 방어한다.
- 키가 변하면 해시도 변하므로 불변 키를 사용해야 한다.
- \`NaN\`, \`-0\`, 객체 동등성 같은 언어별 함정을 주의한다.`,
    rubric: [
      '해시 함수 → 버킷 → 충돌 해결 과정을 설명했는가',
      '체이닝과 개방 주소법의 장단점을 비교했는가',
      '로드 팩터와 최악 O(n)의 의미를 설명했는가',
    ],
    tags: ['algorithm', 'hash-table', 'collision', 'data-structure', 'complexity'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    related: ['algo.big-o-complexity', 'db.index-design'],
  },
  {
    id: 'algo.binary-search',
    title: '이분 탐색과 경계 조건',
    englishTerm: 'Binary Search, Lower/Upper Bound, Monotonic Predicate, Off-by-one',
    domain: '04-data-structures-algorithms',
    subdomain: 'sorting-searching',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      '이분 탐색은 정렬된 범위에서 중간값과 비교해 탐색 범위를 절반씩 줄이는 O(log n) 알고리즘이며, 경계 조건과 단조 술어를 정확히 정의하는 것이 핵심이다.',
    whyNeeded:
      '정렬된 배열 검색뿐 아니라 “조건을 만족하는 최소/최대값”을 찾는 파라미터 탐색에도 쓰인다. 경계 실수 하나로 무한 루프나 누락이 발생한다.',
    mechanismMd: `1. \`lo=0, hi=n-1\`에서 시작해 \`mid = lo + floor((hi-lo)/2)\`를 계산한다. \`(lo+hi)/2\`는 오버플로할 수 있다.
2. \`arr[mid] < target\`이면 \`lo = mid + 1\`, 크면 \`hi = mid - 1\`. 같으면 찾은 것.
3. **Lower Bound**: target 이상인 첫 위치. \`arr[mid] < target\`이면 lo=mid+1, 아니면 hi=mid.
4. **Upper Bound**: target 초과인 첫 위치.
5. **단조 술어**: \`pred(x)\`가 false…false, true…true로 바뀌는 지점을 찾는다. “최소 x” 문제를 이분 탐색으로 바꿀 수 있다.
6. **종료 조건**: \`lo < hi\` 또는 \`lo <= hi\`를 선택하고, 각 분기에서 범위가 반드시 줄어들게 해야 한다.
7. **정렬 필요**: 일반 이분 탐색은 정렬된 입력이 필요하다. 정렬 비용 O(n log n)을 고려한다.`,
    comparisonMd: `| 변형 | 반환 | 조건 |
| :--- | :--- | :--- |
| exact | 인덱스 또는 -1 | arr[mid] == target |
| lower_bound | target 이상 첫 위치 | arr[mid] >= target |
| upper_bound | target 초과 첫 위치 | arr[mid] > target |
| predicate | 경계 | pred(mid) 단조 |`,
    codeExampleMd: `\`\`\`ts
function lowerBound(arr: number[], target: number): number {
  let lo = 0;
  let hi = arr.length; // [lo, hi)
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo; // target 이상 첫 위치, 없으면 arr.length
}

// 파라미터 탐색: "capacities로 days 안에 배송 가능한 최소 용량"
function shipWithinDays(weights: number[], days: number): number {
  let lo = Math.max(...weights);
  let hi = weights.reduce((a, b) => a + b, 0);
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (canShip(weights, days, mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
\`\`\``,
    misconceptions: [
      {
        wrong: '이분 탐색은 배열에서만 쓸 수 있다.',
        actual:
          '단조 술어가 정의되면 파라미터 공간에서도 쓸 수 있다. “최소/최대값” 최적화에 널리 쓰인다.',
        whyConfusing: '배열 검색 예제만 배우기 쉽다.',
      },
      {
        wrong: 'mid를 (lo+hi)/2로 계산해도 항상 안전하다.',
        actual: '큰 정수에서 오버플로할 수 있다. `lo + (hi-lo)/2`를 사용한다.',
        whyConfusing: '작은 테스트에서는 문제가 없기 때문이다.',
      },
      {
        wrong: '이분 탐색은 항상 O(log n)에 끝난다.',
        actual:
          '범위가 매 반복마다 줄어들지 않으면 무한 루프가 된다. 경계 업데이트를 정확히 해야 한다.',
        whyConfusing: '복잡도만 외우고 구현을 검증하지 않기 쉽다.',
      },
    ],
    edgeCasesMd: `- 중복 원소가 있을 때 exact search는 어느 위치를 반환할지 보장하지 않는다. lower/upper bound를 사용한다.
- 빈 배열, 원소 1개, target이 범위 밖인 경우를 테스트한다.
- 부동소수점 이분 탐색은 고정 횟수 반복 또는 epsilon 종료를 사용한다.`,
    rubric: [
      'lower bound/upper bound의 차이를 설명했는가',
      'mid 계산과 경계 업데이트의 off-by-one을 설명했는가',
      '단조 술어를 이용한 파라미터 탐색을 설명했는가',
    ],
    tags: ['algorithm', 'binary-search', 'lower-bound', 'predicate', 'searching'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    related: ['algo.sorting-algorithms', 'algo.big-o-complexity'],
  },
  {
    id: 'algo.sorting-algorithms',
    title: '정렬 알고리즘 비교',
    englishTerm: 'Quick Sort, Merge Sort, Heap Sort, Stability, In-place, Timsort',
    domain: '04-data-structures-algorithms',
    subdomain: 'sorting-searching',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '정렬 알고리즘은 평균/최악 시간, 추가 공간, 안정성, 캐시 지역성이라는 네 축에서 트레이드오프를 가지며, 실무 언어는 보통 하이브리드 정렬을 사용한다.',
    whyNeeded:
      '정렬은 검색·조인·중복 제거·랭킹의 기반이다. 안정성이 필요한지, 최악 지연을 허용할 수 있는지, 메모리를 얼마나 쓸 수 있는지에 따라 선택이 달라진다.',
    mechanismMd: `1. **퀵정렬**: 피벗을 기준으로 분할하고 재귀 정렬. 평균 O(n log n), 최악 O(n²), 추가 공간 O(log n)(재귀). 캐시 지역성이 좋다.
2. **병합정렬**: 절반으로 나눠 정렬 후 병합. 항상 O(n log n), 추가 공간 O(n), 안정 정렬. 연결 리스트/외부 정렬에 유리.
3. **힙정렬**: 힙을 만들어 최대/최소를 반복 추출. O(n log n), 추가 공간 O(1), 불안정, 캐시 지역성이 나쁘다.
4. **삽입정렬**: 작은 n에서 빠르고 안정적. 하이브리드 정렬의 마지막 단계로 쓰인다.
5. **Timsort**: 병합정렬 + 삽입정렬, 실제 데이터의 런(run)을 활용해 O(n log n) 최악, 평균적으로 매우 빠르다. Python/Java가 사용한다.
6. **안정성**: 같은 키의 원래 순서가 유지되는 성질. 다중 키 정렬에 중요하다.
7. **비교 기반 하한**: 비교만으로는 Ω(n log n)이 필요하다. 정수/제한 범위는 계수 정렬/기수 정렬로 O(n) 가능.`,
    comparisonMd: `| 알고리즘 | 평균 | 최악 | 공간 | 안정 |
| :--- | :--- | :--- | :--- | :---: |
| 퀵 | O(n log n) | O(n²) | O(log n) | ✗ |
| 병합 | O(n log n) | O(n log n) | O(n) | ✓ |
| 힙 | O(n log n) | O(n log n) | O(1) | ✗ |
| 삽입 | O(n²) | O(n²) | O(1) | ✓ |
| Timsort | O(n log n) | O(n log n) | O(n) | ✓ |`,
    codeExampleMd: `\`\`\`ts
// 병합정렬: 안정 정렬, 항상 O(n log n)
function mergeSort<T>(arr: T[], compare: (a: T, b: T) => number): T[] {
  if (arr.length <= 1) return arr;
  const mid = Math.floor(arr.length / 2);
  const left = mergeSort(arr.slice(0, mid), compare);
  const right = mergeSort(arr.slice(mid), compare);
  const result: T[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    // <=를 사용해야 안정성이 유지된다.
    if (compare(left[i], right[j]) <= 0) result.push(left[i++]);
    else result.push(right[j++]);
  }
  return result.concat(left.slice(i), right.slice(j));
}
\`\`\``,
    misconceptions: [
      {
        wrong: '퀵정렬은 항상 가장 빠르다.',
        actual:
          '평균적으로 빠르지만 최악 O(n²)이고, 피벗 선택과 입력 분포에 민감하다. 최악 지연이 중요한 시스템에는 부적합할 수 있다.',
        whyConfusing: '평균 성능만 보기 쉽다.',
      },
      {
        wrong: '안정 정렬은 성능이 더 좋다는 뜻이다.',
        actual:
          '안정성은 같은 키의 상대 순서를 유지하는 성질일 뿐 성능과 무관하다. 다중 키 정렬의 정확성에 관련된다.',
        whyConfusing: '“stable = 좋다”로 오해하기 쉽다.',
      },
      {
        wrong: '비교 기반 정렬은 O(n)이 가능하다.',
        actual:
          '비교만으로는 정보 이론적 하한 Ω(n log n)이 있다. 계수/기수 정렬은 키 범위가 제한적일 때 비교 없이 O(n)이 가능하다.',
        whyConfusing: '특수 정렬의 복잡도를 일반화하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 거의 정렬된 데이터에서는 삽입정렬/Timsort가 매우 빠르다.
- 외부 정렬은 메모리에 다 올리지 못할 때 병합 단계를 디스크에서 수행한다.
- 비교 함수가 일관성을 어기면 정렬 결과가 정의되지 않는다.`,
    rubric: [
      '퀵/병합/힙 정렬의 평균·최악·공간·안정성을 비교했는가',
      '안정성이 다중 키 정렬에서 왜 중요한지 설명했는가',
      '비교 기반 정렬의 하한과 비비교 정렬의 조건을 설명했는가',
    ],
    tags: ['algorithm', 'sorting', 'quicksort', 'mergesort', 'timsort', 'stability'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    related: ['algo.binary-search', 'algo.big-o-complexity'],
  },
  {
    id: 'algo.graph-traversal',
    title: '그래프 탐색: BFS · DFS · 최단 경로',
    englishTerm: 'BFS, DFS, Dijkstra, Topological Sort, Union-Find, Shortest Path',
    domain: '04-data-structures-algorithms',
    subdomain: 'trees-graphs-heaps',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'BFS는 간선 가중치가 같을 때 최단 거리를, DFS는 경로·사이클·위상 정렬에 적합하며, Dijkstra는 음이 아닌 가중치 그래프의 최단 경로를 우선순위 큐로 구한다.',
    whyNeeded:
      '의존성 해석, 네트워크 라우팅, 소셜 그래프, 빌드 순서 등 대부분의 시스템 문제는 그래프로 모델링된다. 탐색 순서와 자료구조 선택이 정확성과 성능을 결정한다.',
    mechanismMd: `1. **BFS**: 큐를 사용해 시작점에서 거리 순으로 방문한다. 방문 표시를 큐에 넣을 때 해야 중복 삽입을 막는다. 가중치가 같은 그래프에서 최단 거리 보장.
2. **DFS**: 스택/재귀로 한 경로를 끝까지 탐색한다. 사이클 탐지, 위상 정렬, 연결 요소, 백트래킹에 적합. 재귀 깊이에 주의.
3. **위상 정렬**: DAG에서 선행 조건 순서를 만든다. Kahn 알고리즘(진입 차수 0 큐) 또는 DFS 후 역순. 사이클이 있으면 실패.
4. **Dijkstra**: \`dist[start]=0\`, 우선순위 큐에서 최소 거리 노드를 꺼내 인접 간선을 완화한다. 음수 간선이 있으면 동작하지 않는다. 시간 O((V+E) log V).
5. **Bellman-Ford**: 음수 간선 허용, O(VE), 음수 사이클 탐지.
6. **Union-Find**: 연결 요소/크루스칼 MST에 사용. 경로 압축 + 랭크로 거의 O(1) 상각.
7. **A***: 휴리스틱으로 목표 방향을 우선 탐색. 휴리스틱이 admissible하면 최적.`,
    comparisonMd: `| 알고리즘 | 가중치 | 음수 간선 | 용도 |
| :--- | :--- | :--- | :--- |
| BFS | 동일 | - | 최단 거리(간선 수) |
| DFS | - | - | 사이클/위상/백트래킹 |
| Dijkstra | 비음수 | ✗ | 가중 최단 경로 |
| Bellman-Ford | 허용 | ✓ | 음수 사이클 탐지 |`,
    codeExampleMd: `\`\`\`ts
function bfs(graph: Map<string, string[]>, start: string): Map<string, number> {
  const distance = new Map<string, number>([[start, 0]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head];
    for (const next of graph.get(node) ?? []) {
      if (distance.has(next)) continue;
      distance.set(next, distance.get(node)! + 1);
      queue.push(next);
    }
  }
  return distance;
}

function dijkstra(graph: Map<string, [string, number][]>, start: string) {
  const dist = new Map<string, number>([[start, 0]]);
  const pq: [number, string][] = [[0, start]];
  while (pq.length > 0) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, node] = pq.shift()!;
    if (d > (dist.get(node) ?? Infinity)) continue;
    for (const [next, weight] of graph.get(node) ?? []) {
      const nd = d + weight;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd);
        pq.push([nd, next]);
      }
    }
  }
  return dist;
}
\`\`\``,
    misconceptions: [
      {
        wrong: 'BFS는 모든 가중치 그래프에서 최단 경로를 찾는다.',
        actual:
          '간선 가중치가 모두 같을 때만 최단 거리를 보장한다. 가중치가 다르면 Dijkstra/Bellman-Ford가 필요하다.',
        whyConfusing: 'BFS를 “최단 경로 알고리즘”으로 배우기 쉽다.',
      },
      {
        wrong: 'Dijkstra는 음수 간선이 있어도 동작한다.',
        actual:
          '음수 간선이 있으면 이미 확정한 거리가 나중에 더 짧아질 수 있어 그리디 선택이 깨진다. Bellman-Ford를 사용한다.',
        whyConfusing: '대부분의 예제가 양수 가중치이기 때문이다.',
      },
      {
        wrong: '방문 표시는 노드를 꺼낼 때 해도 된다.',
        actual:
          'BFS에서 꺼낼 때 표시하면 같은 노드가 여러 번 큐에 들어가 메모리와 시간이 낭비된다. 넣을 때 표시하는 것이 일반적이다.',
        whyConfusing: 'DFS의 재귀 방문 표시와 혼동하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 연결되지 않은 그래프는 모든 시작점에서 탐색해야 한다.
- 사이클이 있으면 위상 정렬이 불가능하다.
- Dijkstra에서 우선순위 큐가 없으면 O(V²)가 된다. 이진 힙/피보나치 힙을 사용한다.`,
    rubric: [
      'BFS와 DFS의 자료구조와 적용 상황을 설명했는가',
      'Dijkstra가 음수 간선에서 실패하는 이유를 설명했는가',
      '위상 정렬/Union-Find의 용도를 설명했는가',
    ],
    tags: ['algorithm', 'graph', 'bfs', 'dfs', 'dijkstra', 'topological-sort'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    related: ['algo.dynamic-programming', 'algo.heap-priority-queue'],
  },
  {
    id: 'algo.dynamic-programming',
    title: '동적 계획법(DP)',
    englishTerm:
      'Dynamic Programming, Optimal Substructure, Overlapping Subproblems, Memoization, Tabulation',
    domain: '04-data-structures-algorithms',
    subdomain: 'dp-greedy-backtracking',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      '동적 계획법은 최적 부분 구조와 중복 부분 문제를 가진 문제를 상태 정의와 점화식으로 쪼개, 이전 결과를 저장해 지수 시간을 다항 시간으로 줄이는 기법이다.',
    whyNeeded:
      '피보나치·배낭·편집 거리·최단 경로 등 많은 문제가 단순 재귀로는 지수 시간이 된다. 상태와 전이를 정확히 정의하는 능력은 알고리즘 문제 해결의 핵심이다.',
    mechanismMd: `1. **최적 부분 구조**: 전체 최적해가 부분 최적해로 구성된다.
2. **중복 부분 문제**: 같은 하위 문제가 여러 번 등장한다. 메모이제이션이 없으면 지수 시간.
3. **상태 정의**: \`dp[i]\` 또는 \`dp[i][j]\`가 무엇을 의미하는지 명확히 한다. 가장 어려운 단계다.
4. **점화식**: 이전 상태에서 현재 상태로 가는 규칙. 경계 조건(초기값)을 정한다.
5. **Top-down**: 재귀 + memo. 이해하기 쉽고 필요한 상태만 계산한다. 스택 깊이 주의.
6. **Bottom-up**: 반복문으로 테이블을 채운다. 공간을 rolling array로 줄일 수 있다.
7. **복잡도**: 상태 수 × 전이 비용. 공간도 함께 고려한다.
8. **DP vs 그리디**: 그리디는 현재 최선이 전체 최선임을 증명해야 하고, DP는 모든 하위 문제를 고려한다.`,
    comparisonMd: `| 접근 | 장점 | 단점 |
| :--- | :--- | :--- |
| Top-down | 직관적, 필요한 상태만 | 재귀 스택/오버헤드 |
| Bottom-up | 반복문, 공간 최적화 | 모든 상태 계산 |
| 그리디 | 빠름 | 최적성 증명 필요 |`,
    codeExampleMd: `\`\`\`ts
// 0/1 배낭: dp[w] = 무게 w까지 담을 때 최대 가치
function knapsack(weights: number[], values: number[], capacity: number): number {
  const dp = new Array(capacity + 1).fill(0);
  for (let i = 0; i < weights.length; i += 1) {
    for (let w = capacity; w >= weights[i]; w -= 1) {
      dp[w] = Math.max(dp[w], dp[w - weights[i]] + values[i]);
    }
  }
  return dp[capacity];
}

// 편집 거리
function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}
\`\`\``,
    misconceptions: [
      {
        wrong: 'DP는 항상 재귀 메모이제이션으로 구현해야 한다.',
        actual: 'Bottom-up 반복문이 더 빠르고 공간 최적화가 쉽다. 문제와 선호에 따라 선택한다.',
        whyConfusing: '입문 예제가 top-down인 경우가 많다.',
      },
      {
        wrong: 'DP와 분할 정복은 같다.',
        actual:
          '분할 정복은 하위 문제가 겹치지 않는 경우가 많고(병합정렬), DP는 중복 하위 문제를 저장해 재사용한다.',
        whyConfusing: '둘 다 문제를 쪼개기 때문이다.',
      },
      {
        wrong: '점화식만 맞으면 상태 정의는 중요하지 않다.',
        actual:
          '상태가 무엇을 의미하는지 불명확하면 전이와 경계 조건이 틀어진다. 상태 정의가 DP의 핵심이다.',
        whyConfusing: '코드부터 작성하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 배낭 문제에서 1차원 배열을 쓸 때 무게를 역순으로 순회해야 0/1 조건이 유지된다.
- 큰 수는 오버플로/정밀도 문제가 생길 수 있다.
- 상태가 비트마스크면 2ⁿ×n DP가 된다.`,
    rubric: [
      '최적 부분 구조와 중복 부분 문제를 설명했는가',
      '상태 정의와 점화식을 세우는 과정을 설명했는가',
      'top-down/bottom-up과 공간 최적화를 비교했는가',
    ],
    tags: ['algorithm', 'dynamic-programming', 'memoization', 'knapsack', 'optimization'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    related: ['algo.graph-traversal', 'algo.big-o-complexity'],
  },
  {
    id: 'algo.heap-priority-queue',
    title: '힙과 우선순위 큐',
    englishTerm: 'Binary Heap, Priority Queue, Sift-up, Sift-down, Heapify, Top-K',
    domain: '04-data-structures-algorithms',
    subdomain: 'trees-graphs-heaps',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '이진 힙은 완전 이진 트리를 배열로 표현해 부모가 자식보다 크거나 작은 순서를 유지하며, 삽입/삭제 O(log n), 최댓값/최솟값 조회 O(1)을 제공하는 우선순위 큐 구현이다.',
    whyNeeded:
      '스케줄러, Dijkstra, Top-K, 이벤트 루프의 타이머, 중앙값 유지 등 “가장 우선순위 높은 것”을 반복해서 꺼내는 문제에 필수다.',
    mechanismMd: `1. 배열 인덱스 i의 부모는 \`(i-1)/2\`, 자식은 \`2i+1\`, \`2i+2\`다.
2. **최소 힙**: 부모 ≤ 자식. **최대 힙**: 부모 ≥ 자식.
3. **삽입**: 배열 끝에 넣고 부모와 비교하며 위로 올린다(sift-up). O(log n).
4. **최솟값 삭제**: 루트를 제거하고 마지막 원소를 루트로 옮긴 뒤 자식과 비교하며 내린다(sift-down). O(log n).
5. **Heapify**: 배열을 힙으로 만드는 과정. 마지막 내부 노드부터 sift-down하면 O(n)이다. 하나씩 삽입하면 O(n log n).
6. **Top-K**: 크기 K의 최소 힙을 유지하며 K개보다 큰 값이 오면 루트를 교체한다. O(n log K).
7. **중앙값**: 최대 힙(작은 절반) + 최소 힙(큰 절반)으로 O(log n) 삽입, O(1) 조회.
8. 힙은 정렬된 구조가 아니다. 전체 정렬이 필요하면 힙 정렬(O(n log n)) 또는 다른 정렬을 사용한다.`,
    comparisonMd: `| 연산 | 이진 힙 | 정렬 배열 | 해시 |
| :--- | :--- | :--- | :--- |
| 최솟값 조회 | O(1) | O(1) | O(n) |
| 삽입 | O(log n) | O(n) | O(1) |
| 삭제 | O(log n) | O(n) | O(1) |
| Top-K | O(n log K) | O(n log n) | - |`,
    codeExampleMd: `\`\`\`ts
class MinHeap<T> {
  private items: T[] = [];
  constructor(private compare: (a: T, b: T) => number) {}

  push(value: T): void {
    this.items.push(value);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(this.items[parent], this.items[i]) <= 0) break;
      [this.items[parent], this.items[i]] = [this.items[i], this.items[parent]];
      i = parent;
    }
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      while (true) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length && this.compare(this.items[left], this.items[smallest]) < 0) smallest = left;
        if (right < this.items.length && this.compare(this.items[right], this.items[smallest]) < 0) smallest = right;
        if (smallest === i) break;
        [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
        i = smallest;
      }
    }
    return top;
  }
}
\`\`\``,
    misconceptions: [
      {
        wrong: '힙은 전체가 정렬되어 있다.',
        actual:
          '부모-자식 관계만 보장한다. 형제나 다른 서브트리 간 순서는 보장되지 않는다. 전체 정렬은 별도 과정이 필요하다.',
        whyConfusing: '“힙 = 우선순위 정렬”로 오해하기 쉽다.',
      },
      {
        wrong: 'Heapify는 O(n log n)이다.',
        actual: '밑에서부터 sift-down하면 O(n)이다. 각 레벨의 노드 수와 높이를 곱하면 수렴한다.',
        whyConfusing: '삽입 n번과 혼동하기 쉽다.',
      },
      {
        wrong: '우선순위 큐는 항상 힙으로 구현된다.',
        actual:
          '힙이 일반적이지만 정렬 배열, 이진 탐색 트리, Fibonacci heap 등도 사용된다. 요구 연산에 따라 선택한다.',
        whyConfusing: '자료구조 이름과 구현을 동일시하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 동적 우선순위 변경은 decrease-key가 필요하다. 인덱스 맵을 유지한다.
- 안정성이 필요한 우선순위 큐는 삽입 순서를 tie-breaker로 둔다.
- K가 매우 크면 정렬이 더 나을 수 있다.`,
    rubric: [
      '힙의 배열 표현과 sift-up/down을 설명했는가',
      'Heapify가 O(n)인 이유를 설명했는가',
      'Top-K와 중앙값 유지에 힙을 활용하는 방법을 설명했는가',
    ],
    tags: ['algorithm', 'heap', 'priority-queue', 'top-k', 'data-structure'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: '30-seconds-of-code', path: 'README.md' },
    ],
    related: ['algo.graph-traversal', 'algo.sorting-algorithms'],
  },
];
