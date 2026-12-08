# 보안 & 암호학

> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 7개 · 2026-12-08

## 목차

1. [SQL 주입과 파라미터화](#sql-주입과-파라미터화)
2. [XSS(Cross-Site Scripting)](#xss-cross-site-scripting)
3. [세션과 쿠키 보안](#세션과-쿠키-보안)
4. [리눅스 서버 보안 강화](#리눅스-서버-보안-강화)
5. [CSRF와 CORS, Same-Origin Policy](#csrf와-cors-same-origin-policy)
6. [OAuth 2.0 · OIDC · JWT](#oauth-2-0-oidc-jwt)
7. [해시·대칭키·공개키와 인증서](#해시-대칭키-공개키와-인증서)

---

## SQL 주입과 파라미터화

- **ID**: `sec.sql-injection` · **난이도**: ★★☆☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: SQL Injection, Prepared Statement, Parameterized Query, ORM, Least Privilege

### 1. 한 줄 핵심 정의

SQL 주입은 사용자 입력이 SQL 문자열에 그대로 이어 붙어 쿼리 구조를 바꾸는 취약점이며, 파라미터화된 쿼리와 최소 권한으로 막는다.

### 2. 왜 필요한가

인증 우회, 데이터 유출·변조, 원격 명령 실행으로 이어지는 고전적이지만 여전히 치명적인 취약점이다. ORM을 써도 raw SQL을 잘못 쓰면 발생한다.

### 3. 내부 동작 메커니즘

1. 취약한 코드: `SELECT * FROM users WHERE email = '${email}' AND password = '${password}'`.
2. 입력 `' OR '1'='1`이 들어가면 조건이 항상 참이 되어 인증을 우회한다.
3. **파라미터화**: 쿼리 구조를 먼저 컴파일하고 값은 별도 바인딩한다. 값은 데이터로만 취급되어 구조를 바꾸지 못한다.
4. prepared statement는 DB 드라이버/서버가 지원하며, 문자열 보간은 파라미터화가 아니다.
5. ORM도 raw query, `whereRaw`, 동적 컬럼/정렬에 사용자 입력을 넣으면 취약하다.
6. **최소 권한**: 애플리케이션 DB 계정에 DROP/파일 접근 권한을 주지 않는다. 오류 메시지에 스키마를 노출하지 않는다.
7. **2차 주입**: 저장된 값이 나중에 동적 SQL로 재사용될 때 발생한다. 저장 시점이 아니라 실행 시점의 파라미터화가 중요하다.

### 4. 비교와 트레이드오프

| 방식 | 안전성 | 비고 |
| :--- | :--- | :--- |
| 문자열 연결 | 취약 | 절대 금지 |
| prepared statement | 안전 | 값 바인딩 |
| ORM | 대체로 안전 | raw API 주의 |
| stored procedure | 조건부 | 내부 동적 SQL 주의 |

### 5. 코드 예시

```ts
// 취약
const sql = `SELECT * FROM users WHERE email = '${email}'`;
db.query(sql);

// 안전: 파라미터 바인딩
db.query('SELECT * FROM users WHERE email = ?', [email]);

// 동적 정렬은 허용 목록으로 제한
const sort = allowedSorts.has(input.sort) ? input.sort : 'created_at';
db.query(`SELECT * FROM users ORDER BY ${sort} LIMIT ?`, [limit]);
```

### 6. 흔한 오개념

- **오개념**: ORM을 쓰면 SQL 주입이 불가능하다.
  - **실제**: ORM의 raw query, 문자열 기반 where, 동적 컬럼/정렬에서 주입이 발생할 수 있다. 값은 항상 바인딩해야 한다.
- **오개념**: 입력에서 따옴표를 제거하면 안전하다.
  - **실제**: 블랙리스트 필터는 우회된다. 인코딩/이스케이프 방식도 DB와 문맥에 따라 다르다. 파라미터화가 근본 해법이다.
- **오개념**: 에러 메시지를 숨기면 주입을 막을 수 있다.
  - **실제**: 에러 숨기기는 정보 노출을 줄일 뿐 주입 자체를 막지 않는다. blind SQL injection은 에러 없이도 동작한다.

### 7. 엣지 케이스

- `IN (?, ?, ?)`처럼 동적 개수는 플레이스홀더를 안전하게 생성해야 한다.
- 테이블/컬럼 이름은 바인딩할 수 없어 허용 목록으로 검증한다.
- SQLite `PRAGMA`, PostgreSQL `COPY` 같은 기능은 권한 제한이 중요하다.

### 8. 인출 체크포인트

- [ ] 문자열 연결이 왜 쿼리 구조를 바꾸는지 설명했는가
- [ ] prepared statement/파라미터 바인딩이 방어하는 원리를 설명했는가
- [ ] 동적 식별자와 최소 권한의 필요성을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## XSS(Cross-Site Scripting)

- **ID**: `sec.xss` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: XSS, Stored/Reflected/DOM-based XSS, Output Encoding, CSP, Sanitization

### 1. 한 줄 핵심 정의

XSS는 공격자가 웹 페이지에 악성 스크립트를 주입해 다른 사용자의 브라우저에서 실행시키는 취약점으로, 저장형·반사형·DOM 기반으로 나뉜다.

### 2. 왜 필요한가

브라우저는 페이지의 스크립트에 큰 권한을 준다. 쿠키 탈취, 세션 하이재킹, 피싱, 키로깅으로 이어지므로 출력 인코딩·CSP·쿠키 속성 같은 다층 방어가 필요하다.

### 3. 내부 동작 메커니즘

1. **저장형(Stored)**: 게시글/댓글에 스크립트를 저장해 다른 사용자가 열람할 때 실행된다. 영향 범위가 가장 넓다.
2. **반사형(Reflected)**: URL 파라미터 등 요청 값이 응답 HTML에 그대로 반영될 때 실행된다. 피싱 링크로 유도한다.
3. **DOM 기반**: 서버를 거치지 않고 `innerHTML`, `document.write`, `eval`, `location` 등 클라이언트 코드가 위험한 싱크에 데이터를 넣을 때 발생한다.
4. **방어 1: 출력 인코딩**: HTML 본문, 속성, JS, URL, CSS 등 문맥별로 인코딩한다. React의 JSX는 기본적으로 이스케이프하지만 `dangerouslySetInnerHTML`은 예외다.
5. **방어 2: CSP**: `script-src 'self'`와 nonce/hash로 인라인 스크립트를 제한한다. `unsafe-inline`은 XSS 방어를 약화시킨다.
6. **방어 3: Sanitization**: 사용자 HTML을 허용해야 하면 DOMPurify 같은 검증된 라이브러리로 허용 목록 기반 정제를 한다.
7. **방어 4: 쿠키**: `HttpOnly`, `Secure`, `SameSite`로 스크립트 접근과 CSRF 위험을 줄인다.

### 4. 비교와 트레이드오프

| 유형 | 저장 위치 | 실행 시점 | 대표 방어 |
| :--- | :--- | :--- | :--- |
| Stored | 서버 DB | 다른 사용자 열람 | 출력 인코딩, sanitize |
| Reflected | 요청/응답 | 링크 클릭 | 인코딩, 입력 검증 |
| DOM | 클라이언트 | JS 실행 | 안전한 sink, CSP |

### 5. 코드 예시

```tsx
// 위험: 사용자 입력을 HTML로 주입
<div dangerouslySetInnerHTML={{ __html: comment }} />

// 안전: 텍스트로 렌더링 (React가 이스케이프)
<div>{comment}</div>

// HTML이 꼭 필요하면 서버/클라이언트에서 허용 목록 기반 정제
import DOMPurify from 'dompurify';
const safe = DOMPurify.sanitize(comment, { ALLOWED_TAGS: ['b', 'i', 'a'] });
```

`Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-...'; object-src 'none'`를 함께 적용한다.

### 6. 흔한 오개념

- **오개념**: React를 쓰면 XSS가 발생하지 않는다.
  - **실제**: JSX 텍스트 보간은 안전하지만 `dangerouslySetInnerHTML`, `href={userInput}`, 직접 DOM 조작은 취약할 수 있다.
- **오개념**: 입력 검증만 하면 XSS를 막을 수 있다.
  - **실제**: 같은 데이터가 여러 문맥(HTML, 속성, JS, URL)에 들어갈 수 있어 출력 시점의 문맥별 인코딩이 핵심이다. 저장 시 검증만으로는 부족하다.
- **오개념**: CSP만 있으면 XSS가 불가능하다.
  - **실제**: CSP는 심층 방어다. nonce/hash 없는 CSP, 허용된 CDN의 취약점, DOM XSS 등 우회 경로가 있다.

### 7. 엣지 케이스

- `javascript:` URL은 `<a href>`에 들어가면 실행될 수 있다. URL 스킴을 검증한다.
- SVG/MathML은 HTML과 다른 파싱 규칙으로 필터를 우회할 수 있다.
- DOM clobbering은 전역 변수를 덮어써 스크립트 동작을 바꾼다.

### 8. 인출 체크포인트

- [ ] 저장형/반사형/DOM 기반 XSS를 구분했는가
- [ ] 문맥별 출력 인코딩이 필요한 이유를 설명했는가
- [ ] CSP·HttpOnly·sanitization을 심층 방어로 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 세션과 쿠키 보안

- **ID**: `sec.session-cookie` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Session, Cookie, HttpOnly, Secure, SameSite, Session Fixation, CSRF

### 1. 한 줄 핵심 정의

세션은 서버가 인증 상태를 저장하고 쿠키에는 세션 식별자만 두는 방식이며, HttpOnly·Secure·SameSite와 세션 회전으로 탈취·고정·CSRF 위험을 줄인다.

### 2. 왜 필요한가

쿠키 속성 하나만 빠져도 XSS/CSRF/도청에 노출된다. 세션 저장소, 만료, 로그아웃, 다중 기기 정책을 이해해야 안전한 로그인을 구현할 수 있다.

### 3. 내부 동작 메커니즘

1. 로그인 성공 시 서버가 무작위 세션 ID를 생성하고 저장소(메모리/Redis/DB)에 사용자 정보와 만료를 기록한다.
2. 쿠키에는 세션 ID만 담는다. `HttpOnly`는 JS 접근을 막고, `Secure`는 HTTPS에서만 전송하며, `SameSite=Lax/Strict`는 교차 사이트 전송을 제한한다.
3. `Domain`은 쿠키가 전송될 호스트 범위, `Path`는 경로 범위다. `__Host-` 접두사는 Secure/Path=/Domain 없음을 강제한다.
4. **세션 고정(Session Fixation)**: 로그인 전 공격자가 심은 세션 ID를 로그인 후에도 유지하면 탈취된다. 로그인 성공 시 세션 ID를 회전한다.
5. **만료**: 절대 만료와 유휴 만료를 함께 둔다. 로그아웃 시 서버 저장소에서 삭제한다.
6. **CSRF**: 쿠키 자동 전송을 이용하므로 SameSite + CSRF 토큰/Origin 검증을 함께 사용한다.
7. **분산 세션**: Redis 등 공유 저장소에 두고, 장애 시 세션 유실/재로그인 정책을 정한다.

### 4. 비교와 트레이드오프

| 저장 위치 | XSS 위험 | CSRF 위험 | 서버 상태 |
| :--- | :--- | :--- | :--- |
| HttpOnly 쿠키 세션 | 낮음 | 있음(방어 필요) | 있음 |
| localStorage JWT | 높음 | 낮음 | 없음 |
| 메모리 JWT | 낮음 | 낮음 | 없음(새로고침 시 재로그인) |

### 5. 코드 예시

```ts
setCookie(ctx, 'session', sessionId, {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
  maxAge: 60 * 60 * 24 * 7,
});
```

로그인 성공 시 `session.regenerate()`로 ID를 회전하고, 로그아웃 시 서버 저장소에서 세션을 삭제한다.

### 6. 흔한 오개념

- **오개념**: HttpOnly 쿠키는 CSRF도 막아 준다.
  - **실제**: HttpOnly는 JS가 쿠키를 읽는 것을 막을 뿐, 브라우저가 요청에 자동으로 붙이는 것은 막지 않는다. CSRF는 SameSite/토큰으로 막아야 한다.
- **오개념**: 세션 ID가 길면 세션 고정 공격이 불가능하다.
  - **실제**: 공격자가 자신의 세션 ID를 피해자에게 심을 수 있으면 길이와 무관하게 고정된다. 로그인 시 ID 회전이 필요하다.
- **오개념**: SameSite=Strict가 항상 최선이다.
  - **실제**: 외부 링크로 들어올 때 쿠키가 전송되지 않아 로그인 상태가 풀린 것처럼 보일 수 있다. UX와 보안 요구에 따라 Lax를 선택한다.

### 7. 엣지 케이스

- 서브도메인이 많으면 쿠키 Domain 범위와 세션 공유 정책을 신중히 정한다.
- `__Host-` 접두사는 Domain 미설정, Path=/, Secure를 강제해 쿠키 고정을 줄인다.
- 모바일 앱/CLI는 쿠키 대신 Bearer 토큰과 보안 저장소를 사용한다.

### 8. 인출 체크포인트

- [ ] HttpOnly/Secure/SameSite의 역할을 각각 설명했는가
- [ ] 세션 고정 공격과 로그인 시 ID 회전을 설명했는가
- [ ] 세션 저장소와 로그아웃/만료 정책을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 리눅스 서버 보안 강화

- **ID**: `sec.linux-hardening` · **난이도**: ★★★☆☆ · **빈출**: 3/5 · **품질**: curated
- **English**: Least Privilege, SSH Hardening, Firewall, SELinux/AppArmor, seccomp, Audit

### 1. 한 줄 핵심 정의

리눅스 보안 강화는 최소 권한·최소 노출·변경 추적을 원칙으로 SSH, 권한, 방화벽, MAC, 커널 제한, 감사를 계층적으로 적용하는 작업이다.

### 2. 왜 필요한가

기본 설정은 편의를 위해 넓은 권한과 서비스를 허용한다. 침해 사고의 영향 범위를 줄이고 재발을 막으려면 계층별 하드닝과 감사가 필요하다.

### 3. 내부 동작 메커니즘

1. **계정/권한**: root 원격 로그인 금지, sudo 최소화, 서비스 계정은 nologin, 파일 권한 최소화.
2. **SSH**: 키 인증만 허용, 비밀번호 로그인 비활성화, `PermitRootLogin no`, 포트 변경은 보안 효과가 제한적이지만 로그 노이즈를 줄인다. fail2ban/rate limit.
3. **방화벽**: 기본 거부, 필요한 포트만 허용. nftables/ufw. 클라우드 보안 그룹과 함께 관리.
4. **MAC**: SELinux/AppArmor로 프로세스가 접근할 수 있는 파일/네트워크를 제한한다. enforcing 모드에서 정책을 검증한다.
5. **seccomp**: 컨테이너/서비스가 사용할 syscall을 제한해 공격 표면을 줄인다.
6. **업데이트**: 커널/OpenSSL 등 취약점 패치. 재부팅 없는 라이브 패치도 고려.
7. **감사**: auditd, journald, 파일 무결성(AIDE), 로그인 기록, 비정상 프로세스/네트워크 모니터링.
8. **비밀 관리**: 환경변수/파일에 평문 키를 두지 않고 secret manager/권한 제한 파일을 사용한다.

### 4. 비교와 트레이드오프

| 계층 | 도구 | 막는 것 |
| :--- | :--- | :--- |
| 권한 | sudo, chmod | 권한 상승 |
| 네트워크 | nftables | 불필요 노출 |
| MAC | SELinux/AppArmor | 프로세스 횡이동 |
| syscall | seccomp | 커널 공격면 |
| 감사 | auditd | 탐지/추적 |

### 5. 코드 예시

```bash
# SSH 하드닝 예
/etc/ssh/sshd_config:
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes
AllowUsers deploy

# 방화벽 기본 거부
ufw default deny incoming
ufw allow 22/tcp
ufw enable
```

SELinux는 `getenforce`, `ausearch -m avc`로 상태와 거부 로그를 확인한다.

### 6. 흔한 오개념

- **오개념**: SSH 포트를 바꾸면 보안이 크게 좋아진다.
  - **실제**: 스캔 노이즈는 줄지만 인증 강화가 본질이다. 키 인증, root 금지, rate limit이 더 중요하다.
- **오개념**: 방화벽만 있으면 내부 침해는 막을 수 있다.
  - **실제**: 내부 프로세스가 이미 실행 중이면 방화벽 밖 연결도 가능하다. MAC, seccomp, 최소 권한이 함께 필요하다.
- **오개념**: SELinux는 끄는 것이 안정적이다.
  - **실제**: 끄면 권한 상승/횡이동 방어가 사라진다. permissive로 로그를 확인하며 정책을 맞추는 것이 좋다.

### 7. 엣지 케이스

- 컨테이너는 호스트 커널을 공유하므로 seccomp/AppArmor/capabilities 제한이 중요하다.
- 감사 로그가 너무 많으면 디스크가 차고 중요한 이벤트를 놓친다. 보존/회전 정책이 필요하다.
- 비밀키 파일 권한과 프로세스 덤프 노출을 함께 점검한다.

### 8. 인출 체크포인트

- [ ] 최소 권한 원칙을 계정/서비스/파일 권한에 적용해 설명했는가
- [ ] SSH·방화벽·MAC·seccomp의 계층적 역할을 설명했는가
- [ ] 감사 로그와 패치의 필요성을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## CSRF와 CORS, Same-Origin Policy

- **ID**: `sec.csrf-cors` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: CSRF, Same-Origin Policy, CORS, Preflight, SameSite Cookie, CSRF Token

### 1. 한 줄 핵심 정의

SOP는 다른 출처의 읽기를 제한하고, CORS는 서버가 허용한 출처에 한해 그 제한을 완화하며, CSRF는 사용자의 인증 쿠키를 이용해 의도치 않은 상태 변경 요청을 보내는 공격이다.

### 2. 왜 필요한가

CORS 설정 오류는 데이터 노출로, CSRF 방어 누락은 계정 탈취로 이어진다. “CORS는 보안 기능이 아니라 브라우저 읽기 제어”라는 점을 정확히 알아야 한다.

### 3. 내부 동작 메커니즘

1. **Origin**: scheme + host + port. 셋 중 하나라도 다르면 다른 출처다.
2. **SOP**: 스크립트가 다른 출처의 응답을 읽는 것을 제한한다. `<img>`, `<script>` 같은 리소스 로드는 가능하지만 내용을 읽는 것은 제한된다.
3. **CORS simple request**: GET/HEAD/POST + 제한된 헤더/Content-Type이면 preflight 없이 보내고, 응답의 `Access-Control-Allow-Origin`을 확인한다.
4. **Preflight**: PUT/DELETE, 커스텀 헤더, JSON Content-Type 등은 OPTIONS로 허용 여부를 먼저 확인한다. 서버는 Allow-Origin/Methods/Headers를 응답해야 한다.
5. **Credential**: 쿠키를 포함하려면 `credentials: 'include'`와 `Access-Control-Allow-Credentials: true`가 필요하고, Allow-Origin에 `*`를 쓸 수 없다.
6. **CSRF**: 사용자가 로그인한 사이트의 쿠키가 자동 전송되는 점을 이용한다. `<form action="https://bank/transfer">`처럼 다른 사이트에서 요청을 보낸다.
7. **CSRF 방어**: SameSite=Lax/Strict 쿠키, CSRF 토큰(동기화 토큰/더블 서브밋), Origin/Referer 검증, 상태 변경은 POST/PUT으로 제한.

### 4. 비교와 트레이드오프

| 개념 | 막는 것 | 주체 |
| :--- | :--- | :--- |
| SOP | 다른 출처 읽기 | 브라우저 |
| CORS | SOP 완화 규칙 | 서버 헤더 |
| CSRF | 인증 쿠키 악용 요청 | 서버+브라우저 |
| XSS | 스크립트 주입 | 출력/렌더링 |

### 5. 코드 예시

```ts
// CORS 허용 목록 예시 (Elysia)
app.onRequest(({ request, set }) => {
  const origin = request.headers.get('origin');
  if (origin && allowedOrigins.has(origin)) {
    set.headers['access-control-allow-origin'] = origin;
    set.headers['access-control-allow-credentials'] = 'true';
    set.headers['vary'] = 'Origin';
  }
});
```

CSRF 토큰은 세션에 묶어 발급하고, 상태 변경 요청마다 검증한다. SameSite=Lax는 top-level GET 내비게이션에는 쿠키를 보내므로, 상태 변경은 반드시 POST로 해야 한다.

### 6. 흔한 오개념

- **오개념**: CORS는 서버를 공격으로부터 보호한다.
  - **실제**: CORS는 브라우저가 다른 출처의 응답을 읽지 못하게 하는 규칙이다. 서버 간 요청(curl, SSRF)에는 적용되지 않는다.
- **오개념**: Access-Control-Allow-Origin: *는 쿠키와 함께 쓸 수 있다.
  - **실제**: credential 요청에서는 와일드카드를 쓸 수 없다. 구체적인 Origin을 반환하고 Vary: Origin을 설정해야 한다.
- **오개념**: SameSite 쿠키만 있으면 CSRF가 완전히 사라진다.
  - **실제**: SameSite는 강력한 방어지만 브라우저/시나리오에 따라 우회가 있고, GET 기반 상태 변경은 여전히 위험하다. CSRF 토큰과 함께 써야 한다.

### 7. 엣지 케이스

- `Vary: Origin`이 없으면 CDN/프록시가 다른 출처의 응답을 캐시해 헤더가 섞일 수 있다.
- null Origin(샌드박스 iframe, file://)을 허용하면 위험하다.
- CSRF 토큰을 URL에 넣으면 Referer/로그로 유출될 수 있다.

### 8. 인출 체크포인트

- [ ] SOP와 CORS의 역할을 정확히 구분했는가
- [ ] Preflight와 credential 요청의 조건을 설명했는가
- [ ] CSRF 공격 원리와 SameSite/토큰 방어를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `yangshun/front-end-interview-handbook/questions/network-questions.md` — https://github.com/yangshun/front-end-interview-handbook/blob/HEAD/questions/network-questions.md

---

## OAuth 2.0 · OIDC · JWT

- **ID**: `sec.oauth-oidc-jwt` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: OAuth 2.0, OpenID Connect, JWT, Access Token, Refresh Token, PKCE, Claim

### 1. 한 줄 핵심 정의

OAuth 2.0은 권한 위임을 위한 인가 프레임워크이고, OIDC는 그 위에 인증(신원)을 얹은 계층이며, JWT는 클레임을 서명해 전달하는 토큰 형식이다.

### 2. 왜 필요한가

“소셜 로그인”, “API 토큰”, “세션”을 혼동하면 보안 구멍이 생긴다. 각 프로토콜의 목적과 토큰 저장/검증/폐기 전략을 알아야 안전한 인증을 설계할 수 있다.

### 3. 내부 동작 메커니즘

1. **OAuth 2.0 역할**: Resource Owner, Client, Authorization Server, Resource Server.
2. **Authorization Code + PKCE**: 브라우저/모바일에서 코드를 받고, code_verifier로 토큰 교환을 증명한다. public client의 코드 탈취를 막는다.
3. **Access Token**: 리소스 접근 권한. 짧은 수명, 보통 Bearer. 탈취 시 피해를 줄인다.
4. **Refresh Token**: 새 access token 발급용. 길게 유지하되 회전(rotation)과 재사용 탐지로 탈취를 감지한다.
5. **OIDC**: ID Token(JWT)으로 사용자 신원을 전달하고, UserInfo 엔드포인트와 표준 클레임(sub, iss, aud, exp, nonce)을 정의한다.
6. **JWT**: header.payload.signature. 서명 검증으로 무결성을 확인하지만 암호화는 아니다. `alg: none`을 허용하면 치명적이다.
7. **검증**: 서명, iss, aud, exp/nbf, nonce, 토큰 타입을 모두 확인한다. JWKS 캐시와 키 회전을 처리한다.
8. **저장**: 브라우저에서 access token을 localStorage에 두면 XSS에 취약하다. HttpOnly 쿠키 + CSRF 방어 또는 BFF 패턴을 고려한다.

### 4. 비교와 트레이드오프

| 구분 | 세션 쿠키 | JWT access token |
| :--- | :--- | :--- |
| 상태 | 서버 저장 | 자체 포함 |
| 폐기 | 즉시 가능 | 만료 전 어려움 |
| 확장 | 공유 저장소 필요 | 무상태 검증 |
| 위험 | CSRF | XSS, 탈취 후 만료까지 유효 |

### 5. 코드 예시

```ts
// JWT 검증 시 반드시 확인할 것
const { payload } = await jwtVerify(token, jwks, {
  issuer: 'https://auth.example.com',
  audience: 'my-api',
  algorithms: ['RS256'],
});
// payload.sub, payload.exp, payload.scope를 권한 판단에 사용
```

JWT의 payload는 base64url 인코딩일 뿐 암호화가 아니다. 민감 정보를 넣지 않는다.

### 6. 흔한 오개념

- **오개념**: OAuth 2.0은 로그인 프로토콜이다.
  - **실제**: OAuth는 인가(권한 위임) 프레임워크다. 인증은 OIDC의 ID Token으로 수행한다.
- **오개념**: JWT는 암호화되어 내용을 볼 수 없다.
  - **실제**: JWT는 서명된 것이지 암호화된 것이 아니다. payload는 누구나 디코딩할 수 있다. 기밀성이 필요하면 JWE를 사용한다.
- **오개념**: JWT는 서버에서 즉시 폐기할 수 있다.
  - **실제**: 무상태 JWT는 만료 전까지 유효하다. 짧은 수명, 블랙리스트, 토큰 버전, refresh token 회전으로 완화한다.

### 7. 엣지 케이스

- PKCE 없이 public client에서 authorization code를 쓰면 코드 가로채기 공격에 취약하다.
- redirect_uri 검증이 느슨하면 토큰이 공격자에게 전달된다.
- JWT clock skew를 고려해 exp 검증에 약간의 여유를 두되 과도하게 늘리지 않는다.

### 8. 인출 체크포인트

- [ ] OAuth(인가)와 OIDC(인증)의 차이를 설명했는가
- [ ] Authorization Code + PKCE의 목적을 설명했는가
- [ ] JWT 검증 항목과 저장/폐기 위험을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 해시·대칭키·공개키와 인증서

- **ID**: `sec.tls-pki-crypto` · **난이도**: ★★★★☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Hash, HMAC, AES-GCM, RSA, ECDSA, PKI, Certificate Chain, Password Hashing

### 1. 한 줄 핵심 정의

해시는 무결성·비밀번호 저장에, 대칭키는 빠른 암호화에, 공개키는 키 합의·서명에 쓰이며, PKI는 인증서 체인으로 공개키의 소유자를 신뢰하는 구조다.

### 2. 왜 필요한가

암호 기본요소를 혼동하면 비밀번호를 SHA-256으로 저장하거나, 암호화와 서명을 바꿔 쓰는 실수를 한다. 각 도구의 보장과 한계를 알아야 안전한 설계가 가능하다.

### 3. 내부 동작 메커니즘

1. **해시**: 임의 길이 입력을 고정 길이 출력으로 바꾼다. 단방향, 충돌 저항성. 무결성 검증에 쓴다.
2. **비밀번호 해싱**: SHA-256은 너무 빨라 무차별 대입에 취약하다. bcrypt/scrypt/Argon2id처럼 메모리·시간 비용을 조절하는 KDF와 salt를 사용한다.
3. **HMAC**: 키를 사용한 해시로 메시지 인증 코드를 만든다. 서명과 달리 공유 키가 필요하다.
4. **대칭키**: AES-GCM/ChaCha20-Poly1305는 빠르고 암호화+무결성을 제공한다. 키 분배가 문제다.
5. **공개키**: RSA/ECDSA/Ed25519는 개인키로 서명하고 공개키로 검증한다. 키 교환에는 ECDH를 쓴다.
6. **PKI**: 인증서는 공개키와 신원을 CA 서명으로 묶는다. 클라이언트는 신뢰 루트 → 중간 CA → 서버 인증서 체인을 검증한다.
7. **인증서 검증**: 서명, 유효기간, 호스트명, 키 사용 목적, 폐기 상태를 확인한다.
8. **난수**: 암호학적 난수(CSPRNG)를 사용한다. `Math.random`은 예측 가능하다.

### 4. 비교와 트레이드오프

| 도구 | 목적 | 키 | 예 |
| :--- | :--- | :--- | :--- |
| 해시 | 무결성/지문 | 없음 | SHA-256 |
| HMAC | 인증+무결성 | 공유 키 | API 서명 |
| 대칭 암호 | 기밀성 | 공유 키 | AES-GCM |
| 공개키 서명 | 인증/부인방지 | 개인/공개 | Ed25519 |
| KDF | 비밀번호 저장 | salt | Argon2id |

### 5. 코드 예시

```ts
import { argon2id, hash, verify } from 'argon2';

const digest = await hash(password, {
  type: argon2id,
  memoryCost: 64 * 1024,
  timeCost: 3,
  parallelism: 1,
});
const ok = await verify(digest, password);
```

비밀번호 저장에는 salt를 포함한 Argon2id/bcrypt를 쓰고, 암호화가 필요하면 AES-GCM을 사용한다.

### 6. 흔한 오개념

- **오개념**: SHA-256으로 비밀번호를 저장하면 안전하다.
  - **실제**: SHA-256은 빠른 해시라 대규모 무차별 대입에 취약하다. salt + 느린 KDF(Argon2id/bcrypt/scrypt)가 필요하다.
- **오개념**: 공개키로 암호화하면 서명과 같은 효과다.
  - **실제**: 공개키 암호화는 기밀성, 개인키 서명은 인증/무결성이다. 용도와 키 사용 속성이 다르다.
- **오개념**: 인증서가 유효하면 그 사이트는 안전하다.
  - **실제**: 인증서는 도메인 소유와 전송 구간을 보장할 뿐, 사이트의 악성 코드나 비즈니스 신뢰를 보장하지 않는다.

### 7. 엣지 케이스

- nonce 재사용은 AES-GCM에서 치명적이다. nonce 관리가 중요하다.
- 키 회전과 폐기 정책 없이는 장기 운영이 어렵다.
- 양자 컴퓨터 대비를 위해 하이브리드 키 교환이 도입되고 있다.

### 8. 인출 체크포인트

- [ ] 해시/HMAC/대칭키/공개키의 목적을 구분했는가
- [ ] 비밀번호 저장에 느린 KDF와 salt가 필요한 이유를 설명했는가
- [ ] PKI 인증서 체인 검증 항목을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `papers-we-love/README.md` — https://github.com/papers-we-love/blob/HEAD/README.md

---
