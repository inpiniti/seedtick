# partners — 키워드 인사이트

네이버 쇼핑인사이트 키워드 570여 개를 폴더 트리(대분류 폴더 > 세부 폴더)로 조회하고,
키워드를 선택하면 연관 쿠팡 파트너스 상품을 보여주는 로컬 대시보드예요.

## 화면 흐름

1. **인기 키워드 조회하기** 버튼을 누르면 왼쪽에 폴더 트리 형태의 키워드 목록이 나타나요.
   폴더는 접고 펼칠 수 있고, 점수는 각 세부 폴더의 기준 키워드 대비 상대 지수예요
   (폴더끼리 직접 비교하지 않아요).
2. 키워드를 누르면 오른쪽에 쿠팡 파트너스 상품과 네이버쇼핑 상품이 나란히 나타나고,
   양쪽 중 최저가 상품에는 최저가 배지가 붙어요.
3. 오른쪽 상단 입력창으로 직접 검색해도 상품을 찾을 수 있어요.

## 카테고리 확장

세부 폴더와 후보 단어는 [src/data/keywords.ts](src/data/keywords.ts)의
`categoryDefinitions`에서 관리해요. 항목 하나가 화면의 세부 폴더 하나이고,
상위 폴더(`parentName`), 네이버 카테고리 코드, 기준 키워드, 후보 단어 목록을 가졌어요.
현재는 상위 폴더 9개 아래 세부 폴더 47개예요.

- 폴더 추가: 항목을 하나 더 넣으면 트리와 칩이 자동으로 늘어나요.
- 단어만 추가: `terms`에 단어를 더하면 돼요. 개수는 고정값이 아니에요.
- 네이버 호출 횟수는 그룹·단어가 늘수록 함께 늘어요 (요청 1회에 키워드 5개 제한이라
  4개씩 나눠서 불러요). 아래 Supabase 캐시를 켜면 하루 1회 조회로 줄어요.

## 일일 캐시 (Supabase, 선택)

키워드 결과는 하루에 한 번만 네이버에서 가져와 Supabase에 날짜별로 저장해요.
같은 날 다시 조회하면 캐시를 돌려주고 네이버를 호출하지 않아요.
다음 날이 되면 새로 조회해서 덮어쓰고, 지난 날짜 행은 삭제해 누적하지 않아요.
`SUPABASE_URL`과 `SUPABASE_SERVICE_ROLE_KEY`를 비워두면 캐시 없이 매번 새로 조회해요.

1. Supabase 프로젝트에서 SQL Editor를 열고
   [supabase/migration_partners_keyword_cache.sql](supabase/migration_partners_keyword_cache.sql)을 실행해요.
2. 프로젝트 Settings → API에서 Project URL과 `service_role` 키를 복사해 `.env`에 넣어요.
   - `service_role` 키는 서버에서만 쓰세요. 브라우저에 노출하면 안 돼요.
   - 테이블은 RLS가 켜져 있어 anon 키로는 읽고 쓸 수 없어요.

## 실행 방법

1. `.env.example`을 복사해 `partners/.env`를 만들고 키를 입력해요.

   ```dotenv
   NAVER_CLIENT_ID=발급받은 클라이언트 ID
   NAVER_CLIENT_SECRET=발급받은 클라이언트 시크릿
   COUPANG_ACCESS_KEY=쿠팡 파트너스 액세스 키
   COUPANG_SECRET_KEY=쿠팡 파트너스 시크릿 키
   SUPABASE_URL=(선택) Supabase 프로젝트 URL
   SUPABASE_SERVICE_ROLE_KEY=(선택) Supabase service_role 키
   PORT=3001
   ```

   - 네이버 키: 네이버 개발자센터에서 데이터랩(쇼핑인사이트) API로 발급해요.
     네이버 상품 목록까지 쓰려면 같은 애플리케이션에서 검색 API(쇼핑 검색)도 활성화해 주세요.
     쇼핑커넥트 수수료 링크는 공식 링크 변환 API 문서/키가 준비되면 서버에서 변환하도록 바꿀 예정이에요.
   - 쿠팡 키: 쿠팡 파트너스 최종 승인 후 Open API 액세스 키/시크릿 키를 발급해요.
   - 키가 없으면 화면에 설정 안내가 나타나고, 데이터는 불러오지 않아요.

2. 의존성을 설치해요.

   ```powershell
   bun install
   ```

3. API 서버와 웹을 각각 실행해요.

   ```powershell
   bun run dev:api   # http://127.0.0.1:3001
   bun run dev:web   # http://127.0.0.1:5179 (/api는 3001로 프록시해요)
   ```

4. 검증해요.

   ```powershell
   bun run check
   ```
