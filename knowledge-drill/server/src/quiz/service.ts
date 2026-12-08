import type { DrillMode, Question } from '@shared/types';
import type { LearningSettings } from '@shared/types';
import { type AtomInput, getAtomDetail } from '../db/atoms.ts';
import { getQuestionsForAtom, insertQuestion } from '../db/questions.ts';
import { generateLLMQuestion } from './llm-generator.ts';
import { buildTemplateQuestions } from './templates.ts';

export function atomInputFromDetail(atomId: string): AtomInput | null {
  const detail = getAtomDetail(atomId);
  if (!detail) return null;
  return {
    id: detail.id,
    title: detail.title,
    englishTerm: detail.englishTerm,
    domain: detail.domain,
    subdomain: detail.subdomain,
    difficulty: detail.difficulty,
    frequency: detail.frequency,
    elevatorPitch: detail.elevatorPitch,
    whyNeeded: detail.whyNeeded,
    mechanismMd: detail.mechanismMd,
    comparisonMd: detail.comparisonMd,
    codeExampleMd: detail.codeExampleMd,
    misconceptions: detail.misconceptions,
    edgeCasesMd: detail.edgeCasesMd,
    rubric: detail.rubric,
    sources: detail.sources,
    tags: detail.tags,
    quality: detail.quality,
    language: detail.language,
  };
}

export function stageForMode(masteryStage: number, mode: DrillMode): 1 | 2 | 3 | 4 {
  if (mode === 'mcq-first') return masteryStage <= 2 ? 1 : 3;
  if (mode === 'interview') return masteryStage >= 4 ? 4 : 3;
  return Math.max(1, Math.min(4, masteryStage)) as 1 | 2 | 3 | 4;
}

export function ensureQuestionsForStage(
  atomId: string,
  stage: 1 | 2 | 3 | 4,
  options: { settings: LearningSettings; allowLlm?: boolean }
): Question[] {
  const existing = getQuestionsForAtom(atomId, stage, 10);
  if (existing.length > 0) return existing;
  const atom = atomInputFromDetail(atomId);
  if (!atom) return [];
  const allowLlm =
    options.allowLlm ?? (options.settings.useLlmQuestions && atom.quality === 'curated');
  if (allowLlm) {
    const generated = generateLLMQuestionSyncHack(atom, stage);
    if (generated) return getQuestionsForAtom(atomId, stage, 10);
  }
  const templates = buildTemplateQuestions(atom, stage);
  for (const template of templates) {
    insertQuestion({
      atomId,
      stage: template.stage,
      type: template.type,
      stem: template.stem,
      codeSnippet: template.codeSnippet,
      choices: template.choices,
      correctAnswer: template.correctAnswer,
      hint: template.hint,
      rubric: template.rubric,
      explanationMd: template.explanationMd,
      difficulty: atom.difficulty,
      generatedBy: 'template',
      fingerprint: template.fingerprint,
    });
  }
  return getQuestionsForAtom(atomId, stage, 10);
}

/**
 * The LLM generator is async, but the drill pipeline wants a synchronous cache read.
 * We keep this helper synchronous by only scheduling the async generation and
 * falling back to templates for the current request. The next request will hit
 * the cached LLM question.
 */
function generateLLMQuestionSyncHack(atom: AtomInput, stage: 1 | 2 | 3 | 4): boolean {
  void generateLLMQuestion(atom, stage).then((generated) => {
    if (!generated) return;
    insertQuestion({
      atomId: atom.id ?? '',
      stage: generated.stage,
      type: generated.type,
      stem: generated.stem,
      codeSnippet: generated.codeSnippet,
      choices: generated.choices,
      correctAnswer: generated.correctAnswer,
      hint: generated.hint,
      rubric: generated.rubric,
      explanationMd: generated.explanationMd,
      difficulty: atom.difficulty,
      generatedBy: 'llm',
      fingerprint: generated.fingerprint,
    });
  });
  return false;
}

export async function ensureQuestionsForStageAsync(
  atomId: string,
  stage: 1 | 2 | 3 | 4,
  options: { settings: LearningSettings; allowLlm?: boolean }
): Promise<Question[]> {
  const existing = getQuestionsForAtom(atomId, stage, 10);
  if (existing.length > 0) return existing;
  const atom = atomInputFromDetail(atomId);
  if (!atom) return [];
  const allowLlm =
    options.allowLlm ?? (options.settings.useLlmQuestions && atom.quality === 'curated');
  if (allowLlm) {
    const generated = await generateLLMQuestion(atom, stage);
    if (generated) {
      insertQuestion({
        atomId,
        stage: generated.stage,
        type: generated.type,
        stem: generated.stem,
        codeSnippet: generated.codeSnippet,
        choices: generated.choices,
        correctAnswer: generated.correctAnswer,
        hint: generated.hint,
        rubric: generated.rubric,
        explanationMd: generated.explanationMd,
        difficulty: atom.difficulty,
        generatedBy: 'llm',
        fingerprint: generated.fingerprint,
      });
      const questions = getQuestionsForAtom(atomId, stage, 10);
      if (questions.length > 0) return questions;
    }
  }
  for (const template of buildTemplateQuestions(atom, stage)) {
    insertQuestion({
      atomId,
      stage: template.stage,
      type: template.type,
      stem: template.stem,
      codeSnippet: template.codeSnippet,
      choices: template.choices,
      correctAnswer: template.correctAnswer,
      hint: template.hint,
      rubric: template.rubric,
      explanationMd: template.explanationMd,
      difficulty: atom.difficulty,
      generatedBy: 'template',
      fingerprint: template.fingerprint,
    });
  }
  return getQuestionsForAtom(atomId, stage, 10);
}

export function pickQuestion(
  atomId: string,
  stage: 1 | 2 | 3 | 4,
  excludeIds: string[] = []
): Question | null {
  const questions = getQuestionsForAtom(atomId, stage, 20).filter(
    (question) => !excludeIds.includes(question.id)
  );
  const pool = questions.length > 0 ? questions : getQuestionsForAtom(atomId, stage, 20);
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => {
    const aScore = a.type === 'mcq5' ? 0 : 1;
    const bScore = b.type === 'mcq5' ? 0 : 1;
    if (aScore !== bScore) return aScore - bScore;
    return a.stem.length - b.stem.length;
  })[0];
}
