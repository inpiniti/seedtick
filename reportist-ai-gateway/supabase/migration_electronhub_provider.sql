-- migration_electronhub_provider.sql
-- ElectronHub 제공사(provider='electronhub', api.electronhub.ai 무료 :free 모델 라우터)를 gateway_api_keys CHECK 제약에 추가합니다.
--
-- 적용 방법: Supabase 대시보드 → SQL Editor에서 이 파일 전체를 붙여넣어 실행하세요.
-- (PostgREST API로는 DDL을 만들 수 없습니다.)
-- 이 마이그레이션을 실행하기 전에는 관리 UI에서 ElectronHub 키 등록이
-- CHECK 제약 위반(HTTP 400)으로 실패합니다.
--
-- Naga/Cline 제공사는 게이트웨이 코드에서 제거했지만, 기존 DB 행이 남아 있을 수 있어
-- CHECK 제약 목록에는 남겨 두고 electronhub만 추가합니다. 기존 키는 관리 UI에서 삭제하세요.

alter table public.gateway_api_keys
  drop constraint if exists gateway_api_keys_provider_check;

alter table public.gateway_api_keys
  add constraint gateway_api_keys_provider_check
  check (provider in ('openrouter', 'kilo', 'opencode', 'cline', 'gemini', 'orcarouter', 'vaaya', 'sandbase', 'tokenharbor', 'moonmath', 'naga', 'xkiro', 'huggingface', 'electronhub'));
