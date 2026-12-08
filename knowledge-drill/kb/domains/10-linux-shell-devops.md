# 리눅스·셸·컨테이너 내부 원리

> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 9개 · 2026-12-08

## 목차

1. [파일 디스크립터와 리다이렉션](#파일-디스크립터와-리다이렉션)
2. [프로세스 시그널과 종료 처리](#프로세스-시그널과-종료-처리)
3. [리눅스 디버깅 도구 상자](#리눅스-디버깅-도구-상자)
4. [셸 파이프라인과 안전한 스크립트](#셸-파이프라인과-안전한-스크립트)
5. [systemd 유닛과 서비스 관리](#systemd-유닛과-서비스-관리)
6. [:informationsource: &nbsp;Contributing](#informationsource-nbsp-contributing)
7. [컨테이너의 원리: 네임스페이스와 cgroup](#컨테이너의-원리-네임스페이스와-cgroup)
8. [Git 객체 모델](#git-객체-모델)
9. [Git merge와 rebase, reflog](#git-merge와-rebase-reflog)

---

## 파일 디스크립터와 리다이렉션

- **ID**: `linux.file-descriptors` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: File Descriptor, stdin/stdout/stderr, dup2, Redirection, Everything is a File

### 1. 한 줄 핵심 정의

파일 디스크립터는 프로세스가 파일·소켓·파이프에 접근할 때 쓰는 정수 핸들이며, 셸 리다이렉션은 이 핸들을 다른 대상으로 복제·연결하는 작업이다.

### 2. 왜 필요한가

로그 분리, 파이프 조합, 컨테이너 로그 수집, “too many open files” 장애 분석은 모두 fd 이해가 필요하다. `2>&1` 같은 문법도 fd 복제라는 원리를 알면 순서 실수를 피할 수 있다.

### 3. 내부 동작 메커니즘

1. **fd 테이블**: 각 프로세스는 fd → 열린 파일 설명(offset, flags, inode) 매핑을 가진다. 0=stdin, 1=stdout, 2=stderr.
2. **open/dup**: `open()`은 가장 낮은 빈 fd를 반환한다. `dup2(old, new)`는 new fd가 old가 가리키는 파일 설명을 가리키게 한다.
3. **리다이렉션**: `cmd > out`은 셸이 fd 1을 out 파일로 바꾼 뒤 exec한다. `2>&1`은 fd 2를 현재 fd 1이 가리키는 대상으로 복제한다. 따라서 `> out 2>&1`은 둘 다 out으로, `2>&1 > out`은 stderr가 원래 터미널로 남는다.
4. **파이프**: `a | b`는 커널 파이프를 만들고 a의 stdout과 b의 stdin을 연결한다. 두 프로세스는 병렬 실행되며, 버퍼가 가득 차면 blocking backpressure가 걸린다.
5. **누수**: fd를 닫지 않으면 프로세스 한도(`ulimit -n`)에 도달해 accept/open이 실패한다.

### 4. 비교와 트레이드오프

| 문법 | 의미 | 결과 |
| :--- | :--- | :--- |
| `> file 2>&1` | stdout을 file로, stderr를 stdout과 같은 곳으로 | 둘 다 file |
| `2>&1 > file` | stderr를 기존 stdout(터미널)으로, stdout만 file로 | stderr는 터미널 |
| `2> err` | stderr만 err로 | stdout은 터미널 |
| `&> file` (bash) | stdout+stderr 모두 file | 둘 다 file |
| `< file` | stdin을 file로 | 입력 변경 |

### 5. 코드 예시

```bash
# stdout과 stderr를 모두 로그로 보내기 (순서 중요)
command > run.log 2>&1

# stderr만 따로
command 2> error.log

# fd 3을 사용해 원래 stdout 복원
exec 3>&1
exec > app.log 2>&1
echo "log line"
exec 1>&3 3>&-
```

### 6. 흔한 오개념

- **오개념**: `> file 2>&1`과 `2>&1 > file`은 같다.
  - **실제**: 순서가 중요하다. `2>&1`은 그 시점의 fd 1 대상을 복제하므로, 파일로 바꾸기 전에 실행하면 stderr는 터미널을 가리킨다.
- **오개념**: 파이프는 왼쪽 명령이 끝난 뒤 오른쪽이 실행된다.
  - **실제**: 두 프로세스는 동시에 실행되며 파이프 버퍼로 스트리밍한다. 그래서 `yes | head`가 무한히 멈추지 않고 head가 닫으면 SIGPIPE로 끝난다.
- **오개념**: 파일을 읽으면 fd가 자동으로 닫힌다.
  - **실제**: 프로세스가 close하거나 종료될 때 커널이 회수한다. 장수명 서버에서 요청마다 열고 닫지 않으면 fd 누수가 발생한다.

### 7. 엣지 케이스

- `ulimit -n`은 소프트/하드 한도가 있으며, 컨테이너에서도 별도 제한이 있다.
- NFS/파이프는 `O_NONBLOCK`과 SIGPIPE 상호작용을 이해해야 한다.
- 파일을 삭제해도 열린 fd가 있으면 inode는 남아 디스크를 차지한다(`lsof +L1`로 확인).

### 8. 인출 체크포인트

- [ ] fd 0/1/2와 fd 테이블의 의미를 설명했는가
- [ ] `> file 2>&1`과 `2>&1 > file`의 차이를 순서로 설명했는가
- [ ] fd 누수가 장애로 이어지는 과정을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 프로세스 시그널과 종료 처리

- **ID**: `linux.process-signals` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Signals, SIGTERM, SIGKILL, Zombie, Orphan, Graceful Shutdown

### 1. 한 줄 핵심 정의

시그널은 커널이 프로세스에 비동기적으로 전달하는 소프트웨어 인터럽트로, 정상 종료(SIGTERM)와 강제 종료(SIGKILL)를 구분하고 핸들러에서 정리 작업을 수행한다.

### 2. 왜 필요한가

서버·배치·컨테이너가 종료될 때 진행 중인 요청과 파일을 안전하게 정리하려면 시그널 의미를 알아야 한다. SIGKILL은 핸들러를 실행할 수 없으므로, graceful shutdown은 SIGTERM을 잡아 구현한다.

### 3. 내부 동작 메커니즘

1. **전달**: `kill(pid, sig)`는 커널에 시그널을 큐잉한다. 대상 프로세스가 다음 스케줄링될 때 커널이 기본 동작 또는 등록된 핸들러를 실행한다.
2. **기본 동작**: SIGTERM(15)은 종료, SIGINT(2)는 인터럽트(Ctrl+C), SIGHUP(1)은 터미널 단절, SIGKILL(9)/SIGSTOP(19)은 잡을 수 없다.
3. **핸들러**: `signal(SIGTERM, handler)` 또는 `sigaction`으로 등록한다. 핸들러는 최소 일만 하고(플래그 설정/self-pipe), 실제 정리는 메인 루프에서 수행하는 것이 안전하다.
4. **Graceful shutdown**: SIGTERM 수신 → 새 요청 수락 중단 → 진행 중 요청 완료 대기 → 리소스 flush → 종료. 타임아웃 후 SIGKILL.
5. **좀비/고아**: 자식이 종료됐는데 부모가 `wait()`하지 않으면 좀비가 된다. 부모가 먼저 죽으면 고아가 되어 init/subreaper가 입양한다.

### 4. 비교와 트레이드오프

| 시그널 | 번호 | 잡을 수 있나 | 용도 |
| :--- | :---: | :---: | :--- |
| SIGHUP | 1 | 예 | 설정 재로드/터미널 단절 |
| SIGINT | 2 | 예 | Ctrl+C |
| SIGTERM | 15 | 예 | 정상 종료 요청 |
| SIGKILL | 9 | 아니오 | 즉시 강제 종료 |
| SIGSTOP | 19 | 아니오 | 일시 정지 |
| SIGSEGV | 11 | 예(제한적) | 잘못된 메모리 접근 |

### 5. 코드 예시

```ts
let shuttingDown = false;

process.on('SIGTERM', () => {
  shuttingDown = true;
  console.log('SIGTERM: 새 작업 중단, 진행 중 작업 완료 대기');
});

setInterval(() => {
  if (shuttingDown) return;
  // 주기 작업
}, 1000);

// 실제 앱에서는 server.close() 후 타임아웃에 SIGKILL.
```

SIGKILL은 핸들러가 없으므로 어떤 정리 코드도 실행되지 않는다.

### 6. 흔한 오개념

- **오개념**: SIGTERM을 보내면 즉시 프로세스가 죽는다.
  - **실제**: 핸들러가 등록되어 있으면 핸들러가 실행되고, 프로세스는 스스로 종료해야 한다. 핸들러가 없거나 기본 동작이면 종료된다.
- **오개념**: SIGKILL도 핸들러로 잡아 정리할 수 있다.
  - **실제**: SIGKILL과 SIGSTOP은 커널이 강제로 처리하며 사용자 핸들러를 등록할 수 없다. 정리 기회를 보장하려면 SIGTERM + 타임아웃 설계가 필요하다.
- **오개념**: 좀비 프로세스는 CPU와 메모리를 많이 먹는다.
  - **실제**: 좀비는 종료 상태와 PID만 남기며 거의 자원을 쓰지 않는다. 다만 PID 테이블을 차지하므로 대량 발생 시 문제가 된다. 부모가 wait해야 회수된다.

### 7. 엣지 케이스

- 멀티스레드 프로세스에서 시그널은 아무 스레드에나 전달될 수 있어, 메인 스레드에서 처리하도록 블록/언블록을 설계한다.
- 컨테이너 PID 1은 기본 시그널 처리가 제한될 수 있어 `tini`/`dumb-init`을 사용한다.
- `SIGPIPE`는 파이프 상대가 닫혔을 때 발생하며, 무시하면 쓰기 오류로 처리해야 한다.

### 8. 인출 체크포인트

- [ ] SIGTERM과 SIGKILL의 차이를 설명했는가
- [ ] graceful shutdown 순서를 설명했는가
- [ ] 좀비와 고아의 발생 원인과 회수 방법을 설명했는가
- [ ] 시그널 핸들러에서 최소 작업만 해야 하는 이유를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 리눅스 디버깅 도구 상자

- **ID**: `linux.debugging-toolbox` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: strace, lsof, ss, tcpdump, perf, top, dmesg

### 1. 한 줄 핵심 정의

리눅스 장애 분석은 “무엇이 느린가/막혔나/실패했나”를 계층별로 좁히는 일이며, strace·lsof·ss·tcpdump·perf·dmesg가 각 계층의 증거를 제공한다.

### 2. 왜 필요한가

애플리케이션 로그만으로는 syscall 지연, fd 누수, 포트 점유, 네트워크 재전송, CPU 병목을 구분하기 어렵다. 도구별 관측 범위를 알면 추측 대신 증거로 원인을 좁힐 수 있다.

### 3. 내부 동작 메커니즘

1. **strace**: 프로세스의 syscall과 시그널을 추적한다. 파일 open 실패, `connect` 지연, `epoll_wait` 패턴을 본다. `-f`로 자식 추적, `-T`로 소요 시간.
2. **lsof**: 열린 파일·소켓·fd를 보여 준다. “too many open files”, 삭제됐지만 열린 파일, 포트 점유를 확인한다.
3. **ss**: 커널 소켓 상태(TCP 상태, 큐, 재전송)를 본다. `ss -s`, `ss -tanp`.
4. **tcpdump**: 패킷 수준에서 handshake, 재전송, RST, DNS를 확인한다. 권한이 필요하다.
5. **perf**: CPU 프로파일링, 캐시 미스, 스케줄러 지연을 샘플링한다. `perf top`, `perf record`.
6. **dmesg/journalctl**: 커널 OOM, 드라이버, cgroup 이벤트를 확인한다.

### 4. 비교와 트레이드오프

| 질문 | 도구 | 보는 계층 |
| :--- | :--- | :--- |
| 파일 open이 실패하나? | strace | syscall |
| fd가 새나? | lsof | 프로세스 자원 |
| 포트가 막혔나? | ss | 커널 소켓 |
| 패킷이 재전송되나? | tcpdump | 네트워크 |
| CPU를 어디서 쓰나? | perf | CPU/스택 |
| OOM이 났나? | dmesg | 커널 |

### 5. 코드 예시

```bash
strace -f -T -e trace=network,file -p 1234
lsof -p 1234 | wc -l
ss -tanp | grep 8080
tcpdump -i any -nn 'tcp port 443'
perf top -p 1234
dmesg -T | tail -50
```

### 6. 흔한 오개념

- **오개념**: strace는 애플리케이션 로그를 보여 준다.
  - **실제**: strace는 커널과의 경계(syscall)를 보여 준다. 애플리케이션 내부 함수 흐름은 언어 프로파일러나 eBPF로 봐야 한다.
- **오개념**: 프로세스가 느리면 항상 CPU 문제다.
  - **실제**: I/O 대기, 락 경합, GC, 네트워크 재전송, 디스크 지연일 수 있다. `top`의 wait/steal, `iostat`, `ss`를 함께 봐야 한다.
- **오개념**: lsof에서 파일이 안 보이면 fd 누수가 아니다.
  - **실제**: 권한이나 네임스페이스 때문에 일부만 보일 수 있다. `/proc/<pid>/fd`를 직접 세고 `ulimit -n`과 비교한다.

### 7. 엣지 케이스

- 컨테이너 안에서는 호스트 PID 네임스페이스와 도구 설치 여부를 확인해야 한다.
- `strace`는 오버헤드가 커서 프로덕션에서 장시간 사용을 피한다. eBPF/bpftrace가 대안이다.
- TLS 트래픽은 tcpdump로 내용을 볼 수 없으므로 키 로그/프록시 디버깅을 사용한다.

### 8. 인출 체크포인트

- [ ] 계층별 도구의 관측 범위를 구분했는가
- [ ] strace와 애플리케이션 프로파일러의 차이를 설명했는가
- [ ] fd 누수와 포트 점유를 확인하는 도구를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `trimstray/the-book-of-secret-knowledge/README.md` — https://github.com/trimstray/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## 셸 파이프라인과 안전한 스크립트

- **ID**: `linux.shell-pipelines-errexit` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: set -euo pipefail, Pipeline, Exit Code, IFS, Trap

### 1. 한 줄 핵심 정의

셸 파이프라인은 명령의 stdout을 다음 명령의 stdin으로 연결하고, `set -euo pipefail`과 `trap`으로 실패를 조기에 감지하고 정리 작업을 보장하는 것이 안전한 스크립트의 기본이다.

### 2. 왜 필요한가

셸은 기본적으로 중간 명령 실패를 무시하고 계속 실행한다. 배포·마이그레이션 스크립트에서 실패를 놓치면 절반만 적용된 상태가 되므로, 엄격 모드와 종료 트랩으로 fail-fast와 cleanup을 보장해야 한다.

### 3. 내부 동작 메커니즘

1. **exit code**: 0은 성공, 1~255는 실패다. 파이프라인의 종료 코드는 기본적으로 마지막 명령의 코드다.
2. **pipefail**: `set -o pipefail`을 켜면 파이프라인 중 하나라도 실패하면 전체가 실패로 처리된다.
3. **errexit**: `set -e`는 단순 명령이 0이 아닌 코드로 끝나면 셸을 종료한다. 단, `if`, `&&`, `||`, `!` 문맥에서는 예외가 있다.
4. **nounset**: `set -u`는 미정의 변수 참조를 오류로 만든다. `${VAR:-default}`로 기본값을 준다.
5. **trap**: `trap 'cleanup' EXIT`는 정상/오류 종료 모두에서 실행된다. 임시 파일·락 해제에 사용한다.

### 4. 비교와 트레이드오프

| 설정 | 효과 | 주의점 |
| :--- | :--- | :--- |
| `set -e` | 실패 시 종료 | 조건문/파이프 예외 |
| `set -u` | 미정의 변수 오류 | `${1:-}` 필요 |
| `set -o pipefail` | 파이프 중간 실패 감지 | POSIX sh 아님 |
| `IFS=$'\n\t'` | 단어 분리 제어 | 공백 파일명 |
| `trap ... EXIT` | 정리 보장 | 시그널별 trap 구분 |

### 5. 코드 예시

```bash
#!/usr/bin/env bash
set -euo pipefail

tmp="$(mktemp)"
cleanup() { rm -f "$tmp"; }
trap cleanup EXIT

curl -fsSL https://example.com/data -o "$tmp"
grep -q "ok" "$tmp"
echo "done"
```

`curl -f`가 실패하면 pipefail/errexit로 즉시 중단되고 trap이 임시 파일을 지운다.

### 6. 흔한 오개념

- **오개념**: `set -e`면 모든 실패를 잡는다.
  - **실제**: 파이프 중간 실패, `if`/ `&&` 문맥, 서브셸, 명령 치환 등 예외가 있다. `pipefail`과 명시적 검사를 함께 써야 한다.
- **오개념**: 파이프라인 종료 코드는 실패한 명령의 코드다.
  - **실제**: 기본값은 마지막 명령의 코드다. 중간 실패를 감지하려면 `pipefail`을 켜야 한다.
- **오개념**: 변수는 항상 따옴표 없이 써도 안전하다.
  - **실제**: 공백·glob·빈 값 때문에 단어 분리가 일어난다. `"$var"`로 감싸고 `IFS`를 의식해야 한다.

### 7. 엣지 케이스

- `local var=$(cmd)`는 `local`의 종료 코드가 반환되어 실패를 숨길 수 있다. 선언과 할당을 분리한다.
- `read` 루프에서 `ssh`가 stdin을 먹는 문제는 `ssh -n`으로 해결한다.
- macOS 기본 bash는 3.2라 연관 배열 등 최신 기능이 없다. `#!/usr/bin/env bash`와 버전 확인을 한다.

### 8. 인출 체크포인트

- [ ] `set -euo pipefail`의 각 옵션 역할을 설명했는가
- [ ] 파이프라인 기본 종료 코드와 pipefail의 차이를 설명했는가
- [ ] trap EXIT로 정리를 보장하는 이유를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `trimstray/the-book-of-secret-knowledge/README.md` — https://github.com/trimstray/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## systemd 유닛과 서비스 관리

- **ID**: `linux.systemd-units` · **난이도**: ★★★☆☆ · **빈출**: 3/5 · **품질**: curated
- **English**: systemd Units, Service, Timer, journald, cgroup

### 1. 한 줄 핵심 정의

systemd는 유닛 파일로 서비스·타이머·마운트의 의존성과 수명을 선언하고, cgroup으로 프로세스를 추적하며 journald로 로그를 수집하는 init 시스템이다.

### 2. 왜 필요한가

서버에서 프로세스를 백그라운드로 띄우는 `nohup` 방식은 재시작·로그·의존성·자원 추적이 안 된다. 유닛으로 선언하면 부팅 시 시작, 실패 재시작, 타이머 실행, 로그 조회를 표준화할 수 있다.

### 3. 내부 동작 메커니즘

1. **유닛 종류**: `.service`(프로세스), `.timer`(스케줄), `.socket`(소켓 활성화), `.mount`, `.target`(그룹).
2. **의존성**: `Requires=`는 강한 의존, `After=`는 순서만 보장, `Wants=`는 약한 의존이다. `After`만으로 시작을 강제하지 않는다.
3. **수명**: `Restart=on-failure`, `RestartSec=`, `StartLimitBurst=`로 재시작 정책을 정한다. `Type=simple/notify/forking`에 따라 준비 시점이 다르다.
4. **cgroup 추적**: systemd가 서비스의 cgroup을 만들어 자식 프로세스까지 관리한다. `KillMode=control-group`이면 전체를 종료한다.
5. **로그**: stdout/stderr는 journald로 간다. `journalctl -u name -f`로 확인한다. 파일 로그와 중복 수집을 피한다.

### 4. 비교와 트레이드오프

| 지시자 | 의미 | 흔한 실수 |
| :--- | :--- | :--- |
| `Requires` | 강한 의존, 실패 시 함께 중단 | 순서 보장으로 착각 |
| `After` | 시작 순서만 | 의존성 자체는 없음 |
| `Wants` | 약한 의존 | 실패해도 계속 |
| `Restart` | 재시작 정책 | 무한 크래시 루프 |
| `ExecStart` | 실행 명령 | 셸 문법 미지원 |
| `EnvironmentFile` | 환경변수 | 권한/존재 확인 |

### 5. 코드 예시

```ini
[Unit]
Description=Knowledge Drill API
After=network.target

[Service]
Type=simple
WorkingDirectory=/srv/knowledge-drill
ExecStart=/usr/bin/bun server/src/index.ts
Restart=on-failure
RestartSec=3
EnvironmentFile=/etc/knowledge-drill.env
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

`systemctl daemon-reload && systemctl enable --now knowledge-drill`

### 6. 흔한 오개념

- **오개념**: `After=a.service`면 a가 반드시 실행된다.
  - **실제**: `After`는 순서만 정한다. 시작을 강제하려면 `Requires` 또는 `Wants`를 함께 써야 한다.
- **오개념**: `ExecStart`에 셸 파이프를 쓸 수 있다.
  - **실제**: 기본적으로 셸을 거치지 않는다. 파이프·리다이렉션이 필요하면 `/bin/sh -c`로 감싸거나 스크립트를 만든다.
- **오개념**: Restart=always면 장애가 해결된다.
  - **실제**: 크래시 루프를 반복할 뿐이다. `StartLimit`과 로그·원인 분석이 함께 필요하다.

### 7. 엣지 케이스

- `Type=notify`는 앱이 `sd_notify`로 준비 완료를 알려야 한다. 없으면 타임아웃된다.
- 사용자 유닛(`systemctl --user`)은 로그인 세션·linger 설정에 영향을 받는다.
- 컨테이너에서는 PID 1이 systemd가 아닐 수 있어 유닛을 직접 쓰기 어렵다.

### 8. 인출 체크포인트

- [ ] Requires/After/Wants의 차이를 설명했는가
- [ ] Restart 정책과 크래시 루프 위험을 설명했는가
- [ ] journalctl로 로그를 확인하는 흐름을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `trimstray/the-book-of-secret-knowledge/README.md` — https://github.com/trimstray/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## :informationsource: &nbsp;Contributing

- **ID**: `linux.informationsource-nbsp-contributing-j1bl` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Contributing, These

### 1. 한 줄 핵심 정의

If you find something which doesn't make sense, or something doesn't seem right, please make a pull request and please add valid and well-reasoned explanations about your changes or comments.

### 2. 왜 필요한가

‘:informationsource: &nbsp;Contributing’은(는) trimstray/the-book-of-secret-knowledge의 `README.md` 원문 “:informationsource: &nbsp;Contributing”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

If you find something which doesn't make sense, or something doesn't seem right, please make a pull request and please add valid and well-reasoned explanations about your changes or comments.

A few simple rules for this project:

- inviting and clear
- not tiring
- useful

These below rules may be better:

- easy to contribute to (Markdown + HTML ...)
- easy to find (simple TOC, maybe it's worth extending them?)

Url marked **\*** is temporary unavailable. Please don't delete it without confirming that it has permanently expired.

Before adding a pull request, please see the **[contributing guidelines](.github/CONTRIBUTING.md)**. You should also remember about this:

```diff
+ This repository is not meant to contain everything but only good quality stuff.
```

All **suggestions/PR** are welcome!

### 5. 코드 예시

```diff
+ This repository is not meant to contain everything but only good quality stuff.
```

### 8. 인출 체크포인트

- [ ] ‘:informationsource: &nbsp;Contributing’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘:informationsource: &nbsp;Contributing’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘:informationsource: &nbsp;Contributing’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `trimstray/the-book-of-secret-knowledge/README.md#L34` — https://github.com/trimstray/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## 컨테이너의 원리: 네임스페이스와 cgroup

- **ID**: `linux.namespaces-cgroups` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Namespaces, cgroups v2, chroot, Union Filesystem, Container Runtime

### 1. 한 줄 핵심 정의

컨테이너는 가상 머신이 아니라 리눅스 커널의 네임스페이스로 자원을 격리하고 cgroup으로 사용량을 제한하며, 유니온 파일시스템으로 이미지 레이어를 합성한 프로세스다.

### 2. 왜 필요한가

“컨테이너는 가벼운 VM”이라는 오해는 보안·성능·디버깅 판단을 틀리게 만든다. 커널을 공유한다는 사실을 알면 격리 경계, 자원 제한, 이미지 레이어, 호스트 커널 취약점의 영향을 이해할 수 있다.

### 3. 내부 동작 메커니즘

1. **네임스페이스**: PID, Mount, Network, UTS, IPC, User, Cgroup, Time 등의 뷰를 분리한다. 컨테이너 안에서 PID 1로 보여도 호스트에서는 다른 PID다.
2. **cgroup v2**: CPU, 메모리, I/O, pids 수를 계층적으로 제한·계측한다. `memory.max` 초과 시 OOM killer가 동작한다.
3. **루트 파일시스템**: overlayfs 등 유니온 마운트로 읽기 전용 이미지 레이어 위에 컨테이너 쓰기 레이어를 얹는다. 이미지 레이어는 공유되어 디스크를 절약한다.
4. **생성 흐름**: runc가 `clone(CLONE_NEW*)`로 네임스페이스 생성 → pivot_root/chroot → cgroup 설정 → 보안 프로필 적용 → entrypoint exec.
5. **격리 한계**: 커널을 공유하므로 커널 취약점·잘못된 권한(capabilities, privileged)은 호스트로 이어질 수 있다. VM 수준 격리가 아니다.

### 4. 비교와 트레이드오프

| 구분 | 컨테이너 | 가상 머신 |
| :--- | :--- | :--- |
| 격리 단위 | 프로세스 + 네임스페이스 | 하이퍼바이저 + 게스트 커널 |
| 부팅 | 거의 없음 | 게스트 OS 부팅 |
| 커널 | 호스트 공유 | 별도 커널 |
| 밀도 | 높음 | 낮음 |
| 보안 경계 | 상대적으로 약함 | 강함 |
| 이미지 | 레이어 공유 | 디스크 이미지 |

### 5. 코드 예시

```bash
# 네임스페이스 확인
lsns
readlink /proc/self/ns/pid

# cgroup v2 메모리 제한 확인
cat /sys/fs/cgroup/memory.max

# 컨테이너 안에서 호스트 PID와 컨테이너 PID 비교
docker run --rm alpine sh -c 'echo $$; ps aux'
```

### 6. 흔한 오개념

- **오개념**: 컨테이너는 자체 커널을 가진 경량 VM이다.
  - **실제**: 컨테이너는 호스트 커널을 공유하는 격리된 프로세스 집합이다. 그래서 커널 버전·기능·취약점이 모든 컨테이너에 영향을 준다.
- **오개념**: 네임스페이스만 있으면 자원 사용량이 제한된다.
  - **실제**: 네임스페이스는 “보이는 범위”를 격리할 뿐 CPU/메모리 양을 제한하지 않는다. 자원 제한은 cgroup이 담당한다.
- **오개념**: 컨테이너 이미지는 컨테이너마다 디스크에 full copy된다.
  - **실제**: 레이어는 content-addressable로 공유되고, 컨테이너마다 얇은 쓰기 레이어만 추가된다. 같은 베이스 이미지를 쓰면 디스크가 절약된다.

### 7. 엣지 케이스

- `--privileged`는 거의 모든 격리를 해제하므로 신뢰할 수 없는 워크로드에 금지한다.
- User namespace를 쓰면 rootless 컨테이너가 가능하지만, 호스트 설정·파일 권한 이슈가 생긴다.
- cgroup v1과 v2가 혼재한 호스트에서는 제한이 예상과 다르게 적용될 수 있다.

### 8. 인출 체크포인트

- [ ] 네임스페이스와 cgroup의 역할 차이를 설명했는가
- [ ] 컨테이너가 VM과 다른 격리 수준임을 설명했는가
- [ ] 이미지 레이어 공유와 쓰기 레이어를 설명했는가
- [ ] privileged 컨테이너의 위험을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## Git 객체 모델

- **ID**: `linux.git-object-model` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Git Object Model: Blob, Tree, Commit, Tag, Packfile, Ref

### 1. 한 줄 핵심 정의

Git은 파일 내용(blob), 디렉터리 구조(tree), 스냅샷 메타데이터(commit), 이름표(tag)를 content-addressable 객체로 저장하고, 브랜치는 커밋을 가리키는 ref일 뿐이다.

### 2. 왜 필요한가

“브랜치는 파일 복사본”, “커밋은 diff 저장” 같은 오해를 바로잡으면 Git 명령이 왜 그렇게 동작하는지 이해된다. 객체 모델을 알면 복구(reflog), 얕은 복제, 충돌 해결, 저장소 최적화를 자신 있게 다룰 수 있다.

### 3. 내부 동작 메커니즘

1. **blob**: 파일 내용만 저장한다. 파일명·권한은 blob에 없다. 내용이 같으면 해시가 같아 중복 저장되지 않는다.
2. **tree**: 디렉터리 엔트리 목록이다. 각 엔트리는 mode, type, hash, name을 가진다. 하위 tree를 재귀적으로 참조한다.
3. **commit**: 루트 tree, 부모 commit 해시(들), author/committer, 메시지를 담는다. 커밋은 “전체 스냅샷”을 가리키며 diff는 비교 시 계산된다.
4. **해시**: `sha1("blob 12\0hello world")`처럼 type+length+content를 해시한다. content-addressable이라 무결성 검증이 가능하다.
5. **ref**: `refs/heads/main`은 커밋 해시를 담은 파일/포인터다. HEAD는 현재 ref를 가리킨다. 브랜치 생성은 해시 하나를 쓰는 것과 같다.
6. **packfile**: 느슨한 객체를 delta 압축해 묶는다. `git gc`가 수행하며, 네트워크 전송도 pack 단위다.

### 4. 비교와 트레이드오프

| 객체 | 저장 내용 | 파일명 포함 | 불변 |
| :--- | :--- | :---: | :---: |
| blob | 파일 바이트 | 아니오 | 예 |
| tree | 이름·mode·하위 해시 | 예(엔트리) | 예 |
| commit | tree·부모·메시지 | 아니오 | 예 |
| tag | 대상·태그 메시지 | 아니오 | 예 |
| ref | 커밋/태그 해시 | 이름 자체 | 아니오 |

### 5. 코드 예시

```bash
git cat-file -t HEAD        # commit
git cat-file -p HEAD        # tree, parent, author...
git ls-tree HEAD            # tree entries
git cat-file -p HEAD^{tree}
git rev-parse HEAD          # 전체 해시
git reflog                  # ref 이동 기록
```

### 6. 흔한 오개념

- **오개념**: Git은 커밋마다 diff를 저장한다.
  - **실제**: 커밋은 루트 tree를 가리키는 스냅샷이다. 변경되지 않은 파일은 같은 blob 해시를 재사용하며, diff는 필요할 때 두 스냅샷을 비교해 계산한다.
- **오개념**: 브랜치는 커밋들의 복사본이다.
  - **실제**: 브랜치는 커밋 해시를 가리키는 ref다. 그래서 브랜치 생성·삭제가 빠르고, 같은 커밋을 여러 브랜치가 가리킬 수 있다.
- **오개념**: 파일 이름을 바꾸면 항상 새 blob이 생긴다.
  - **실제**: blob은 내용 기준이라 이름만 바꾸면 같은 blob을 재사용하고 tree 엔트리만 바뀐다. Git은 rename을 저장하지 않고 유사도로 추론한다.

### 7. 엣지 케이스

- SHA-1 충돌 방지를 위해 SHA-256 저장소 형식이 도입되고 있다.
- `git gc` 후에도 reflog가 남아 있으면 dangling commit을 복구할 수 있다.
- 얕은 복제(`--depth`)는 부모 이력을 잘라내 일부 작업(blame, merge-base)이 제한된다.

### 8. 인출 체크포인트

- [ ] blob/tree/commit의 역할을 구분했는가
- [ ] 커밋이 diff가 아니라 스냅샷임을 설명했는가
- [ ] 브랜치가 ref임을 설명했는가
- [ ] content-addressable 저장의 장점을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `sindresorhus/awesome/readme.md` — https://github.com/sindresorhus/awesome/blob/HEAD/readme.md

---

## Git merge와 rebase, reflog

- **ID**: `linux.git-merge-rebase` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Three-way Merge, Fast-forward, Rebase, Cherry-pick, Reflog

### 1. 한 줄 핵심 정의

merge는 두 이력을 합치는 새 커밋을 만들고, rebase는 내 커밋들을 새 베이스 위에 다시 적용해 선형 이력을 만들며, reflog는 ref 이동 기록으로 실수를 복구하는 안전망이다.

### 2. 왜 필요한가

팀 협업에서 이력 전략은 코드 리뷰·배포·롤백에 직접 영향을 준다. merge/rebase의 차이와 위험을 알면 공유 브랜치를 안전하게 다루고, 잘못된 rebase도 reflog로 복구할 수 있다.

### 3. 내부 동작 메커니즘

1. **fast-forward**: 대상 브랜치가 내 브랜치의 조상이면 새 커밋 없이 포인터만 앞으로 이동한다.
2. **3-way merge**: 공통 조상(base), 현재(head), 대상(other) 세 스냅샷을 비교해 변경을 합친다. 양쪽이 같은 줄을 다르게 바꾸면 충돌한다.
3. **rebase**: 내 커밋들을 하나씩 새 베이스 위에 재적용한다. 커밋 해시가 바뀌므로 공유된 브랜치를 rebase하면 다른 사람의 이력과 충돌한다.
4. **충돌 해결**: 충돌 마커를 수정 → `git add` → `git rebase --continue` 또는 `git merge --continue`. 중단은 `--abort`.
5. **reflog**: HEAD와 브랜치 ref 이동을 시간순으로 기록한다. `git reset --hard` 후에도 `git reflog` → `git reset --hard HEAD@{n}`으로 복구 가능하다.

### 4. 비교와 트레이드오프

| 구분 | merge | rebase |
| :--- | :--- | :--- |
| 이력 | 분기와 병합 커밋 보존 | 선형, 커밋 해시 재작성 |
| 공유 브랜치 | 안전 | 위험(force push 필요) |
| 충돌 해결 | 한 번에 | 커밋별 반복 가능 |
| 롤백 | merge 커밋 revert | reflog/재rebase |
| 리뷰 | 병합 맥락 보임 | 깔끔한 순서 |

### 5. 코드 예시

```bash
# 개인 브랜치 최신화
git fetch origin
git rebase origin/main

# 충돌 시
git status
# 파일 수정 후
git add .
git rebase --continue

# 실수 복구
git reflog
git reset --hard HEAD@{3}
```

### 6. 흔한 오개념

- **오개념**: rebase는 merge보다 항상 좋다.
  - **실제**: 선형 이력은 리뷰에 좋지만 공유 브랜치를 재작성하면 협업자 이력이 깨진다. 이미 push된 공유 브랜치는 rebase하지 않는 것이 원칙이다.
- **오개념**: merge 충돌은 Git이 잘못해서 발생한다.
  - **실제**: 충돌은 같은 영역을 양쪽이 다르게 바꿨다는 정상 신호다. Git은 의미를 모르므로 사람이 의도를 결정해야 한다.
- **오개념**: reset --hard하면 복구할 수 없다.
  - **실제**: reflog에 이전 HEAD가 남아 있으면 복구할 수 있다. 단, gc 이후나 reflog 만료 후에는 불가능할 수 있다.

### 7. 엣지 케이스

- `git rebase --onto`로 특정 커밋 범위만 새 베이스로 옮길 수 있다.
- `rerere`를 켜면 반복 충돌 해결을 재사용한다.
- 서브모듈/대용량 파일(LFS)은 merge 전략과 충돌 처리가 다르다.

### 8. 인출 체크포인트

- [ ] merge와 rebase의 이력 차이를 설명했는가
- [ ] 공유 브랜치 rebase의 위험을 설명했는가
- [ ] 3-way merge의 base/head/other를 설명했는가
- [ ] reflog 복구 절차를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `sindresorhus/awesome/readme.md` — https://github.com/sindresorhus/awesome/blob/HEAD/readme.md

---
