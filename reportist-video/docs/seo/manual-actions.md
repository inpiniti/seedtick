# PenguinCut 수동 SEO · 외부 노출 액션 가이드

> 이 문서는 **코드 SEO가 끝난 뒤, 계정과 외부 채널에서 직접 해야 하는 일**만 다룹니다.
> GSC·Bing·네이버의 **소유 확인과 최초 등록은 이미 끝났다는 전제**입니다. 다시 인증하거나 새 속성을 만들라는 문서가 아닙니다.

- 최종 갱신: 2026-11-19
- 기준 배포: `147acc40` (`main`, Vercel live)
- 대상: `https://penguincut.com`
- 관련 문서: [`docs/seo/README.md`](./README.md), [`docs/launch/README.md`](../launch/README.md)
- 이 문서의 카피는 **16:9 & 9:16 지원**과 **프로젝트 시작 시 포맷 선택**을 기준으로 작성했습니다.

> `docs/seo/README.md`(2026-11-13)와 `docs/launch/*.md`는 일부 내용이 오래됐다. 두 문서는 "7개 URL", "16:9 고정", "소유 확인 필요" 상태를 기준으로 쓰였다. **등록·색인·외부 게시는 이 문서를 우선한다.**

---

## 0. 결론부터

### 지금 새로 할 일은 5개뿐

1. **검색엔진에는 "새 URL 10개 + 홈 2개"만 증분 요청**한다. 재등록·재인증이 아니다.
2. **YouTube 설명·배너**를 16:9-only에서 16:9 & 9:16 기준으로 고친다.
3. **GitHub `inpiniti/penguincut`의 설명·README·토픽**을 고친다. 지금은 16:9-only에 README 6줄이다.
4. **X 바이오·배너·고정 스레드**를 고친다. 지금 바이오는 16:9-only이고 배너가 비어 있다.
5. **외부 게시는 Disquiet → GeekNews → 디렉토리 → Product Hunt → 기술 글** 순서로 한다.

### 하지 말 것

- GSC/Bing/네이버 **속성 다시 추가, 소유 확인 다시 하기, DNS TXT 다시 넣기** — 이미 되어 있다.
- 같은 사이트맵을 **매일 재제출**하기 — 새 URL 수집 요청이 핵심이다.
- 같은 URL에 **매일 색인 생성 요청**하기 — Google도 네이버도 권장하지 않는다.
- `16:9만 지원` / `16:9 고정` / `same project exports both` 카피 복사하기 — 지금 동작과 다르다.
- 내부 QA 스크린샷(`after-*.png`, `baseline-*.png`, `verify-*.png`)을 외부에 올리기 — 제품 화면이 아니라 검수용이다.
- `og-penguincut.png`를 GitHub/X/외부 카드에 그대로 쓰기 — 이미지 안에 **16:9 FILM**이라고 박혀 있어 현재 기능과 어긋난다.

---

## 1. 지금 상태: 이미 된 것과 남은 것

### 1-1. 확인된 상태

| 항목 | 상태 | 확인 내용 |
| --- | --- | --- |
| 코드 SEO | 완료·배포 | `147acc40`, Vercel live |
| sitemap | 31 URL | 7개 언어 랜딩 + EN/KO 콘텐츠 24개(비교 2·무료 도구 3 추가) |
| GSC | 사용자 등록 완료 | 소유 확인, sitemap 제출, 색인 요청 완료 |
| Bing | 사용자 등록 완료 | 사이트 등록, sitemap 제출 완료 |
| 네이버 | 사용자 등록 완료 | 사이트 등록, sitemap 제출 완료 |
| YouTube | 채널 존재 | 이름 `PenguinCut · 펭귄컷`, 아바타 설정됨. 설명은 16:9-only, 배너는 확인되지 않음 |
| GitHub | 프로젝트 페이지 존재 | `inpiniti/penguincut`는 **README만 있는 프로젝트 페이지**다. 실제 코드는 `inpiniti/seedtick/reportist-video`에 있다 |
| X | 계정 존재 | 이름 `PenguinCut · 펭귄컷`, 아바타 설정됨. 바이오는 16:9-only, 배너 비어 있음, 웹사이트는 `/ko/` |
| OG 이미지 | **수정 필요** | `og-penguincut.png`에 `16:9 FILM` 문구와 `16:9` 배지가 들어 있다 |
| 기존 런치 문서 | **일부 오래됨** | Product Hunt 260자, GeekNews/Disquiet 16:9-only, AI 디렉토리 "스크린샷 없음" |

### 1-2. 실제로 확인한 현재 카피

YouTube 채널 설명:

```text
펭귄컷(PenguinCut) — AI 영상 하이라이트 에디터.
긴 영상에서 가장 강한 순간만 골라 16:9 하이라이트로 완성합니다. 자막, 음악, 인트로·아웃트로까지 한 번에.
https://penguincut.com/
```

GitHub 저장소 설명:

```text
PenguinCut - AI video highlight editor. Turns hours of footage into one cinematic 16:9 highlight in your browser.
```

X 바이오:

```text
PenguinCut · 펭귄컷 — AI video highlight editor. Long videos → one cinematic 16:9 highlight.
```

세 곳 모두 **16:9만 말하고 있다.** 9:16이 실제로 동작하는데 외부 프로필에서 그 사실이 빠져 있다. 이게 지금 가장 큰 불일치다.

### 1-3. "재제출"이 아니라 "증분"

| 하면 안 되는 표현 | 정확한 표현 |
| --- | --- |
| GSC에 사이트를 다시 등록하세요 | GSC는 그대로 두고, 새 URL만 URL 검사 → 색인 생성 요청 |
| sitemap을 다시 제출하세요 | sitemap은 그대로 두고, GSC에서 31개가 잡혔는지 확인. 필요할 때만 자식 sitemap 1회 제출 |
| Bing에 다시 등록하세요 | Bing은 그대로 두고, 새 URL만 URL Submission 또는 IndexNow |
| 네이버에 다시 등록하세요 | 네이버는 그대로 두고, 새 URL만 웹페이지 수집 요청 |

---

## 2. 검색엔진: 지금 할 일

### 2-1. 공통 원칙

- **최종 URL은 trailing slash 포함**이다. `/ko`가 아니라 `/ko/`를 넣는다.
- sitemap에 있는 canonical URL만 요청한다. `/studio`는 `noindex`라서 요청하지 않는다.
- 새 URL은 **한 번만** 요청한다. 결과가 없다고 매일 누르지 않는다.
- 검색엔진은 요청을 처리하는 데 시간이 걸린다. Google 공식 문서도 색인에 **1~2주** 걸릴 수 있다고 안내한다.
- 색인은 보장이 아니다. 요청은 "줄 세우기"이지 "즉시 게시"가 아니다.

### 2-2. Google Search Console

#### A. sitemap이 31개로 잡혔는지 확인

1. Search Console → 왼쪽 **색인 생성 → Sitemaps**.
2. `https://penguincut.com/sitemap.xml` 행을 클릭한다.
3. `sitemap-pages.xml`이 하위 sitemap으로 보이고, **발견된 페이지 31개**인지 확인한다.
4. 아직 7개로 보이면:
   - 24~72시간 기다린다. GSC가 이전에 읽은 sitemap을 캐시하고 있을 수 있다.
   - 그래도 7개면 `https://penguincut.com/sitemap-pages.xml`을 브라우저에서 열어 200인지 확인한다.
   - 7일이 지나도 31개가 아니면, GSC Sitemaps에 `sitemap-pages.xml`을 **한 번만** 추가 제출한다. `sitemap.xml`을 지우거나 다시 만들지는 않는다.

> GSC의 "발견된 페이지"는 색인된 페이지 수가 아니다. 크롤링 대기열에 들어간 URL 수다. 31개가 보이면 정상이다.

#### B. 우선순위 URL 검사

신규 페이지 10개가 추가되어 총 22개다. **GSC 색인 요청 할당량(보통 하루 10~12회)을 넘기지 않도록 이틀에 나눠 한다.** 이미 `/`, `/ko/`를 요청했더라도 **홈은 내용이 크게 바뀌었으므로 1회만 재검사**한다.

| 순서 | URL | 이유 |
| --- | --- | --- |
| 1 | `https://penguincut.com/` | 메인. 기능·사용법 섹션이 새로 생김 |
| 2 | `https://penguincut.com/ko/` | 한국어 메인. 네이버·구글 한국어 검색의 중심 |
| 3 | `https://penguincut.com/about/` | 브랜드·제품 설명 |
| 4 | `https://penguincut.com/ko/about/` | 한국어 브랜드 설명 |
| 5 | `https://penguincut.com/blog/introducing-penguincut/` | 출시 글. "무엇인가" 검색 의도 |
| 6 | `https://penguincut.com/ko/blog/introducing-penguincut/` | 한국어 출시 글 |
| 7 | `https://penguincut.com/use-cases/youtube-highlights/` | YouTube 하이라이트 유스케이스 |
| 8 | `https://penguincut.com/ko/use-cases/youtube-highlights/` | 한국어 YouTube 유스케이스 |
| 9 | `https://penguincut.com/use-cases/travel-vlog-highlights/` | 여행 브이로그 유스케이스 |
| 10 | `https://penguincut.com/ko/use-cases/travel-vlog-highlights/` | 한국어 여행 유스케이스 |
| 11 | `https://penguincut.com/use-cases/sports-highlights/` | 스포츠 하이라이트 유스케이스 |
| 12 | `https://penguincut.com/ko/use-cases/sports-highlights/` | 한국어 스포츠 유스케이스 |

**2일차 — 신규 유입 페이지 10개** (비교·무료 도구 검색어 직격)

