import type { QuestionChoice, SourceRef } from '@shared/types';

export interface CuratedMisconception {
  wrong: string;
  actual: string;
  whyConfusing?: string;
}

export interface CuratedQuestion {
  stage: 1 | 2 | 3 | 4;
  type: 'mcq5' | 'short' | 'cloze' | 'code_trace' | 'open_ended' | 'scenario';
  stem: string;
  codeSnippet?: string | null;
  choices?: QuestionChoice[] | null;
  correctAnswer: string;
  hint?: string | null;
  rubric?: string[];
  explanationMd?: string | null;
}

export interface CuratedAtom {
  id: string;
  title: string;
  englishTerm: string;
  domain: string;
  subdomain: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  frequency?: number;
  elevatorPitch: string;
  whyNeeded: string;
  mechanismMd: string;
  comparisonMd?: string;
  codeExampleMd?: string;
  misconceptions?: CuratedMisconception[];
  edgeCasesMd?: string;
  rubric: string[];
  tags: string[];
  sources: SourceRef[];
  prerequisites?: string[];
  related?: string[];
  language?: string;
  quality?: 'curated' | 'imported';
  questions?: CuratedQuestion[];
}
