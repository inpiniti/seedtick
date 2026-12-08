# 자료구조 & 알고리즘

> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 13개 · 2026-12-08

## 목차

1. [시간 복잡도와 Big-O 표기](#시간-복잡도와-big-o-표기)
2. [이분 탐색과 경계 조건](#이분-탐색과-경계-조건)
3. [그래프 탐색: BFS · DFS · 최단 경로](#그래프-탐색-bfs-dfs-최단-경로)
4. [정렬 알고리즘 비교](#정렬-알고리즘-비교)
5. [해시 테이블의 동작과 충돌 해결](#해시-테이블의-동작과-충돌-해결)
6. [힙과 우선순위 큐](#힙과-우선순위-큐)
7. [Calorie Counter — 설계 요구사항](#calorie-counter-설계-요구사항)
8. [HighStriker — 설계 요구사항](#highstriker-설계-요구사항)
9. [Regular Expression Helper — 설계 요구사항](#regular-expression-helper-설계-요구사항)
10. [Shell Game — 설계 요구사항](#shell-game-설계-요구사항)
11. [Vigenere Cipher — 설계 요구사항](#vigenere-cipher-설계-요구사항)
12. [Word Frequency — 설계 요구사항](#word-frequency-설계-요구사항)
13. [동적 계획법(DP)](#동적-계획법-dp)

---

## 시간 복잡도와 Big-O 표기

- **ID**: `algo.big-o-complexity` · **난이도**: ★★☆☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Big-O, Time Complexity, Space Complexity, Amortized Analysis, Asymptotic Growth

### 1. 한 줄 핵심 정의

Big-O는 입력 크기가 커질 때 알고리즘 비용이 어떤 상한으로 증가하는지를 나타내는 점근 표기이며, 상수와 낮은 차수는 무시한다.

### 2. 왜 필요한가

작은 입력에서는 모든 알고리즘이 빨라 보인다. 확장성을 비교하려면 증가율을 봐야 하며, 평균/최악/분할 상환을 구분해야 실제 성능을 오판하지 않는다.

### 3. 내부 동작 메커니즘

1. **O(f(n))**: 충분히 큰 n에서 실행 시간이 f(n)의 상수배를 넘지 않는 상한.
2. **Θ(f(n))**: 상한과 하한이 같은 차수. **Ω(f(n))**: 하한.
3. 대표 증가율: O(1) < O(log n) < O(n) < O(n log n) < O(n²) < O(2ⁿ) < O(n!).
4. 최고차항만 남기고 상수 계수는 버린다. `3n² + 2n + 1`은 O(n²).
5. **최악/평균**: 퀵정렬은 평균 O(n log n), 최악 O(n²). 해시 테이블은 평균 O(1), 최악 O(n).
6. **분할 상환**: 동적 배열 push는 대부분 O(1)이지만 재할당 시 O(n)이므로 분할 상환 O(1)이다.
7. 공간 복잡도도 함께 봐야 한다. 재귀는 호출 스택 O(depth)를 사용한다.

### 4. 비교와 트레이드오프

| 표기 | 의미 | 예 |
| :--- | :--- | :--- |
| O | 상한 | 최악 실행 시간 |
| Θ | 상한=하한 | 정확한 차수 |
| Ω | 하한 | 최소 비용 |
| o | 엄격한 상한 | 작은 차수 |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: O(n) 알고리즘이 항상 O(log n)보다 느리다.
  - **실제**: 점근적 증가율은 큰 n에서 의미가 있다. 작은 입력과 상수 계수에 따라 역전될 수 있다. 캐시 지역성도 영향을 준다.
- **오개념**: Big-O는 실제 실행 시간을 초 단위로 알려 준다.
  - **실제**: 증가율의 상한을 나타낼 뿐이다. 하드웨어, 언어, 입력 분포, 캐시에 따라 실제 시간은 달라진다.
- **오개념**: 해시 테이블 조회는 항상 O(1)이다.
  - **실제**: 평균 O(1)이지만 충돌이 심하거나 adversarial 입력이면 O(n)까지 나빠질 수 있다. 좋은 해시 함수와 로드 팩터가 필요하다.

### 7. 엣지 케이스

- 재귀의 공간 복잡도는 호출 스택 깊이를 포함한다.
- 정렬 알고리즘의 안정성(stability)은 복잡도와 별개로 중요하다.
- 입출력 비용이 지배적이면 CPU 복잡도보다 I/O 복잡도를 봐야 한다.

### 8. 인출 체크포인트

- [ ] O/Θ/Ω의 차이를 설명했는가
- [ ] 평균·최악·분할 상환 복잡도를 구분했는가
- [ ] 점근 표기가 실제 성능과 다른 이유를 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `30-seconds-of-code/README.md` — https://github.com/30-seconds-of-code/blob/HEAD/README.md

---

## 이분 탐색과 경계 조건

- **ID**: `algo.binary-search` · **난이도**: ★★☆☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Binary Search, Lower/Upper Bound, Monotonic Predicate, Off-by-one

### 1. 한 줄 핵심 정의

이분 탐색은 정렬된 범위에서 중간값과 비교해 탐색 범위를 절반씩 줄이는 O(log n) 알고리즘이며, 경계 조건과 단조 술어를 정확히 정의하는 것이 핵심이다.

### 2. 왜 필요한가

정렬된 배열 검색뿐 아니라 “조건을 만족하는 최소/최대값”을 찾는 파라미터 탐색에도 쓰인다. 경계 실수 하나로 무한 루프나 누락이 발생한다.

### 3. 내부 동작 메커니즘

1. `lo=0, hi=n-1`에서 시작해 `mid = lo + floor((hi-lo)/2)`를 계산한다. `(lo+hi)/2`는 오버플로할 수 있다.
2. `arr[mid] < target`이면 `lo = mid + 1`, 크면 `hi = mid - 1`. 같으면 찾은 것.
3. **Lower Bound**: target 이상인 첫 위치. `arr[mid] < target`이면 lo=mid+1, 아니면 hi=mid.
4. **Upper Bound**: target 초과인 첫 위치.
5. **단조 술어**: `pred(x)`가 false…false, true…true로 바뀌는 지점을 찾는다. “최소 x” 문제를 이분 탐색으로 바꿀 수 있다.
6. **종료 조건**: `lo < hi` 또는 `lo <= hi`를 선택하고, 각 분기에서 범위가 반드시 줄어들게 해야 한다.
7. **정렬 필요**: 일반 이분 탐색은 정렬된 입력이 필요하다. 정렬 비용 O(n log n)을 고려한다.

### 4. 비교와 트레이드오프

| 변형 | 반환 | 조건 |
| :--- | :--- | :--- |
| exact | 인덱스 또는 -1 | arr[mid] == target |
| lower_bound | target 이상 첫 위치 | arr[mid] >= target |
| upper_bound | target 초과 첫 위치 | arr[mid] > target |
| predicate | 경계 | pred(mid) 단조 |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: 이분 탐색은 배열에서만 쓸 수 있다.
  - **실제**: 단조 술어가 정의되면 파라미터 공간에서도 쓸 수 있다. “최소/최대값” 최적화에 널리 쓰인다.
- **오개념**: mid를 (lo+hi)/2로 계산해도 항상 안전하다.
  - **실제**: 큰 정수에서 오버플로할 수 있다. `lo + (hi-lo)/2`를 사용한다.
- **오개념**: 이분 탐색은 항상 O(log n)에 끝난다.
  - **실제**: 범위가 매 반복마다 줄어들지 않으면 무한 루프가 된다. 경계 업데이트를 정확히 해야 한다.

### 7. 엣지 케이스

- 중복 원소가 있을 때 exact search는 어느 위치를 반환할지 보장하지 않는다. lower/upper bound를 사용한다.
- 빈 배열, 원소 1개, target이 범위 밖인 경우를 테스트한다.
- 부동소수점 이분 탐색은 고정 횟수 반복 또는 epsilon 종료를 사용한다.

### 8. 인출 체크포인트

- [ ] lower bound/upper bound의 차이를 설명했는가
- [ ] mid 계산과 경계 업데이트의 off-by-one을 설명했는가
- [ ] 단조 술어를 이용한 파라미터 탐색을 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `30-seconds-of-code/README.md` — https://github.com/30-seconds-of-code/blob/HEAD/README.md

---

## 그래프 탐색: BFS · DFS · 최단 경로

- **ID**: `algo.graph-traversal` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: BFS, DFS, Dijkstra, Topological Sort, Union-Find, Shortest Path

### 1. 한 줄 핵심 정의

BFS는 간선 가중치가 같을 때 최단 거리를, DFS는 경로·사이클·위상 정렬에 적합하며, Dijkstra는 음이 아닌 가중치 그래프의 최단 경로를 우선순위 큐로 구한다.

### 2. 왜 필요한가

의존성 해석, 네트워크 라우팅, 소셜 그래프, 빌드 순서 등 대부분의 시스템 문제는 그래프로 모델링된다. 탐색 순서와 자료구조 선택이 정확성과 성능을 결정한다.

### 3. 내부 동작 메커니즘

1. **BFS**: 큐를 사용해 시작점에서 거리 순으로 방문한다. 방문 표시를 큐에 넣을 때 해야 중복 삽입을 막는다. 가중치가 같은 그래프에서 최단 거리 보장.
2. **DFS**: 스택/재귀로 한 경로를 끝까지 탐색한다. 사이클 탐지, 위상 정렬, 연결 요소, 백트래킹에 적합. 재귀 깊이에 주의.
3. **위상 정렬**: DAG에서 선행 조건 순서를 만든다. Kahn 알고리즘(진입 차수 0 큐) 또는 DFS 후 역순. 사이클이 있으면 실패.
4. **Dijkstra**: `dist[start]=0`, 우선순위 큐에서 최소 거리 노드를 꺼내 인접 간선을 완화한다. 음수 간선이 있으면 동작하지 않는다. 시간 O((V+E) log V).
5. **Bellman-Ford**: 음수 간선 허용, O(VE), 음수 사이클 탐지.
6. **Union-Find**: 연결 요소/크루스칼 MST에 사용. 경로 압축 + 랭크로 거의 O(1) 상각.
7. **A***: 휴리스틱으로 목표 방향을 우선 탐색. 휴리스틱이 admissible하면 최적.

### 4. 비교와 트레이드오프

| 알고리즘 | 가중치 | 음수 간선 | 용도 |
| :--- | :--- | :--- | :--- |
| BFS | 동일 | - | 최단 거리(간선 수) |
| DFS | - | - | 사이클/위상/백트래킹 |
| Dijkstra | 비음수 | ✗ | 가중 최단 경로 |
| Bellman-Ford | 허용 | ✓ | 음수 사이클 탐지 |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: BFS는 모든 가중치 그래프에서 최단 경로를 찾는다.
  - **실제**: 간선 가중치가 모두 같을 때만 최단 거리를 보장한다. 가중치가 다르면 Dijkstra/Bellman-Ford가 필요하다.
- **오개념**: Dijkstra는 음수 간선이 있어도 동작한다.
  - **실제**: 음수 간선이 있으면 이미 확정한 거리가 나중에 더 짧아질 수 있어 그리디 선택이 깨진다. Bellman-Ford를 사용한다.
- **오개념**: 방문 표시는 노드를 꺼낼 때 해도 된다.
  - **실제**: BFS에서 꺼낼 때 표시하면 같은 노드가 여러 번 큐에 들어가 메모리와 시간이 낭비된다. 넣을 때 표시하는 것이 일반적이다.

### 7. 엣지 케이스

- 연결되지 않은 그래프는 모든 시작점에서 탐색해야 한다.
- 사이클이 있으면 위상 정렬이 불가능하다.
- Dijkstra에서 우선순위 큐가 없으면 O(V²)가 된다. 이진 힙/피보나치 힙을 사용한다.

### 8. 인출 체크포인트

- [ ] BFS와 DFS의 자료구조와 적용 상황을 설명했는가
- [ ] Dijkstra가 음수 간선에서 실패하는 이유를 설명했는가
- [ ] 위상 정렬/Union-Find의 용도를 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `papers-we-love/README.md` — https://github.com/papers-we-love/blob/HEAD/README.md

---

## 정렬 알고리즘 비교

- **ID**: `algo.sorting-algorithms` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Quick Sort, Merge Sort, Heap Sort, Stability, In-place, Timsort

### 1. 한 줄 핵심 정의

정렬 알고리즘은 평균/최악 시간, 추가 공간, 안정성, 캐시 지역성이라는 네 축에서 트레이드오프를 가지며, 실무 언어는 보통 하이브리드 정렬을 사용한다.

### 2. 왜 필요한가

정렬은 검색·조인·중복 제거·랭킹의 기반이다. 안정성이 필요한지, 최악 지연을 허용할 수 있는지, 메모리를 얼마나 쓸 수 있는지에 따라 선택이 달라진다.

### 3. 내부 동작 메커니즘

1. **퀵정렬**: 피벗을 기준으로 분할하고 재귀 정렬. 평균 O(n log n), 최악 O(n²), 추가 공간 O(log n)(재귀). 캐시 지역성이 좋다.
2. **병합정렬**: 절반으로 나눠 정렬 후 병합. 항상 O(n log n), 추가 공간 O(n), 안정 정렬. 연결 리스트/외부 정렬에 유리.
3. **힙정렬**: 힙을 만들어 최대/최소를 반복 추출. O(n log n), 추가 공간 O(1), 불안정, 캐시 지역성이 나쁘다.
4. **삽입정렬**: 작은 n에서 빠르고 안정적. 하이브리드 정렬의 마지막 단계로 쓰인다.
5. **Timsort**: 병합정렬 + 삽입정렬, 실제 데이터의 런(run)을 활용해 O(n log n) 최악, 평균적으로 매우 빠르다. Python/Java가 사용한다.
6. **안정성**: 같은 키의 원래 순서가 유지되는 성질. 다중 키 정렬에 중요하다.
7. **비교 기반 하한**: 비교만으로는 Ω(n log n)이 필요하다. 정수/제한 범위는 계수 정렬/기수 정렬로 O(n) 가능.

### 4. 비교와 트레이드오프

| 알고리즘 | 평균 | 최악 | 공간 | 안정 |
| :--- | :--- | :--- | :--- | :---: |
| 퀵 | O(n log n) | O(n²) | O(log n) | ✗ |
| 병합 | O(n log n) | O(n log n) | O(n) | ✓ |
| 힙 | O(n log n) | O(n log n) | O(1) | ✗ |
| 삽입 | O(n²) | O(n²) | O(1) | ✓ |
| Timsort | O(n log n) | O(n log n) | O(n) | ✓ |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: 퀵정렬은 항상 가장 빠르다.
  - **실제**: 평균적으로 빠르지만 최악 O(n²)이고, 피벗 선택과 입력 분포에 민감하다. 최악 지연이 중요한 시스템에는 부적합할 수 있다.
- **오개념**: 안정 정렬은 성능이 더 좋다는 뜻이다.
  - **실제**: 안정성은 같은 키의 상대 순서를 유지하는 성질일 뿐 성능과 무관하다. 다중 키 정렬의 정확성에 관련된다.
- **오개념**: 비교 기반 정렬은 O(n)이 가능하다.
  - **실제**: 비교만으로는 정보 이론적 하한 Ω(n log n)이 있다. 계수/기수 정렬은 키 범위가 제한적일 때 비교 없이 O(n)이 가능하다.

### 7. 엣지 케이스

- 거의 정렬된 데이터에서는 삽입정렬/Timsort가 매우 빠르다.
- 외부 정렬은 메모리에 다 올리지 못할 때 병합 단계를 디스크에서 수행한다.
- 비교 함수가 일관성을 어기면 정렬 결과가 정의되지 않는다.

### 8. 인출 체크포인트

- [ ] 퀵/병합/힙 정렬의 평균·최악·공간·안정성을 비교했는가
- [ ] 안정성이 다중 키 정렬에서 왜 중요한지 설명했는가
- [ ] 비교 기반 정렬의 하한과 비비교 정렬의 조건을 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `30-seconds-of-code/README.md` — https://github.com/30-seconds-of-code/blob/HEAD/README.md

---

## 해시 테이블의 동작과 충돌 해결

- **ID**: `algo.hash-table` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Hash Table, Hash Function, Collision, Chaining, Open Addressing, Load Factor

### 1. 한 줄 핵심 정의

해시 테이블은 키를 해시 함수로 버킷 인덱스에 매핑해 평균 O(1) 조회를 제공하며, 충돌은 체이닝이나 개방 주소법으로 해결한다.

### 2. 왜 필요한가

캐시, 집합, 카운터, 인덱스 등 거의 모든 소프트웨어에 쓰인다. 충돌과 로드 팩터, 최악의 경우를 이해해야 성능과 보안(해시 플러딩)을 다룰 수 있다.

### 3. 내부 동작 메커니즘

1. 키를 해시 함수로 32/64비트 정수로 바꾸고, 버킷 수로 나눈 나머지로 인덱스를 정한다.
2. **체이닝**: 같은 버킷의 항목을 연결 리스트/트리로 저장한다. 로드 팩터가 높아지면 조회가 O(n)에 가까워진다. Java 8+는 버킷이 길어지면 레드-블랙 트리로 바꾼다.
3. **개방 주소법**: 충돌 시 다른 빈 버킷을 찾는다. 선형 탐사는 클러스터링, 이차 탐사는 규칙적 점프, 이중 해싱은 다른 해시 함수를 쓴다.
4. **삭제**: 개방 주소법에서는 tombstone이 필요하다. 그냥 비우면 탐사 체인이 끊긴다.
5. **로드 팩터**: 항목 수/버킷 수. 보통 0.7을 넘으면 리사이즈한다. 리사이즈는 O(n)이지만 분할 상환 O(1)이다.
6. **좋은 해시 함수**: 균등 분포, 빠른 계산, adversarial 입력에 대한 저항. 문자열 해시는 FNV-1a, SipHash 등.
7. **순서**: 해시 테이블은 키 순서를 보장하지 않는다. 정렬이 필요하면 별도 구조를 쓴다.

### 4. 비교와 트레이드오프

| 충돌 해결 | 장점 | 단점 |
| :--- | :--- | :--- |
| 체이닝 | 삭제 단순, 로드 팩터 유연 | 포인터/메모리 오버헤드 |
| 선형 탐사 | 캐시 친화적 | 클러스터링 |
| 이중 해싱 | 분포 좋음 | 계산 비용 |
| 트리화 | 최악 완화 | 구현 복잡 |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: 해시 테이블은 키를 정렬된 순서로 저장한다.
  - **실제**: 일반 해시 테이블은 순서를 보장하지 않는다. 순서가 필요하면 트리 기반 맵이나 별도 정렬을 사용한다.
- **오개념**: 해시 충돌은 해시 함수가 틀렸을 때만 발생한다.
  - **실제**: 비둘기집 원리 때문에 키가 많아지면 충돌은 필연적이다. 좋은 해시 함수는 충돌 확률을 낮출 뿐 없애지 못한다.
- **오개념**: 해시 테이블 조회는 항상 O(1)이다.
  - **실제**: 평균 O(1)이고 최악은 O(n)이다. 로드 팩터와 공격자 입력에 따라 달라진다.

### 7. 엣지 케이스

- 해시 플러딩 공격은 충돌을 유도해 O(n)으로 만든다. 무작위 시드/SipHash로 방어한다.
- 키가 변하면 해시도 변하므로 불변 키를 사용해야 한다.
- `NaN`, `-0`, 객체 동등성 같은 언어별 함정을 주의한다.

### 8. 인출 체크포인트

- [ ] 해시 함수 → 버킷 → 충돌 해결 과정을 설명했는가
- [ ] 체이닝과 개방 주소법의 장단점을 비교했는가
- [ ] 로드 팩터와 최악 O(n)의 의미를 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `30-seconds-of-code/README.md` — https://github.com/30-seconds-of-code/blob/HEAD/README.md

---

## 힙과 우선순위 큐

- **ID**: `algo.heap-priority-queue` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Binary Heap, Priority Queue, Sift-up, Sift-down, Heapify, Top-K

### 1. 한 줄 핵심 정의

이진 힙은 완전 이진 트리를 배열로 표현해 부모가 자식보다 크거나 작은 순서를 유지하며, 삽입/삭제 O(log n), 최댓값/최솟값 조회 O(1)을 제공하는 우선순위 큐 구현이다.

### 2. 왜 필요한가

스케줄러, Dijkstra, Top-K, 이벤트 루프의 타이머, 중앙값 유지 등 “가장 우선순위 높은 것”을 반복해서 꺼내는 문제에 필수다.

### 3. 내부 동작 메커니즘

1. 배열 인덱스 i의 부모는 `(i-1)/2`, 자식은 `2i+1`, `2i+2`다.
2. **최소 힙**: 부모 ≤ 자식. **최대 힙**: 부모 ≥ 자식.
3. **삽입**: 배열 끝에 넣고 부모와 비교하며 위로 올린다(sift-up). O(log n).
4. **최솟값 삭제**: 루트를 제거하고 마지막 원소를 루트로 옮긴 뒤 자식과 비교하며 내린다(sift-down). O(log n).
5. **Heapify**: 배열을 힙으로 만드는 과정. 마지막 내부 노드부터 sift-down하면 O(n)이다. 하나씩 삽입하면 O(n log n).
6. **Top-K**: 크기 K의 최소 힙을 유지하며 K개보다 큰 값이 오면 루트를 교체한다. O(n log K).
7. **중앙값**: 최대 힙(작은 절반) + 최소 힙(큰 절반)으로 O(log n) 삽입, O(1) 조회.
8. 힙은 정렬된 구조가 아니다. 전체 정렬이 필요하면 힙 정렬(O(n log n)) 또는 다른 정렬을 사용한다.

### 4. 비교와 트레이드오프

| 연산 | 이진 힙 | 정렬 배열 | 해시 |
| :--- | :--- | :--- | :--- |
| 최솟값 조회 | O(1) | O(1) | O(n) |
| 삽입 | O(log n) | O(n) | O(1) |
| 삭제 | O(log n) | O(n) | O(1) |
| Top-K | O(n log K) | O(n log n) | - |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: 힙은 전체가 정렬되어 있다.
  - **실제**: 부모-자식 관계만 보장한다. 형제나 다른 서브트리 간 순서는 보장되지 않는다. 전체 정렬은 별도 과정이 필요하다.
- **오개념**: Heapify는 O(n log n)이다.
  - **실제**: 밑에서부터 sift-down하면 O(n)이다. 각 레벨의 노드 수와 높이를 곱하면 수렴한다.
- **오개념**: 우선순위 큐는 항상 힙으로 구현된다.
  - **실제**: 힙이 일반적이지만 정렬 배열, 이진 탐색 트리, Fibonacci heap 등도 사용된다. 요구 연산에 따라 선택한다.

### 7. 엣지 케이스

- 동적 우선순위 변경은 decrease-key가 필요하다. 인덱스 맵을 유지한다.
- 안정성이 필요한 우선순위 큐는 삽입 순서를 tie-breaker로 둔다.
- K가 매우 크면 정렬이 더 나을 수 있다.

### 8. 인출 체크포인트

- [ ] 힙의 배열 표현과 sift-up/down을 설명했는가
- [ ] Heapify가 O(n)인 이유를 설명했는가
- [ ] Top-K와 중앙값 유지에 힙을 활용하는 방법을 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `30-seconds-of-code/README.md` — https://github.com/30-seconds-of-code/blob/HEAD/README.md

---

## Calorie Counter — 설계 요구사항

- **ID**: `algo.calorie-counter-설계-요구사항-dr3x` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Calorie Counter, Calorie Counter

### 1. 한 줄 핵심 정의

Getting and staying healthy requires a combination of mental balance, exercise, and nutrition. The goal of the Calorie Counter app is to help the user address nutritional needs by counting calories for various foods.

### 2. 왜 필요한가

‘Calorie Counter — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Calorie-Counter-App.md` 원문 “Calorie Counter”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Calorie Counter

**Tier:** 3-Advanced

Getting and staying healthy requires a combination of mental balance, 
exercise, and nutrition. The goal of the Calorie Counter app is to help the
user address nutritional needs by counting calories for various foods.

This app provides the number of calories based on the result of a user search
for a type of food. The U.S. Department of Agriculture MyPyramid Food Raw Data
will be searched to determine the calorie values.

Calorie Counter also provides you, the developer, with experience in transforming
raw data into a format that will make it easier to search. In this case, the
MyPyramid Food Raw Data file, which is an MS Excel spreadsheet, must be 
downloaded and transformed into a JSON file that will be easier to load and
search at runtime (hint: take a look at the CSV file format).

## User Stories

-   [ ] Developer will create a JSON file containing the food items to be
searched. This will be loaded when the app is started.
-   [ ] User can see an panel containing a food description input text box, 
a 'Search' button, and a 'Clear' button.
-   [ ] User can enter search terms into the food description input text box.
-   [ ] User can click on the 'Search' button to search for the matching food.
-   [ ] User can see a warning message if no search terms were entered.
-   [ ] User can see a warning message if no matches were found.
-   [ ] User can see a list of the matching food items, portion sizes, and
calories in a scrollable results panel that is limited to 25 entries.
-   [ ] User can click on the 'Clear' button to clear the search terms and 
results list. 

## Bonus features

-   [ ] User can see the count of the number of matching food items adjacent to
the results list.
-   [ ] User can use a wildcard character in search terms.
-   [ ] User can see more than 25 entries from a search by clicking a Down
icon button to add more matching food items to the search results list.
-   [ ] Developer will implement load the MyPyramid data into a database or a
data structure other than an array for faster searching. 

## Useful links and resources

[MyPyramid Food Raw Data](https://catalog.data.gov/dataset/mypyramid-food-raw-data)

## Example projects

[Food Calculator](https://www.webmd.com/diet/healthtool-food-calorie-counter)

### 8. 인출 체크포인트

- [ ] ‘Calorie Counter — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Calorie Counter — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Calorie Counter — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Calorie-Counter-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Calorie-Counter-App.md

---

## HighStriker — 설계 요구사항

- **ID**: `algo.highstriker-설계-요구사항-0v99` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: HighStriker, HighStriker

### 1. 한 줄 핵심 정의

Carnivals and circuses have featured the HighStriker sideshow game since at least the 1930's. This game consists of a tower with a bell mounted at the top and a levered platform at the bottom. When the levered platform is struck with a mallet it causes a puck to travel up a track attached to the tower.

### 2. 왜 필요한가

‘HighStriker — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/HighStriker-Game.md` 원문 “HighStriker”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# HighStriker

**Tier:** 2-Intermediate

Carnivals and circuses have featured the HighStriker sideshow game since at
least the 1930's. This game consists of a tower with a bell mounted at the top
and a levered platform at the bottom. When the levered platform is struck with
a mallet it causes a puck to travel up a track attached to the tower. 

When the platform is struck the puck travels vertically up the track. If hit
hard enough the puck will ring the bell, signifying a winner.

The objective of the Highstriker app is to simulate this carnival
game. Instead of physical force to move the puck up the track use an algorithm 
of your own design and a random number generator to determine the puck's
speed and the distance it travels.

## User Stories

-   [ ] User can see an image of the High Striker tower with the bell at the
top, the levered platform at the bottom and the track connecting the two.
-   [ ] User can click the 'Strike!' button under the levered platform to play
the game.
-   [ ] User can see the puck travel up the rail.
-   [ ] User can hear the bell ring if the puck travels far enough to strike it.
-   [ ] User can see a score updated for each click of the 'Strike!' button -
the number of times the bell was struck and the number of attempts.
-   [ ] User can click a 'Clear' button to clear the score.
-   [ ] User can see a congratulations message when a total of 10 points are
reached.

## Bonus features

-   [ ] User can see the bell vibrate when it is struck.
-   [ ] User can be awarded points on a scale based on the distance the puck
travels up the track. For example, 1 point for 1/8 to 1/4 distance, 2 points
for 1/4 to 1/2 distance, 3 points for 1/2 to 3/4 distance, 4 points for 3/4 to
the bottom of the bell, and 5 points if the bell is struck.
-   [ ] User can hear a sound as the puck travels up the rail.
-   [ ] User can hear unique sounds when different points are awarded.

## Useful links and resources

- [HighStriker Game (Wikipedia)](https://en.wikipedia.org/wiki/High_striker)
- [HighStriker Video (YouTube)](https://www.youtube.com/watch?v=1W5jGH4xh1E)
- [Implementing Velocity, Acceleration, and Friction on a Canvas](https://codepen.io/Tobsta/post/implementing-velocity-acceleration-and-friction-on-a-canvas)

## Example projects

N/a

### 8. 인출 체크포인트

- [ ] ‘HighStriker — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘HighStriker — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘HighStriker — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/HighStriker-Game.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/HighStriker-Game.md

---

## Regular Expression Helper — 설계 요구사항

- **ID**: `algo.regular-expression-helper-설계-요구사항-t64w` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Regular Expression Helper, Regular Expression Helper

### 1. 한 줄 핵심 정의

Regular Expressions should be a valuable part of any developers toolbox. They provide a concise way to describe a pattern that can be used to test, search, match, replace, or split the contents of a string. Regular Expressions provide functionality you might otherwise have to implement using loops and more lines of code.

### 2. 왜 필요한가

‘Regular Expression Helper — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/RegExp-Helper-App.md` 원문 “Regular Expression Helper”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Regular Expression Helper

**Tier:** 2-Intermediate

Regular Expressions should be a valuable part of any developers toolbox. They
provide a concise way to describe a pattern that can be used to test, search, 
match, replace, or split the contents of a 
string. Regular Expressions provide functionality you might otherwise have to
implement using loops and more lines of code.

The Regular Expression Helper helps you learn more about Regular Expressions
by building a useful tool you'll also be able to use to test expressions
you use in your apps.

## User Stories

-   [ ] User can enter a regular expression.
-   [ ] User can enter a string the regular expression can be run against.
-   [ ] User can click a 'Run' button to test
-   [ ] User can see a warning message if no regular expression was entered.
-   [ ] User can see a warning message if no string was entered.
-   [ ] User can see the matching text highlighted indicating if `test()` was able to locate the pattern in the string.
-   [ ] User can see a message if none of the text was matched.

## Bonus features

-   [ ] User can select the flags (like 'g') to be used in the regular expression from a dropdown - global, case insensitive, multiline, sticky.
-   [ ] User can select the RegExp function to be applied from a dropdown - test, search, or match
-   [ ] User can see a message indicating the result of the selected RegExp function.
-   [ ] Developer can run automated tests using a testing framework such as
[Jest](https://jestjs.io/)

## Useful links and resources

- [Javascript RegExp](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/RegExp)
- [Regular Expressions](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions)

## Example projects

- [RegExr](https://regexr.com/)
- [Regular Expressions 101](https://regex101.com/)

### 8. 인출 체크포인트

- [ ] ‘Regular Expression Helper — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Regular Expression Helper — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Regular Expression Helper — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/RegExp-Helper-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/RegExp-Helper-App.md

---

## Shell Game — 설계 요구사항

- **ID**: `algo.shell-game-설계-요구사항-zn0y` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Shell Game, Shell Game

### 1. 한 줄 핵심 정의

A Shell game is a classic gambling game that dates back to ancient Greece. Playing it requires three shells, a pea, hand dexterity by the operator, and keen observation skills on the part of the player. It's also a classic con game since its easy for the operator to swindle the player. Thank goodness the latter isn't our intent with this app.

### 2. 왜 필요한가

‘Shell Game — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Shell-Game.md` 원문 “Shell Game”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Shell Game

**Tier:** 3-Advanced

A Shell game is a classic gambling game that dates back to ancient Greece.
Playing it requires three shells, a pea, hand dexterity by the operator, and 
keen observation skills on the part of the player. It's also a classic con
game since its easy for the operator to swindle the player. Thank goodness
the latter isn't our intent with this app.

This Shell game is intended to provide a graphical interface to the classical
shell game and to provide the player with an honest game to play. Our game
draws three shells on the canvas along with the pea, moves the pea under one,
of the shells, and shuffles the shells for a specific interval of time. The
user must then click on the shell she thinks the pea is hidden under. The user
is allowed to continue guessing until the pea is located.

## User Stories

-   [ ] User can see the canvas with three shells and the pea.
-   [ ] User can click the shell the pea is to be hidden under.
-   [ ] User can see the pea move under the shell that's been clicked.
-   [ ] User can click on a 'Shuffle' button to start an animated shuffling of
the shells for 5 seconds.
-   [ ] User can click on the shell she believes the pea is hidden under when
the animation stops.
-   [ ] User can see the shell that has been clicked rise to reveal if the pea
is hidden under it. 
-   [ ] User can continue clicking shells until the pea is found.
-   [ ] User can see a congratulations message when the pea is located
-   [ ] User can start a new game by clicking a shell the pea is to be hidden
under (step #2 above). The steps above are then repeated.

## Bonus features

-   [ ] User can see a score panel containing the number of wins and the
number of games played.
-   [ ] User can see the number of games played increase when the pea is hidden
under a shell
-   [ ] User can see the number of wins incremented when the pea is found on 
the first guess.
-   [ ] User can see the shell hiding the pea to animate (color, size, or 
some other effect) when it is clicked (a correct guess).

## Useful links and resources

- [Shell Game (Wikipedia)](https://en.wikipedia.org/wiki/Shell_game)
- [Javascript HTML DOM Animation](https://www.w3schools.com/js/js_htmldom_animate.asp)
- [p5js Animation Library](https://p5js.org/)

## Example projects

[Shell Game](https://codepen.io/RedCactus/pen/dwEjXy)

### 8. 인출 체크포인트

- [ ] ‘Shell Game — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Shell Game — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Shell Game — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Shell-Game.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Shell-Game.md

---

## Vigenere Cipher — 설계 요구사항

- **ID**: `algo.vigenere-cipher-설계-요구사항-27oh` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Vigenere Cipher, Vigenere Cipher

### 1. 한 줄 핵심 정의

The rate and impact of security breaches in recent years makes it imperative that developers understand the methods bad actors use to compromise apps. Understanding how an app can be compromised is the first step in coming up with effective protection measures.

### 2. 왜 필요한가

‘Vigenere Cipher — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Vigenere-Cipher.md` 원문 “Vigenere Cipher”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Vigenere Cipher

**Tier:** 1-Beginner

The rate and impact of security breaches in recent years makes it imperative
that developers understand the methods bad actors use to compromise apps. 
Understanding how an app can be compromised is the first step in coming up 
with effective protection measures.

One of the easiest ways bad actors can compromise an app is to access
data that's left unencrypted by the developer. There are a number of strong
encryption algorithms available to ensure that data is not readable even if
access is compromised. These include AES, Blowfish, and TripleDES to name a
few. 

However, these algorithms can be quite complex to implement so the objective
of this app is to implement a classical encryption algorithm, the Vigenere
Cipher to learn the basics of how ciphers work.

### Requirements & Constraints

- Developers should use only native language features to implement the Vigenere
Cipher. Libraries are not allowed.
- Developers should design and implement their own solution using only the
description of the steps in the Vigenere Cipher algorithm.
- After successfully implementing this algorithm Developer should ask
themselves these questions:
    - Would you feel confident encrypting your financial information using the
    Vigenere Cipher? Why?
    - How would you detect that a message had been encrypted using the
    Vigenere Cipher?
    - How would you go about trying to crack this encryption?

## User Stories

-   [ ] User can see the app window with these components:
    - Plain text message input field
    - Encryption key input field
    - Action buttons - 'Encrypt' and 'Decrypt'
    - Resulting encrypted or decrypted message
-   [ ] User can enter the text to be encrypted in the plain text message input
field
-   [ ] User can enter the Encryption key the Vigenere algorithm will use to
encrypt the plain text message.
-   [ ] User can click see see the 'Decrypt' button disabled until the plain
text has been encrypted.
-   [ ] User can click the 'Encrypt' button to encrypt the plain text message
-   [ ] User can see the encrypted message displayed in the result field.
-   [ ] User can see the 'Decrypt' button enabled after the encrypted message
has been displayed.
-   [ ] User can click the 'Decrypt' button to decrypt the encrypted message
and to display its contents in the result field.

## Bonus features

-   [ ] User can see a 'Compare' button after decryption that compares the 
original plain text message with the decrypted message
-   [ ] User can see an error message if the 'Compare' detects differences
in the contents of these two fields.

## Useful links and resources

- [Bad Actors](http://solutionsreservoir.com/resources/introduction-to-cybersecurity/part-1-cybersecurity-overview)
- [Vigenere Cypher](https://www.geeksforgeeks.org/vigenere-cipher/)

## Example projects

[Vigenere Encryption](https://codepen.io/max1128/pen/VdyJmd)

### 8. 인출 체크포인트

- [ ] ‘Vigenere Cipher — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Vigenere Cipher — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Vigenere Cipher — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Vigenere-Cipher.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Vigenere-Cipher.md

---

## Word Frequency — 설계 요구사항

- **ID**: `algo.word-frequency-설계-요구사항-11vr` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Word Frequency, Word Frequency

### 1. 한 줄 핵심 정의

Calculating the frequency of words in a block of text is a technique which has various uses in algorithms such as searching, sorting, and semantic analysis. The objective of the Word Frequency app is count the frequency of words in a block of text and create a tabular display of each unique word in the text along with its frequency, in descending order by frequency.

### 2. 왜 필요한가

‘Word Frequency — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Word-Frequency-App.md` 원문 “Word Frequency”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Word Frequency

**Tier:** 1-Beginner

Calculating the frequency of words in a block of text is a technique which has
various uses in algorithms such as searching, sorting, and semantic analysis.
The objective of the Word Frequency app is count the frequency of words in a
block of text and create a tabular display of each unique word in the text
along with its frequency, in descending order by frequency.

## User Stories

-   [ ] User can see a text input box, a 'Translate' button, and a word
        frequency table.
-   [ ] User can enter text (or cut and paste) into the input box. This input
        box must allow the entry of large blocks of text (maximum of 2048 characters).
-   [ ] User can click the 'Translate' button to analyze the word frequency in
        the text that has been input.
-   [ ] User can see an error message if the text input box is empty.
-   [ ] User can see the word frequency table populated when the 'Translate'
        button is clicked. Each row in the table contains a word and the number of times
        it occurs in the input text.
-   [ ] User can see the word frequency table ordered in descending sequence
        by word frequency.

## Bonus features

-   [ ] User can see a graphical representation of the word frequency in a
        bubble chart, column chart, or any other form of graphical representation the
        developer chooses.
-   [ ] User may choose to enter the URL of a web page whose content is to be
        analyzed instead of manually entering text. (Hint: See the
        [Podcast Directory](../2-Intermediate/Podcast-Directory-App.md) application for ideas).

## Useful links and resources

-   [Bag of Words Model (Wikipedia)](https://en.wikipedia.org/wiki/Bag-of-words_model)
-   [Semantic Analysis (Wikipedia)](https://en.wikipedia.org/wiki/Sentiment_analysis)

## Example projects

- [Word Frequency Counter](https://codepen.io/maxotar/pen/aLrwJM)
- [Bubble Chart](https://codepen.io/Quendoline/pen/pjELpM)
- [Svelte Word Frequency by Gabriele Corti](https://codepen.io/borntofrappe/pen/QWWWqQM)

### 8. 인출 체크포인트

- [ ] ‘Word Frequency — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Word Frequency — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Word Frequency — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Word-Frequency-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Word-Frequency-App.md

---

## 동적 계획법(DP)

- **ID**: `algo.dynamic-programming` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Dynamic Programming, Optimal Substructure, Overlapping Subproblems, Memoization, Tabulation

### 1. 한 줄 핵심 정의

동적 계획법은 최적 부분 구조와 중복 부분 문제를 가진 문제를 상태 정의와 점화식으로 쪼개, 이전 결과를 저장해 지수 시간을 다항 시간으로 줄이는 기법이다.

### 2. 왜 필요한가

피보나치·배낭·편집 거리·최단 경로 등 많은 문제가 단순 재귀로는 지수 시간이 된다. 상태와 전이를 정확히 정의하는 능력은 알고리즘 문제 해결의 핵심이다.

### 3. 내부 동작 메커니즘

1. **최적 부분 구조**: 전체 최적해가 부분 최적해로 구성된다.
2. **중복 부분 문제**: 같은 하위 문제가 여러 번 등장한다. 메모이제이션이 없으면 지수 시간.
3. **상태 정의**: `dp[i]` 또는 `dp[i][j]`가 무엇을 의미하는지 명확히 한다. 가장 어려운 단계다.
4. **점화식**: 이전 상태에서 현재 상태로 가는 규칙. 경계 조건(초기값)을 정한다.
5. **Top-down**: 재귀 + memo. 이해하기 쉽고 필요한 상태만 계산한다. 스택 깊이 주의.
6. **Bottom-up**: 반복문으로 테이블을 채운다. 공간을 rolling array로 줄일 수 있다.
7. **복잡도**: 상태 수 × 전이 비용. 공간도 함께 고려한다.
8. **DP vs 그리디**: 그리디는 현재 최선이 전체 최선임을 증명해야 하고, DP는 모든 하위 문제를 고려한다.

### 4. 비교와 트레이드오프

| 접근 | 장점 | 단점 |
| :--- | :--- | :--- |
| Top-down | 직관적, 필요한 상태만 | 재귀 스택/오버헤드 |
| Bottom-up | 반복문, 공간 최적화 | 모든 상태 계산 |
| 그리디 | 빠름 | 최적성 증명 필요 |

### 5. 코드 예시

```ts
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
```

### 6. 흔한 오개념

- **오개념**: DP는 항상 재귀 메모이제이션으로 구현해야 한다.
  - **실제**: Bottom-up 반복문이 더 빠르고 공간 최적화가 쉽다. 문제와 선호에 따라 선택한다.
- **오개념**: DP와 분할 정복은 같다.
  - **실제**: 분할 정복은 하위 문제가 겹치지 않는 경우가 많고(병합정렬), DP는 중복 하위 문제를 저장해 재사용한다.
- **오개념**: 점화식만 맞으면 상태 정의는 중요하지 않다.
  - **실제**: 상태가 무엇을 의미하는지 불명확하면 전이와 경계 조건이 틀어진다. 상태 정의가 DP의 핵심이다.

### 7. 엣지 케이스

- 배낭 문제에서 1차원 배열을 쓸 때 무게를 역순으로 순회해야 0/1 조건이 유지된다.
- 큰 수는 오버플로/정밀도 문제가 생길 수 있다.
- 상태가 비트마스크면 2ⁿ×n DP가 된다.

### 8. 인출 체크포인트

- [ ] 최적 부분 구조와 중복 부분 문제를 설명했는가
- [ ] 상태 정의와 점화식을 세우는 과정을 설명했는가
- [ ] top-down/bottom-up과 공간 최적화를 비교했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `30-seconds-of-code/README.md` — https://github.com/30-seconds-of-code/blob/HEAD/README.md

---