| 순서 | URL | 이유 |
| --- | --- | --- |
| 13 | `https://penguincut.com/compare/opusclip-alternative/` | `opusclip alternative` 비교 검색 |
| 14 | `https://penguincut.com/ko/compare/opusclip-alternative/` | 한국어 비교 검색 |
| 15 | `https://penguincut.com/compare/capcut-alternative/` | `capcut alternative` 비교 검색 |
| 16 | `https://penguincut.com/ko/compare/capcut-alternative/` | 한국어 비교 검색 |
| 17 | `https://penguincut.com/tools/youtube-highlight-maker/` | GSC 반응 키워드 `youtube highlight` 직격 |
| 18 | `https://penguincut.com/ko/tools/youtube-highlight-maker/` | 한국어 도구 검색 |
| 19 | `https://penguincut.com/tools/video-to-shorts/` | `video to shorts` 검색 |
| 20 | `https://penguincut.com/ko/tools/video-to-shorts/` | 한국어 Shorts 변환 검색 |
| 21 | `https://penguincut.com/tools/extract-video-frames/` | `extract video frames` 검색 |
| 22 | `https://penguincut.com/ko/tools/extract-video-frames/` | 한국어 프레임 추출 검색 |

`privacy` / `terms` 4개는 급하지 않다. sitemap에 맡기고, 위 22개를 먼저 한다.

#### C. URL 검사 클릭 순서

1. Search Console 상단 검사창에 URL을 붙여넣는다.
2. 결과가 뜨면 **실시간 테스트**를 한 번 실행한다.
   - HTTP 200인지
   - canonical이 자기 URL인지
   - `noindex`가 없는지
3. 문제가 없으면 **색인 생성 요청**을 누른다.
4. "할당량을 초과했습니다"가 뜨면 **그날은 멈춘다**. 다음 날 이어서 한다.
5. 같은 URL을 다시 누르지 않는다. 3~7일 뒤 **페이지 색인 생성** 보고서에서 상태를 본다.

#### D. 페이지 색인 생성 보고서에서 보게 될 상태

| 상태 | 의미 | 할 일 |
| --- | --- | --- |
| 색인 생성됨 | Google이 색인함 | 없음 |
| 발견됨 - 현재 색인 생성되지 않음 | URL은 알지만 아직 크롤링 안 함 | 기다린다. 내부 링크·외부 링크가 늘면 빨라진다 |
| 크롤링됨 - 현재 색인 생성되지 않음 | 크롤링했지만 품질/중복 판단으로 보류 | canonical·hreflang·본문 중복 확인. 성급하게 URL을 바꾸지 않는다 |
| Google에서 선택한 표준 페이지가 다름 | 다른 URL을 canonical로 선택 | hreflang·canonical·trailing slash 확인 |
| noindex 태그가 있음 | 색인 차단 | `noindex`가 의도된 페이지인지 확인. `/studio`는 의도된 것 |

#### E. GSC에서 하지 말 것

- sitemap을 매일 삭제/재제출하지 않는다.
- 색인 요청 버튼을 반복 클릭하지 않는다.
- 색인이 안 된다고 canonical을 임의로 영어 페이지로 돌리지 않는다.
- `site:penguincut.com` 결과만 보고 "안 됐다"고 판단하지 않는다. GSC 보고서가 기준이다.

### 2-3. Bing Webmaster Tools

Bing은 이미 등록되어 있으므로 **사이트 추가/인증을 다시 하지 않는다.**

#### A. sitemap 확인

1. Bing Webmaster Tools → **Sitemaps**.
2. `https://penguincut.com/sitemap.xml`의 마지막 읽은 시간과 발견 URL 수를 확인한다.
3. 31개가 아니면 같은 URL로 **Resubmit** 한 번. 새 sitemap을 만들지 않는다.
4. 계속 0~7개면 `https://penguincut.com/sitemap-pages.xml`을 직접 제출해 본다. Bing은 sitemap index와 개별 sitemap을 모두 받는다.

#### B. URL Submission

1. Bing Webmaster Tools → **URL Submission**.
2. 위 GSC 우선순위 12개 중 **상위 5~10개**를 한 줄에 하나씩 넣는다.
3. UI에 표시되는 잔여 할당량을 확인한다. 할당량이 적으면 `/`, `/ko/`, `/about/`, `/ko/about/`, YouTube 유스케이스부터 넣는다.
4. 제출 후 **URL Inspection**에서 상위 2~3개를 확인한다.

#### C. IndexNow — 이미 코드가 있다

이 저장소에는 IndexNow 키 파일과 스크립트가 이미 있다.

- 키 파일: `reportist-video/public/c0ad38c5ba254964a9d8aa6e588adbe6.txt`
- 라이브 확인: `https://penguincut.com/c0ad38c5ba254964a9d8aa6e588adbe6.txt` → 200, 키 문자열 반환
- 실행:

```bash
cd reportist-video
npm run indexnow
```

이 명령은 `sitemap-pages.xml`의 31개 URL을 한 번에 IndexNow(Bing, Naver, Yandex 등)로 보낸다. 정상 응답은 `200` 또는 `202`이고, 첫 요청은 키 확인 전이라 `202`가 나올 수 있다.

**주의:**

- 이번처럼 **사이트 전체가 바뀐 배포**에서는 전체 URL 제출이 허용된다. 이후에는 실제로 바뀐 URL만 보낸다.
- IndexNow 공식 FAQ는 "사이트의 모든 URL을 한 번에 보내는 용도가 아니다"라고 안내한다. 마이그레이션·리디자인 직후는 예외로 본다.
- 배포 직후나 큰 콘텐츠 변경 후에만 실행한다. 매일 돌리지 않는다. 같은 URL을 반복 제출하면 크롤 할당량만 쓰고 `422`가 날 수 있다.
- IndexNow는 "알림"이지 색인 보장이 아니다.
- 키 파일을 바꾸면 `public/`의 키 파일과 스크립트가 같은 키를 쓰는지 확인한다.
- 이미 `npm run indexnow`를 돌렸다면 같은 URL을 또 보내지 않아도 된다.

### 2-4. 네이버 서치어드바이저

네이버도 이미 등록되어 있다. **사이트 등록/소유 확인을 다시 하지 않는다.**

#### A. 웹페이지 수집 요청

1. 네이버 서치어드바이저 → **웹마스터 도구 → 사이트 목록 → penguincut.com**.
2. 왼쪽 **요청 → 웹페이지 수집**.
3. 아래 URL을 우선순위대로 넣는다. 네이버는 한국어 페이지 비중이 높으므로 `/ko/`를 먼저 한다.

```text
https://penguincut.com/ko/
https://penguincut.com/
https://penguincut.com/ko/about/
https://penguincut.com/ko/blog/introducing-penguincut/
https://penguincut.com/ko/use-cases/youtube-highlights/
https://penguincut.com/ko/use-cases/travel-vlog-highlights/
https://penguincut.com/ko/use-cases/sports-highlights/
https://penguincut.com/about/
https://penguincut.com/blog/introducing-penguincut/
https://penguincut.com/use-cases/youtube-highlights/
```

4. 네이버 공식 안내 기준으로 수집은 **최소 1일~몇 주** 걸릴 수 있다. 같은 URL을 매일 반복 요청하지 않는다.
5. `수집보류`가 나와도 바로 재요청하지 않는다. 콘텐츠를 보강하거나 다른 경로(사이트맵·외부 링크)로 수집되게 한다.

#### B. 사이트맵

1. **요청 → 사이트맵 제출**에서 `https://penguincut.com/sitemap.xml`이 이미 있는지 확인한다.
2. 상태가 정상이면 새로 추가하지 않는다.
3. 이전 sitemap을 읽은 상태로 멈춰 있으면, 같은 URL로 **한 번만** 다시 제출해 갱신을 유도한다.
4. 네이버가 index sitemap을 못 읽으면 `https://penguincut.com/sitemap-pages.xml`을 직접 제출한다.

#### C. 네이버에서 하지 말 것

- 사이트를 지웠다가 다시 등록하지 않는다.
- 수집 요청을 매일 반복하지 않는다.
- 영어 페이지가 안 잡힌다고 한국어 페이지 canonical을 영어로 바꾸지 않는다.

### 2-5. 색인 기대 시간

| 검색엔진 | 보통 | 최악 | 판단 기준 |
| --- | --- | --- | --- |
| Google | 1~7일 | 2주 이상 | GSC 페이지 색인 생성 보고서 |
| Bing | 2~7일 | 2주 | Bing Site Explorer / URL Inspection |
| 네이버 | 1일~2주 | 몇 주 | 네이버 수집 요청 결과 |

3일 만에 안 보인다고 실패가 아니다. **2주 단위**로 본다. 위 기간은 공식 보장이 아니라 운영 경험치이고, Google·네이버 모두 색인 자체를 보장하지 않는다.

---

## 3. YouTube: 무엇을 어떻게 바꾸나

### 3-1. 현재 상태

- 채널 이름 `PenguinCut · 펭귄컷` — 이미 좋다. 바꾸지 않아도 된다.
- 핸들 `@penguincut_ai` — 유지한다.
- 아바타 — 설정되어 있다. `brand-assets/avatar-dark-800.png`와 일치하는지 확인한다.
- 설명 — **16:9-only. 반드시 수정.**
- 배너 — 공개 HTML에서 확인되지 않았다. YouTube Studio → 맞춤설정 → 브랜딩에서 직접 확인한다.
- 업로드 영상 — 36초 필름 7개 언어가 아직 모두 올라가지 않았을 수 있다. 아래 순서로 올린다.

### 3-2. 채널 기본 정보

YouTube Studio → **맞춤설정 → 기본 정보**.

| 항목 | 값 |
| --- | --- |
| 이름 | `PenguinCut · 펭귄컷` (현재 값 유지) |
| 핸들 | `@penguincut_ai` (현재 값 유지) |
| 설명 | 아래 복사 블록 |
| 링크 | 웹사이트, 한국어, GitHub, X |
| 연락처 | 운영 이메일 |
| 국가 | 대한민국 |

**채널 설명 (복사용, 1,000자 이내)**

