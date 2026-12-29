export type LLMProviderId =
  | 'seedtick-gateway'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'ollama'
  | 'custom'
  | 'none';

export type DrillMode = 'auto-ladder' | 'mcq-first' | 'interview';

export type QuestionType = 'mcq5' | 'short' | 'cloze' | 'code_trace' | 'open_ended' | 'scenario';

export type FsrsRating = 1 | 2 | 3 | 4;

export interface SourceRef {
  repo: string;
  path: string;
  commit?: string;
  anchor?: string;
}

export interface Misconception {
  wrong: string;
  actual: string;
  whyConfusing?: string;
}

export interface QuestionChoice {
  key: string;
  text: string;
  distractorReason?: string | null;
}

export interface Question {
  id: string;
  atomId: string;
  stage: 1 | 2 | 3 | 4;
  type: QuestionType;
  stem: string;
  codeSnippet?: string | null;
  choices?: QuestionChoice[] | null;
  correctAnswer: string;
  hint?: string | null;
  rubric: string[];
  explanationMd?: string | null;
  difficulty: number;
  generatedBy: string;
}

export interface AtomSummary {
  id: string;
  title: string;
  englishTerm: string;
  domain: string;
  subdomain: string;
  difficulty: number;
  frequency: number;
  elevatorPitch: string;
  tags: string[];
  quality: 'curated' | 'imported';
  language: string;
  sourceCount: number;
  readingMinutes: number;
  masteryStage: number;
  retrievability: number | null;
  stability: number | null;
  dueAt: string | null;
  isLeech: boolean;
  isMastered: boolean;
  isNew: boolean;
}

export interface AtomDetail extends AtomSummary {
  whyNeeded: string;
  mechanismMd: string;
  comparisonMd?: string | null;
  codeExampleMd?: string | null;
  misconceptions: Misconception[];
  edgeCasesMd?: string | null;
  rubric: string[];
  sources: SourceRef[];
  prerequisites: { id: string; title: string; retrievability: number | null }[];
  related: { id: string; title: string; retrievability: number | null }[];
  reviewLogsCount: number;
  correctRate: number | null;
}

export interface MisconceptionSummary {
  id: string;
  atomId: string;
  atomTitle: string;
  description: string;
  occurrences: number;
  lastSeenAt: string;
}

export interface LeechItem {
  atom: AtomSummary;
  lapses: number;
  stability: number;
  lastReviewAt: string | null;
  lastWrongAt: string | null;
  misconceptions: { description: string; occurrences: number; lastSeenAt: string }[];
  prerequisiteBottlenecks: { id: string; title: string; retrievability: number | null }[];
}

export interface ClinicBottleneck {
  id: string;
  title: string;
  affectedLeeches: number;
  retrievability: number | null;
}

export interface ClinicData {
  leeches: LeechItem[];
  topMisconceptions: MisconceptionSummary[];
  bottleneckSummary: ClinicBottleneck[];
}

export interface DomainNode {
  id: string;
  name: string;
  subdomains: string[];
  atomCount: number;
  curatedCount: number;
  learnedCount: number;
  masteredCount: number;
  leechCount: number;
  avgRetrievability: number | null;
}

export interface DashboardData {
  dueCount: number;
  leechCount: number;
  newCount: number;
  masteredCount: number;
  totalAtoms: number;
  todayReviewed: number;
  streakDays: number;
  avgRetrievability: number | null;
  domains: DomainNode[];
  topMisconceptions: {
    id: string;
    atomId: string;
    atomTitle: string;
    description: string;
    occurrences: number;
    lastSeenAt: string;
  }[];
  recentLogs: {
    atomId: string;
    atomTitle: string;
    isCorrect: boolean;
    rating: FsrsRating;
    reviewedAt: string;
  }[];
}

export interface DrillNextRequest {
  domain?: string;
  mode?: DrillMode;
  atomId?: string;
  clinicOnly?: boolean;
  count?: number;
}

export interface DrillNextResponse {
  caughtUp: boolean;
  reason: string;
  atom?: AtomSummary;
  atomDetail?: AtomDetail;
  question?: Question;
  stats?: {
    dueCount: number;
    leechCount: number;
    newCount: number;
  };
}

