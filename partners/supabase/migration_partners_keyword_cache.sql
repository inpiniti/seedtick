-- partners 키워드 일일 캐시 테이블
-- 하루 한 번 네이버에서 가져온 결과를 날짜(cache_date)별로 1행씩 저장해요.
-- 과거 행은 서버가 저장할 때 함께 삭제하므로 누적되지 않아요.
-- RLS를 켜고 정책을 만들지 않아 anon 키로는 접근할 수 없고,
-- 서버의 service_role 키만 읽고 쓸 수 있어요.

create table if not exists public.partners_keyword_cache (
  cache_date date primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.partners_keyword_cache enable row level security;

comment on table public.partners_keyword_cache is 'partners 키워드 조회 결과 일일 캐시 (날짜당 1행)';