```text
PenguinCut (펭귄컷) is a browser-based AI video highlight editor. It finds the strongest moments in long footage and turns them into one cinematic 16:9 or 9:16 highlight — with captions, music, intro/outro, and chapter bridges. Your original video files stay on your device; only sampled frames are sent for analysis. 7 languages. Free AI models included.

펭귄컷(PenguinCut)은 긴 영상에서 가장 강한 순간만 골라 16:9 또는 9:16 하이라이트로 완성하는 브라우저 기반 AI 영상 편집기입니다. 자막·음악·인트로/아웃트로·챕터 브릿지를 한 번에 붙이고, 원본 영상은 기기에 남습니다. 7개 언어, 무료 AI 모델 포함.

▶ Start free: https://penguincut.com/
▶ 한국어: https://penguincut.com/ko/
▶ GitHub: https://github.com/inpiniti/penguincut
▶ X: https://x.com/penguincut_ai
```

**채널 링크**

| 순서 | 표시 이름 | URL |
| --- | --- | --- |
| 1 | `PenguinCut — start free` | `https://penguincut.com/` |
| 2 | `한국어 사이트` | `https://penguincut.com/ko/` |
| 3 | `GitHub` | `https://github.com/inpiniti/penguincut` |
| 4 | `X` | `https://x.com/penguincut_ai` |

> GitHub 링크는 현재 "프로젝트 페이지"다. 실제 코드는 README의 `Source code` 링크로 안내한다. 5장 참고.

### 3-3. 배너와 아바타

| 항목 | 규격 | 사용할 파일/제작 |
| --- | --- | --- |
| 프로필 사진 | 800×800, 표시 98×98 원형 | `brand-assets/avatar-dark-800.png` |
| 배너 | 2560×1440, 안전 영역 1546×423, 6MB 이하 | **새로 제작 필요** |
| 동영상 워터마크 | 150×150, 투명 PNG | `brand-assets/avatar-transparent-800.png` (선택) |
| 썸네일 | 1280×720, 2MB 이하 | **새로 제작 필요** (없으면 자동 프레임) |

배너는 텍스트와 로고를 **가운데 1546×423 안**에 넣는다. TV에서는 전체, 데스크톱에서는 가운데 띠, 모바일에서는 더 좁게 잘리기 때문이다.

배너 구성 예시:

- 배경: `#0B1220` (아바타와 같은 네이비)
- 왼쪽: 흰색 펭귄 마크 + `PenguinCut` + `펭귄컷`
- 가운데: `Long videos in. One highlight out.`
- 오른쪽: 16:9 결과 프레임과 9:16 결과 프레임을 겹쳐 배치
- 하단: `penguincut.com` (작게)
- 금지: 가장자리에 텍스트, 16:9만 강조, `og-penguincut.png` 확대 사용

사용할 소스:

- 로고: `brand-assets/avatar-dark-800.png`
- 16:9 결과: `reportist-video/public/media/result-en.webp` (한국어 배너면 `result-ko.webp`)
- 9:16 결과: `reportist-video/public/media/result-v-en.webp` (한국어 배너면 `result-v-ko.webp`)
- 제품 화면: `reportist-video/docs/launch/assets/ph-01-editor-family.png`

> 현재 `og-penguincut.png`는 1200×630이고, 이미지 안에 `16:9 FILM` 문구가 있다. YouTube 배너로 확대하지 말고 새로 만든다.

### 3-4. 영상 업로드 순서

파일은 모두 `reportist-video/public/media/`에 있다.

| 순서 | 파일 | 언어 | 제목 | 링크 |
| --- | --- | --- | --- | --- |
| 1 | `promo-ko.mp4` | 한국어 | `펭귄컷(PenguinCut) — 36초로 보는 AI 영상 하이라이트` | `https://penguincut.com/ko/` |
| 2 | `promo-en.mp4` | English | `PenguinCut — AI Video Highlight Editor in 36 Seconds` | `https://penguincut.com/` |
| 3 | `promo-ja.mp4` | 日本語 | `PenguinCut — 36秒でわかるAI動画ハイライトエディター` | `https://penguincut.com/ja/` |
| 4 | `promo-zh.mp4` | 中文（简体） | `PenguinCut — 36 秒看懂 AI 视频精彩片段编辑器` | `https://penguincut.com/zh/` |
| 5 | `promo-es.mp4` | Español | `PenguinCut — El editor de highlights con IA en 36 segundos` | `https://penguincut.com/es/` |
| 6 | `promo-fr.mp4` | Français | `PenguinCut — L'éditeur de highlights par IA en 36 secondes` | `https://penguincut.com/fr/` |
| 7 | `promo-de.mp4` | Deutsch | `PenguinCut — Der KI-Highlight-Editor in 36 Sekunden` | `https://penguincut.com/de/` |

업로드 설정:

| 항목 | 값 |
| --- | --- |
| 카테고리 | 과학 및 기술 (Science & Technology) |
| 시청자층 | 아동용이 아닙니다 |
| 변경된 콘텐츠 | 아니요 (실제 인물·사건을 AI로 재현한 장면 없음) |
| 재생목록 | `PenguinCut — 36-second film` |
| 댓글 | 허용. 게시 후 채널 계정으로 고정 댓글 |
| 자막 | 대사가 없어 불필요. 자동 자막이 생기면 삭제하거나 그대로 둔다 |
| 공개 | 공개. 하루 1개씩 예약 공개 |
| 동영상 언어 | 각 파일의 언어로 설정 |
| 썸네일 | 전화번호 인증 전에는 자동 프레임. 인증 후 1280×720 커스텀 |

**9:16 Shorts 버전도 이미 있다**

`public/media/`에는 같은 36초 필름의 세로 버전이 7개 언어로 들어 있다. 규격은 720×1280, 36.5초다.

| 언어 | 파일 |
| --- | --- |
| 한국어 | `promo-v-ko.mp4` |
| English | `promo-v-en.mp4` |
| 日本語 | `promo-v-ja.mp4` |
| 中文（简体） | `promo-v-zh.mp4` |
| Español | `promo-v-es.mp4` |
| Français | `promo-v-fr.mp4` |
| Deutsch | `promo-v-de.mp4` |

Shorts에는 `promo-*.mp4`가 아니라 **`promo-v-*.mp4`를 올린다.** 16:9 필름을 Shorts에 올리면 위아래가 잘리거나 레터박스가 생긴다. 세로 비율이고 3분 이하이므로 Shorts로 자동 인식된다. 16:9 필름과 같은 재생목록에 섞지 말고, 필요하면 `PenguinCut — Shorts` 재생목록을 따로 만든다.

### 3-5. 설명·태그·고정 댓글

#### 한국어 영상

**설명**

```text
펭귄컷(PenguinCut)은 AI로 영상 속 최고의 순간을 찾아 16:9 또는 9:16 하이라이트로 완성하는 브라우저 기반 에디터입니다.
36초 필름으로 보는 펭귄컷의 작동 방식. 원본 영상은 기기에 남고, 분석에는 샘플 프레임만 사용합니다.

▶ 펭귄컷 시작하기: https://penguincut.com/ko/
▶ English: https://penguincut.com/

#펭귄컷 #PenguinCut #AI영상편집 #쇼츠
```

**태그**

```text
펭귄컷, 팽귄컷, PenguinCut, AI 영상 하이라이트, 영상 하이라이트 만들기, AI 영상 편집, 유튜브 하이라이트, 쇼츠 하이라이트, 9:16, 세로 영상
```

**고정 댓글**

```text
펭귄컷은 설치 없이 브라우저에서 바로 시작합니다. 16:9 또는 9:16 프로젝트를 골라 하이라이트를 만들어 보세요 → https://penguincut.com/ko/
```

#### English video

**Description**

```text
PenguinCut turns long footage into one cinematic AI highlight in your browser. Choose a 16:9 project for YouTube or a 9:16 project for Shorts, Reels, and TikTok. Your original video files stay on your device; only sampled frames are sent for analysis.
A 36-second look at how PenguinCut finds the moments worth keeping.

▶ Try PenguinCut: https://penguincut.com/
▶ 7 languages available.

#PenguinCut #AIVideoEditor #VideoHighlights #Shorts
```

**Tags**

```text
PenguinCut, AI video highlight editor, AI highlight generator, video highlight maker, long video to highlight, AI video editor, YouTube highlight, YouTube Shorts, 9:16, vertical video
```

**Pinned comment**

```text
PenguinCut runs in your browser — no install. Start a 16:9 or 9:16 project here → https://penguincut.com/
```

#### 나머지 5개 언어: 설명에서 이 문장만 교체

기존 `docs/youtube-upload-kit.md`의 설명을 쓰되, 아래 문장을 **16:9 & 9:16**으로 바꾼다.

| 언어 | 기존 문장 | 교체 문장 |
| --- | --- | --- |
| 日本語 | `ブラウザで16:9動画に仕上げます。` | `ブラウザで16:9・9:16動画に仕上げます。` |
| 中文 | `在浏览器中导出 16:9 视频。` | `在浏览器中导出 16:9 和 9:16 视频。` |
| Español | `exportar un vídeo 16:9 en tu navegador.` | `exportar un vídeo 16:9 y 9:16 en tu navegador.` |
| Français | `exporter une vidéo 16:9 dans votre navigateur.` | `exporter une vidéo 16:9 et 9:16 dans votre navigateur.` |
| Deutsch | `exportiert ein 16:9-Video im Browser.` | `exportiert ein 16:9- und 9:16-Video im Browser.` |

고정 댓글도 각 언어에서 `16:9` 뒤에 `또는 9:16`에 해당하는 표현을 넣는다. 예: `16:9 or 9:16`, `16:9 または 9:16`, `16:9 或 9:16`, `16:9 o 9:16`, `16:9 ou 9:16`, `16:9 oder 9:16`.

### 3-6. 재생목록과 채널 홈

- 재생목록 `PenguinCut — 36-second film`을 만들고 7개를 모두 넣는다.
- 채널 홈 → **맞춤설정 → 레이아웃**:
  - 채널 트레일러: `promo-en.mp4` (또는 한국어 타깃이면 `promo-ko.mp4`)
  - 추천 동영상: `promo-ko.mp4` 또는 조회수가 가장 높은 영상
  - 추천 재생목록: `PenguinCut — 36-second film`
