# kids-music-studio — 만 2세 키즈 음악·이미지 영상 스튜디오

한국어 테마 한 줄만 입력하면 **음악 5~10곡(ACE Music v1 Flash) + 16:9 키즈 벡터 이미지 프롬프트 5~10장 + 유튜브 제목·설명·태그**를
LLM이 한 번에 기획하고, Gemini에서 만든 이미지를 박자(BPM)에 맞춰 전환하는 슬라이드쇼 영상(1회 재생 / N회 반복 / 목표 시간)을
로컬 FFmpeg로 빠르게 만들어 MP4로 내려받는 **로컬 전용 스튜디오**예요.

- `reportist-video`와는 완전히 별개의 프로젝트예요.
- Windows·macOS 모두 지원해요. FFmpeg는 `ffmpeg-static` 번들 바이너리를 자동 사용하므로 **별도 설치가 필요 없어요**.
- 모든 데이터(프로젝트·음원·이미지·클립·렌더 결과)는 `kids-music-studio/data/`에 저장돼요. (gitignore 처리)

## 화면 흐름 (5단계)

1. **기획** — 한국어 테마 입력(예: `숲속 동물들이 리듬악기 치는 신나는 음악`) + “만2세용 키즈 신나고 경쾌한 bgm” 프리셋이 자동으로 붙어
   LLM이 ACE Music용 영어 프롬프트 N곡, 16:9 키즈 벡터 이미지 영어 프롬프트 N장(+Gemini 통합 가이드), 유튜브 제목 후보·설명·태그·상단 타이틀을 추천해요.
2. **음악** — ZeroGPU 남은 쿼터를 보면서 5~10곡을 배치 생성해요. 곡이 끝나면 즉시 저장되고 BPM·첫 박을 자동으로 찾아요.
   실패 곡은 개별 재시도, 마음에 안 드는 곡은 새 시드로 다시 만들기, BPM 수동 수정, 순서 변경이 돼요.
3. **이미지** — 추천 프롬프트 복사 + **Gemini 바로 열기** 버튼, 장면별 프롬프트 복사, 드래그앤드롭 / `Ctrl+V` 붙여넣기로 이미지 추가,
   ★ 대표(썸네일) 이미지 선택. **(Phase 5)** 이미지 카드의 `루프 영상` 버튼으로 LTX-2.3 무한 루프 클립으로 업그레이드할 수 있어요.
4. **스튜디오** — 박자에 맞춰 이미지가 무한 순환하는 실시간 미리보기(Canvas + Web Audio), 1회/N회 반복/목표 시간(15·30·45·60분) 선택,
   박자 전환 간격(4·8·16·32박), 크로스페이드·전환 효과, 상단 타이틀 오버레이, 1280×720 썸네일 PNG 합성, 유튜브 업로드 패키지(타임스탬프 포함).
5. **영상 만들기** — FFmpeg로 1사이클만 인코딩한 뒤 반복 결합해 45~60분 영상도 빠르게 만들어요. 완성된 MP4는 바로 재생·다운로드할 수 있어요.

## 실행 방법

### 1. 사전 준비