export interface SubmitRequest {
  atomId: string;
  questionId: string;
  answer: string;
  responseMs: number;
  usedHint?: boolean;
  didNotKnow?: boolean;
  selfReportedGuess?: boolean;
}

export interface CriterionResult {
  criterion: string;
  status: 'met' | 'partial' | 'missing' | 'wrong';
  evidence: string;
}

export interface SubmitResponse {
  correct: boolean;
  scorePercent: number | null;
  rating: FsrsRating;
  feedbackTitle: string;
  feedbackMd: string;
  correctAnswer: string;
  explanationMd?: string | null;
  criteriaResults?: CriterionResult[];
  detectedMisconceptions: string[];
  tutorSessionId?: string | null;
  nextDueAt?: string | null;
  masteryStage: number;
  isLeech: boolean;
  isMastered: boolean;
  xpGained: number;
}

export interface OverrideRequest {
  atomId: string;
  action: 'guess-again' | 'easy-mastered' | 'suspend' | 'unsuspend' | 'defer';
}

export interface TutorMessage {
  role: 'assistant' | 'user';
  content: string;
  gear?: string | null;
  createdAt: string;
}

export interface TutorSession {
  id: string;
  atomId: string;
  atomTitle: string;
  fsmState: 'DIAGNOSE' | 'EXPLAIN' | 'INTERACTIVE_QA' | 'MICRO_CHECK' | 'CONSOLIDATE' | 'DEFERRED';
  messages: TutorMessage[];
  microCheck: {
    question: Question;
    passed: boolean | null;
    attempts: number;
  } | null;
  resolved: boolean;
  createdAt: string;
}

export interface LLMSettingsView {
  provider: LLMProviderId;
  baseUrl: string;
  fastModel: string;
  smartModel: string;
  enabled: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
  fromEnv: boolean;
  lastPing?: {
    ok: boolean;
    latencyMs: number;
    model: string;
    error?: string;
    checkedAt: string;
  } | null;
}

export interface LearningSettings {
  dailyNewLimit: number;
  dailyReviewLimit: number;
  targetRetention: number;
  drillMode: DrillMode;
  autoAdvanceStage: boolean;
  sessionRecheckMinutes: number;
  useLlmQuestions: boolean;
  theme: 'auto' | 'light' | 'dark';
}

export interface AppSettings {
  llm: LLMSettingsView;
  learning: LearningSettings;
}

export interface SourceInfo {
  id: string;
  name: string;
  tier: 'A' | 'B' | 'C' | 'USER';
  repoUrl: string;
  defaultBranch: string;
  domain: string | null;
  enabled: boolean;
  status: 'idle' | 'syncing' | 'done' | 'error';
  lastCommitSha: string | null;
  lastSyncedAt: string | null;
  stats: {
    documents?: number;
    atoms?: number;
    outlines?: number;
    dropped?: number;
    coveragePct?: number;
    errors?: number;
    truncated?: boolean;
  } | null;
  error: string | null;
}

export interface IngestJob {
  id: string;
  sourceId: string;
  status: 'queued' | 'running' | 'done' | 'error';
  phase: string;
  processed: number;
  total: number;
  atomsCreated: number;
  atomsMerged: number;
  dropped: number;
  message: string;
  startedAt: string;
  finishedAt: string | null;
}

export type SourceUpdateState = 'up-to-date' | 'baseline' | 'changed' | 'synced' | 'error';

export interface SourceUpdateCheck {
  id: string;
  state: SourceUpdateState;
  headSha: string | null;
  detail?: string;
}

export interface AutoSyncState {
  enabled: boolean;
  intervalHours: number;
  running: boolean;
  lastCheckAt: string | null;
  nextCheckAt: string | null;
  lastCheck: SourceUpdateCheck[];
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface DroppedItem {
  id: string;
  sourceId: string;
  urlOrPath: string;
  title: string | null;
  stage: number;
  reason: string;
  createdAt: string;
}

export interface SearchResult {
  atomId: string;
  title: string;
  domain: string;
  elevatorPitch: string;
  score: number;
}

export interface ApiError {
  error: string;
  detail?: string;
}