- 게시 후 각 영상에서 **고정 댓글**을 단다.
- 구독자 0명일 때 커뮤니티 게시물은 효율이 낮다. 3~4개 영상이 올라간 뒤에 `16:9 vs 9:16` 투표를 한 번 한다.

### 3-7. YouTube에서 하지 말 것

- 7개를 같은 날 한꺼번에 공개하지 않는다. 하루 1개씩 예약한다.
- 16:9 필름(`promo-*.mp4`)을 Shorts용이라고 부르지 않는다. Shorts에는 `promo-v-*.mp4`를 쓴다.
- `펭귄컷`과 무관한 인기 태그를 넣지 않는다.
- 자동 자막이 음악만 받아쓰게 두지 않는다. 필요 없으면 삭제한다.
- 조회수 구매, 구독자 구매, 댓글 도배를 하지 않는다.

---

## 4. GitHub: `inpiniti/penguincut`를 프로젝트 페이지로 정리

### 4-1. 현재 상태의 핵심

- `https://github.com/inpiniti/penguincut`는 **README만 있는 저장소**다.
- 실제 앱 코드는 `https://github.com/inpiniti/seedtick/tree/main/reportist-video`에 있다.
- 그런데 일부 문서는 `penguincut`를 "프론트엔드 저장소"라고 부른다. 이건 사실과 다르다.
- 지금 설명은 `16:9 highlight`로 끝난다. README도 6줄뿐이다.

### 4-2. About 수정

GitHub 저장소 → 오른쪽 **About** → 연필 아이콘.

| 필드 | 값 |
| --- | --- |
| Description | `Browser-based AI video highlight editor. Turns long footage into one cinematic 16:9 or 9:16 highlight. Original files stay on your device.` |
| Website | `https://penguincut.com` |
| Topics | 아래 12개 |

Topics:

```text
ai-video-editor
video-highlight
browser-based
local-first
react
typescript
vite
video-editing
youtube-shorts
vertical-video
content-creation
privacy
```

> `open-source`는 코드 저장소가 따로 있어 헷갈릴 수 있으니 넣지 않는다. README에서 실제 코드 위치를 밝힌다.

### 4-3. README 교체

아래 내용으로 `README.md`를 통째로 바꾼다. 이미지는 저장소에 `assets/editor.png`로 올리는 방식을 권장한다.

1. `reportist-video/docs/launch/assets/ph-01-editor-family.png`를 `editor.png`로 이름을 바꿔 `penguincut` 저장소의 `assets/`에 업로드한다.
2. 아래 README의 `assets/editor.png` 경로를 그대로 쓴다.
3. 커밋 메시지 예: `docs: update project page for 16:9 and 9:16`

```markdown
# PenguinCut · 펭귄컷

**Browser-based AI video highlight editor.**  
Find the strongest moments in long footage and turn them into one cinematic **16:9 or 9:16** highlight — captions, music, intro/outro, and chapter bridges included. Original video files stay on your device; only sampled frames are sent for analysis.

[Website](https://penguincut.com/) · [Open Studio](https://penguincut.com/studio) · [한국어](https://penguincut.com/ko/) · [X](https://x.com/penguincut_ai) · [YouTube](https://www.youtube.com/@penguincut_ai)

![PenguinCut editor](assets/editor.png)

## What it does

- AI climax detection across clips and long recordings
- Automatic captions refined with context
- Cinematic title, channel, date, and location overlays
- Intro, outro, and chapter bridges for multi-day trips or events
- Royalty-free music with adjustable volume
- **16:9** project for YouTube, **9:16** project for Shorts, Reels, and TikTok
- 7 languages: English, Korean, Japanese, Chinese, Spanish, French, German

## How it works

1. Add your clips in the browser. The original file never leaves your device.
2. Sample frames are scored by a vision model; only those frames and a prompt are sent.
3. Review the proposed cuts, trim or reorder them, then render locally with Canvas, MediaRecorder, and Web Audio.

## Privacy

- Original video files are never uploaded.
- Only sampled frames plus a text prompt are sent for AI analysis.
- Final rendering happens in your browser.
- API keys, when used, are stored in the browser and sent directly to the provider.

## Source code

The app lives in the `reportist-video` package of the Seedtick monorepo:

https://github.com/inpiniti/seedtick/tree/main/reportist-video

## Links

- Website: https://penguincut.com/
- Korean: https://penguincut.com/ko/
- Studio: https://penguincut.com/studio
- X: https://x.com/penguincut_ai
- YouTube: https://www.youtube.com/@penguincut_ai
```

### 4-4. Social preview

GitHub → Settings → General → **Social preview** → Upload.

- 권장: 1280×640, PNG/JPG/GIF, 1MB 이하.
- 현재 `og-penguincut.png`는 1200×630이고 **16:9 FILM** 문구가 있어 쓰지 않는다.
- 새로 만들 때: 왼쪽 `PenguinCut · 펭귄컷`, 오른쪽 16:9와 9:16 프레임, 하단 `penguincut.com`.
- 시간이 없으면 **비워 둔다.** 잘못된 16:9 이미지를 올리는 것보다 낫다.

### 4-5. 프로필 고정

`https://github.com/inpiniti` 프로필에서 **Customize your pins** → `penguincut`를 고정한다. GitHub 검색과 프로필 방문자가 프로젝트를 바로 볼 수 있다.

### 4-6. `seedtick` 저장소도 정리할 것 (선택)

실제 코드 저장소의 설명이 비어 있다.

| 필드 | 권장 값 |
| --- | --- |
| Description | `Monorepo for Reportist and PenguinCut. The PenguinCut app lives in /reportist-video.` |
| Homepage | `https://penguincut.com` |
| Topics | `penguincut`, `ai-video-editor`, `monorepo`, `react`, `typescript` |

> `penguincut` 저장소의 README에 실제 코드 링크를 넣으면, "오픈소스인가요?" 질문에 대한 답이 명확해진다.

---

## 5. X: 바이오·배너·고정 스레드

### 5-1. 현재 상태

- 이름 `PenguinCut · 펭귄컷` — 유지.
- 아바타 — 설정되어 있다. `brand-assets/avatar-dark-800.png`인지 확인.
- 바이오 — **16:9-only. 수정 필요.**
- 배너 — **비어 있음. 새로 제작.**
- 웹사이트 — `https://penguincut.com/ko/`로 되어 있다. 영어 바이오와 섞이므로 루트로 바꾸는 편이 낫다.
- 게시물 1개 — 지우지 말고 그대로 두고, 아래 5개 스레드를 새로 올린 뒤 첫 게시물을 고정한다.

### 5-2. 프로필 수정

X → 프로필 → **프로필 수정**.

| 항목 | 값 |
| --- | --- |
| 이름 | `PenguinCut · 펭귄컷` |
| 바이오 | 아래 148자 버전 |
| 위치 | `Korea` (또는 `Seoul, Korea`) |
| 웹사이트 | `https://penguincut.com/` |
| 배너 | 1500×500 PNG/JPG, 5MB 이하 |
| 프로필 사진 | 400×400, `brand-assets/avatar-dark-800.png` |

**바이오 (148자)**

```text
AI video highlight editor in your browser. Long videos → one cinematic 16:9 or 9:16 highlight. Originals stay on your device. https://penguincut.com
```

> X는 URL을 23자로 계산한다. 위 문자열은 148자라 160자 제한 안에 들어간다.

### 5-3. 배너 제작

- 규격: 1500×500.
- 모바일에서는 가운데가 크게 잘리므로, 텍스트는 중앙 1200×400 안에 둔다.
- 구성:
  - 배경 `#0B1220`
  - 왼쪽: 펭귄 마크 + `PenguinCut`
  - 가운데: `16:9 for YouTube. 9:16 for Shorts.`
  - 오른쪽: 16:9 결과 + 9:16 결과
- 배너에 URL을 넣지 않는다. 바이오에 이미 있다.
- 현재 OG 이미지를 확대하지 않는다. 16:9 문구가 그대로 보인다.

### 5-4. 고정 스레드 (5개)

첫 게시물에 이미지(16:9 + 9:16 비교)를 붙이고, 마지막에 링크를 넣는다. 게시 후 첫 게시물을 **고정**한다.

```text
Long videos are where highlights go to die. You film 40 minutes, then never open the editor. PenguinCut flips the workflow: AI picks the candidates, you review and adjust.
```

```text
How it works: 1) frames are sampled in your browser 2) a vision model scores them 3) you get 1–3 peak moments per video 4) you trim/reorder 5) Canvas + MediaRecorder render the final film locally.
```

```text
Pick 16:9 for YouTube or 9:16 for Shorts, Reels, and TikTok at project start. Each format has its own safe-area layout. Need both? Start two projects from the same footage.
```

```text
Your original video never leaves your device. Only sampled frames are sent for analysis. 7 languages. Free AI models included; bring your own API key if you want another model.
```

```text
Try it: https://penguincut.com/?utm_source=x&utm_medium=social&utm_campaign=launch_2026q4
```

**팁:**

- 첫 게시물에는 링크를 넣지 않는다. 도달이 줄어들 수 있다. 마지막 게시물에만 링크를 둔다.
- 2번 게시물에는 `promo-en.mp4`를 짧게 붙이거나, 16:9/9:16 비교 이미지를 붙인다.
- 게시 시간: 화~목 09:00~11:00 ET(한국 23:00~다음 날 01:00). 한국 타깃이면 20:00~22:00 KST.
- 업보트·리트윗을 지인에게 요청하지 않는다. X는 자동화/조작을 감점한다.

---

## 6. 외부 게시: 무엇을, 어떤 이미지로, 어떤 순서로

### 6-1. 자산 목록: 쓸 수 있는 것과 쓰면 안 되는 것

