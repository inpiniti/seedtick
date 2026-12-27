-- migration_huggingface_provider.sql
-- Hugging Face 제공사(provider='huggingface', ZeroGPU Space 음악 생성)를 gateway_api_keys CHECK 제약에 추가합니다.
--
-- 적용 방법: Supabase 대시보드 → SQL Editor에서 이 파일 전체를 붙여넣어 실행하세요.
-- (PostgREST API로는 DDL을 만들 수 없습니다.)
-- 이 마이그레이션을 실행하기 전에는 관리 UI에서 Hugging Face 키 등록이
-- CHECK 제약 위반(HTTP 400)으로 실패합니다.
-- 제약 목록에는 이미 추가된 'vaaya', 'sandbase', 'tokenharbor', 'moonmath', 'naga', 'xkiro'도 함께 유지합니다.

alter table public.gateway_api_keys
  drop constraint if exists gateway_api_keys_provider_check;

alter table public.gateway_api_keys
  add constraint gateway_api_keys_provider_check
  check (provider in ('openrouter', 'kilo', 'opencode', 'cline', 'gemini', 'orcarouter', 'vaaya', 'sandbase', 'tokenharbor', 'moonmath', 'naga', 'xkiro', 'huggingface'));
