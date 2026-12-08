# Railway 배포 가이드

> Knowledge Drill을 **Railway Free 플랜**(카드 등록 없이 월 $5 크레딧)에 올리는 절차다.
> UI와 API가 **단일 서비스·단일 포트**로 뜨고, SQLite는 Railway 볼륨(`/data`)에 보존한다.

---

## 0. 구조

```text
Railway Service (Docker)
├── Bun + Elysia 서버  : PORT (Railway가 주입)
│   ├── /api/*         API
│   └── /*             web/dist 정적 파일 (React SPA)
└── Volume /data
    └── drill.sqlite   FSRS 진도·튜터 세션·설정
```

- 첫 부팅 시 `kb/atoms.jsonl.gz`에서 **1,775개 카드**를 자동 시드한다.
- 재배포해도 `/data/drill.sqlite`가 유지되므로 학습 진도가 보존된다.
- 이미지에는 `data/`를 넣지 않는다(`.dockerignore`). 항상 볼륨의 DB를 쓴다.

---

## 1. 준비물

- GitHub 저장소(`inpiniti/seedtick`)에 대한 Railway 접근 권한
- Railway 계정 (Free 플랜은 **카드 등록 불필요**)
- 선택: LLM API 키, GitHub 토큰

---

## 2. 프로젝트 만들기

1. <https://railway.com/new> → **Deploy from GitHub repo** 선택
2. `inpiniti/seedtick` 저장소 선택
3. 생성된 서비스 클릭 → **Settings**
4. **Root Directory**를 `knowledge-drill`로 지정
   - 이 모노레포는 루트에 여러 서비스가 있으므로 **반드시** 지정해야 한다.
   - `railway.json`과 `Dockerfile`은 이 폴더 기준으로 동작한다.
5. **Build** 섹션이 `Dockerfile`로 잡히는지 확인 (`railway.json`이 자동 적용)

---

## 3. 볼륨 추가

볼륨은 서비스 **Settings 안에 없다.** Railway에서는 **프로젝트 캔버스**에서 만든다.

1. 서비스 패널을 닫고(X) 프로젝트 캔버스로 돌아간다.
2. 빈 캔버스를 **우클릭** → **Volume** 선택
   - 또는 `Ctrl+K`(macOS `⌘K`) → **Create Volume**
3. 연결할 서비스로 `seedtick`을 선택한다.
4. **Mount path**에 `/data`를 입력하고 만든다.

> Free 플랜은 프로젝트당 볼륨 **1개**까지 만들 수 있다.
> 생성 후 캔버스에 생긴 볼륨을 클릭하면 마운트 경로를 확인·변경할 수 있다.
> 볼륨을 붙이지 않으면 재배포 때마다 학습 진도가 초기화된다.

---

## 4. 환경변수

서비스 → **Variables** → **Raw Editor**에 아래를 붙여 넣는다.

```env
KD_DB_PATH=/data/drill.sqlite
KD_DATA_DIR=/data
```

### 선택: 공개 URL 보호 (권장)

```env
KD_AUTH_USER=내아이디
KD_AUTH_PASS=길고-복잡한-비밀번호
```

- 두 값이 **모두** 있을 때 HTTP Basic Auth가 켜진다.
- `/api/health`와 `OPTIONS`(CORS preflight)는 인증 없이 통과한다.
- 브라우저는 아이디/비밀번호를 한 번 입력하면 같은 세션 동안 재사용한다.
- 인증을 끄려면 두 변수를 모두 지우거나 비워 둔다.

### 선택: LLM

키가 없어도 규칙 기반 fallback으로 전체 학습 루프가 동작한다. LLM을 붙이려면:

```env
KD_LLM_PROVIDER=openai
KD_LLM_BASE_URL=https://api.openai.com/v1
KD_LLM_API_KEY=sk-...
KD_LLM_FAST_MODEL=gpt-4.1-mini
KD_LLM_SMART_MODEL=gpt-4.1
```

- `seedtick-gateway`를 쓸 때는 `GATEWAY_SECRET` 또는 `AI_GATEWAY_SECRET`만 넣어도 된다.
- 웹 **설정 → LLM** 화면에서도 변경할 수 있다. 다만 공개 배포에서는 `KD_AUTH_*`로 먼저 잠그는 것을 권장한다.

### 선택: 소스 재수집

```env
GITHUB_TOKEN=ghp_...
```

- GitHub API 시간당 60회 제한을 피할 수 있다.
- 수집 캐시는 `KD_DATA_DIR=/data` 아래에 저장된다.

### 주의: PORT

`PORT`는 Railway가 자동 주입한다. **직접 설정하지 않는다.**
앱은 `KD_PORT` → `PORT` → `4100` 순서로 포트를 결정하고, `0.0.0.0`에 바인딩한다.
Generate Domain 창의 target port는 기본값 **8080**을 그대로 두면 된다.

---

## 5. 배포

1. **Deploy** 버튼을 누른다 (첫 빌드 3~6분)
2. **Deployments → Logs**에서 다음을 확인한다.

```text
큐레이션 카드 94개 확인 ...
수집 시드 1681개 로드 ...
지식 카드 1775개 · 문제 ...
Knowledge Drill API  → http://localhost:PORT (0.0.0.0 바인딩)
```