| 자산 | 경로 | 규격 | 판정 |
| --- | --- | --- | --- |
| 제품 히어로 (가족 영상) | `docs/launch/assets/ph-01-editor-family.png` | 1270×760, 397KB | ✅ 가장 추천 |
| 제품 히어로 (여행) | `docs/launch/assets/ph-01-editor.png` | 1270×760, 539KB | ✅ 가능 |
| AI 분석 | `docs/launch/assets/ph-02-ai-analysis.png` | 1270×760, 388KB | ✅ |
| 브릿지 | `docs/launch/assets/ph-03-bridges.png` | 1270×760, 556KB | ✅ |
| 음악 | `docs/launch/assets/ph-04-music.png` | 1270×760, 533KB | ✅ |
| 내보내기 | `docs/launch/assets/ph-05-export.png` | 1270×760, 563KB | ✅ |
| 날짜 브릿지 | `docs/launch/assets/ph-06-date-bridge.png` | 1270×760, 311KB | ✅ 선택 |
| PH 썸네일 | `docs/launch/assets/ph-thumbnail-240.png` | 240×240, 11KB | ✅ |
| 로고 | `public/icon-512x512.png` | 512×512, 14KB | ✅ |
| 아바타 | `brand-assets/avatar-dark-800.png` | 800×800, 26KB | ✅ |
| 9:16 결과 | `public/media/result-v-{ko,en,ja,zh,es,fr,de}.webp` | 720×1280, 16~17KB | ✅ 9:16 증거. WebP 안 되는 곳은 PNG 변환 |
| 9:16 포스터 | `public/media/poster-v-{ko,en,...}.webp` | 1080×1920, 32~38KB | ✅ 커버용 |
| 16:9 결과 | `public/media/result-{ko,en,ja,zh,es,fr,de}.webp` | 960×540, 20KB | ✅ |
| 데모 영상 KO | `public/media/promo-ko.mp4` | 1280×720, 36.5초 | ✅ |
| 데모 영상 EN | `public/media/promo-en.mp4` | 1280×720, 36.5초 | ✅ |
| 9:16 데모 KO | `public/media/promo-v-ko.mp4` | 720×1280, 36.5초 | ✅ Shorts·Reels용 |
| 9:16 데모 EN | `public/media/promo-v-en.mp4` | 720×1280, 36.5초 | ✅ Shorts·Reels용 |
| OG 이미지 | `public/og-penguincut.png` | 1200×630, 40KB | ❌ `16:9 FILM` 문구 |
| PH/런치 문서 | `docs/launch/*.md` | — | ⚠️ 일부 16:9-only. 이 문서 우선 |
| QA 스크린샷 | `after-*.png`, `baseline-*.png`, `verify-*.png` | — | ❌ 외부 사용 금지 |

**9:16 이미지 변환 팁:** Product Hunt·일부 디렉토리는 WebP를 받지 않을 수 있다. `result-v-en.webp`를 720×1280 PNG로 변환해 `result-v-en.png`로 저장한다. 한국어 채널이면 `result-v-ko.webp`를 쓴다. 변환은 포토샵·미리보기·온라인 변환기 아무거나 된다.

### 6-2. 채널별 조합

| 채널 | 언어 | 본문 | 이미지/영상 | CTA | 시간 |
| --- | --- | --- | --- | --- | --- |
| Disquiet | 한국어 | 왜 만들었는지 + 9:16 동작 | `ph-01-editor-family` + `ph-02-ai-analysis` + `ph-05-export` + `result-v-ko` | `/ko/` + UTM | 화~목 10~11시 KST |
| GeekNews | 한국어 | 기술 상세 + 한계 | `ph-02` 1장 또는 생략 | `/ko/` + UTM | 화~목 10~11시 KST |
| Product Hunt | 영어 | 제품 + 메이커 스토리 | `ph-01`~`ph-06` + 9:16 1장 | 클린 URL | 화~목 00:01 PT |
| AI 디렉토리 | 영어 | 표준 필드 | 로고 + `ph-01`, `ph-02`, `ph-05` + 데모 | 클린 URL | 심사 1~4주 |
| Hacker News | 영어 | 기술 + 피드백 요청 | 없음 | 클린 URL | 화~목 09~11시 ET |
| Reddit | 영어 | 솔직한 빌드 스토리 | `ph-01-editor-family.png` 또는 9:16 | 클린 URL | 화~목 09~11시 ET |
| Dev.to | 영어 | 기술 글 | `ph-02`, `ph-05`, 9:16 | 본문 링크 | 수~목 |
| Velog | 한국어 | 기술 글 | `ph-02`, `ph-05`, 9:16 | 본문 링크 | 주말/월요일 |

### 6-3. Disquiet

**제목**

```text
펭귄컷(PenguinCut) — 긴 영상에서 하이라이트만 뽑아 주는 브라우저 앱
```

**한 줄 소개 (53자)**

```text
긴 영상에서 가장 강한 순간만 골라 16:9 또는 9:16 하이라이트로 만들어 주는 브라우저 앱
```

**카테고리·태그**

- 카테고리: 영상 · AI
- 태그: `AI`, `영상편집`, `하이라이트`, `브라우저`, `사이드프로젝트`, `쇼츠`

**본문**

```text
찍어 두고 한 번도 다시 안 본 영상이 많았습니다.

여행 다녀와서 찍은 30분, 웨딩 원본 2시간, 주말 경기 녹화 90분. 편집 앱을 열면 컷 고르는 데만 한 시간이 걸리고, 그 시간이 아까워서 결국 안 건드리게 됩니다.

그래서 "고르는 일"을 AI에 넘기고, 사람은 "확인하고 다듬는 일"만 하도록 만들었습니다.

1. 영상을 브라우저에서 불러오면 프레임을 일정 간격으로 샘플링합니다. 원본 파일은 서버로 가지 않습니다.
2. 샘플 프레임을 비전 모델로 분석해 극적인 구간 후보를 뽑습니다.
3. 영상마다 1~3개의 결정적 구간을 골라 1.5~4.5초 단위로 정리하고, 겹치는 구간은 제거합니다.
4. 사용자는 컷을 보고 자르거나 순서를 바꿉니다.
5. 인트로·날짜/장소 전환·아웃트로·배경음악·자막을 붙여 16:9 또는 9:16으로 렌더링합니다.

프로젝트를 시작할 때 16:9(YouTube)와 9:16(Shorts·Reels·TikTok) 중 하나를 고릅니다. 세로 프로젝트는 플랫폼별 세이프 영역을 기준으로 자막과 오버레이를 배치합니다. 같은 원본으로 두 포맷을 만들려면 프로젝트를 두 번 시작하면 됩니다. AI가 고른 컷은 완전히 같지 않을 수 있습니다.

원본 영상은 서버로 올라가지 않습니다. 분석에 쓰는 건 브라우저에서 뽑은 소량의 프레임이고, 최종 렌더링도 브라우저에서 돌립니다. 그래서 서버 비용이 영상 길이에 비례하지 않고, 기본 AI 모델을 무료로 제공할 수 있습니다.

만들면서 가장 오래 붙잡았던 건 렌더링이었습니다. Canvas + MediaRecorder + Web Audio로 컷을 이어 붙이면 구간 경계에서 오디오가 끊기고 프레임이 한 장씩 튀었습니다. 경계마다 오디오 버퍼를 이어 붙이고, 컷 시작 프레임을 고정한 뒤에야 결과물이 자연스러워졌습니다.

7개 언어(한국어·영어·일본어·중국어·스페인어·프랑스어·독일어)를 지원하고, 기본 AI 모델은 무료입니다. 다른 모델을 쓰고 싶으면 자기 API 키를 연결할 수 있습니다.

https://penguincut.com/ko/?utm_source=disquiet&utm_medium=community&utm_campaign=launch_2026q4
```

**이미지 순서**

| 순서 | 파일 | 캡션 |
| --- | --- | --- |
| 1 (커버) | `ph-01-editor-family.png` | `AI가 후보 컷을 고르고, 사용자는 확인하고 다듬습니다.` |
| 2 | `ph-02-ai-analysis.png` | `3개 클립을 분석해 결정적 구간만 남깁니다.` |
| 3 | `ph-05-export.png` | `55.8초 원본 → 16.4초 하이라이트. 브라우저에서 렌더링합니다.` |
| 4 | `result-v-ko.webp` → PNG | `9:16 프로젝트는 Shorts·Reels·TikTok 세이프 영역을 따릅니다.` |

**메이커 댓글**

```text
만든 사람입니다. 처음엔 컷을 많이 뽑아 주면 좋겠다고 생각했는데, 실제로 써 보니 20~30개 중에 진짜 쓸 건 두세 개더군요. 그래서 영상 하나당 1~3구간만 고르게 바꿨습니다. 대신 인트로·브릿지·아웃트로를 붙여서 결과물이 "짧은 클립 모음"이 아니라 한 편의 영상처럼 보이게 했습니다.

16:9와 9:16 중 무엇이 더 필요한지, 그리고 어떤 영상에 써 보셨는지 궁금합니다. 컷이 더 많았으면 좋겠는지, 지금처럼 적고 강한 쪽이 좋은지도 알려 주세요.
```

**주의:**

- Disquiet는 업데이트 로그가 중요하다. 첫 글만 올리고 끝내지 말고, 9:16 추가·버그 수정·사용 사례를 짧게라도 남긴다.
- "무료"는 "기본 AI 모델 무료, 자기 API 키 연결 가능"으로 답한다.
- 16:9-only라는 말을 쓰지 않는다.

### 6-4. GeekNews

**제목**

```text
Show GN: PenguinCut – 긴 영상을 16:9/9:16 하이라이트로 만드는 브라우저 앱
```

**본문**

