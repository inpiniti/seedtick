# kids-music-studio — 만 2세 키즈 음악·이미지 영상 데스크탑 스튜디오

**Tauri 2(Rust) + Rust 백엔드(axum) + React 19**로 만든 설치형 데스크탑 앱이에요.
Windows 설치 파일(`.msi`)과 macOS 앱(`.dmg`/`.app`)을 만들 수 있고, 별도 서버·Node·Bun·FFmpeg 설치 없이
단일 앱으로 동작해요.

한국어 테마 한 줄만 입력하면 **음악 5~10곡(ACE Music v1 Flash) + 16:9 키즈 벡터 이미지 프롬프트 5~10장 + 유튜브 제목·설명·태그**를
LLM이 한 번에 기획하고, Gemini에서 만든 이미지를 박자(BPM)에 맞춰 전환하는 슬라이드쇼 영상(1회 재생 / N회 반복 / 목표 시간)을
내장 FFmpeg로 빠르게 만들어 MP4로 내려받아요.

- `reportist-video`와는 완전히 별개의 프로젝트예요.
- 모든 데이터(프로젝트·음원·이미지·클립·렌더 결과·설정)는 앱 데이터 폴더의 `data/`에 저장돼요.
  - Windows: `%APPDATA%\kr.seedtick.kids-music-studio\data`
  - macOS: `~/Library/Application Support/kr.seedtick.kids-music-studio/data`
  - 사이드바의 **📁 데이터 폴더 열기** 버튼으로 바로 열 수 있어요.

## 화면 흐름 (5단계)

1. **기획** — 한국어 테마 입력(예: `숲속 동물들이 리듬악기 치는 신나는 음악`) + “만2세용 키즈 신나고 경쾌한 bgm” 프리셋이 자동으로 붙어
   LLM이 ACE Music용 영어 프롬프트 N곡, 16:9 키즈 벡터 이미지 영어 프롬프트 N장(+Gemini 통합 가이드), 유튜브 제목 후보·설명·태그·상단 타이틀을 추천해요.
2. **음악** — ZeroGPU 남은 쿼터를 보면서 5~10곡을 배치 생성해요. 곡이 끝나면 즉시 저장되고 BPM·첫 박을 자동으로 찾아요.
   실패 곡은 개별 재시도, 마음에 안 드는 곡은 새 시드로 다시 만들기, BPM 수정, 순서 변경이 돼요.
3. **이미지** — 추천 프롬프트 복사 + **Gemini 바로 열기** 버튼, 장면별 프롬프트 복사, 드래그앤드롭 / `Ctrl+V` 붙여넣기로 이미지 추가,
   ★ 대표(썸네일) 이미지 선택. **(Phase 5)** 이미지 카드의 `루프 영상` 버튼으로 LTX-2.3 무한 루프 클립으로 업그레이드.
4. **스튜디오** — 박자 싱크 실시간 미리보기(Canvas + Web Audio), 1회/N회 반복/목표 시간, 박자 전환 간격(4·8·16·32박),
   크로스페이드·전환 효과, 상단 타이틀 오버레이, 1280×720 썸네일 PNG 합성, 유튜브 업로드 패키지(타임스탬프 포함).
5. **영상 만들기** — 내장 FFmpeg로 1사이클만 인코딩한 뒤 반복 결합해 45~60분 영상도 빠르게 만들어요.
   완성된 MP4는 바로 재생·다운로드하고, **📁 출력 폴더 열기**로 탐색기에서 볼 수 있어요.

## 게이트웨이 설정 (화면에서 입력)

앱 왼쪽 아래 **⚙ 설정** 버튼에서 게이트웨이 주소와 시크릿을 입력해요.
입력한 값은 앱 데이터 폴더의 `settings.json`에만 저장되고 저장 즉시 적용돼요(시크릿은 마스킹된 끝 4자리만 다시 보여요).
환경 변수 `REPORTIST_AI_GATEWAY_SECRET` / `REPORTIST_AI_GATEWAY_URL`로도 설정할 수 있어요(화면 저장 값 > 환경 변수).

## 개발 방법

### 사전 준비

- **Rust** (stable) — Windows는 MSVC 툴체인 + Visual Studio C++ Build Tools 또는 GNU 툴체인(MinGW-w64), macOS는 Xcode Command Line Tools
- **Bun** 1.1+ (웹 의존성 설치 + FFmpeg 번들 다운로드용)
- Windows는 WebView2 런타임(Windows 11 기본 포함)

