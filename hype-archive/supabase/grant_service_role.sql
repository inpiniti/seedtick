-- 이미 schema.sql을 적용한 하이프 Supabase 프로젝트에서 service_role 권한(403 42501)을 고치는 SQL.
-- Supabase SQL Editor에서 그대로 실행하세요. (여러 번 실행해도 안전)

grant usage on schema public to service_role;
grant select, insert, update, delete on public.videos, public.snapshots, public.snapshot_entries
  to service_role;
grant select on public.videos, public.snapshots, public.snapshot_entries to anon, authenticated;