```text
안녕하세요. 긴 영상에서 하이라이트만 뽑아 주는 브라우저 앱 PenguinCut을 만들었습니다.

여행 영상 30분, 웨딩 원본 2시간, 경기 녹화 90분 — 찍어 두고 한 번도 다시 안 본 파일이 쌓여 있었습니다. 편집 앱을 열고 컷을 고르는 과정이 귀찮아서, "가장 강한 순간 몇 개만 골라 하나의 하이라이트로 붙여 주는" 도구를 만들었습니다.

동작 방식
1. 브라우저에서 영상의 프레임을 일정 간격으로 샘플링합니다. 원본 파일은 업로드하지 않습니다.
2. 샘플 프레임을 비전 모델에 보내 극적인 구간 후보를 JSON으로 받습니다.
3. 영상마다 1~3개의 결정적 구간을 받고, 각 구간을 1.5~4.5초로 제한하고 겹침을 제거해 컷 리스트로 만듭니다.
4. 사용자가 컷을 검토하고 자르거나 순서를 바꾼 뒤, Canvas + MediaRecorder + Web Audio로 브라우저에서 렌더링합니다.
5. 인트로, 날짜·장소 전환 브릿지, 아웃트로, 배경음악, 자막까지 한 번에 붙입니다.

16:9와 9:16
프로젝트를 시작할 때 출력 방향을 고릅니다. 16:9는 YouTube, 9:16은 Shorts·Reels·TikTok용입니다. 세로 프로젝트는 플랫폼별 세이프 영역을 기준으로 자막과 오버레이를 배치합니다. 같은 원본으로 두 포맷을 만들려면 프로젝트를 두 번 시작해야 하고, AI가 고른 컷은 완전히 같지 않을 수 있습니다.

기술적으로 신경 쓴 부분
- 원본 영상은 기기에 남습니다. 서버로 가는 건 샘플 프레임과 메타데이터뿐입니다.
- Vercel 서버리스의 4.5MB 요청 제한 때문에, 분석용 프레임을 캔버스에서 초경량으로 다시 샘플링합니다.
- 렌더링도 브라우저에서 하므로 서버 비용이 영상 길이에 비례하지 않습니다. 대신 긴 영상은 기기 성능을 탑니다.
- 7개 언어(한국어·영어·일본어·중국어·스페인어·프랑스어·독일어)를 지원합니다.

가격
기본 제공되는 AI 모델은 무료로 쓸 수 있고, 다른 모델을 쓰고 싶으면 자기 API 키를 연결할 수 있습니다.

한계도 있습니다
- 1시간 넘는 영상은 프레임 샘플링에 시간이 꽤 걸립니다.
- AI 컷은 짧게 나옵니다. 영상 하나당 1~3구간, 합쳐서 10초 안쪽이라 인트로·브릿지·아웃트로를 붙여 완성합니다.
- AI가 고른 컷이 항상 정답은 아니어서, 검토 화면에서 직접 손보는 걸 전제로 만들었습니다.
- 9:16은 프로젝트를 새로 시작해야 합니다. 같은 프로젝트에서 버튼 한 번으로 두 포맷을 뽑는 기능은 아직 없습니다.

https://penguincut.com/ko/?utm_source=geeknews&utm_medium=community&utm_campaign=launch_2026q4
```

**이미지:** `ph-02-ai-analysis.png` 1장. GeekNews가 이미지 업로드를 지원하지 않으면 생략하고, 본문 링크로 충분하다.

**댓글 대응:**

| 예상 질문 | 답변 |
| --- | --- |
| 서버에서 렌더링하면 안 되나? | 서버 비용이 영상 길이에 비례해 무료 티어를 유지할 수 없다. 브라우저 렌더링은 기기 성능을 쓰는 대신 비용이 0이다 |
| AI 모델 뭐 씀? | AI Gateway를 통해 비전 모델로 프레임을 분석한다. 모델은 교체 가능하고 자기 키도 지원한다 |
| 개인정보는? | 원본 파일은 전송하지 않고, 샘플 프레임만 분석에 사용한다. 렌더링은 로컬 |
| 왜 세로가 별도 프로젝트인가? | 16:9와 9:16은 프레임·자막·세이프 영역이 다르다. 한 프로젝트에서 동시에 두 포맷을 뽑는 기능은 아직 없다 |
| 컷이 왜 이렇게 짧나? | 영상당 1~3구간, 각 1.5~4.5초로 제한해 가장 강한 것만 남긴다. 인트로·브릿지·아웃트로를 붙이면 30초~1분대가 된다 |
| 유료화 계획은? | 기본 모델은 무료 유지. 고급 모델·대용량 처리에 과금하는 방향을 검토 중 |
| 오픈소스인가? | 앱 코드는 `inpiniti/seedtick`의 `reportist-video`에 공개되어 있다. `penguincut`은 프로젝트 페이지다 |

**주의:** GeekNews는 과장된 마케팅 문구를 바로 지적한다. "혁신적", "10배" 같은 표현을 쓰지 않는다. 첫 댓글에 링크를 도배하지 않는다. 게시 후 2~3시간은 댓글을 볼 수 있는 시간에 올린다.

### 6-5. Product Hunt

기존 `product-hunt.md`는 **260자 제한, 16:9-only** 기준이라 오래됐다. 아래 값을 쓴다.

| 필드 | 값 |
| --- | --- |
| Name | `PenguinCut` |
| Tagline (60자) | `Turn long videos into one cinematic highlight` (45자) |
| Description (500자) | 아래 267자 버전 |
| Topics (3개) | Video, Artificial Intelligence, Content Creation |
| Pricing | Free |
| Link | `https://penguincut.com` |
| Logo | `ph-thumbnail-240.png` (240×240) |
| Gallery | `ph-01`~`ph-06` + 9:16 이미지 1장 |
| Demo | `promo-en.mp4` |

**Description (267자)**

```text
PenguinCut finds the strongest moments in long footage and turns them into one cinematic 16:9 or 9:16 highlight, with captions, music, and intro/outro. Analysis and rendering run in your browser, so originals stay on your device. Free AI models included. 7 languages.
```

**Gallery 순서와 캡션**

| 순서 | 파일 | 캡션 |
| --- | --- | --- |
| 1 | `ph-01-editor-family.png` | `AI picks the moments. You keep control.` |
| 2 | `ph-02-ai-analysis.png` | `It watches the footage, then proposes the cuts.` |
| 3 | `ph-03-bridges.png` | `Transitions only where the scene changes.` |
| 4 | `ph-04-music.png` | `Built-in music, or bring your own track.` |
| 5 | `ph-05-export.png` | `55.8s in. 16.4s out. Rendered on your device.` |
| 6 | `ph-06-date-bridge.png` | `The date bridge itself.` |
| 7 (권장) | 새 이미지 `ph-07-formats.png` | `16:9 for YouTube. 9:16 for Shorts.` |

7번은 아직 없다. 1270×760 캔버스에 `result-en.webp`와 `result-v-en.webp`를 나란히 놓고, 상단에 `16:9 FOR YOUTUBE / 9:16 FOR SHORTS`를 넣어 만들면 된다. 시간이 없으면 6장만 올리고, 설명과 메이커 댓글에서 9:16을 언급한다.

**Maker comment**

```text
Hi Product Hunt 👋

I built PenguinCut because I had 40 minutes of travel footage I never touched. Opening an editor meant an hour of scrubbing before I made a single cut, so I didn't.

So I flipped it: the AI picks the candidates, and I only review and adjust.

How it works:
1. Frames are sampled in your browser — the original file never leaves your device.
2. A vision model scores those frames and returns candidate moments as JSON.
3. Candidates are filtered (min 1s, no overlaps) into a cut list.
4. You review, trim, reorder.
5. Canvas + MediaRecorder + Web Audio render the final film in the browser — intro, date/place bridges, outro, music, captions.

Two things I deliberately kept: rendering in the browser (server cost doesn't scale with video length, which is how the free tier survives) and a clear format choice at project start. Pick 16:9 for YouTube, or 9:16 for Shorts, Reels, and TikTok. Each format has its own safe-area layout. If you need both, you start two projects from the same footage; the AI cut is not guaranteed to be identical.

It supports 7 languages, and the bundled AI models are free — you can also plug in your own API key.

I'd love to know: what would you actually use this for — travel, weddings, sports, or something else? And which format do you need first: 16:9 or 9:16?

Thanks for looking 🙏
```

**런치 타이밍**

- 화·수·목 중 하루.
- **00:01 PT**에 공개. 11월(PST) 기준 한국 시간 **17:01**.
- 최대 30일 전에 예약 가능하다. 페이지가 100% 완성되기 전에는 예약하지 말고 draft로 둔다.
- 런치 후 6~8시간은 댓글에 바로 답한다.
- 업보트 요청, 지인 DM, 링크 도배를 하지 않는다.

### 6-6. AI 디렉토리: TAAFT · Futurepedia · Toolify

세 곳 모두 같은 날 제출해 심사를 병렬로 돌린다. 무료 등재만 선택한다.

**공통 필드**

| 필드 | 값 |
| --- | --- |
| Name | `PenguinCut` |
| Website | `https://penguincut.com` |
| Tagline | `Turn long videos into one cinematic 16:9 or 9:16 highlight` (58자) |
| Short description | `Browser-based AI video highlight editor. Turns long footage into a cinematic 16:9 or 9:16 highlight with captions and music.` (124자) |
| Category | AI Video Editor / Video Editing |
| Pricing | `100% Free` (로그인·업로드 없음, 자기 API 키는 선택) |
| Logo | `public/icon-512x512.png` |
| Screenshots | `ph-01`, `ph-02`, `ph-05` + 9:16 결과 1장 |
| Demo video | `promo-en.mp4` |
| X | `https://x.com/penguincut_ai` |
| YouTube | `https://www.youtube.com/@penguincut_ai` |
| GitHub | `https://github.com/inpiniti/penguincut` |

**Long description**