### 실행

```bash
cd kids-music-studio
bun install                      # @tauri-apps/cli, ffmpeg-static 등 설치
bun run build                    # 웹 UI 빌드(dist/) → Rust에 내장됨

# A) Tauri 데스크탑 앱 개발 실행 (Rust 백엔드 인프로세스 + 창 열림)
cargo tauri dev                  # 또는 ./node_modules/.bin/tauri dev

# B) 웹만 빠르게 개발할 때 (Rust 백엔드 서버 단독 실행 + Vite)
cargo run -p kids-music-backend  # http://127.0.0.1:4180
bun run dev:web                  # http://127.0.0.1:5180 (/api → 4180 프록시)
```

### 설치 파일 만들기

```bash
bun run build
cargo tauri build                # Windows: .msi / macOS: .dmg/.app
# 또는
bun run build:desktop
```

결과물은 `target/release/bundle/` 아래에 생성돼요.
`src-tauri/build.rs`가 빌드 시 `node_modules/ffmpeg-static`의 FFmpeg 바이너리를 `src-tauri/resources/`로 복사하고,
Tauri가 이를 앱 리소스로 함께 번들해요(별도 FFmpeg 설치 불필요).

`scripts/build-desktop.mjs`가 빌드 전에 Rust 툴체인을 자동으로 찾아요. 셸 PATH에 `cargo`가 없어도
`PATH` → `%CARGO_HOME%\bin` → `%USERPROFILE%\.cargo\bin` 순으로 탐색해 PATH 앞에 붙이고, Windows GNU 툴체인이 활성이면
WinLibs(WinGet 패키지)·`C:\msys64\mingw64\bin`·`C:\mingw64\bin`·`%USERPROFILE%\.mingw64\bin`에서 `gcc.exe`를 찾아 PATH에 추가해요.
그래도 `cargo를 찾지 못했어요` 오류가 나면 [rustup.rs](https://rustup.rs)에서 Rust를 설치하고 `~/.cargo/bin`(Windows: `%USERPROFILE%\.cargo\bin`)을 PATH에 추가하세요.
GCC를 못 찾으면 MinGW-w64(WinLibs/MSYS2)를 설치하거나 `rustup default stable-x86_64-pc-windows-msvc`로 MSVC 툴체인을 쓰면 돼요.

### 검증

```bash
bun run check                    # 프론트 typecheck + bun test + vite build
cargo test -p kids-music-backend # Rust 백엔드 테스트 (타임라인·기획·FFmpeg 렌더 E2E)
```

## 아키텍처

```text
kids-music-studio/
├─ src/                        # 프론트엔드 (React 19 + Vite, dist/로 빌드되어 Rust에 내장)
│  ├─ shared/                  # 타입·프리셋·타임라인 계산·포맷 (Rust와 동일 규칙)
│  └─ web/                     # UI 컴포넌트, API 클라이언트, 미리보기 엔진, 데스크탑 명령 래퍼
├─ backend/                    # Rust 백엔드 라이브러리 (axum 서버 + 도메인)
│  └─ src/
│     ├─ server.rs             # HTTP 라우팅·SSE·파일 서빙·내장 정적 자산(rust-embed)
│     ├─ store.rs              # 프로젝트 JSON 저장소, 설정 저장소, 이벤트 버스
│     ├─ gateway.rs            # reportist-ai-gateway 클라이언트 (chat SSE 스트리밍, 음악, 쿼터, 루프 영상)
│     ├─ planner.rs            # 한국어 테마 → 음악/이미지/유튜브 일괄 기획 (LLM + 템플릿 폴백)
│     ├─ services.rs           # 음악 배치 생성 큐, 이미지 관리, 루프 클립, 렌더 매니저
│     ├─ render.rs             # FFmpeg 렌더 파이프라인 (오디오 마스터 → 1사이클 영상 → 반복 결합)
│     ├─ imaging.rs            # 이미지 cover 크롭 + 한글 폴백 텍스트 래스터화 + 썸네일 합성 (Rust)
│     ├─ tempo.rs              # 온셋 자기상관 BPM·첫 박 검출
│     ├─ timeline.rs           # 타임라인 계산
│     ├─ youtube.rs            # 유튜브 업로드 패키지
│     ├─ ffmpeg.rs             # FFmpeg 실행 래퍼(진행률·취소·PCM 디코딩)
│     └─ types.rs / presets.rs / format.rs
├─ src-tauri/                  # Tauri 2 데스크탑 껍데기
│  ├─ src/lib.rs               # 백엔드를 인프로세스로 띄우고 창을 연다 + 네이티브 명령
│  ├─ tauri.conf.json          # 번들(msi/dmg/app)·아이콘·리소스 설정
│  ├─ resources/ffmpeg.exe     # 빌드 시 ffmpeg-static에서 자동 복사(gitignore)
│  └─ icons/
├─ Cargo.toml                  # Rust 워크스페이스 (backend + src-tauri)
├─ package.json / vite.config.ts / tsconfig.app.json
└─ tests/timeline.test.ts      # 프론트 타임라인 테스트
```

### 렌더링 전략 (45~60분도 빠르게)

1. **오디오 마스터(1사이클)** — 곡을 순서대로 이어 붙이며 인접 곡을 `crossfadeSec`만큼 크로스페이드(equal-power)하고
   `loudnorm`으로 -14 LUFS / -1 dBTP에 맞춰요.
2. **영상 1사이클** — 이미지를 16:9로 크롭+상단 타이틀 오버레이한 프레임을 만들고(Rust `image` + `ab_glyph`),
   박자 경계마다 페이드 전환으로 이어 붙인 H.264 영상을 인코딩해요.
3. **최종 조립** — 1사이클 영상/오디오를 스트림 복사로 N회 반복 결합해 길이만 늘려요. `목표 시간` 모드는 정확히 목표 길이에서 자르고
   마지막 1.8초 동안 페이드아웃해요.

인코더는 `자동(CPU 우선)`이 기본이며 `libx264`로 인코딩해요. 하드웨어 인코더(NVENC / Quick Sync / AMF / VideoToolbox)는 직접 선택했을 때만 쓰고, 초기화에 실패하면(예: `nvcuda.dll` 로드 실패) 자동으로 `libx264`로 폴백해요.

### Rust가 맡는 일 (TS 서버 대비)

- HTTP API·SSE·파일 서빙·정적 자산: Bun 서버 → **Rust axum**
- 이미지 프레임 합성·썸네일: `@napi-rs/canvas` → **Rust `image` + `ab_glyph` + `fontdb`**(한글·기호 폴백)
- BPM 검출·타임라인·기획·유튜브 패키지: TypeScript → **Rust**
- 렌더 오케스트레이션·FFmpeg 실행: TypeScript → **Rust**
- 앱 창·리소스·네이티브 폴더 열기: **Tauri 2**

## reportist-ai-gateway 연동

| 기능 | 게이트웨이 엔드포인트 | 비고 |
| :--- | :--- | :--- |
| 텍스트 기획 | `POST /v1/chat/completions` | `X-Text-Only-Models: true`, `X-Routing-Role: deep-judge`, **SSE 스트리밍**으로 55초 논스트리밍 마감 우회 |
| 음악 생성 | `POST /v1/audio/music` | `huggingface/ace-music-v1-flash`, 10~240초 |
| 쿼터 조회 | `GET /v1/audio/music/quota` | ZeroGPU 남은 시간·키 상태 |
| 루프 영상(Phase 5) | `POST /v1/videos/generations` | `huggingface/ltx-2.3-distilled`, `loop: true`, 1~10초 |

## 문제 해결

- **LLM 기획이 템플릿으로 나와요** — ⚙ 설정의 시크릿을 확인하세요. 게이트웨이가 바쁘면 자동으로 템플릿 기획으로 폴백해요.
- **음악 생성이 실패해요** — ZeroGPU 무료 쿼터(계정당 하루 5분)가 부족할 수 있어요. 화면의 남은 쿼터를 확인하고 초기화 후 이어서 만들어요.
- **FFmpeg를 찾지 못해요** — 앱을 다시 설치하거나 개발 빌드에서는 `bun install` 후 `cargo tauri build`를 다시 실행하세요.
- **렌더가 오래 걸려요** — 인코더를 `자동`으로 두거나 해상도를 720p로 낮춰 보세요.
