-- ==============================================================================
-- Animal Discussion Episodes — Multi-locale Extension (7 locales)
-- ==============================================================================

-- 비파괴 확장: 기존 행은 자동으로 locale='ko'를 유지한다.
ALTER TABLE public.animal_episodes
  ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'ko';

ALTER TABLE public.animal_episodes
  DROP CONSTRAINT IF EXISTS chk_animal_episodes_locale;

ALTER TABLE public.animal_episodes
  ADD CONSTRAINT chk_animal_episodes_locale
  CHECK (locale IN ('en', 'ko', 'ja', 'zh', 'es', 'fr', 'de'));

-- 로케일별 최신 조회 / 만료 정리용 복합 인덱스
CREATE INDEX IF NOT EXISTS idx_animal_episodes_locale_created_at
  ON public.animal_episodes (locale, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_animal_episodes_locale_expires_at
  ON public.animal_episodes (locale, expires_at);