```text
PenguinCut is a browser-based AI video highlight editor. Add a long recording — travel footage, a wedding, a match — and it samples frames locally, scores them with a vision model, and returns 1–3 peak moments per video, each trimmed to 1.5–4.5 seconds. You review the cuts, trim or reorder them, then render a highlight with captions, background music, an intro, date/place bridges, and an outro.

Choose 16:9 for YouTube or 9:16 for Shorts, Reels, and TikTok when you start a project. Each orientation has its own frame and safe-area layout; to produce both, start two projects from the same footage.

The original file never leaves your device: only sampled frames are sent for analysis, and the final render happens in the browser using Canvas, MediaRecorder, and Web Audio. That keeps server cost flat regardless of video length, which is why the bundled AI models are free. You can also connect your own API key for other models.

Supported languages: English, Korean, Japanese, Chinese, Spanish, French, German.
```

**사이트별 메모**

| 사이트 | 메모 |
| --- | --- |
| There's An AI For That | 무료 등재 가능. 유료 상위 노출은 선택하지 않는다. 카테고리 `Video` → `Video editing` |
| Futurepedia | 무료 심사 1~4주. `Pricing model`은 `Free`로 선택한다 (유료 플랜 없음) |
| Toolify | `Submit Tool` 폼. 등재 후 설명 수정 요청 가능. 오타 검수 |

**주의:**

- 자동 등록 스크립트를 쓰지 않는다. 폼을 직접 채운다.
- "Upload"라고 쓰지 않는다. 원본은 기기에 남는다.
- "16:9 only", "vertical not available" 문구를 쓰지 않는다.
- 로고는 512×512로 충분하다. 스크린샷이 없으면 반려될 수 있으므로 `ph-01`~`ph-05`를 먼저 준비한다.

### 6-7. Hacker News (선택)

**제목**

```text
Show HN: PenguinCut – AI highlight editor that runs in your browser
```

**본문**

```text
Hi HN,

I built PenguinCut to avoid scrubbing through hours of footage before making a single cut. It samples frames in the browser, sends only those frames to a vision model, and turns the returned cut list into a highlight with captions, music, and intro/outro.

The original video never leaves the device. Rendering also happens locally with Canvas + MediaRecorder + Web Audio. The main constraint was Vercel's 4.5 MB request limit, so the analysis frames are re-sampled very small in the canvas before upload.

It supports 16:9 and 9:16 projects (chosen at project start), and 7 languages. The bundled models are free; you can bring your own API key.

I'd appreciate feedback on the cut-selection quality and the browser rendering pipeline. Demo: https://penguincut.com
```

- 이미지 없이 링크만 올린다. HN은 본문 이미지를 지원하지 않는다.
- 화~목 09:00~11:00 ET.
- 첫 댓글에 "기술적으로 더 설명해 달라"는 요청이 오면 상세히 답한다.
- 홍보성 문구, 업보트 요청, 지인 동원을 하지 않는다.
- 반응이 나쁘면 빨리 물러난다. HN은 같은 글을 다시 올리는 것에 민감하다.

### 6-8. Reddit (선택)

| 서브레딧 | 허용도 | 게시 방식 | 비고 |
| --- | --- | --- | --- |
| r/SideProject | 높음 | 이미지 + 설명 | 첫 외부 게시로 추천 |
| r/NewTubers | 중간 | 워크플로 + 결과 | "툴 홍보"보다 "하이라이트 만드는 과정" |
| r/VideoEditing | 낮음 | 규칙 확인 필수 | 자기 홍보 제한이 강하다. 안 되면 올리지 않는다 |

**r/SideProject 제목**

```text
I built a browser-based AI highlight editor that doesn't upload your footage
```

**본문**

```text
I had hours of travel and family footage I never edited. The hard part wasn't cutting — it was finding the moments. So I built PenguinCut: it samples frames locally, asks a vision model for the strongest moments, and renders a highlight in the browser.

You can start a 16:9 project for YouTube or a 9:16 project for Shorts/Reels/TikTok. The original file stays on your device; only sampled frames are sent for analysis.

It's free to try with the bundled models. I'd love feedback on the cut selection and the export flow.
```

- 이미지: `ph-01-editor-family.png` 또는 `result-v-en.webp`(PNG 변환).
- 화~목 09:00~11:00 ET.
- 같은 글을 여러 서브레딧에 동시에 복사하지 않는다. 각 커뮤니티 규칙을 읽고 문구를 바꾼다.
- 댓글에 링크를 반복하지 않는다.

### 6-9. Dev.to (영어 기술 글)

**제목**

```text
Building a browser-only AI highlight editor with Canvas, MediaRecorder, and Web Audio
```

**구성:**

1. 왜 로컬 우선인가: 원본 업로드 없이 하이라이트를 만든다는 제약
2. Vercel 4.5MB 제한: 프레임을 캔버스에서 다시 샘플링한 이유
3. 프레임 샘플링과 컷 리스트 JSON
4. 1.5~4.5초 컷, 겹침 제거, 최소 1초
5. Canvas + MediaRecorder + Web Audio 렌더링
6. 16:9와 9:16의 세이프 영역 차이
7. 다음에 고칠 것: 긴 영상 성능, 컷 품질, 포맷 동시 출력

- 커버: `ph-01-editor-family.png`
- 본문 이미지: `ph-02-ai-analysis.png`, `ph-05-export.png`, `result-v-en.webp`
- CTA: `https://penguincut.com/?utm_source=devto&utm_medium=article&utm_campaign=launch_2026q4`
- Dev.to의 canonical은 이 글을 기술 블로그에 먼저 올린 뒤 설정한다. 지금은 Dev.to 원문으로 두고, 같은 글을 Velog에 기계 번역하지 않는다.

### 6-10. Velog (한국어 기술 글)

**제목**

```text
브라우저에서 AI 하이라이트를 렌더링하기: Canvas, MediaRecorder, Web Audio
```

**구성:**

1. 왜 서버 렌더링 대신 브라우저 렌더링인가
2. 프레임 샘플링과 4.5MB 제한
3. 컷 리스트 검증: 1초 이상, 1.5~4.5초, 겹침 제거
4. 오디오 경계가 끊기는 문제와 해결
5. 9:16 세이프 영역
6. 한계와 다음 과제

- 이미지: `ph-02-ai-analysis.png`, `ph-05-export.png`, `result-v-en.webp`
- CTA: `https://penguincut.com/ko/?utm_source=velog&utm_medium=article&utm_campaign=launch_2026q4`
- Dev.to 글을 그대로 번역하지 말고, 한국어 독자용으로 다시 쓴다. 중복 콘텐츠를 피한다.

### 6-11. 4주 실행 순서

| 주 | 요일 | 할 일 |
| --- | --- | --- |
| 0주 | D+0 (목) | GSC/Bing/Naver 증분 요청, YouTube 설명·배너, GitHub About/README, X 바이오·배너 |
| 0주 | D+1 (금) | YouTube KO/EN 업로드, Disquiet 게시 |
| 0주 | D+2 (토) | YouTube JA, Product Hunt 7번 이미지 준비 |
| 1주 | D+3 (일) | YouTube ZH, 디렉토리 제출 준비 |
| 1주 | D+4 (월) | TAAFT·Futurepedia·Toolify 제출 |
| 1주 | D+5 (화) | GeekNews 10:00 KST |
| 1주 | D+6 (수) | YouTube ES, X 고정 스레드 |
| 1주 | D+7 (목) | YouTube FR, GSC/Bing/Naver 상태 확인 |
| 1주 | D+8 (금) | YouTube DE, 댓글 대응 |
| 2주 | D+10 (일) | Product Hunt 페이지 완성, D+14로 예약 |
| 2주 | D+11 (월) | Reddit r/SideProject (선택) |
| 2주 | D+14 (목) | Product Hunt 런치 00:01 PT |
| 2주 | D+15 (금) | Product Hunt 댓글 대응, Dev.to 게시 |
| 3주 | D+17 (일) | Velog 게시 |
| 3주 | D+18 (월) | Hacker News (선택) |
| 3주 | D+20 (수) | 유입·색인 리뷰, 반려된 디렉토리 수정 |
| 3주 | D+23 (토) | 4주 리포트 작성 |

> 날짜는 예시다. Product Hunt는 페이지가 100% 준비된 뒤에만 예약한다. 디렉토리 심사가 1~4주 걸리므로 가장 먼저 제출한다.

### 6-12. UTM 규칙

검색엔진 유입에는 UTM을 붙이지 않는다. 외부 게시 링크에만 붙인다.

| 채널 | URL |
| --- | --- |
| Disquiet | `https://penguincut.com/ko/?utm_source=disquiet&utm_medium=community&utm_campaign=launch_2026q4` |
| GeekNews | `https://penguincut.com/ko/?utm_source=geeknews&utm_medium=community&utm_campaign=launch_2026q4` |
| Product Hunt | `https://penguincut.com/?utm_source=producthunt&utm_medium=launch&utm_campaign=launch_2026q4` |
| TAAFT | `https://penguincut.com/?utm_source=theresanaiforthat&utm_medium=directory&utm_campaign=launch_2026q4` |
| Futurepedia | `https://penguincut.com/?utm_source=futurepedia&utm_medium=directory&utm_campaign=launch_2026q4` |
| Toolify | `https://penguincut.com/?utm_source=toolify&utm_medium=directory&utm_campaign=launch_2026q4` |
| Hacker News | `https://penguincut.com/?utm_source=hackernews&utm_medium=community&utm_campaign=launch_2026q4` |
| Reddit | `https://penguincut.com/?utm_source=reddit&utm_medium=community&utm_campaign=launch_2026q4` |
| Dev.to | `https://penguincut.com/?utm_source=devto&utm_medium=article&utm_campaign=launch_2026q4` |
| Velog | `https://penguincut.com/ko/?utm_source=velog&utm_medium=article&utm_campaign=launch_2026q4` |
| X | `https://penguincut.com/?utm_source=x&utm_medium=social&utm_campaign=launch_2026q4` |
| YouTube | `https://penguincut.com/?utm_source=youtube&utm_medium=video&utm_campaign=launch_2026q4` |
| GitHub | `https://penguincut.com/?utm_source=github&utm_medium=repo&utm_campaign=launch_2026q4` |

