-- 하이프 아카이브 전용 스키마
-- 사용법: Supabase 프로젝트를 새로 만든 뒤 SQL Editor에서 이 파일 전체를 실행해요.
-- 읽기(anon)는 RLS 정책으로 공개하고, 쓰기는 service_role 키로만 해요 (RLS 우회).

create table if not exists public.videos (
  video_id text primary key,
  title text not null,
  channel_id text,
  channel_name text,
  duration_text text,
  view_count_text text,
  published_time_text text,
  description text,
  caption_language text,
  -- AI 요약 (없으면 null, 수집 파이프라인이 채워요)
  summary_source text check (summary_source in ('captions', 'description')),
  summary_core text,
  summary_timeline jsonb not null default '[]'::jsonb,
  summary_hype_factors jsonb not null default '[]'::jsonb,
  summary_keywords jsonb not null default '[]'::jsonb,
  summarized_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_date date not null,
  captured_at timestamptz not null,
  country text not null default 'KR',
  source_url text,
  entry_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (snapshot_date, country)
);

create table if not exists public.snapshot_entries (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.snapshots (id) on delete cascade,
  board text not null check (board in ('overall', 'topic')),
  -- overall은 빈 문자열로 통일해 unique 제약을 단순하게 유지해요.
  topic_key text not null default '',
  topic text,
  rank integer not null,
  badge_label text,
  video_id text not null references public.videos (video_id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (snapshot_id, board, topic_key, rank)
);

create index if not exists idx_snapshot_entries_video_id
  on public.snapshot_entries (video_id);
create index if not exists idx_snapshots_date_desc
  on public.snapshots (snapshot_date desc);
create index if not exists idx_videos_channel_id
  on public.videos (channel_id);

alter table public.videos enable row level security;
alter table public.snapshots enable row level security;
alter table public.snapshot_entries enable row level security;

drop policy if exists "videos public read" on public.videos;
create policy "videos public read"
  on public.videos for select
  to anon, authenticated
  using (true);

drop policy if exists "snapshots public read" on public.snapshots;
create policy "snapshots public read"
  on public.snapshots for select
  to anon, authenticated
  using (true);

drop policy if exists "snapshot_entries public read" on public.snapshot_entries;
create policy "snapshot_entries public read"
  on public.snapshot_entries for select
  to anon, authenticated
  using (true);

-- service_role은 RLS를 우회하지만, 테이블 GRANT가 없으면 PostgREST가 403(42501)을 돌려준다.
-- (SQL Editor 권한/기본 권한 설정에 따라 빠질 수 있어 명시적으로 부여한다.)
grant usage on schema public to service_role;
grant select, insert, update, delete on public.videos, public.snapshots, public.snapshot_entries
  to service_role;
grant select on public.videos, public.snapshots, public.snapshot_entries to anon, authenticated;

comment on table public.videos is '하이프 리더보드에 등장한 영상 마스터 (요약 포함)';
comment on table public.snapshots is '일별 스냅샷 (날짜+국가당 1건)';
comment on table public.snapshot_entries is '스냅샷별 순위 기록';