- [Bun](https://bun.sh) 1.1 이상 (Windows/macOS)
- FFmpeg는 설치할 필요 없어요 (`bun install` 시 `ffmpeg-static` 번들이 내려받아요)

### 2. 게이트웨이 설정 (화면에서 입력 가능)

`.env` 없이 **화면 왼쪽 아래 ⚙ 설정** 버튼에서 게이트웨이 주소와 시크릿을 입력할 수 있어요.
입력한 값은 이 PC의 `kids-music-studio/data/settings.json`에만 저장되고, 저장 즉시 적용돼요.
(우선순위: 화면에서 저장한 값 > `.env` 값. 시크릿은 마스킹된 끝 4자리만 화면에 다시 보여요.)

`.env`로도 설정할 수 있어요. `kids-music-studio/.env.example`을 복사해 `kids-music-studio/.env`를 만들어요.

```dotenv
REPORTIST_AI_GATEWAY_URL=https://younginpiniti-ai-gateway.hf.space
REPORTIST_AI_GATEWAY_SECRET=게이트웨이 시크릿
PORT=4180
# FFMPEG_PATH=  (비우면 ffmpeg-static 번들 바이너리 사용)
```

- 시크릿은 서버에서만 읽고 브라우저 번들에 포함되지 않아요.
- 시크릿이 없어도 실행은 되지만, LLM 기획은 기본 템플릿으로 대체되고 음악 생성은 실패해요.

### 3. 의존성 설치

```bash
cd kids-music-studio
bun install
```

### 4. 실행

```bash
bun run dev
```

API 서버(`http://127.0.0.1:4180`)와 Vite UI(`http://127.0.0.1:5180`)가 함께 떠요.
브라우저에서 `http://127.0.0.1:5180` 을 열어요.

서버를 따로 띄우고 싶다면 터미널 2개에서 각각 실행해요.

```bash
bun run dev:api   # 로컬 API + FFmpeg 렌더
bun run dev:web   # Vite UI (/api는 4180으로 프록시)
```

### 5. 검증

```bash
bun run check     # typecheck + bun test + vite build
```

## 아키텍처

```text
kids-music-studio/
├─ src/
│  ├─ shared/                 # 프론트·백엔드 공용 (타입, 프리셋, 타임라인 계산, 포맷)
│  │  ├─ types.ts
│  │  ├─ presets.ts
│  │  ├─ timeline.ts          # BPM 박자 격자 · 슬라이드 경계 · 루프/목표 시간 계산 (단일 진실 원천)
│  │  └─ format.ts
│  ├─ server/                 # Bun.serve 로컬 API 서버
│  │  ├─ index.ts             # 엔트리포인트
│  │  ├─ app.ts               # 라우팅 + 핸들러
│  │  ├─ config/env.ts
│  │  └─ domain/
│  │     ├─ gateway/          # reportist-ai-gateway 클라이언트 (chat 스트리밍, 음악, 쿼터, 루프 영상)
│  │     ├─ planner/          # 한국어 테마 → 음악/이미지/유튜브 일괄 기획 (LLM + 템플릿 폴백)
│  │     ├─ music/            # 5~10곡 배치 생성 큐 (동시성 제한, 즉시 저장, 개별 재시도)
│  │     ├─ images/           # 이미지 업로드/관리 (multipart, dataUrl)
│  │     ├─ tempo/            # FFmpeg PCM 디코딩 + 온셋 자기상관 BPM/첫 박 검출
│  │     ├─ video/            # Phase 5 LTX-2.3 무한 루프 클립 생성
│  │     ├─ render/           # FFmpeg 렌더 파이프라인 (오디오 마스터 → 1사이클 영상 → 반복 결합)
│  │     ├─ thumbnail/        # 1280×720 썸네일 합성 (@napi-rs/canvas)
│  │     ├─ youtube/          # 유튜브 업로드 패키지 (제목·설명·챕터·태그)
│  │     ├─ media/Ffmpeg.ts   # ffmpeg-static / FFMPEG_PATH 실행 래퍼
│  │     └─ project/          # data/projects/<id>/project.json 영속 저장소 + SSE 이벤트 버스
│  └─ web/                    # Vite + React 19 UI (토스 스타일)
│     ├─ api.ts               # API 클라이언트 + SSE 구독
│     ├─ preview.ts           # 브라우저 실시간 미리보기 (Canvas + Web Audio)
│     └─ components/          # StepPlanner · StepMusic · StepImages · StepStudio · StepExport
├─ tests/                     # bun test (타임라인·기획·API·렌더·BPM)
├─ data/                      # .gitignore — 프로젝트/음원/이미지/클립/렌더 결과
├─ package.json
└─ .env.example
```

### 렌더링 전략 (45~60분도 빠르게)

1. **오디오 마스터(1사이클)** — 곡을 순서대로 이어 붙이며 인접 곡을 `crossfadeSec`만큼 크로스페이드(equal-power)하고
   `loudnorm`으로 유튜브 표준(-14 LUFS / -1 dBTP)에 맞춰요.
2. **영상 1사이클** — 이미지를 16:9로 크롭+상단 타이틀 오버레이한 프레임을 만들고, 박자 경계마다 페이드 전환으로 이어 붙인 H.264 영상을 인코딩해요.
3. **최종 조립** — 1사이클 영상/오디오를 스트림 복사로 N회 반복 결합해 길이만 늘려요. `목표 시간` 모드는 정확히 목표 길이에서 자르고
   마지막 1.8초 동안 페이드아웃해요.

인코더는 `자동(하드웨어 우선)`이 기본이며 NVENC / Quick Sync / AMF / VideoToolbox를 순서대로 탐색하고, 없으면 `libx264`로 폴백해요.

## reportist-ai-gateway 연동

| 기능 | 게이트웨이 엔드포인트 | 비고 |
| :--- | :--- | :--- |
| 텍스트 기획 | `POST /v1/chat/completions` | `X-Text-Only-Models: true`, `X-Routing-Role: deep-judge`, **SSE 스트리밍**으로 55초 논스트리밍 마감 우회 |
| 음악 생성 | `POST /v1/audio/music` | `huggingface/ace-music-v1-flash`, 10~240초 |
| 쿼터 조회 | `GET /v1/audio/music/quota` | ZeroGPU 남은 시간·키 상태 |
| 루프 영상(Phase 5) | `POST /v1/videos/generations` | `huggingface/ltx-2.3-distilled`, `loop: true`, 1~10초 |

## 문제 해결

- **LLM 기획이 템플릿으로 나와요** — `.env`의 `REPORTIST_AI_GATEWAY_SECRET`을 확인하세요. 게이트웨이가 잠시 바쁘면 자동으로 템플릿 기획으로 폴백해요.
- **음악 생성이 실패해요** — ZeroGPU 무료 쿼터(계정당 하루 5분)가 부족할 수 있어요. 화면의 남은 쿼터를 확인하고 초기화 후 이어서 만들어요.
- **FFmpeg를 찾지 못해요** — `bun install`을 다시 실행하거나 `FFMPEG_PATH`에 ffmpeg 실행 파일 경로를 지정하세요.
- **렌더가 오래 걸려요** — 인코더를 `CPU (libx264)`에서 `자동`으로 바꾸거나 해상도를 720p로 낮춰 보세요.