- `utm_source`는 소문자, 공백 없이.
- 같은 캠페인이면 `utm_campaign`을 통일한다.
- canonical·sitemap URL에는 UTM을 넣지 않는다.

### 6-13. 댓글 응답 템플릿

**한국어**

| 질문 | 답변 |
| --- | --- |
| 무료인가요? | 기본 제공 AI 모델은 무료로 쓸 수 있습니다. 다른 모델은 본인 API 키를 연결할 수 있고, 영구 무료를 약속하는 것은 아닙니다. |
| 영상이 서버로 올라가나요? | 원본은 기기에 남습니다. 브라우저에서 샘플 프레임만 추출해 분석에 보내고, 최종 렌더링도 브라우저에서 합니다. |
| 9:16도 되나요? | 됩니다. 프로젝트를 시작할 때 9:16을 고르면 됩니다. 기존 16:9 프로젝트를 자동 변환하는 기능은 없어서 새 프로젝트로 시작해야 합니다. |
| AI 컷이 별로예요 | 피드백 감사합니다. 어떤 영상이었고 어떤 장면이 빠졌는지 알려주시면 참고하겠습니다. 컷은 검토 화면에서 직접 조정할 수 있습니다. |
| 오픈소스인가요? | 앱 코드는 `github.com/inpiniti/seedtick`의 `reportist-video`에 공개되어 있습니다. `github.com/inpiniti/penguincut`은 프로젝트 페이지입니다. |
| 왜 앱이 없나요? | 브라우저에서 바로 쓰는 것을 우선했습니다. 설치 없이 열 수 있고, 원본 파일이 기기를 떠나지 않는 구조입니다. |

**English**

| Question | Answer |
| --- | --- |
| Is it free? | The bundled AI models are free to use. You can connect your own API key for other models. I'm not promising free forever. |
| Do you upload my video? | No. The original stays on your device. The browser samples a small set of frames and sends only those frames for analysis. Rendering also happens locally. |
| Does it support 9:16? | Yes. Choose a 9:16 project at the start. There's no automatic conversion from an existing 16:9 project, so you start a new one. |
| The AI cuts aren't great. | Thanks for the feedback. Tell me what kind of footage it was and which moment it missed. You can also trim or replace every suggested cut before export. |
| Is it open source? | The app code is in `github.com/inpiniti/seedtick/tree/main/reportist-video`. `github.com/inpiniti/penguincut` is the project page. |
| Why not a native app? | Browser-first means no install and a local-first privacy model. A desktop is still recommended for long projects. |

### 6-14. 외부 게시에서 하지 말 것

- "revolutionary", "game-changing", "10x", "seamless" 같은 과장.
- "100% free", "free forever" — 기본 모델 무료와 다르다.
- "아무것도 전송되지 않는다" — 샘플 프레임은 전송된다.
- "16:9만 지원" — 9:16도 지원한다.
- "같은 프로젝트에서 두 포맷" — 프로젝트를 두 번 시작해야 한다.
- "프론트엔드 저장소: penguincut" — 실제 코드는 seedtick에 있다.
- 내부 QA 스크린샷, 콘솔 에러, 테스트 화면.
- 같은 글을 여러 커뮤니티에 동시에 복사.
- 업보트·좋아요·리트윗 요청.

---

## 7. 측정: 4주 동안 볼 것

### 7-1. 주간 체크

| 지표 | 도구 | 정상 신호 |
| --- | --- | --- |
| sitemap 발견 URL | GSC Sitemaps | 31 |
| 색인된 페이지 | GSC 페이지 색인 생성 | 2주차 7+, 4주차 15+ (보장 아님) |
| 노출수·클릭수 | GSC 실적 | 2주차부터 서서히 증가 |
| Bing 색인 | Bing Site Explorer | 2주차부터 증가 |
| 네이버 수집 | Search Advisor | 한국어 페이지부터 |
| 외부 유입 | Vercel Analytics + UTM | 채널별 세션 확인 |
| `/studio` 진입 | Vercel Analytics | 외부 게시일 spikes |
| YouTube 조회 | YouTube Analytics | 7개 업로드 후 48시간부터 |
| 디렉토리 등재 | 각 사이트 | 3곳 제출, 1곳 이상 승인 |

### 7-2. 2주 후에도 안 되면

| 증상 | 확인 |
| --- | --- |
| GSC에서 31개가 안 보임 | `sitemap-pages.xml` 200, robots.txt, GSC 자식 sitemap |
| "발견됨 - 색인 생성 안 됨" | 정상. 내부 링크·외부 링크·시간 |
| "중복, 다른 canonical 선택" | trailing slash, hreflang, canonical 자기 참조 |
| 네이버 수집보류 | 콘텐츠 보강, 다른 경로 수집, 반복 요청 금지 |
| Product Hunt 반려 | 페이지 완성도, 이미지, 설명, 링크 확인 |
| 디렉토리 반려 | 16:9-only 문구, 스크린샷 부족, 로고 규격 |

### 7-3. 판단 기준

- **3일**은 너무 짧다. 색인·외부 반응을 판단하지 않는다.
- **2주**마다 문구와 이미지를 바꾼다.
- **4주**까지도 색인이 안 되면 기술 문제(canonical, noindex, robots)를 먼저 본다.
- 외부 게시의 성과는 **유입 세션**과 **실제 사용**으로 본다. 좋아요 수는 보조 지표다.

---

## 8. 지금 없거나 고쳐야 하는 자산

이건 "설명"이 아니라 실제로 만들거나 다시 만들어야 하는 파일이다.

| 자산 | 규격 | 소스 | 상태 |
| --- | --- | --- | --- |
| YouTube 배너 | 2560×1440, 안전 1546×423 | 아바타 + 결과 이미지 | 없음 |
| YouTube 썸네일 | 1280×720 | 36초 필름 프레임 | 없음 |
| X 배너 | 1500×500 | 아바타 + 16:9/9:16 결과 | 없음 |
| GitHub social preview | 1280×640 | 16:9/9:16 결과 + 워드마크 | 없음 (현 OG는 부적합) |
| Product Hunt 7번 | 1270×760 | `result-en` + `result-v-en` | 없음 (권장) |
| OG 이미지 | 1200×630 | 16:9 & 9:16 반영 | **수정 필요** |
| 9:16 PNG | 720×1280 | `result-v-en.webp` 변환 | 없음 (필요 시) |

우선순위:

1. OG 이미지 수정 — GitHub/X/외부 카드에 직접 영향.
2. YouTube 배너 — 채널 첫인상.
3. X 배너 — 프로필 첫인상.
4. Product Hunt 7번 — 9:16 증거.
5. YouTube 썸네일 — 전화번호 인증 후.

---

## 9. 배포된 카피에서 먼저 고칠 것 (코드 수정)

외부 게시 전에 아래 문장은 **사실과 다르므로** 고치는 게 좋다. 이 문서에서는 코드를 수정하지 않았다.

| 파일 | 현재 문장 | 문제 | 수정 방향 |
| --- | --- | --- | --- |
| `public/llms.txt` | `16:9 export for YouTube and 9:16 export for Shorts from the same project` | 같은 프로젝트에서 둘 다 나오지 않는다 | `Start a 16:9 project for YouTube or a 9:16 project for Shorts.` |
| `seo/pages.mjs` | `Export: 16:9 and 9:16 from the same project.` | 위와 같음 | `Choose 16:9 or 9:16 when you start a project.` |
| `seo/pages.mjs` | `The same project exports 16:9 and 9:16 versions.` | 위와 같음 | `Start separate 16:9 and 9:16 projects from the same footage.` |
| `seo/pages.mjs` | `The same project exports a 9:16 cut...` | 위와 같음 | `A 9:16 project exports a vertical cut...` |
| `seo/template.mjs` | `from the same project` | 위와 같음 | `from a 9:16 project` |
| `public/og-penguincut.png` | `16:9 FILM` | 9:16 누락 | 16:9 & 9:16으로 재제작 |
| `docs/launch/product-hunt.md` | `260자 제한`, `16:9 only` | 오래됨 | 이 문서의 500자/16:9 & 9:16 copy로 교체 |
| `docs/launch/geeknews.md` | `출력은 16:9 고정` | 오래됨 | 이 문서의 GeekNews 본문으로 교체 |
| `docs/launch/disquiet.md` | `지금은 16:9만 지원` | 오래됨 | 이 문서의 Disquiet 본문으로 교체 |
| `docs/launch/ai-directories.md` | `Output is 16:9... not available yet` | 오래됨 | 이 문서의 Long description으로 교체 |
| `docs/youtube-upload-kit.md` | `16:9` 설명 | 오래됨 | 이 문서의 설명/치환 표로 교체 |
| `docs/seo/README.md` | `색인 대상 URL 7개`, `소유 확인/제출 사용자 작업 필요` | 오래됨 | 이 문서로 대체. 31 URL, 등록 완료 기준 |
| `README.md` (penguincut repo) | 6줄, 16:9 | 부실 | 4-3의 README로 교체 |

> 이 표의 코드 파일을 고치면 `npm run seo` → `npm run build` → 배포가 필요하다. 문서만 고치는 것과 다르다.

---

## 10. 참고한 공식 문서

- Google Search Console URL 검사 도구: <https://support.google.com/webmasters/answer/9012289?hl=ko>
- Google Search Console 사이트맵 보고서: <https://support.google.com/webmasters/answer/7451001?hl=ko>
- 네이버 서치어드바이저 수집요청 정책: <https://searchadvisor.naver.com/guide/request-crawl>
- Product Hunt 페이지 작성 가이드: <https://help.producthunt.com/en/articles/17834537-4-build-your-product-page>
- GitHub social preview: <https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview>
- IndexNow 문서: <https://www.indexnow.org/documentation>
- X 프로필 커스터마이즈: <https://help.x.com/en/managing-your-account/how-to-customize-your-profile>

> 플랫폼 UI와 제한은 바뀔 수 있다. 제출 직전에 각 사이트의 최신 폼을 확인한다.
