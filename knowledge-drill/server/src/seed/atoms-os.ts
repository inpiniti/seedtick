import type { CuratedAtom } from './types.ts';

export const OS_ATOMS: CuratedAtom[] = [
  {
    id: 'os.process-vs-thread',
    title: '프로세스와 스레드의 차이',
    englishTerm: 'Process, Thread, Address Space, PCB, TCB, Shared Memory',
    domain: '01-cs-os-architecture',
    subdomain: 'process-thread',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      '프로세스는 독립된 가상 주소 공간과 자원을 가진 실행 단위이고, 스레드는 같은 프로세스 안에서 주소 공간·파일 디스크립터를 공유하며 실행 흐름만 분리한 단위다.',
    whyNeeded:
      '프로세스 경계는 장애 격리와 보안을 제공하지만 생성·전환 비용이 크다. 스레드는 메모리를 공유해 빠르게 협력할 수 있지만 데이터 경쟁과 한 스레드의 크래시가 전체 프로세스를 죽이는 위험이 있다. 두 단위의 비용과 공유 범위를 알아야 동시성 설계를 제대로 선택할 수 있다.',
    mechanismMd: `1. **프로세스**: 커널이 PCB(Process Control Block)에 PID, 페이지 테이블, 열린 파일, 시그널 상태, 레지스터 문맥을 저장한다. 각 프로세스는 별도의 가상 주소 공간을 가지므로 한 프로세스가 다른 프로세스 메모리를 직접 읽을 수 없다.
2. **스레드**: 프로세스 내부의 실행 흐름이다. 스레드마다 스택, 레지스터, 프로그램 카운터, TLS는 따로 두고, 코드 세그먼트·힙·전역 데이터·파일 디스크립터는 공유한다.
3. **생성 비용**: \`fork()\`는 페이지 테이블과 자원을 복제하므로 비싸고, \`pthread_create()\`는 공유 주소 공간 안에 스택과 TCB만 만들면 된다.
4. **전환 비용**: 프로세스 전환은 페이지 테이블 교체(TLB flush)를 동반하지만, 같은 프로세스의 스레드 전환은 주소 공간이 같아 더 가볍다.
5. **격리**: 프로세스는 커널이 주소 공간을 분리해 주므로 서로 침범할 수 없다. 스레드는 같은 힙을 공유하므로 락·원자 연산으로 동기화해야 한다.
6. **통신**: 프로세스 간에는 파이프, 소켓, 공유 메모리, 시그널 같은 IPC가 필요하다. 스레드 간에는 공유 변수와 동기화 기본요소를 쓴다.`,
    comparisonMd: `| 구분 | 프로세스 | 스레드 |
| :--- | :--- | :--- |
| 주소 공간 | 독립 | 공유 |
| 생성 비용 | 큼 (fork/exec) | 작음 (pthread_create) |
| 전환 비용 | 큼 (페이지 테이블 교체) | 작음 |
| 장애 격리 | 강함 | 약함 (한 스레드 크래시 = 프로세스 종료) |
| 통신 | IPC 필요 | 공유 메모리 직접 접근 |
| 동기화 | 상대적으로 단순 | 락·조건변수 필수 |`,
    codeExampleMd: `\`\`\`c
#include <pthread.h>
#include <stdio.h>

static int shared = 0;

void* worker(void* arg) {
  shared += 1; // 경쟁 조건: 실제로는 락/원자 연산 필요
  printf("thread %ld: %d\\n", (long)arg, shared);
  return NULL;
}

int main(void) {
  pthread_t t1, t2;
  pthread_create(&t1, NULL, worker, (void*)1);
  pthread_create(&t2, NULL, worker, (void*)2);
  pthread_join(t1, NULL);
  pthread_join(t2, NULL);
  return 0;
}
\`\`\`

프로세스로 분리하면 \`fork()\` 후 각자 복사본을 갖고, 공유하려면 \`shm_open\` 같은 공유 메모리와 동기화가 필요하다.`,
    misconceptions: [
      {
        wrong: '스레드는 프로세스보다 항상 빠르다.',
        actual:
          '생성·전환·통신 비용은 작지만, 락 경합과 캐시 일관성 비용이 커질 수 있다. CPU-bound 작업을 코어별로 완전히 격리하려면 프로세스가 유리할 때도 있다.',
        whyConfusing: '“가볍다 = 항상 빠르다”로 단순화하기 쉽다.',
      },
      {
        wrong: '한 스레드가 예외로 죽어도 다른 스레드는 계속 실행된다.',
        actual:
          '같은 프로세스의 스레드는 주소 공간과 자원을 공유하므로, 처리되지 않은 치명적 오류는 보통 프로세스 전체를 종료시킨다.',
        whyConfusing: '스레드가 독립 실행 단위처럼 보이기 때문이다.',
      },
      {
        wrong: '스레드는 힙과 전역 변수를 공유하지 않는다.',
        actual:
          '코드, 데이터, 힙, 파일 디스크립터를 공유한다. 스레드별로 분리되는 것은 스택, 레지스터, PC, TLS다.',
        whyConfusing: '스택이 분리된다는 사실을 모든 메모리 분리로 확장하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`fork()\` 직후 자식은 부모의 메모리를 COW(Copy-On-Write)로 공유하다가 쓰기 시 복사한다.
- 스레드 취소는 비동기 취소 지점과 정리 핸들러 때문에 예측이 어렵다.
- 컨테이너는 호스트 커널을 공유하므로 프로세스 격리는 네임스페이스·cgroup 조합으로 구현된다.`,
    rubric: [
      '프로세스와 스레드가 공유하는 자원과 분리하는 자원을 구분했는가',
      '생성·전환 비용 차이의 원인을 주소 공간과 페이지 테이블로 설명했는가',
      '장애 격리와 동기화 필요성의 트레이드오프를 설명했는가',
    ],
    tags: ['os', 'process', 'thread', 'pcb', 'concurrency', 'ipc'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'trimstray/the-book-of-secret-knowledge', path: 'README.md' },
    ],
    related: ['os.context-switch', 'os.deadlock-conditions', 'os.scheduling-cfs'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: '프로세스와 스레드의 차이로 가장 정확한 것은?',
        choices: [
          {
            key: '1',
            text: '스레드는 각자 독립된 가상 주소 공간을 가진다',
            distractorReason: '독립 주소 공간은 프로세스의 특징이에요.',
          },
          {
            key: '2',
            text: '같은 프로세스의 스레드는 힙과 파일 디스크립터를 공유하지만 스택은 분리된다',
            distractorReason: null,
          },
          {
            key: '3',
            text: '프로세스는 스레드보다 생성 비용이 항상 작다',
            distractorReason: '프로세스 생성이 더 무거워요.',
          },
          {
            key: '4',
            text: '스레드 간 통신에는 반드시 소켓이 필요하다',
            distractorReason: '공유 메모리를 직접 사용할 수 있어요.',
          },
          {
            key: '5',
            text: '한 스레드가 크래시해도 프로세스는 반드시 살아남는다',
            distractorReason: '치명적 오류는 프로세스 전체를 종료시킬 수 있어요.',
          },
        ],
        correctAnswer: '2',
        hint: '무엇을 공유하고 무엇을 분리하는지 떠올려 보세요.',
        explanationMd:
          '정답은 2번입니다. 스레드는 코드·데이터·힙·파일 디스크립터를 공유하고, 스택·레지스터·PC·TLS는 각자 가집니다.',
      },
      {
        stage: 3,
        type: 'open_ended',
        stem: '웹 서버에서 요청마다 프로세스를 만드는 방식과 스레드를 만드는 방식을 비교해, 각각 어떤 상황에서 유리한지 설명해 보세요.',
        correctAnswer:
          '프로세스는 격리와 안정성이 좋지만 생성·전환·IPC 비용이 크고, 스레드는 공유 메모리로 빠르지만 동기화와 장애 전파 위험이 있다.',
        rubric: [
          '프로세스의 격리 장점과 생성/전환 비용을 설명했는가',
          '스레드의 공유 메모리 장점과 동기화/장애 전파 위험을 설명했는가',
          '워크로드(CPU-bound/IO-bound, 격리 필요성)에 따라 선택을 제안했는가',
        ],
        explanationMd:
          '프로세스는 장애·보안 격리가 중요한 작업에, 스레드는 같은 요청 처리 상태를 공유하며 IO 대기를 겹치는 서버에 유리합니다. 실제로는 프로세스 풀 + 이벤트 루프 + 스레드 풀을 조합합니다.',
      },
    ],
  },
  {
    id: 'os.virtual-memory-paging',
    title: '가상 메모리와 페이징',
    englishTerm: 'Virtual Memory, Paging, Page Table, TLB, Demand Paging',
    domain: '01-cs-os-architecture',
    subdomain: 'virtual-memory',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      '가상 메모리는 각 프로세스에 연속된 가상 주소 공간을 주고, MMU와 페이지 테이블로 가상 페이지를 물리 프레임에 매핑해 격리·보호·스왑을 가능하게 하는 추상화다.',
    whyNeeded:
      '물리 메모리는 한정되어 있고 여러 프로세스가 동시에 실행된다. 가상 주소를 쓰면 프로세스마다 같은 주소를 써도 충돌하지 않고, 실제로 필요한 페이지만 메모리에 올리는 지연 로딩과 디스크 스왑이 가능해진다.',
    mechanismMd: `1. CPU가 가상 주소를 내면 MMU가 페이지 번호와 오프셋으로 나눈다.
2. 페이지 테이블에서 페이지 번호에 해당하는 PTE를 찾아 물리 프레임 번호를 얻는다. PTE에는 present, writable, user, accessed, dirty 비트가 있다.
3. TLB는 최근 변환을 캐시해 페이지 테이블 접근을 줄인다. TLB miss 시 페이지 테이블 워크가 발생한다.
4. present 비트가 0이면 페이지 폴트가 발생한다. 커널은 디스크에서 페이지를 읽거나, 익명 페이지를 0으로 채우거나, COW 복사를 수행한 뒤 PTE를 갱신하고 명령을 재시작한다.
5. 페이지 교체가 필요하면 LRU 근사(Clock), Working Set 등의 정책으로 희생 페이지를 고른다. dirty 페이지는 먼저 디스크에 기록해야 한다.
6. 프로세스 전환 시 페이지 테이블 베이스 레지스터(CR3)가 바뀌고, 필요하면 TLB를 플러시한다. PCID/ASID로 플러시 비용을 줄이기도 한다.`,
    comparisonMd: `| 구분 | 페이징 | 세그멘테이션 |
| :--- | :--- | :--- |
| 단위 | 고정 크기 페이지 | 가변 크기 논리 세그먼트 |
| 단편화 | 내부 단편화 | 외부 단편화 |
| 주소 변환 | 페이지 테이블 | 세그먼트 테이블 |
| 보호 | 페이지 단위 | 논리 영역 단위 |`,
    codeExampleMd: `\`\`\`c
#include <stdio.h>
#include <stdlib.h>

int main(void) {
  // malloc은 가상 주소를 반환하고, 실제 물리 페이지는 접근 시점에 매핑될 수 있다.
  size_t n = 1 << 20; // 1MiB
  char* p = malloc(n);
  if (!p) return 1;
  p[0] = 'A';          // 첫 페이지에 접근 -> 페이지 폴트로 물리 프레임 할당
  printf("%p %c\\n", (void*)p, p[0]);
  free(p);
  return 0;
}
\`\`\`

\`/proc/<pid>/maps\`와 \`/proc/<pid>/smaps\`에서 프로세스의 가상 메모리 매핑과 실제 상주 페이지를 확인할 수 있다.`,
    misconceptions: [
      {
        wrong: 'malloc하면 즉시 물리 메모리가 할당된다.',
        actual:
          '가상 주소 범위만 예약하고, 실제 물리 페이지는 첫 접근 시 페이지 폴트로 할당되는 경우가 많다. 이것이 demand paging과 overcommit의 기반이다.',
        whyConfusing: 'malloc의 반환값이 실제 메모리처럼 보이기 때문이다.',
      },
      {
        wrong: '가상 주소는 물리 주소와 1:1로 대응된다.',
        actual:
          '페이지 단위로 매핑되며, 여러 가상 페이지가 같은 물리 프레임을 공유할 수도 있고(COW, 공유 라이브러리), 아예 매핑되지 않을 수도 있다.',
        whyConfusing: '주소값이 연속되어 보이기 때문이다.',
      },
      {
        wrong: 'TLB miss가 곧 페이지 폴트다.',
        actual:
          'TLB miss는 페이지 테이블을 다시 읽으면 해결된다. 페이지 폴트는 PTE의 present 비트가 0이거나 보호 위반일 때 발생하는 더 무거운 사건이다.',
        whyConfusing: '둘 다 “주소 변환 실패”처럼 들리기 때문이다.',
      },
    ],
    edgeCasesMd: `- 스래싱은 Working Set이 물리 메모리를 초과해 페이지 폴트가 폭증하는 상태다. 프로세스 수를 줄이거나 메모리를 늘려야 한다.
- \`mmap\`은 파일을 가상 주소에 매핑해 read/write 복사를 줄인다.
- huge page는 TLB reach를 늘려 대규모 메모리 워크로드의 변환 비용을 줄인다.`,
    rubric: [
      '가상 주소 → 페이지 테이블 → 물리 프레임 변환 과정을 설명했는가',
      '페이지 폴트와 TLB miss를 구분했는가',
      '가상 메모리가 격리·지연 로딩·스왑을 가능하게 하는 이유를 설명했는가',
    ],
    tags: ['os', 'virtual-memory', 'paging', 'tlb', 'page-fault', 'mmu'],
    sources: [{ repo: 'huihut/interview', path: 'README.md' }],
    prerequisites: ['os.process-vs-thread'],
    related: ['os.page-fault-thrashing', 'os.cpu-cache-locality'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'TLB miss와 페이지 폴트의 차이로 올바른 것은?',
        choices: [
          {
            key: '1',
            text: 'TLB miss는 항상 페이지 폴트를 의미한다',
            distractorReason: '페이지 테이블 워크로 해결되는 경우가 대부분이에요.',
          },
          {
            key: '2',
            text: '페이지 폴트는 PTE의 present 비트가 0이거나 보호 위반일 때 발생한다',
            distractorReason: null,
          },
          {
            key: '3',
            text: '페이지 폴트는 CPU가 처리하고 TLB miss는 커널이 처리한다',
            distractorReason: '둘 다 커널/하드웨어 협력이 필요해요.',
          },
          {
            key: '4',
            text: 'TLB는 물리 메모리 전체를 저장한다',
            distractorReason: '최근 주소 변환만 캐시해요.',
          },
          {
            key: '5',
            text: '가상 메모리는 물리 메모리를 더 많이 만들어 준다',
            distractorReason: '물리 메모리를 추상화할 뿐이에요.',
          },
        ],
        correctAnswer: '2',
        hint: 'PTE의 present 비트를 떠올려 보세요.',
        explanationMd:
          '정답은 2번입니다. TLB miss는 페이지 테이블을 다시 읽어 해결하고, 페이지 폴트는 매핑이 없거나 보호 위반일 때 발생합니다.',
      },
    ],
  },
  {
    id: 'os.context-switch',
    title: '컨텍스트 스위치 비용',
    englishTerm: 'Context Switch, Scheduler, PCB, TLB, Cache Pollution',
    domain: '01-cs-os-architecture',
    subdomain: 'process-thread',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '컨텍스트 스위치는 커널이 현재 실행 문맥을 저장하고 다음 실행 문맥을 복원하는 과정이며, 직접 비용(레지스터·페이지 테이블 교체)과 간접 비용(캐시·TLB 오염)을 함께 발생시킨다.',
    whyNeeded:
      '스레드나 프로세스를 많이 만들면 처리량이 늘 것 같지만, 스위치가 잦아지면 캐시와 TLB가 계속 비워져 실제 작업 시간이 줄어든다. 서버 튜닝과 동시성 모델 선택의 기본 지식이다.',
    mechanismMd: `1. 타이머 인터럽트, 시스템 콜, 블로킹 I/O, 더 높은 우선순위 태스크 도착 등이 스케줄링을 유발한다.
2. 커널은 현재 태스크의 범용 레지스터, PC, SP, FPU 상태, 시그널 마스크 등을 커널 스택/PCB에 저장한다.
3. 스케줄러가 다음 태스크를 고르고 \`switch_to\`로 스택과 주소 공간을 전환한다.
4. 같은 프로세스의 스레드 전환은 주소 공간을 유지하므로 상대적으로 싸다. 다른 프로세스로 바뀌면 페이지 테이블 베이스가 바뀌고 TLB가 무효화될 수 있다.
5. 직접 비용은 수백 ns~수 µs 수준이지만, 간접 비용은 L1/L2 캐시와 TLB, 분기 예측기가 식으면서 수십 µs까지 커질 수 있다.
6. CPU 바운드 작업을 코어 수보다 훨씬 많이 만들면 스위치 오버헤드가 이득을 잠식한다.`,
    comparisonMd: `| 구분 | 스레드 스위치 | 프로세스 스위치 |
| :--- | :--- | :--- |
| 주소 공간 | 유지 | 교체 |
| TLB | 대체로 유지 | 플러시/ASID 전환 |
| 캐시 | 일부 오염 | 더 큰 오염 |
| 비용 | 낮음 | 높음 |`,
    codeExampleMd: `\`\`\`bash
# 초당 컨텍스트 스위치 수 확인
vmstat 1
# cs 열이 초당 컨텍스트 스위치 수
pidstat -w 1
\`\`\`

스위치가 비정상적으로 많다면 락 경합, 과도한 스레드 수, 잦은 I/O를 의심한다.`,
    misconceptions: [
      {
        wrong: '스레드를 많이 만들수록 처리량이 선형으로 늘어난다.',
        actual:
          '코어 수를 넘어서면 스위치와 캐시 오염이 늘어 처리량이 정체하거나 감소한다. Little의 법칙과 실제 병목을 함께 봐야 한다.',
        whyConfusing: '동시성과 병렬성을 같은 것으로 생각하기 쉽다.',
      },
      {
        wrong: '컨텍스트 스위치는 사용자 공간에서 일어난다.',
        actual:
          '스케줄링과 문맥 저장/복원은 커널이 수행한다. 시스템 콜이나 인터럽트로 커널 모드에 진입한 뒤 발생한다.',
        whyConfusing: '스레드 라이브러리 API가 사용자 코드에서 호출되기 때문이다.',
      },
      {
        wrong: '컨텍스트 스위치 비용은 레지스터 저장 시간뿐이다.',
        actual:
          '캐시·TLB·분기 예측기 오염 같은 간접 비용이 더 클 수 있다. 마이크로벤치마크만 보면 과소평가하기 쉽다.',
        whyConfusing: '문맥 저장 자체는 매우 빠르기 때문이다.',
      },
    ],
    edgeCasesMd: `- CPU affinity를 고정하면 캐시 재사용에는 유리하지만 부하 분산이 나빠질 수 있다.
- \`voluntary_ctxt_switches\`와 \`nonvoluntary_ctxt_switches\`를 구분하면 블로킹과 선점을 진단할 수 있다.
- 이벤트 루프 기반 서버는 스레드 수를 줄여 스위치 비용을 낮추는 대신, 긴 CPU 작업에 취약하다.`,
    rubric: [
      '직접 비용과 간접 비용을 구분했는가',
      '스레드 전환과 프로세스 전환의 차이를 주소 공간/TLB로 설명했는가',
      '스레드 수와 처리량의 관계를 캐시 오염까지 포함해 설명했는가',
    ],
    tags: ['os', 'context-switch', 'scheduler', 'tlb', 'performance'],
    sources: [{ repo: 'huihut/interview', path: 'README.md' }],
    prerequisites: ['os.process-vs-thread', 'os.virtual-memory-paging'],
    related: ['os.scheduling-cfs', 'os.cpu-cache-locality'],
  },
  {
    id: 'os.deadlock-conditions',
    title: '교착 상태의 4가지 필요 조건과 해결 전략',
    englishTerm:
      'Deadlock, Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait, Banker’s Algorithm',
    domain: '01-cs-os-architecture',
    subdomain: 'concurrency-sync',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      '교착 상태는 상호 배제·점유 대기·비선점·순환 대기가 동시에 성립할 때 여러 실행 단위가 서로의 자원을 기다리며 영원히 멈추는 상태다.',
    whyNeeded:
      '데이터베이스 트랜잭션, 락 기반 동시성 코드, 분산 락에서 교착은 실제 장애로 이어진다. 네 조건 중 하나를 깨는 예방·회피·탐지 전략을 알아야 데드락을 설계 단계에서 줄일 수 있다.',
    mechanismMd: `1. **상호 배제**: 자원을 한 번에 하나만 사용할 수 있다.
2. **점유 대기**: 자원을 가진 채 다른 자원을 기다린다.
3. **비선점**: 다른 실행 단위가 자원을 강제로 빼앗을 수 없다.
4. **순환 대기**: T1 → T2 → T3 → T1처럼 대기 관계가 고리를 만든다.
5. 네 조건이 모두 성립해도 실제 교착이 반드시 발생하는 것은 아니지만, 하나라도 깨면 교착은 불가능해진다.
6. **예방**: 락 순서를 전역으로 정해 순환 대기를 깨거나, 한 번에 모든 자원을 요청해 점유 대기를 없앤다.
7. **회피**: Banker’s algorithm처럼 자원 할당 전에 안전 상태를 검사한다.
8. **탐지/복구**: 대기 그래프에서 사이클을 찾아 희생 트랜잭션을 롤백한다. DB가 흔히 이 방식을 쓴다.`,
    comparisonMd: `| 전략 | 방법 | 비용 |
| :--- | :--- | :--- |
| 예방 | 락 순서 통일, 타임아웃 | 처리량 감소 |
| 회피 | 안전 상태 검사 | 사전 정보 필요 |
| 탐지/복구 | 대기 그래프 사이클 탐지 | 롤백 비용 |
| 무시 | 발생 시 재시도 | OOM/행 위험 |`,
    codeExampleMd: `\`\`\`ts
// 잘못된 예: 스레드마다 락 획득 순서가 다름
// A: lock(a) -> lock(b)
// B: lock(b) -> lock(a)
// 순환 대기 발생 가능

// 개선: 전역 순서를 정해 항상 a -> b로 획득
function transfer(from: Account, to: Account, amount: number) {
  const [first, second] = from.id < to.id ? [from, to] : [to, from];
  first.lock();
  try {
    second.lock();
    try {
      from.balance -= amount;
      to.balance += amount;
    } finally {
      second.unlock();
    }
  } finally {
    first.unlock();
  }
}
\`\`\``,
    misconceptions: [
      {
        wrong: '교착 상태는 네 조건 중 하나만 성립해도 발생한다.',
        actual:
          '네 조건이 모두 성립해야 필요 조건이 충족된다. 다만 모두 성립해도 자원 할당 순서에 따라 실제 교착이 일어나지 않을 수 있다.',
        whyConfusing: '“필요 조건”과 “충분 조건”을 혼동하기 쉽다.',
      },
      {
        wrong: '타임아웃을 걸면 교착이 예방된다.',
        actual:
          '타임아웃은 교착을 탐지하고 빠져나오는 기법에 가깝다. 이미 잡은 락을 해제하고 재시도해야 하며, 재시도가 반복되면 livelock이 될 수 있다.',
        whyConfusing: '기다리지 않게 만든다는 점에서 예방처럼 보인다.',
      },
      {
        wrong: 'DB는 교착이 발생하면 항상 시스템 전체를 멈춘다.',
        actual:
          '보통 대기 그래프를 탐지해 희생 트랜잭션 하나를 롤백하고 나머지는 진행시킨다. 애플리케이션은 재시도 로직을 가져야 한다.',
        whyConfusing: '교착 = 치명적 장애로 단순화하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 분산 락에서는 네트워크 분할과 락 만료로 상호 배제가 깨질 수 있다. fencing token이 필요하다.
- 락 순서를 정해도 동적 자원 집합에서는 순서를 강제하기 어렵다.
- livelock은 서로 양보만 반복해 진행하지 못하는 상태로, 교착과 다르다.`,
    rubric: [
      '교착의 네 필요 조건을 모두 설명했는가',
      '예방·회피·탐지의 차이를 설명했는가',
      '락 순서 통일이나 타임아웃+재시도 같은 실무 전략을 제시했는가',
    ],
    tags: ['os', 'deadlock', 'concurrency', 'lock', 'database'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
    ],
    prerequisites: ['os.process-vs-thread'],
    related: ['db.transactions-isolation', 'be.idempotency-retry'],
  },
  {
    id: 'os.cpu-cache-locality',
    title: 'CPU 캐시와 지역성(Locality)',
    englishTerm: 'CPU Cache, Cache Line, Spatial/Temporal Locality, False Sharing, MESI',
    domain: '01-cs-os-architecture',
    subdomain: 'cpu-cache-pipeline',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      'CPU 캐시는 메인 메모리보다 빠른 작은 저장소로, 최근 접근한 데이터(시간 지역성)와 인접한 데이터(공간 지역성)를 캐시 라인 단위로 가져와 평균 메모리 지연을 줄인다.',
    whyNeeded:
      'CPU는 메모리보다 수십~수백 배 빠르다. 캐시 친화적인 자료구조와 순회 순서를 선택하면 같은 알고리즘도 몇 배 빨라지고, false sharing이나 포인터 추적은 성능을 크게 떨어뜨린다.',
    mechanismMd: `1. 캐시는 64바이트 안팎의 캐시 라인 단위로 데이터를 가져온다. 배열을 순차 접근하면 한 번의 라인 로드로 여러 원소를 사용할 수 있다.
2. L1/L2/L3로 계층이 나뉘고, 코어 전용과 공유 캐시가 있다. 접근 지연은 L1 ~4 cycles, L3 ~40 cycles, DRAM ~200+ cycles 수준이다.
3. **시간 지역성**: 최근 접근한 데이터를 다시 사용한다.
4. **공간 지역성**: 인접한 주소를 곧 사용한다.
5. 캐시는 set-associative 구조로 매핑되며, 같은 set에 몰리면 conflict miss가 발생한다.
6. 멀티코어에서는 MESI 같은 캐시 일관성 프로토콜로 라인 상태를 관리한다. 서로 다른 코어가 같은 라인의 다른 변수를 쓰면 false sharing으로 라인이 계속 무효화된다.`,
    comparisonMd: `| 패턴 | 캐시 효율 | 이유 |
| :--- | :--- | :--- |
| 배열 순차 순회 | 높음 | 공간 지역성 |
| 연결 리스트 순회 | 낮음 | 포인터 추적, 불연속 |
| 해시 테이블 랜덤 접근 | 중간 | 지역성 낮음 |
| 행 우선 행렬 순회 | 높음 | 메모리 연속성 |`,
    codeExampleMd: `\`\`\`c
// 행 우선(row-major) 배열은 행 단위로 순회할 때 캐시 친화적이다.
for (int i = 0; i < N; i++) {
  for (int j = 0; j < N; j++) {
    sum += matrix[i][j]; // 연속 접근
  }
}

// 열 단위 순회는 캐시 라인을 건너뛰어 느리다.
for (int j = 0; j < N; j++) {
  for (int i = 0; i < N; i++) {
    sum += matrix[i][j];
  }
}
\`\`\`

false sharing은 서로 다른 스레드가 같은 캐시 라인의 다른 변수를 갱신할 때 발생한다. 변수를 라인 크기로 패딩하거나 스레드별 로컬 집계 후 합치는 방법을 쓴다.`,
    misconceptions: [
      {
        wrong: '캐시는 바이트 단위로 필요한 데이터만 가져온다.',
        actual:
          '캐시 라인 단위로 인접 데이터를 함께 가져온다. 그래서 사용하지 않는 데이터까지 올라와 캐시 오염이 생길 수 있다.',
        whyConfusing: '변수 하나를 읽는다고 생각하기 쉽다.',
      },
      {
        wrong: '멀티스레드에서 서로 다른 변수를 쓰면 캐시 경쟁이 없다.',
        actual:
          '두 변수가 같은 캐시 라인에 있으면 false sharing으로 라인 소유권이 계속 오가 성능이 떨어진다.',
        whyConfusing: '변수 단위로 독립이라고 생각하기 쉽다.',
      },
      {
        wrong: 'L3 캐시가 있으면 메모리 접근 패턴은 중요하지 않다.',
        actual:
          'L3도 유한하고 공유되며, 순차 접근과 랜덤 접근의 차이는 여전히 크다. 알고리즘의 메모리 접근 패턴이 성능을 좌우한다.',
        whyConfusing: '캐시가 크면 다 해결된다고 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`perf stat\`의 cache-misses, cache-references로 실제 미스율을 확인한다.
- AoS(Array of Structs)와 SoA(Struct of Arrays)는 접근 패턴에 따라 유리한 쪽이 다르다.
- NUMA 시스템에서는 어느 소켓의 메모리에 접근하는지도 지연에 영향을 준다.`,
    rubric: [
      '시간 지역성과 공간 지역성을 예로 설명했는가',
      '캐시 라인 단위 로딩이 순차 접근을 빠르게 하는 이유를 설명했는가',
      'false sharing의 원인과 완화 방법을 설명했는가',
    ],
    tags: ['os', 'cpu', 'cache', 'locality', 'false-sharing', 'performance'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    related: ['os.virtual-memory-paging', 'os.context-switch'],
  },
  {
    id: 'os.scheduling-cfs',
    title: 'CPU 스케줄링과 CFS',
    englishTerm: 'CPU Scheduling, CFS, vruntime, Preemption, Priority, Fairness',
    domain: '01-cs-os-architecture',
    subdomain: 'scheduling',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      'CPU 스케줄러는 실행 가능한 태스크 중 다음에 CPU를 줄 대상을 고르는 커널 정책이며, 리눅스 CFS는 가중치로 정규화한 가상 실행 시간(vruntime)이 가장 작은 태스크를 골라 공정성을 근사한다.',
    whyNeeded:
      '지연 시간에 민감한 서버와 배치 작업이 같은 CPU를 나눠 쓸 때, 스케줄링 정책을 이해해야 우선순위·affinity·nice 값을 올바르게 설정하고 응답 지연과 처리량을 조절할 수 있다.',
    mechanismMd: `1. 태스크는 running, runnable, sleeping, stopped 등의 상태를 오간다. 러너블 태스크는 run queue에 들어간다.
2. CFS는 각 태스크의 가중치(nice 값으로 결정)를 기준으로 vruntime을 누적한다. 실제 실행 시간을 가중치로 나눈 값이 작을수록 CPU를 덜 받은 것으로 본다.
3. 스케줄러는 red-black tree에서 vruntime이 가장 작은 태스크를 선택한다. 실행할수록 vruntime이 커져 트리 오른쪽으로 이동한다.
4. 타임 슬라이스는 고정 값이 아니라 러너블 태스크 수와 가중치에 따라 동적으로 정해진다.
5. 새로 깨어난 태스크는 run queue의 최소 vruntime 근처로 보정해 기아를 줄인다.
6. 실시간 태스크는 SCHED_FIFO/SCHED_RR로 CFS보다 높은 우선순위를 가진다. 잘못 설정하면 시스템 전체가 멈출 수 있다.
7. 멀티코어에서는 load balancing과 affinity로 run queue 간 부하를 맞춘다.`,
    comparisonMd: `| 정책 | 목표 | 특징 |
| :--- | :--- | :--- |
| CFS | 공정성 | vruntime 기반, 일반 태스크 |
| SCHED_FIFO | 실시간 우선순위 | 선점 없음, 매우 위험 |
| SCHED_RR | 실시간 라운드로빈 | 타임 슬라이스 있음 |
| SCHED_BATCH | 처리량 | 깨어남 지연 허용 |
| SCHED_IDLE | 최저 우선순위 | 남는 CPU만 사용 |`,
    codeExampleMd: `\`\`\`bash
# nice 값으로 가중치 조정 (-20 높음 ~ 19 낮음)
nice -n 10 long-running-job
renice -n 5 -p 1234

# 실시간 정책 확인
chrt -p 1234
# CPU affinity 고정
taskset -c 0-3 bun server.ts
\`\`\``,
    misconceptions: [
      {
        wrong: 'nice 값이 낮을수록 CPU를 덜 받는다.',
        actual:
          'nice -20이 가장 높은 우선순위, 19가 가장 낮다. “nice하게 양보할수록 값이 크다”고 기억하면 된다.',
        whyConfusing: '숫자의 방향이 직관과 반대다.',
      },
      {
        wrong: 'CFS는 타임 슬라이스를 고정해 라운드로빈한다.',
        actual:
          'vruntime을 기준으로 가장 덜 실행된 태스크를 고르고, 슬라이스도 태스크 수와 가중치에 따라 동적으로 계산한다.',
        whyConfusing: '전통적인 RR과 비슷하다고 생각하기 쉽다.',
      },
      {
        wrong: '실시간 우선순위를 높이면 항상 좋아진다.',
        actual:
          '실시간 태스크가 CPU를 독점하면 커널 스레드와 시스템 서비스가 굶어 시스템이 멈출 수 있다. watchdog과 제한이 필요하다.',
        whyConfusing: '“우선순위 = 성능”으로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- cgroup CPU quota는 CFS bandwidth control로 구현되며, 스로틀링이 발생하면 지연이 튈 수 있다.
- \`load average\`는 러너블+언인터럽터블 태스크 수를 포함하므로 CPU 사용률과 다르다.
- 컨테이너에서 \`nproc\`은 호스트 코어를 보여줄 수 있어 Java/Go 런타임의 기본 스레드 수가 과도해질 수 있다.`,
    rubric: [
      'CFS가 vruntime으로 공정성을 근사하는 방식을 설명했는가',
      'nice 값과 우선순위의 방향을 설명했는가',
      '실시간 스케줄링의 위험과 cgroup 스로틀링을 언급했는가',
    ],
    tags: ['os', 'scheduler', 'cfs', 'linux', 'nice', 'cgroup'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
    ],
    prerequisites: ['os.context-switch'],
    related: ['linux.container-namespaces-cgroups', 'os.cpu-cache-locality'],
  },
  {
    id: 'os.system-call-user-mode',
    title: '시스템 콜과 사용자/커널 모드',
    englishTerm: 'System Call, User Mode, Kernel Mode, Trap, syscall, vDSO',
    domain: '01-cs-os-architecture',
    subdomain: 'process-thread',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '시스템 콜은 사용자 공간 프로그램이 파일·네트워크·메모리 같은 커널 자원에 접근하기 위해 모드를 전환하는 정해진 진입점이며, 커널이 권한과 안전성을 검사한다.',
    whyNeeded:
      '응용 프로그램이 하드웨어를 직접 제어하면 격리와 보안이 무너진다. CPU는 권한 수준을 나누고, 위험한 작업은 커널 모드의 시스템 콜로만 허용한다. 성능 문제를 분석할 때도 syscall 빈도와 블로킹 여부가 중요하다.',
    mechanismMd: `1. CPU는 ring 0(커널)과 ring 3(사용자) 같은 권한 수준을 가진다. 사용자 코드는 특권 명령을 직접 실행할 수 없다.
2. 프로그램이 \`read\`, \`write\`, \`openat\`, \`mmap\` 같은 시스템 콜을 호출하면 syscall 번호와 인자를 레지스터에 넣고 \`syscall\`/int 0x80 명령을 실행한다.
3. CPU가 커널 모드로 전환하고, 커널은 syscall 테이블에서 핸들러를 찾아 인자 유효성·권한을 검사한다.
4. 작업이 끝나면 결과를 레지스터에 넣고 사용자 모드로 돌아간다. 오류는 음수 errno로 반환된다.
5. 파일 읽기처럼 블로킹되는 syscall은 태스크를 sleeping 상태로 만들고 다른 태스크에 CPU를 넘긴다.
6. 모든 syscall은 모드 전환과 커널 스택 사용 비용이 있다. 잦은 작은 syscall은 \`readv\`/\`writev\`, 버퍼링, \`io_uring\`으로 줄일 수 있다.`,
    comparisonMd: `| 구분 | 사용자 모드 | 커널 모드 |
| :--- | :--- | :--- |
| 권한 | 제한됨 | 특권 명령 가능 |
| 메모리 | 자기 주소 공간 | 커널 주소 공간 포함 |
| 전환 | syscall/interrupt/exception | 동일 |
| 실패 | 세그폴트 등 시그널 | 커널 패닉 가능 |`,
    codeExampleMd: `\`\`\`c
#include <unistd.h>
#include <errno.h>
#include <stdio.h>

int main(void) {
  char buffer[4096];
  ssize_t n = read(0, buffer, sizeof buffer); // 시스템 콜
  if (n < 0) {
    perror("read");
    return errno;
  }
  ssize_t written = write(1, buffer, (size_t)n);
  return written < 0 ? 1 : 0;
}
\`\`\`

\`strace -c ./program\`으로 syscall별 호출 횟수와 시간을 확인할 수 있다.`,
    misconceptions: [
      {
        wrong: '함수 호출은 모두 시스템 콜이다.',
        actual:
          '일반 라이브러리 함수는 사용자 공간에서 실행된다. `printf`는 내부 버퍼를 채우다가 필요할 때 `write` syscall을 호출한다.',
        whyConfusing: '표준 라이브러리가 커널 기능을 감싸기 때문이다.',
      },
      {
        wrong: '시스템 콜은 하드웨어 인터럽트와 같다.',
        actual:
          '시스템 콜은 프로그램이 의도적으로 커널에 진입하는 trap이고, 인터럽트는 외부 장치나 타이머가 비동기적으로 발생시킨다.',
        whyConfusing: '둘 다 커널 모드 전환을 일으키기 때문이다.',
      },
      {
        wrong: '시스템 콜 비용은 무시할 수 있을 만큼 작다.',
        actual:
          '모드 전환, 커널 스택, 검증 비용이 있어 수백 ns~수 µs가 들 수 있다. 초당 수백만 번 호출하면 큰 병목이 된다.',
        whyConfusing: '함수 호출 한 번처럼 보이기 때문이다.',
      },
    ],
    edgeCasesMd: `- vDSO는 \`gettimeofday\`처럼 안전한 일부 호출을 사용자 공간에서 처리해 모드 전환을 피한다.
- seccomp는 허용할 syscall을 제한해 공격 표면을 줄인다.
- \`io_uring\`은 공유 링 버퍼로 syscall 진입 횟수를 줄이는 비동기 I/O 인터페이스다.`,
    rubric: [
      '사용자/커널 모드 분리의 목적을 설명했는가',
      '시스템 콜 진입과 복귀 과정을 설명했는가',
      '시스템 콜 비용과 줄이는 방법을 설명했는가',
    ],
    tags: ['os', 'syscall', 'kernel', 'user-mode', 'strace', 'security'],
    sources: [{ repo: 'huihut/interview', path: 'README.md' }],
    related: ['linux.shell-streams-pipelines', 'os.virtual-memory-paging'],
  },
  {
    id: 'os.page-fault-thrashing',
    title: '페이지 폴트와 스래싱',
    englishTerm: 'Page Fault, Minor/Major Fault, Working Set, Thrashing, Swap',
    domain: '01-cs-os-architecture',
    subdomain: 'virtual-memory',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      '페이지 폴트는 접근한 가상 페이지가 물리 메모리에 없을 때 발생하는 예외이고, 스래싱은 Working Set이 물리 메모리를 넘어 페이지 교체가 폭증하며 실제 작업보다 페이징에 시간을 쓰는 상태다.',
    whyNeeded:
      '메모리 부족 장애는 CPU 사용률이 낮아 보이는데 응답이 느려지는 형태로 나타난다. minor/major fault와 스래싱을 구분해야 스왑, 캐시, 메모리 제한을 올바르게 조정할 수 있다.',
    mechanismMd: `1. **Minor fault**: 페이지가 물리 메모리에 있거나(공유/COW) 새로 0으로 채우면 되는 경우. 디스크 I/O 없이 PTE만 갱신한다.
2. **Major fault**: 페이지가 스왑이나 파일에서 읽어야 하는 경우. 디스크/SSD 지연이 발생한다.
3. 페이지 교체 정책이 희생 페이지를 고르고, dirty면 write-back 후 프레임을 재사용한다.
4. Working Set은 최근 일정 시간 동안 참조된 페이지 집합이다. 프로세스들의 Working Set 합이 물리 메모리를 넘으면 스래싱이 시작된다.
5. 스래싱에서는 페이지 폴트와 스왑 I/O가 폭증하고, CPU는 I/O 대기로 유휴해 보인다. 처리량이 급감한다.
6. 완화: 메모리 증설, 프로세스 수/동시성 제한, swap 압력 조정, 더 작은 Working Set(배치 크기 축소), 캐시 축소.`,
    comparisonMd: `| 구분 | Minor fault | Major fault |
| :--- | :--- | :--- |
| 디스크 I/O | 없음 | 있음 |
| 예시 | COW, demand-zero | 스왑인, 파일 매핑 |
| 비용 | 상대적으로 작음 | 매우 큼 |
| 지표 | minflt | majflt |`,
    codeExampleMd: `\`\`\`bash
# 프로세스별 major/minor fault 확인
ps -o pid,min_flt,maj_flt,comm -p 1234
# 시스템 전체 페이징 활동
vmstat 1
# si/so 열이 스왑 in/out (KB/s)
\`\`\`

컨테이너에서 RSS가 limit에 가까우면 커널이 페이지를 회수하며 major fault가 늘 수 있다. \`memory.current\`, \`memory.events\`를 함께 본다.`,
    misconceptions: [
      {
        wrong: '페이지 폴트는 모두 디스크를 읽는 느린 작업이다.',
        actual:
          'minor fault는 디스크 I/O 없이 PTE만 갱신한다. major fault만 스왑/파일 I/O를 동반한다.',
        whyConfusing: '“fault = 심각한 오류”로 생각하기 쉽다.',
      },
      {
        wrong: '스래싱은 CPU 사용률 100%로 나타난다.',
        actual:
          '오히려 I/O 대기로 CPU 유휴가 늘고 처리량이 떨어진다. load average는 높지만 CPU 사용률은 낮을 수 있다.',
        whyConfusing: '과부하 상태를 CPU 포화로만 상상하기 쉽다.',
      },
      {
        wrong: 'swap을 켜면 메모리 부족이 항상 해결된다.',
        actual:
          'swap은 느린 backing store다. Working Set이 실제 RAM을 크게 초과하면 스래싱으로 성능이 붕괴한다.',
        whyConfusing: '“메모리처럼 쓸 수 있다”는 표현 때문이다.',
      },
    ],
    edgeCasesMd: `- \`madvise(MADV_DONTNEED)\`나 \`MADV_FREE\`는 페이지 회수 힌트를 준다.
- THP(Transparent Huge Pages)는 TLB 효율을 높이지만 지연 스파이크를 만들 수 있다.
- cgroup v2 \`memory.high\`는 즉시 OOM 대신 회수 압력을 주어 스래싱을 유발할 수 있다.`,
    rubric: [
      'minor fault와 major fault를 구분했는가',
      'Working Set과 스래싱의 관계를 설명했는가',
      '스래싱 완화 방법을 두 가지 이상 제시했는가',
    ],
    tags: ['os', 'page-fault', 'thrashing', 'working-set', 'swap', 'memory'],
    sources: [{ repo: 'huihut/interview', path: 'README.md' }],
    prerequisites: ['os.virtual-memory-paging'],
    related: ['os.virtual-memory-paging', 'linux.container-namespaces-cgroups'],
  },
];
