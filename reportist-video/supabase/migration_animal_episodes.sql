-- ==============================================================================
-- Animal Discussion Episodes Schema (Supabase)
-- Pre-generated discussion scripts shared across all reportist-video visitors
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.animal_episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 동일 화제 중복 생성 방지 키: normalize(keyword) + YYYY-MM-DD (KST)
  topic_key TEXT NOT NULL UNIQUE,
  -- 배치 실행 슬롯 식별자 (예: 2026-11-30-08)
  slot_key TEXT NOT NULL,
  keyword TEXT NOT NULL,
  topic TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  -- 기존 DiscussionBriefing 구조와 100% 호환:
  -- { background: string, facts: [{ claim, source, url? }], questions: string[], limitation?: string }
  briefing JSONB NOT NULL,
  -- 완성 토론 대본 배열: [{ speaker: AnimalSpecies, text: string }, ...]
  lines JSONB NOT NULL,
  summary_line TEXT NOT NULL DEFAULT '',
  model_used TEXT,
  source TEXT NOT NULL DEFAULT 'rss+llm',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (timezone('utc', now()) + interval '72 hours'),

  CONSTRAINT chk_animal_episodes_topic_len CHECK (length(trim(topic)) >= 4),
  CONSTRAINT chk_animal_episodes_lines_array CHECK (
    jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) >= 8
  )
);

CREATE INDEX IF NOT EXISTS idx_animal_episodes_created_at
  ON public.animal_episodes (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_animal_episodes_expires_at
  ON public.animal_episodes (expires_at);

-- Row Level Security: 읽기는 공개, 쓰기/삭제는 service_role만 허용
ALTER TABLE public.animal_episodes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Animal episodes are viewable by everyone" ON public.animal_episodes;
CREATE POLICY "Animal episodes are viewable by everyone"
  ON public.animal_episodes FOR SELECT
  USING (true);

-- INSERT / UPDATE / DELETE 정책을 의도적으로 생성하지 않는다.
-- GitHub Actions 배치 스크립트만 SUPABASE_SERVICE_ROLE_KEY(RLS 우회)로 쓰기 수행.
