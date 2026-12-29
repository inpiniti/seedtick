-- 20261229_add_needs_human_status.sql
-- ab_posts.status check 제약에 'needs_human'(사람 할 일 대기) 상태를 추가한다.
-- Supabase SQL Editor에서 사람이 직접 실행해야 한다.
-- 여러 번 실행해도 안전(idempotent)하도록 기존 제약을 IF EXISTS로 삭제한 뒤 재생성한다.

alter table public.ab_posts
  drop constraint if exists ab_posts_status_check;

alter table public.ab_posts
  add constraint ab_posts_status_check
  check (
    status in (
      'inbox',
      'triaging',
      'in_progress',
      'review',
      'blocked',
      'needs_human',
      'done',
      'cancelled'
    )
  );
