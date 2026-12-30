-- 20261230_add_task_verification.sql
-- ab_tasks에 하네스 검증 증거 컬럼(verification_json)을 추가한다.
-- 변경 파일 목록·diffstat·검증 명령 결과를 저장해 '검증 증거 기반 완료' 판정에 사용한다.
-- Supabase SQL Editor에서 사람이 직접 실행해야 한다.
-- 여러 번 실행해도 안전(idempotent)하도록 IF NOT EXISTS를 사용한다.

alter table public.ab_tasks
  add column if not exists verification_json jsonb;