3. **Settings → Networking → Generate Domain**을 누른다.
   - 포트 입력창은 기본값 **8080**을 그대로 두고 **Generate Domain**을 누른다.
   - Railway가 `PORT=8080`을 주입하고, 앱은 그 포트로 LISTEN한다.
   - `PORT`를 Variables에서 직접 바꿨다면 이 입력창도 같은 값으로 맞춘다.
4. 생성된 `*.up.railway.app` 주소로 접속해서 확인한다.

```text
GET https://<도메인>/api/health
→ { "ok": true, "stats": { "atoms": 1775, ... } }
```

> Free 플랜은 커스텀 도메인을 지원하지 않는다. `*.up.railway.app`만 사용한다.

---

## 6. Free 플랜 동작

| 항목 | 내용 |
| :--- | :--- |
| 요금 | $0/월, 매월 $5 사용량 크레딧 |
| 카드 | 불필요 |
| RAM/CPU | 0.5GB / 1 vCPU |
| 볼륨 | 최대 0.5GB (현재 DB 약 42MB) |
| 절전 | 5~10분 유휴 시 sleep, 다음 요청에 wake |
| 첫 요청 | 콜드 스타트로 수 초~수십 초 걸릴 수 있음 |
| 로그 | 3일 보관 |

- **sleep을 막는 healthcheck를 넣지 않았다.** `railway.json`에 `healthcheckPath`가 없는 것은 의도된 설정이다. healthcheck가 있으면 Free 플랜에서도 계속 깨어 있을 수 있다.
- 항상 켜 두고 싶다면 Railway Hobby($5/월)로 올리거나 Fly.io 등 다른 플랫폼을 검토한다.

---

## 7. 로컬에서 Docker로 미리 검증

배포 전에 이미지가 정상 동작하는지 확인한다.

```bash
cd knowledge-drill
docker build -t knowledge-drill:local .
```

```bash
docker run --rm -p 4100:4100 \
  -v kd-data:/data \
  -e KD_DB_PATH=/data/drill.sqlite \
  -e KD_DATA_DIR=/data \
  -e KD_AUTH_USER=admin \
  -e KD_AUTH_PASS=secret \
  knowledge-drill:local
```

```bash
# 인증 없이 health (예외 경로)
curl -i http://localhost:4100/api/health

# 인증 없이 보호 경로 → 401
curl -i http://localhost:4100/api/dashboard

# 인증 포함 → 200
curl -i -u admin:secret http://localhost:4100/api/dashboard
```

Docker Compose를 쓰면:

```bash
docker compose up --build
```

- 첫 부팅 로그에 `지식 카드 1775개`가 찍히는지 확인한다.
- `docker compose down` 후 다시 `up` 해도 볼륨(`drill-data`)이 남아 진도가 유지된다.

---

## 8. 백업

- Railway 볼륨은 서비스에 붙어 있으므로, 재배포·재시작으로는 지워지지 않는다.
- 볼륨을 **삭제**하면 DB도 사라진다. 서비스 삭제 전에 백업하려면 로컬 Docker 볼륨으로 내려받는 편이 쉽다.

```bash
# Railway 볼륨을 직접 내려받는 기능은 플랜에 따라 제한된다.
# 가장 간단한 방법: 주기적으로 로컬에서 /api/health와 학습 화면을 확인하고,
# 중요한 시점에는 Railway 대시보드의 Volume 백업/스냅샷 기능을 사용한다.
```

> Free 플랜은 자동 백업을 보장하지 않는다. 중요한 진도는 주기적으로 수동 백업하는 것을 권장한다.

---

## 9. 문제 해결

| 증상 | 원인·해결 |
| :--- | :--- |
| 빌드가 `package.json`을 못 찾음 | **Root Directory**가 `knowledge-drill`인지 확인 |
| 배포는 되는데 502 | 로그에서 `0.0.0.0` 바인딩·포트 확인. `PORT`를 직접 덮어쓰지 말 것 |
| 재배포 후 진도 초기화 | 볼륨 마운트 `/data`와 `KD_DB_PATH=/data/drill.sqlite` 확인 |
| `SQLITE_CANTOPEN` | 볼륨이 `/data`에 붙었는지, 컨테이너가 그 경로에 쓸 수 있는지 확인 |
| 첫 접속이 매우 느림 | Free 플랜의 sleep→wake 콜드 스타트. 정상 동작 |
| 401이 계속 뜸 | `KD_AUTH_USER`/`KD_AUTH_PASS` 확인. 브라우저 캐시된 자격증명 삭제 후 재시도 |
| LLM 연결 실패 | `KD_LLM_BASE_URL`이 `/v1`까지 포함하는지, 키·모델명 확인. 없으면 fallback으로 동작 |
| 소스 수집이 403 | `GITHUB_TOKEN` 추가 |

로그 확인:

```bash
# Railway CLI를 쓰는 경우
railway logs
```

---

## 10. 배포 후 체크리스트

- [ ] `/api/health` → `ok: true`, `stats.atoms === 1775`
- [ ] UI 첫 화면 로드 (정적 파일 서빙)
- [ ] 드릴 1문제 제출 → 대시보드 진도 반영
- [ ] 서비스 재시작 후에도 진도 유지 (볼륨 확인)
- [ ] `KD_AUTH_*` 설정 시 401 → 로그인 → 200
- [ ] LLM 키 설정 시 **설정 → 연결 테스트** 성공
- [ ] Free 플랜 sleep 후 첫 요청이 정상 wake
