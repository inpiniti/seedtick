export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  default_branch TEXT NOT NULL DEFAULT 'main',
  sparse_paths_json TEXT NOT NULL DEFAULT '[]',
  domain TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'idle',
  last_commit_sha TEXT,
  last_synced_at TEXT,
  stats_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS raw_documents (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  url_or_path TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  title TEXT,
  raw_markdown TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  gatekeeper_status TEXT NOT NULL DEFAULT 'pending',
  gatekeeper_score INTEGER,
  gatekeeper_reason TEXT,
  fetched_at TEXT NOT NULL,
  UNIQUE (source_id, url_or_path)
);
CREATE INDEX IF NOT EXISTS idx_raw_docs_source ON raw_documents(source_id, gatekeeper_status);

CREATE TABLE IF NOT EXISTS source_outlines (
  id TEXT PRIMARY KEY,
  raw_doc_id TEXT NOT NULL REFERENCES raw_documents(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  heading_path TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'unmapped',
  mapped_atom_ids_json TEXT NOT NULL DEFAULT '[]',
  drop_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_outlines_source ON source_outlines(source_id, status);
CREATE INDEX IF NOT EXISTS idx_outlines_doc ON source_outlines(raw_doc_id);

CREATE TABLE IF NOT EXISTS knowledge_atoms (
  id TEXT PRIMARY KEY,
  canonical_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  english_term TEXT NOT NULL DEFAULT '',
  domain TEXT NOT NULL,
  subdomain TEXT NOT NULL DEFAULT 'general',
  difficulty INTEGER NOT NULL DEFAULT 3,
  frequency INTEGER NOT NULL DEFAULT 1,
  elevator_pitch TEXT NOT NULL,
  why_needed TEXT NOT NULL DEFAULT '',
  mechanism_md TEXT NOT NULL DEFAULT '',
  comparison_md TEXT,
  code_example_md TEXT,
  misconceptions_json TEXT NOT NULL DEFAULT '[]',
  edge_cases_md TEXT,
  rubric_json TEXT NOT NULL DEFAULT '[]',
  sources_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  language TEXT NOT NULL DEFAULT 'ko',
  quality TEXT NOT NULL DEFAULT 'imported',
  verified_grounding INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_atoms_domain ON knowledge_atoms(domain, subdomain);
CREATE INDEX IF NOT EXISTS idx_atoms_quality ON knowledge_atoms(quality);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_atoms_fts USING fts5(
  atom_id UNINDEXED,
  title,
  english_term,
  elevator_pitch,
  mechanism_md,
  tags_text,
  tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS atoms_fts_ai AFTER INSERT ON knowledge_atoms BEGIN
  INSERT INTO knowledge_atoms_fts(atom_id, title, english_term, elevator_pitch, mechanism_md, tags_text)
  VALUES (new.id, new.title, new.english_term, new.elevator_pitch, new.mechanism_md, new.tags_json);
END;

CREATE TRIGGER IF NOT EXISTS atoms_fts_ad AFTER DELETE ON knowledge_atoms BEGIN
  DELETE FROM knowledge_atoms_fts WHERE atom_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS atoms_fts_au AFTER UPDATE ON knowledge_atoms BEGIN
  DELETE FROM knowledge_atoms_fts WHERE atom_id = old.id;
  INSERT INTO knowledge_atoms_fts(atom_id, title, english_term, elevator_pitch, mechanism_md, tags_text)
  VALUES (new.id, new.title, new.english_term, new.elevator_pitch, new.mechanism_md, new.tags_json);
END;

CREATE TABLE IF NOT EXISTS atom_relations (
  from_atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  to_atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (from_atom_id, to_atom_id, relation_type)
);
CREATE INDEX IF NOT EXISTS idx_relations_to ON atom_relations(to_atom_id, relation_type);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  stage INTEGER NOT NULL,
  question_type TEXT NOT NULL,
  stem TEXT NOT NULL,
  code_snippet TEXT,
  choices_json TEXT,
  correct_answer TEXT NOT NULL,
  hint TEXT,
  rubric_json TEXT NOT NULL DEFAULT '[]',
  explanation_md TEXT,
  difficulty INTEGER NOT NULL DEFAULT 3,
  fingerprint TEXT NOT NULL UNIQUE,
  times_served INTEGER NOT NULL DEFAULT 0,
  times_correct INTEGER NOT NULL DEFAULT 0,
  generated_by TEXT NOT NULL DEFAULT 'template',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_questions_atom_stage ON questions(atom_id, stage);
CREATE INDEX IF NOT EXISTS idx_questions_served ON questions(times_served);

CREATE TABLE IF NOT EXISTS review_states (
  atom_id TEXT PRIMARY KEY REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  fsrs_state INTEGER NOT NULL DEFAULT 0,
  difficulty REAL NOT NULL DEFAULT 5.0,
  stability REAL NOT NULL DEFAULT 0.0,
  elapsed_days REAL NOT NULL DEFAULT 0.0,
  scheduled_days REAL NOT NULL DEFAULT 0.0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  mastery_stage INTEGER NOT NULL DEFAULT 1,
  stage_streak INTEGER NOT NULL DEFAULT 0,
  is_leech INTEGER NOT NULL DEFAULT 0,
  is_mastered INTEGER NOT NULL DEFAULT 0,
  is_suspended INTEGER NOT NULL DEFAULT 0,
  due_at TEXT NOT NULL,
  last_review_at TEXT,
  intra_session_due_at TEXT,
  intra_session_question_id TEXT,
  card_json TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_due ON review_states(is_suspended, is_mastered, due_at);
CREATE INDEX IF NOT EXISTS idx_review_leech ON review_states(is_leech, lapses DESC);
CREATE INDEX IF NOT EXISTS idx_review_intra ON review_states(intra_session_due_at);

CREATE TABLE IF NOT EXISTS review_logs (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  question_id TEXT REFERENCES questions(id) ON DELETE SET NULL,
  stage INTEGER NOT NULL,
  user_answer TEXT NOT NULL,
  is_correct INTEGER NOT NULL,
  score_percent INTEGER,
  fsrs_rating INTEGER NOT NULL,
  response_ms INTEGER NOT NULL DEFAULT 0,
  used_hint INTEGER NOT NULL DEFAULT 0,
  did_not_know INTEGER NOT NULL DEFAULT 0,
  grader_feedback_json TEXT,
  reviewed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_atom ON review_logs(atom_id, reviewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_time ON review_logs(reviewed_at DESC);

CREATE TABLE IF NOT EXISTS tutor_sessions (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  review_log_id TEXT REFERENCES review_logs(id) ON DELETE SET NULL,
  question_id TEXT REFERENCES questions(id) ON DELETE SET NULL,
  fsm_state TEXT NOT NULL DEFAULT 'DIAGNOSE',
  messages_json TEXT NOT NULL DEFAULT '[]',
  micro_check_json TEXT,
  original_answer TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tutor_atom ON tutor_sessions(atom_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_misconceptions (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  UNIQUE (atom_id, description)
);
CREATE INDEX IF NOT EXISTS idx_misconceptions_atom ON user_misconceptions(atom_id, occurrences DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingest_jobs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  phase TEXT NOT NULL DEFAULT 'queued',
  processed INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  atoms_created INTEGER NOT NULL DEFAULT 0,
  atoms_merged INTEGER NOT NULL DEFAULT 0,
  dropped INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_source ON ingest_jobs(source_id, started_at DESC);

CREATE TABLE IF NOT EXISTS dropped_items (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  url_or_path TEXT NOT NULL,
  title TEXT,
  stage INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dropped_source ON dropped_items(source_id, created_at DESC);
`;
