import type { CuratedAtom } from './types.ts';

export const NET_ATOMS: CuratedAtom[] = [
  {
    id: 'net.tcp-handshake-teardown',
    title: 'TCP 3-way 핸드셰이크와 4-way 종료',
    englishTerm: 'TCP Three-way Handshake, Four-way Teardown, SYN, ACK, TIME_WAIT',
    domain: '02-network-protocols',
    subdomain: 'osi-tcp-ip',
    difficulty: 2,
    frequency: 5,
    elevatorPitch:
      'TCP는 연결 수립 시 SYN → SYN+ACK → ACK로 양방향 시퀀스 번호를 합의하고, 종료 시 FIN/ACK를 양방향으로 주고받아 half-close를 처리한 뒤 TIME_WAIT로 늦은 패킷을 정리한다.',
    whyNeeded:
      '연결 지향 신뢰성의 출발점이다. 핸드셰이크가 왜 3단계인지, 종료가 왜 4단계인지, TIME_WAIT가 왜 필요한지 이해해야 연결 폭증·포트 고갈·지연 문제를 진단할 수 있다.',
    mechanismMd: `1. **연결 수립**
   - 클라이언트가 SYN(seq=x)을 보내고 SYN_SENT로 전이한다.
   - 서버가 SYN+ACK(seq=y, ack=x+1)를 보내고 SYN_RCVD로 전이한다.
   - 클라이언트가 ACK(ack=y+1)를 보내고 ESTABLISHED가 된다.
   - 3단계인 이유는 양쪽이 서로의 수신 능력과 초기 시퀀스 번호를 확인하기 위해서다. 2단계로는 서버가 클라이언트의 수신 능력을 확인할 수 없다.
2. **종료**
   - 능동 종료 측이 FIN을 보내고 FIN_WAIT_1로 전이한다.
   - 상대가 ACK를 보내면 CLOSE_WAIT, 능동 측은 FIN_WAIT_2가 된다. 이 상태에서 상대는 남은 데이터를 보낼 수 있다(half-close).
   - 상대가 데이터를 다 보낸 뒤 FIN을 보내면 능동 측이 ACK를 보내고 TIME_WAIT로 전이한다.
   - 2MSL 동안 TIME_WAIT를 유지해 마지막 ACK 유실 시 재전송에 대응하고, 이전 연결의 늦은 세그먼트가 새 연결에 섞이지 않게 한다.
3. **상태 확인**: \`ss -tan\`으로 SYN-SENT, SYN-RECV, TIME-WAIT, CLOSE-WAIT 등을 확인한다.`,
    comparisonMd: `| 구분 | 핸드셰이크 | 종료 |
| :--- | :--- | :--- |
| 단계 | 3-way | 4-way (half-close) |
| 핵심 플래그 | SYN, ACK | FIN, ACK |
| 대기 상태 | SYN_SENT / SYN_RCVD | TIME_WAIT / CLOSE_WAIT |
| 목적 | 시퀀스 합의, 수신 확인 | 양방향 종료, 늦은 패킷 정리 |`,
    codeExampleMd: `\`\`\`bash
# 연결 상태와 큐 확인
ss -tan state time-wait
ss -lnt
# 커널 파라미터
sysctl net.ipv4.tcp_tw_reuse net.ipv4.tcp_fin_timeout
\`\`\`

TIME_WAIT가 많다고 무조건 문제는 아니다. 짧은 연결을 초당 수만 번 만들면 포트 고갈이 발생할 수 있으므로 커넥션 풀·keep-alive가 근본 해법이다.`,
    misconceptions: [
      {
        wrong: 'TCP 연결은 2-way면 충분하다.',
        actual:
          '서버는 SYN+ACK를 보냈지만 클라이언트가 그 ACK를 받았는지 알 수 없다. 3번째 ACK가 있어야 양쪽의 송수신 능력과 시퀀스가 확인된다.',
        whyConfusing: '전화 통화처럼 “여보세요” 한 번이면 될 것 같기 때문이다.',
      },
      {
        wrong: 'TIME_WAIT는 서버 버그다.',
        actual:
          '정상적인 종료 절차의 일부다. 늦은 중복 세그먼트 차단과 마지막 ACK 재전송을 보장한다. 문제는 과도한 단명 연결이다.',
        whyConfusing: '상태가 오래 남아 자원을 점유하는 것처럼 보이기 때문이다.',
      },
      {
        wrong: 'CLOSE_WAIT는 네트워크 문제다.',
        actual:
          '상대가 FIN을 보냈는데 애플리케이션이 close()를 호출하지 않아 생기는 경우가 많다. 파일 디스크립터 누수의 신호다.',
        whyConfusing: '양쪽 모두 커널이 처리한다고 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- SYN flood는 SYN_RECV 큐를 고갈시킨다. SYN cookies로 완화한다.
- keep-alive는 유휴 연결을 재사용해 핸드셰이크와 TIME_WAIT를 줄인다.
- NAT 환경에서는 idle timeout이 짧아 keep-alive 주기를 조정해야 한다.`,
    rubric: [
      '3-way 핸드셰이크의 각 단계와 목적을 설명했는가',
      '4-way 종료와 half-close를 설명했는가',
      'TIME_WAIT와 CLOSE_WAIT의 원인과 의미를 구분했는가',
    ],
    tags: ['network', 'tcp', 'handshake', 'time-wait', 'socket'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
    ],
    related: ['net.tcp-congestion-control', 'net.epoll-io-multiplexing'],
    questions: [
      {
        stage: 1,
        type: 'mcq5',
        stem: 'TCP 연결 종료에서 TIME_WAIT 상태가 필요한 이유로 가장 알맞은 것은?',
        choices: [
          {
            key: '1',
            text: '서버가 클라이언트를 인증하기 위해',
            distractorReason: '인증은 TLS의 역할이에요.',
          },
          {
            key: '2',
            text: '마지막 ACK가 유실될 경우 재전송에 대응하고 늦은 중복 세그먼트를 막기 위해',
            distractorReason: null,
          },
          {
            key: '3',
            text: '혼잡 윈도를 초기화하기 위해',
            distractorReason: '혼잡 제어와 직접 관련이 없어요.',
          },
          {
            key: '4',
            text: 'DNS 캐시를 갱신하기 위해',
            distractorReason: 'DNS와 TCP 종료는 별개예요.',
          },
          {
            key: '5',
            text: '서버의 포트를 즉시 재사용하기 위해',
            distractorReason: '오히려 재사용을 잠시 막는 상태예요.',
          },
        ],
        correctAnswer: '2',
        hint: '2MSL 동안 기다리는 이유를 떠올려 보세요.',
        explanationMd:
          '정답은 2번입니다. TIME_WAIT는 마지막 ACK 유실 시 상대의 FIN 재전송에 응답하고, 이전 연결의 늦은 세그먼트가 새 연결에 섞이는 것을 막습니다.',
      },
    ],
  },
  {
    id: 'net.tcp-congestion-control',
    title: 'TCP 혼잡 제어와 흐름 제어',
    englishTerm: 'Congestion Control, Flow Control, Slow Start, AIMD, Congestion Window, BBR',
    domain: '02-network-protocols',
    subdomain: 'tcp-congestion-flow',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'TCP는 수신자의 버퍼를 넘지 않도록 흐름 제어를 하고, 네트워크 혼잡을 피하기 위해 혼잡 윈도(cwnd)를 조절하는 혼잡 제어를 수행한다. 전송량은 cwnd와 수신 윈도 중 작은 값으로 제한된다.',
    whyNeeded:
      '패킷 손실과 지연은 네트워크가 혼잡하다는 신호다. TCP가 속도를 어떻게 올리고 내리는지 알아야 처리량 저하, 버퍼블로트, 고지연 네트워크의 성능 문제를 이해할 수 있다.',
    mechanismMd: `1. **흐름 제어**: 수신자는 \`rwnd\`로 남은 버퍼 크기를 알려준다. 송신자는 확인 응답 없이 \`min(cwnd, rwnd)\`만큼만 보낸다.
2. **Slow Start**: 연결 초기에 cwnd를 1 MSS에서 시작해 ACK마다 지수적으로 증가시킨다. ssthresh에 도달하면 혼잡 회피로 전환한다.
3. **Congestion Avoidance(AIMD)**: cwnd를 RTT마다 1 MSS씩 선형 증가시키고, 손실이 감지되면 크게 줄인다.
4. **Fast Retransmit/Fast Recovery**: 중복 ACK 3개를 받으면 타임아웃을 기다리지 않고 재전송하고 cwnd를 절반으로 줄인다.
5. **RTO**: 재전송 타임아웃은 RTT 측정값과 편차로 계산한다.
6. **현대 알고리즘**: CUBIC은 손실 기반, BBR은 대역폭과 RTT를 모델링해 지연 기반으로 동작한다. BBR은 버퍼블로트 환경에서 처리량이 좋지만 공정성 논쟁이 있다.
7. **Nagle/지연 ACK**: 작은 패킷을 모아 보내 지연을 줄이지만, 상호작용 지연을 늘릴 수 있어 \`TCP_NODELAY\`를 사용한다.`,
    comparisonMd: `| 구분 | 흐름 제어 | 혼잡 제어 |
| :--- | :--- | :--- |
| 보호 대상 | 수신자 버퍼 | 네트워크 |
| 신호 | rwnd | 손실, RTT, ECN |
| 조절 | 수신 윈도 | cwnd |
| 예 | zero window | slow start, AIMD |`,
    codeExampleMd: `\`\`\`bash
# 혼잡 제어 알고리즘 확인/변경
sysctl net.ipv4.tcp_congestion_control
sysctl net.ipv4.tcp_available_congestion_control
# 현재 연결의 cwnd, rtt, 재전송 확인
ss -tin
\`\`\`

\`ss -tin\`의 \`cwnd\`, \`rtt\`, \`retrans\` 값으로 병목이 손실인지 지연인지 추정할 수 있다.`,
    misconceptions: [
      {
        wrong: 'TCP는 손실이 없으면 무한정 빠르게 보낸다.',
        actual:
          'cwnd와 rwnd, 그리고 혼잡 회피 정책에 따라 증가 속도가 제한된다. 고지연·고대역폭 네트워크에서는 BDP만큼 윈도가 커져야 처리량이 나온다.',
        whyConfusing: '“신뢰성 = 최대 속도”로 오해하기 쉽다.',
      },
      {
        wrong: '패킷 손실은 항상 네트워크 혼잡 때문이다.',
        actual:
          '무선 링크 오류, NIC 드롭, 잘못된 MTU, 방화벽 등 다양한 원인이 있다. 손실 기반 혼잡 제어는 이를 혼잡으로 오판할 수 있다.',
        whyConfusing: '전통적인 손실 기반 알고리즘의 가정 때문이다.',
      },
      {
        wrong: '수신 윈도와 혼잡 윈도는 같은 것이다.',
        actual:
          'rwnd는 수신자 버퍼 여유, cwnd는 네트워크 혼잡 추정이다. 실제 전송량은 둘 중 작은 값으로 제한된다.',
        whyConfusing: '둘 다 “한 번에 보낼 수 있는 양”이기 때문이다.',
      },
    ],
    edgeCasesMd: `- 버퍼블로트는 큰 라우터 버퍼가 RTT를 키워 상호작용 지연을 망친다. ECN/AQM이 완화한다.
- QUIC은 TCP의 HOL 블로킹을 줄이기 위해 스트림별 손실 복구를 한다.
- MTU discovery 실패는 큰 패킷이 조용히 드롭되는 PMTUD black hole을 만든다.`,
    rubric: [
      '흐름 제어와 혼잡 제어의 보호 대상을 구분했는가',
      'Slow Start와 AIMD의 증가/감소 방식을 설명했는가',
      '손실 기반과 지연 기반 혼잡 제어의 차이를 설명했는가',
    ],
    tags: ['network', 'tcp', 'congestion-control', 'flow-control', 'bbr', 'rtt'],
    sources: [
      { repo: 'huihut/interview', path: 'README.md' },
      { repo: 'papers-we-love', path: 'README.md' },
    ],
    prerequisites: ['net.tcp-handshake-teardown'],
    related: ['net.http-versions', 'net.epoll-io-multiplexing'],
  },
  {
    id: 'net.http-versions',
    title: 'HTTP/1.1 · HTTP/2 · HTTP/3의 진화',
    englishTerm: 'HTTP/1.1, HTTP/2 Multiplexing, HPACK, HTTP/3 QUIC, HOL Blocking',
    domain: '02-network-protocols',
    subdomain: 'http-1-2-3-quic',
    difficulty: 3,
    frequency: 5,
    elevatorPitch:
      'HTTP/1.1은 텍스트 기반 요청/응답과 지속 연결을, HTTP/2는 하나의 TCP 연결 위에서 스트림을 다중화하고 헤더를 압축하며, HTTP/3는 QUIC(UDP) 위에서 TCP의 HOL 블로킹을 없앤다.',
    whyNeeded:
      '프로토콜 버전에 따라 성능 병목이 달라진다. 도메인 샤딩·스프라이트 같은 HTTP/1.1 최적화가 HTTP/2에서는 역효과가 날 수 있고, HTTP/3는 네트워크 전환과 손실 복구에서 이점이 있다.',
    mechanismMd: `1. **HTTP/1.1**: 사람이 읽는 텍스트 메시지. keep-alive로 연결을 재사용하지만 파이프라이닝은 HOL 블로킹과 프록시 호환 문제로 거의 쓰이지 않는다. 브라우저는 도메인당 6개 안팎의 연결을 연다.
2. **HTTP/2**: 바이너리 프레이밍, 하나의 연결에 여러 스트림, 스트림별 흐름 제어, HPACK 헤더 압축, 서버 푸시(사실상 폐기). TCP 순서 보장 때문에 패킷 하나가 유실되면 모든 스트림이 막히는 TCP-level HOL 블로킹이 남는다.
3. **HTTP/3**: QUIC은 UDP 위에 신뢰성·혼잡 제어를 구현하고, 스트림별 독립 복구로 HOL 블로킹을 줄인다. 0-RTT/1-RTT 연결 수립, 연결 마이그레이션, TLS 1.3 통합이 특징이다.
4. **협상**: HTTP/2는 ALPN(h2), HTTP/3는 Alt-Svc와 HTTPS DNS 레코드로 발견한다. 클라이언트는 보통 HTTP/1.1 → h2 → h3 순으로 시도한다.
5. **캐싱**: 버전과 무관하게 Cache-Control, ETag, Vary가 핵심이다.`,
    comparisonMd: `| 구분 | HTTP/1.1 | HTTP/2 | HTTP/3 |
| :--- | :--- | :--- | :--- |
| 전송 | TCP | TCP | QUIC/UDP |
| 다중화 | 제한적(연결 여러 개) | 스트림 다중화 | 스트림 독립 |
| HOL 블로킹 | 연결 단위 | TCP 레벨 | 대부분 완화 |
| 헤더 | 텍스트 반복 | HPACK | QPACK |
| 연결 수립 | TCP+TLS | TCP+TLS | QUIC 1-RTT/0-RTT |`,
    codeExampleMd: `\`\`\`bash
curl -I --http2 https://example.com
curl -I --http3 https://example.com
# ALPN 협상 확인
openssl s_client -connect example.com:443 -alpn h2,http/1.1
\`\`\`

HTTP/2에서는 도메인 샤딩보다 하나의 연결을 쓰는 편이 낫다. HTTP/3는 패킷 손실이 잦은 모바일 네트워크에서 체감 이점이 크다.`,
    misconceptions: [
      {
        wrong: 'HTTP/2는 TCP HOL 블로킹을 완전히 없앤다.',
        actual:
          '애플리케이션 레벨 다중화는 하지만 TCP 순서 보장 때문에 손실된 패킷이 있으면 모든 스트림이 기다린다. 이를 없앤 것은 HTTP/3/QUIC이다.',
        whyConfusing: '“멀티플렉싱”이라는 표현 때문이다.',
      },
      {
        wrong: 'HTTP/1.1 최적화(도메인 샤딩, 스프라이트)는 항상 유효하다.',
        actual:
          'HTTP/2에서는 추가 연결이 다중화 이점을 깨고, 캐시 효율도 나빠질 수 있다. 프로토콜에 맞춰 최적화를 바꿔야 한다.',
        whyConfusing: '오래된 성능 가이드가 그대로 돌아다니기 때문이다.',
      },
      {
        wrong: 'HTTP/3는 UDP라서 신뢰성이 없다.',
        actual:
          'QUIC이 UDP 위에 ACK, 재전송, 혼잡 제어를 구현한다. UDP는 기반 전송일 뿐이며 QUIC은 신뢰성을 제공한다.',
        whyConfusing: 'UDP의 특징을 QUIC에 그대로 적용하기 쉽다.',
      },
    ],
    edgeCasesMd: `- HTTP/2 서버 푸시는 브라우저 지원 중단으로 103 Early Hints가 대안이 되었다.
- HTTP/3는 일부 네트워크에서 UDP가 차단되어 TCP 폴백이 필요하다.
- QPACK은 헤더 블록 간 순서 의존성을 관리해 HOL 블로킹을 피한다.`,
    rubric: [
      'HTTP/1.1·2·3의 전송 계층과 다중화 방식을 비교했는가',
      'TCP-level HOL 블로킹과 QUIC의 스트림 독립 복구를 설명했는가',
      '프로토콜 버전에 따라 최적화 전략이 달라지는 예를 들었는가',
    ],
    tags: ['network', 'http', 'http2', 'http3', 'quic', 'performance'],
    sources: [
      { repo: 'yangshun/front-end-interview-handbook', path: 'questions/network-questions.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    prerequisites: ['net.tcp-handshake-teardown'],
    related: ['net.tls-https', 'fe.web-performance-cwv'],
  },
  {
    id: 'net.tls-https',
    title: 'TLS 1.3 핸드셰이크와 HTTPS',
    englishTerm: 'TLS 1.3, HTTPS, Certificate, Key Exchange, AEAD, Forward Secrecy',
    domain: '02-network-protocols',
    subdomain: 'dns-tls-https',
    difficulty: 4,
    frequency: 5,
    elevatorPitch:
      'TLS는 인증서로 서버 신원을 확인하고, (EC)DHE로 세션 키를 합의한 뒤 AEAD로 암호화·무결성을 제공하는 전송 계층 보안 프로토콜이다. HTTPS는 HTTP를 TLS 위에 올린 것이다.',
    whyNeeded:
      '도청·변조·중간자 공격을 막으려면 암호화만으로는 부족하고 신원 인증과 키 합의가 필요하다. TLS 1.3의 1-RTT/0-RTT, forward secrecy, 인증서 체인을 이해해야 HTTPS 장애와 보안 설정을 다룰 수 있다.',
    mechanismMd: `1. **ClientHello**: 지원 TLS 버전, 암호 스위트, key_share, SNI를 보낸다.
2. **ServerHello**: 선택한 암호 스위트와 key_share를 보내고, 이 시점부터 핸드셰이크 트래픽 키가 파생된다.
3. **인증서와 CertificateVerify**: 서버 인증서 체인과 핸드셰이크 서명을 보내 신원을 증명한다.
4. **Finished**: 양쪽이 핸드셰이크 전체의 해시로 키를 검증한다. TLS 1.3은 기본 1-RTT다.
5. **애플리케이션 데이터**: AEAD(AES-GCM/ChaCha20-Poly1305)로 암호화와 무결성을 동시에 제공한다.
6. **Key Exchange**: ECDHE는 임시 키를 사용해 forward secrecy를 제공한다. 서버 개인키가 유출되어도 과거 세션은 복호화할 수 없다.
7. **0-RTT**: 이전 세션 티켓으로 첫 요청을 즉시 보낼 수 있지만 replay 공격 위험이 있어 멱등 요청에만 제한해야 한다.
8. **인증서 검증**: 체인, 만료, 도메인 이름(SAN), 폐기 상태(OCSP/CRL), 신뢰 루트를 확인한다.`,
    comparisonMd: `| 구분 | TLS 1.2 | TLS 1.3 |
| :--- | :--- | :--- |
| 핸드셰이크 | 2-RTT | 1-RTT (0-RTT 옵션) |
| 키 교환 | RSA/ECDHE 혼용 | ECDHE 전용 |
| 암호 | CBC/RC4 허용 | AEAD만 |
| Forward secrecy | 선택 | 기본 |
| 압축 | 허용 | 제거 |`,
    codeExampleMd: `\`\`\`bash
# 인증서 체인과 만료 확인
openssl s_client -connect example.com:443 -servername example.com -showcerts
# TLS 버전/암호 스위트 확인
openssl s_client -connect example.com:443 -tls1_3
# curl로 HTTP/2 + TLS 정보
curl -vI https://example.com
\`\`\`

운영에서는 HSTS, OCSP stapling, TLS 1.2+ 최소 버전, 안전한 암호 스위트를 사용한다.`,
    misconceptions: [
      {
        wrong: 'HTTPS는 콘텐츠를 암호화하므로 서버가 항상 안전하다.',
        actual:
          '전송 구간만 보호한다. 서버 측 취약점, XSS, 잘못된 인증서 검증, 0-RTT replay 등 다른 공격면은 남는다.',
        whyConfusing: '자물쇠 아이콘을 “사이트 전체 안전”으로 오해하기 쉽다.',
      },
      {
        wrong: 'TLS 1.3도 RSA 키 교환을 쓴다.',
        actual:
          'TLS 1.3은 (EC)DHE 기반 키 교환만 허용해 forward secrecy를 기본 제공한다. RSA는 서명 인증에만 쓰일 수 있다.',
        whyConfusing: 'TLS 1.2의 RSA 키 교환 방식과 혼동하기 쉽다.',
      },
      {
        wrong: '인증서가 유효하면 중간자 공격이 불가능하다.',
        actual:
          '클라이언트가 체인과 호스트명을 제대로 검증해야 한다. 사설 루트, 프록시, 잘못된 라이브러리 설정은 MITM을 가능하게 한다.',
        whyConfusing: '인증서 존재 자체를 검증 완료로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- SNI는 평문 ClientHello에 노출될 수 있어 ECH(Encrypted Client Hello)가 도입되고 있다.
- 인증서 자동 갱신(ACME) 실패는 만료 장애로 이어진다.
- 상호 TLS(mTLS)는 클라이언트 인증서까지 요구해 서비스 간 인증에 쓴다.`,
    rubric: [
      'TLS 1.3 핸드셰이크의 주요 메시지와 1-RTT 이유를 설명했는가',
      '인증서 검증과 키 교환의 역할을 구분했는가',
      'Forward secrecy와 0-RTT replay 위험을 설명했는가',
    ],
    tags: ['network', 'tls', 'https', 'certificate', 'encryption', 'security'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['sec.tls-pki-crypto', 'sec.oauth-oidc-jwt'],
  },
  {
    id: 'net.dns-resolution',
    title: 'DNS 재귀 해석과 캐싱',
    englishTerm: 'DNS Resolution, Recursive Resolver, Iterative Query, TTL, CNAME, DNSSEC',
    domain: '02-network-protocols',
    subdomain: 'dns-tls-https',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      'DNS는 도메인 이름을 IP 주소로 바꾸는 분산 계층 데이터베이스로, 스텁 리졸버 → 재귀 리졸버 → 루트/ TLD/권한 서버 순으로 질의하고 TTL 동안 결과를 캐시한다.',
    whyNeeded:
      '서비스 장애의 상당수가 DNS 전파·TTL·CNAME 체인에서 발생한다. 로드 밸런싱, CDN, 장애 조치, 이메일 인증 모두 DNS에 의존하므로 해석 순서와 캐시 동작을 알아야 한다.',
    mechanismMd: `1. 애플리케이션이 \`example.com\`을 요청하면 OS 스텁 리졸버가 \`/etc/resolv.conf\` 또는 시스템 설정의 재귀 리졸버에 질의한다.
2. 재귀 리졸버는 캐시에 없으면 루트 서버에 질의해 \`.com\` TLD 서버 목록을 받는다.
3. TLD 서버에서 \`example.com\` 권한 서버를 받고, 권한 서버에서 A/AAAA 레코드를 받는다.
4. 재귀 리졸버는 TTL 동안 응답을 캐시한다. TTL이 짧으면 변경은 빨리 퍼지지만 질의 부하가 커진다.
5. CNAME은 별칭을 연결한다. CNAME 체인이 길면 지연과 루프 위험이 있다.
6. DNSSEC는 레코드에 서명해 위·변조를 검증하지만 기밀성은 제공하지 않는다. DoH/DoT는 전송 구간 암호화를 제공한다.
7. 브라우저와 OS도 자체 DNS 캐시를 가지며, 서비스 워커·프록시 설정에 영향을 받는다.`,
    comparisonMd: `| 서버 | 역할 |
| :--- | :--- |
| 스텁 리졸버 | OS/앱의 첫 질의 |
| 재귀 리졸버 | 대신 반복 질의, 캐싱 |
| 루트 서버 | TLD 위치 안내 |
| TLD 서버 | 권한 서버 안내 |
| 권한 서버 | 실제 레코드 응답 |`,
    codeExampleMd: `\`\`\`bash
dig +trace example.com
dig example.com A
dig example.com MX
# TTL 확인
dig example.com A +noall +answer
# DNSSEC 검증
dig +dnssec example.com
\`\`\`

TTL을 300초로 낮추면 장애 조치가 빨라지지만 질의량이 늘어난다. 이전 TTL이 남아 있으므로 변경 전에 미리 낮춰 두어야 한다.`,
    misconceptions: [
      {
        wrong: 'DNS 변경은 즉시 모든 사용자에게 반영된다.',
        actual:
          '재귀 리졸버와 클라이언트 캐시에 이전 TTL이 남아 있다. 전파에 TTL만큼 걸릴 수 있다.',
        whyConfusing: '권한 서버 응답이 바뀌면 끝이라고 생각하기 쉽다.',
      },
      {
        wrong: 'CNAME은 IP 주소를 직접 가리킨다.',
        actual: 'CNAME은 다른 도메인 이름을 가리킨다. 최종 A/AAAA 레코드까지 추가 해석이 필요하다.',
        whyConfusing: '별칭도 주소처럼 보이기 때문이다.',
      },
      {
        wrong: 'DNSSEC는 DNS 질의를 암호화한다.',
        actual: 'DNSSEC는 응답의 무결성과 출처를 서명으로 검증한다. 기밀성은 DoH/DoT가 제공한다.',
        whyConfusing: '이름에 “SEC”이 들어가 암호화로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- negative caching은 NXDOMAIN 응답도 TTL만큼 캐시한다.
- CNAME을 zone apex에 두면 MX/TXT와 충돌할 수 있어 ALIAS/ANAME을 쓰는 DNS가 있다.
- split-horizon DNS는 내부/외부에 다른 응답을 준다. VPN 환경에서 자주 문제가 된다.`,
    rubric: [
      '재귀 질의와 반복 질의의 차이를 설명했는가',
      'TTL 캐싱이 변경 전파에 미치는 영향을 설명했는가',
      'DNSSEC와 DoH/DoT의 역할을 구분했는가',
    ],
    tags: ['network', 'dns', 'ttl', 'cdn', 'dnssec', 'resolver'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['net.tls-https', 'net.cdn-load-balancing'],
  },
  {
    id: 'net.epoll-io-multiplexing',
    title: 'I/O 멀티플렉싱: select · poll · epoll',
    englishTerm: 'I/O Multiplexing, select, poll, epoll, kqueue, Event Loop, Readiness',
    domain: '02-network-protocols',
    subdomain: 'socket-epoll-io',
    difficulty: 4,
    frequency: 4,
    elevatorPitch:
      'I/O 멀티플렉싱은 하나의 스레드가 여러 파일 디스크립터의 준비 상태를 감시해, 준비된 것만 처리함으로써 연결마다 스레드를 만들지 않고 대량 연결을 다루는 기법이다.',
    whyNeeded:
      'C10K 문제처럼 연결 수가 많아지면 연결당 스레드는 스택 메모리와 컨텍스트 스위치 비용으로 한계에 부딪힌다. epoll/kqueue 기반 이벤트 루프는 Node.js, Nginx, Redis 등 고성능 서버의 핵심이다.',
    mechanismMd: `1. **select**: fd_set 비트마스크를 매 호출마다 복사하고 FD_SETSIZE(보통 1024) 제한이 있다. O(n) 스캔.
2. **poll**: pollfd 배열로 fd 제한을 없앴지만 여전히 매 호출마다 전체 배열을 스캔한다.
3. **epoll**: \`epoll_create\`로 관심 목록을 커널에 등록하고, \`epoll_ctl\`로 추가/수정/삭제한다. \`epoll_wait\`는 준비된 이벤트만 반환한다.
4. **Level-triggered(LT)**: 준비 상태가 유지되는 동안 계속 이벤트가 온다. 읽지 않아도 다음 호출에서 다시 알려준다.
5. **Edge-triggered(ET)**: 상태 변화 시 한 번만 알려준다. 반드시 \`EAGAIN\`까지 읽거나 써야 하며, 그렇지 않으면 이벤트를 놓친다.
6. **epoll은 모든 fd에 대해 O(1)에 가깝게 동작**하지만, 등록/해제와 이벤트 처리 자체는 비용이 있다. 파일 fd는 epoll에서 항상 준비 상태로 간주되어 디스크 I/O에는 부적합하다.
7. **이벤트 루프**: 준비된 fd를 non-blocking으로 읽고, 콜백/코루틴을 재개한다. CPU-bound 작업이 루프를 막지 않도록 워커로 분리한다.`,
    comparisonMd: `| 구분 | select | poll | epoll |
| :--- | :--- | :--- | :--- |
| fd 제한 | FD_SETSIZE | 없음 | 없음 |
| 매 호출 복사 | 있음 | 있음 | 없음(등록 유지) |
| 이벤트 탐색 | O(n) | O(n) | 준비된 것만 |
| 트리거 | LT | LT | LT/ET |
| 플랫폼 | POSIX | POSIX | Linux |`,
    codeExampleMd: `\`\`\`c
int epfd = epoll_create1(0);
struct epoll_event ev = { .events = EPOLLIN | EPOLLET, .data.fd = listen_fd };
epoll_ctl(epfd, EPOLL_CTL_ADD, listen_fd, &ev);

struct epoll_event events[64];
while (1) {
  int n = epoll_wait(epfd, events, 64, -1);
  for (int i = 0; i < n; i++) {
    if (events[i].data.fd == listen_fd) accept_clients(epfd);
    else handle_read(events[i].data.fd); // EAGAIN까지 읽기
  }
}
\`\`\``,
    misconceptions: [
      {
        wrong: 'epoll을 쓰면 어떤 I/O든 빨라진다.',
        actual:
          '네트워크 소켓의 준비 상태 감시에 적합하다. 디스크 파일은 항상 ready로 취급되어 epoll 이점이 없고, 비동기 파일 I/O는 io_uring/AIO가 필요하다.',
        whyConfusing: '“고성능 I/O = epoll”로 일반화하기 쉽다.',
      },
      {
        wrong: 'Edge-triggered는 Level-triggered보다 항상 좋다.',
        actual:
          'ET는 EAGAIN까지 읽는 규율이 필요하고 구현 실수가 많다. LT는 단순하고 안전하다. 처리량과 정확성 요구에 따라 선택한다.',
        whyConfusing: '이벤트가 적게 와서 빠르다고 생각하기 쉽다.',
      },
      {
        wrong: '이벤트 루프는 멀티코어를 자동으로 활용한다.',
        actual:
          '한 루프는 한 스레드에서 실행된다. 코어를 활용하려면 여러 워커/프로세스로 샤딩하거나 스레드 풀을 붙여야 한다.',
        whyConfusing: '비동기 = 병렬로 오해하기 쉽다.',
      },
    ],
    edgeCasesMd: `- \`accept\`한 소켓은 non-blocking으로 설정해야 이벤트 루프가 멈추지 않는다.
- \`EPOLLONESHOT\`은 이벤트를 한 번만 받아 스레드 풀에서 안전하게 처리할 때 쓴다.
- thundering herd를 줄이려면 \`SO_REUSEPORT\`나 \`EPOLLEXCLUSIVE\`를 고려한다.`,
    rubric: [
      'select/poll/epoll의 확장성 차이를 설명했는가',
      'LT와 ET의 차이와 ET 사용 시 주의점을 설명했는가',
      '이벤트 루프가 CPU-bound 작업에 취약한 이유를 설명했는가',
    ],
    tags: ['network', 'epoll', 'io-multiplexing', 'event-loop', 'nginx', 'c10k'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['js.event-loop-microtask-macrotask', 'net.tcp-congestion-control'],
  },
  {
    id: 'net.cdn-load-balancing',
    title: 'CDN과 로드 밸런싱',
    englishTerm: 'CDN, Edge Cache, Load Balancer, L4/L7, Consistent Hashing, Health Check',
    domain: '02-network-protocols',
    subdomain: 'cdn-load-balancing',
    difficulty: 3,
    frequency: 4,
    elevatorPitch:
      'CDN은 사용자와 가까운 엣지에 콘텐츠를 캐시해 지연과 원본 부하를 줄이고, 로드 밸런서는 여러 서버에 트래픽을 분산해 처리량과 가용성을 높인다.',
    whyNeeded:
      '단일 서버는 지리적 지연과 장애에 취약하다. CDN 캐시 키·TTL·무효화와 L4/L7 분산 알고리즘을 이해해야 성능과 장애 대응을 설계할 수 있다.',
    mechanismMd: `1. **DNS/CDN 라우팅**: 사용자 DNS 질의에 가장 가까운 엣지 IP를 반환하거나 Anycast로 같은 IP를 여러 위치에 광고한다.
2. **캐시 키**: URL, Host, Vary 헤더, 쿼리 문자열 등으로 구성된다. 불필요한 쿠키/쿼리가 키에 들어가면 캐시 적중률이 떨어진다.
3. **TTL과 무효화**: \`Cache-Control: s-maxage\`, \`stale-while-revalidate\`를 사용한다. purge는 전 세계 엣지에 전파되는 데 시간이 걸린다.
4. **L4 LB**: TCP/UDP 5-tuple 기준으로 연결을 분산한다. 빠르지만 HTTP 내용을 보지 못한다.
5. **L7 LB**: Host/Path/Header 기반 라우팅, TLS 종료, 재시도, 서킷 브레이킹이 가능하다. 대신 연결을 종료하고 다시 맺는 비용이 있다.
6. **알고리즘**: round robin, least connections, weighted, IP hash, consistent hashing. 상태 저장 서비스는 세션 친화성이나 공유 저장소가 필요하다.
7. **헬스 체크**: shallow(포트 응답)와 deep(의존성 포함)을 구분한다. 너무 민감하면 연쇄 장애, 너무 둔하면 오래된 서버로 트래픽이 간다.`,
    comparisonMd: `| 구분 | L4 LB | L7 LB |
| :--- | :--- | :--- |
| 기준 | IP/포트/프로토콜 | HTTP 경로/헤더 |
| TLS | 통과 가능 | 종료/재암호화 |
| 라우팅 | 단순 | 콘텐츠 기반 |
| 비용 | 낮음 | 높음 |`,
    codeExampleMd: `\`\`\`nginx
upstream app {
  least_conn;
  server 10.0.0.1:3000 max_fails=3 fail_timeout=10s;
  server 10.0.0.2:3000 max_fails=3 fail_timeout=10s;
}

location /api/ {
  proxy_pass http://app;
  proxy_next_upstream error timeout http_502;
}
\`\`\`

CDN 캐시 적중률을 높이려면 정적 자산에 콘텐츠 해시 파일명을 붙이고, HTML은 짧은 TTL + 재검증을 사용한다.`,
    misconceptions: [
      {
        wrong: 'CDN은 정적 파일만 캐시한다.',
        actual:
          '동적 응답도 캐시할 수 있다. API 응답에 s-maxage와 Vary를 적절히 설정하면 엣지 캐시가 가능하다. 다만 개인화·인증 응답은 주의해야 한다.',
        whyConfusing: '이미지/JS 캐시로만 배우기 쉽다.',
      },
      {
        wrong: '로드 밸런서는 트래픽을 균등하게 나눈다.',
        actual:
          'least connections, weighted, consistent hashing 등 목적에 따라 다르다. 요청 비용이 다르면 균등 분배가 오히려 불균형을 만든다.',
        whyConfusing: '“밸런싱 = 균등”으로 생각하기 쉽다.',
      },
      {
        wrong: 'CDN purge는 즉시 전 세계에 반영된다.',
        actual:
          '엣지 노드와 중간 캐시에 전파되는 데 시간이 걸릴 수 있다. 버전드 URL이 더 안전하다.',
        whyConfusing: '중앙 저장소의 삭제처럼 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- CDN이 \`Vary: Accept-Encoding\`을 무시하면 압축/비압축 응답이 섞일 수 있다.
- 웹소켓/SSE는 CDN의 idle timeout과 버퍼링 설정에 영향을 받는다.
- consistent hashing은 노드 추가/제거 시 키 재배치를 줄이지만 가상 노드가 필요하다.`,
    rubric: [
      'CDN 캐시 키와 TTL/무효화 전략을 설명했는가',
      'L4와 L7 로드 밸런서의 차이를 설명했는가',
      'least connections/consistent hashing의 적용 상황을 설명했는가',
    ],
    tags: ['network', 'cdn', 'load-balancing', 'caching', 'nginx', 'availability'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['net.dns-resolution', 'fe.web-performance-cwv', 'be.resilience-patterns'],
  },
  {
    id: 'net.websocket-sse',
    title: 'WebSocket과 Server-Sent Events',
    englishTerm: 'WebSocket, SSE, Full-duplex, Unidirectional Stream, Heartbeat, Reconnection',
    domain: '02-network-protocols',
    subdomain: 'http-1-2-3-quic',
    difficulty: 3,
    frequency: 3,
    elevatorPitch:
      'WebSocket은 HTTP 업그레이드 후 양방향 메시지를 주고받는 지속 연결이고, SSE는 HTTP 응답 스트림으로 서버→클라이언트 단방향 이벤트를 보내는 단순한 방식이다.',
    whyNeeded:
      '채팅·협업 편집은 양방향 지연이 중요하고, 알림·진행률·LLM 토큰 스트리밍은 서버→클라이언트 단방향이면 충분하다. SSE는 프록시/재연결/텍스트 프로토콜이 단순해 운영 부담이 적다.',
    mechanismMd: `1. **WebSocket**: 클라이언트가 \`Upgrade: websocket\`과 \`Sec-WebSocket-Key\`를 보내면 서버가 \`101 Switching Protocols\`로 응답한다. 이후 프레임 단위 양방향 통신을 한다.
2. WebSocket은 HTTP/1.1 업그레이드 기반이며, HTTP/2에서는 RFC 8441 extended CONNECT로 다중화할 수 있다. 프록시가 업그레이드를 막는 경우가 있다.
3. **SSE**: 서버가 \`Content-Type: text/event-stream\`으로 응답하고 \`data:\`, \`event:\`, \`id:\`, \`retry:\` 형식의 이벤트를 보낸다.
4. 브라우저 EventSource는 자동 재연결과 \`Last-Event-ID\` 기반 재개를 지원한다. 단, POST 본문을 보낼 수 없고 단방향이다.
5. **하트비트**: 프록시 idle timeout을 피하기 위해 주기적 ping/comment를 보낸다.
6. **확장**: 여러 서버로 수평 확장하려면 Redis pub/sub 같은 백엔드로 연결 간 메시지를 fan-out해야 한다.`,
    comparisonMd: `| 구분 | WebSocket | SSE |
| :--- | :--- | :--- |
| 방향 | 양방향 | 단방향(서버→클라) |
| 프로토콜 | 별도 프레임 | HTTP 텍스트 |
| 재연결 | 직접 구현 | EventSource 자동 |
| 바이너리 | 지원 | 텍스트만 |
| 프록시 호환 | 업그레이드 필요 | 일반 HTTP |`,
    codeExampleMd: `\`\`\`ts
// SSE 서버 예시 (Elysia/Bun)
app.get('/events', ({ set }) => {
  set.headers['content-type'] = 'text/event-stream';
  set.headers['cache-control'] = 'no-cache';
  const stream = new ReadableStream({
    start(controller) {
      const timer = setInterval(() => {
        controller.enqueue(\`data: \${JSON.stringify({ now: Date.now() })}\\n\\n\`);
      }, 1000);
      return () => clearInterval(timer);
    },
  });
  return new Response(stream);
});
\`\`\``,
    misconceptions: [
      {
        wrong: 'SSE는 HTTP/2에서 동작하지 않는다.',
        actual:
          'SSE는 일반 HTTP 응답 스트림이므로 HTTP/2에서도 동작한다. 다만 브라우저/프록시의 연결 수와 버퍼링 설정을 확인해야 한다.',
        whyConfusing: '오래된 HTTP/1.1 예제만 보기 쉽다.',
      },
      {
        wrong: 'WebSocket은 자동 재연결을 제공한다.',
        actual:
          'WebSocket API는 재연결을 자동으로 하지 않는다. 지수 백오프, 하트비트, 메시지 재전송을 직접 구현해야 한다.',
        whyConfusing: 'SSE의 EventSource 자동 재연결과 혼동하기 쉽다.',
      },
      {
        wrong: '양방향 통신에는 항상 WebSocket이 정답이다.',
        actual:
          '서버→클라이언트 스트리밍만 필요하면 SSE가 더 단순하고 프록시 친화적이다. 요청/응답 패턴은 일반 HTTP로 충분하다.',
        whyConfusing: '“실시간 = WebSocket”으로 생각하기 쉽다.',
      },
    ],
    edgeCasesMd: `- 로드 밸런서의 idle timeout보다 짧게 하트비트를 보낸다.
- 모바일 백그라운드에서는 연결이 끊기므로 재개·동기화 전략이 필요하다.
- SSE는 브라우저 연결 수 제한(HTTP/1.1 도메인당 6개)에 영향을 받을 수 있다.`,
    rubric: [
      'WebSocket 업그레이드와 SSE 이벤트 스트림의 차이를 설명했는가',
      '자동 재연결과 하트비트 필요성을 설명했는가',
      '수평 확장 시 fan-out이 필요한 이유를 설명했는가',
    ],
    tags: ['network', 'websocket', 'sse', 'realtime', 'streaming'],
    sources: [
      { repo: 'the-book-of-secret-knowledge', path: 'README.md' },
      { repo: 'huihut/interview', path: 'README.md' },
    ],
    related: ['net.http-versions', 'be.messaging-queues'],
  },
];
