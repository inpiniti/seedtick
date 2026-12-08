import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { config } from '../config.ts';
import { countAtoms, insertRelations, upsertAtom } from '../db/atoms.ts';
import { insertQuestion } from '../db/questions.ts';
import { readAppSetting, writeAppSetting } from '../db/settings.ts';
import { domainExists, makeAtomId, shortHash } from '../domain/taxonomy.ts';
import { ALGO_ATOMS } from './atoms-algo.ts';
import { BACKEND_ATOMS } from './atoms-backend.ts';
import { DB_ATOMS } from './atoms-db.ts';
import { DESIGN_ATOMS } from './atoms-design.ts';
import { FE_ATOMS } from './atoms-fe.ts';
import { JS_ATOMS } from './atoms-js.ts';
import { LINUX_ATOMS } from './atoms-linux.ts';
import { NET_ATOMS } from './atoms-net.ts';
import { OS_ATOMS } from './atoms-os.ts';
import { PAPER_ATOMS } from './atoms-paper.ts';
import { SECURITY_ATOMS } from './atoms-security.ts';
import type { CuratedAtom } from './types.ts';

export const CURATED_ATOMS: CuratedAtom[] = [
  ...OS_ATOMS,
  ...NET_ATOMS,
  ...DB_ATOMS,
  ...ALGO_ATOMS,
  ...JS_ATOMS,
  ...FE_ATOMS,
  ...BACKEND_ATOMS,
  ...SECURITY_ATOMS,
  ...DESIGN_ATOMS,
  ...LINUX_ATOMS,
  ...PAPER_ATOMS,
];

export interface SeedResult {
  atoms: number;
  created: number;
  merged: number;
  questions: number;
}

const SEED_MARKER_KEY = 'seed_marker_v1';

interface SeedMarker {
  curated: string;
  file: string;
}

function emptySeedResult(): SeedResult {
  return { atoms: 0, created: 0, merged: 0, questions: 0 };
}

function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function hashFile(path: string): string {
  if (!existsSync(path)) return 'missing';
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16);
  } catch {
    return 'unreadable';
  }
}

function questionFingerprint(atomId: string, stage: number, stem: string): string {
  return `${atomId}:${stage}:curated:${shortHash(stem, 12)}`;
}

export function seedCuratedAtoms(): SeedResult {
  let created = 0;
  let merged = 0;
  let questions = 0;
  for (const atom of CURATED_ATOMS) {
    const result = upsertAtom({
      ...atom,
      quality: 'curated',
      verifiedGrounding: true,
      language: 'ko',
      frequency: atom.frequency ?? 3,
    });
    if (result.created) created += 1;
    else merged += 1;
    for (const question of atom.questions ?? []) {
      insertQuestion({
        atomId: result.id,
        stage: question.stage,
        type: question.type,
        stem: question.stem,
        codeSnippet: question.codeSnippet ?? null,
        choices: question.choices ?? null,
        correctAnswer: question.correctAnswer,
        hint: question.hint ?? null,
        rubric: question.rubric ?? atom.rubric,
        explanationMd: question.explanationMd ?? null,
        difficulty: atom.difficulty,
        generatedBy: 'curated',
        fingerprint: questionFingerprint(result.id, question.stage, question.stem),
      });
      questions += 1;
    }
  }
  // Relations are inserted in a second pass so forward references resolve.
  for (const atom of CURATED_ATOMS) {
    insertRelations(atom.id, atom.prerequisites, 'prerequisite_of');
    insertRelations(atom.id, atom.related, 'related_to');
  }
  return { atoms: CURATED_ATOMS.length, created, merged, questions };
}

interface SeedRecord {
  id?: string;
  title?: string;
  englishTerm?: string;
  english_term?: string;
  domain?: string;
  subdomain?: string;
  difficulty?: number;
  frequency?: number;
  elevatorPitch?: string;
  elevator_pitch?: string;
  whyNeeded?: string;
  why_needed?: string;
  mechanismMd?: string;
  mechanism_md?: string;
  comparisonMd?: string | null;
  comparison_md?: string | null;
  codeExampleMd?: string | null;
  code_example_md?: string | null;
  misconceptions?: { wrong: string; actual: string; whyConfusing?: string }[];
  misconceptions_json?: string;
  edgeCasesMd?: string | null;
  edge_cases_md?: string | null;
  rubric?: string[];
  rubric_json?: string;
  sources?: { repo: string; path: string; commit?: string; anchor?: string }[];
  sources_json?: string;
  tags?: string[];
  tags_json?: string;
  language?: string;
  quality?: 'curated' | 'imported';
  prerequisites?: string[];
  related?: string[];
}

function parseMaybeJson<T>(value: T | string | undefined, fallback: T): T {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function recordToAtom(record: SeedRecord): CuratedAtom | null {
  const title = (record.title ?? '').trim();
  const elevatorPitch = (record.elevatorPitch ?? record.elevator_pitch ?? '').trim();
  if (!title || !elevatorPitch) return null;
  const domain = domainExists(record.domain ?? '')
    ? String(record.domain)
    : '09-software-design-patterns';
  return {
    id: record.id?.trim() || makeAtomId(domain, title),
    title,
    englishTerm: (record.englishTerm ?? record.english_term ?? '').trim(),
    domain,
    subdomain: (record.subdomain ?? 'general').trim() || 'general',
    difficulty: Math.max(1, Math.min(5, Number(record.difficulty ?? 3))) as 1 | 2 | 3 | 4 | 5,
    frequency: Math.max(1, Math.min(5, Number(record.frequency ?? 1))),
    elevatorPitch,
    whyNeeded: (record.whyNeeded ?? record.why_needed ?? '').trim(),
    mechanismMd: (record.mechanismMd ?? record.mechanism_md ?? '').trim(),
    comparisonMd: (record.comparisonMd ?? record.comparison_md ?? undefined) || undefined,
    codeExampleMd: (record.codeExampleMd ?? record.code_example_md ?? undefined) || undefined,
    misconceptions: parseMaybeJson(record.misconceptions ?? record.misconceptions_json, []),
    edgeCasesMd: (record.edgeCasesMd ?? record.edge_cases_md ?? undefined) || undefined,
    rubric: parseMaybeJson(record.rubric ?? record.rubric_json, []),
    sources: parseMaybeJson(record.sources ?? record.sources_json, []),
    tags: parseMaybeJson(record.tags ?? record.tags_json, []),
    language: record.language ?? 'en',
    quality: record.quality === 'curated' ? 'curated' : 'imported',
    prerequisites: record.prerequisites ?? [],
    related: record.related ?? [],
  };
}

export function seedFromFile(filePath = config.seedFile): SeedResult {
  if (!existsSync(filePath)) return { atoms: 0, created: 0, merged: 0, questions: 0 };
  let text: string;
  try {
    const raw = readFileSync(filePath);
    text = filePath.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    text = text.replace(/^\uFEFF/, ''); // PowerShell UTF-8 BOM 허용
  } catch {
    return { atoms: 0, created: 0, merged: 0, questions: 0 };
  }
  let created = 0;
  let merged = 0;
  let atoms = 0;
  const relationPass: CuratedAtom[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let record: SeedRecord;
    try {
      record = JSON.parse(line) as SeedRecord;
    } catch {
      continue;
    }
    const atom = recordToAtom(record);
    if (!atom) continue;
    const result = upsertAtom({
      ...atom,
      quality: atom.quality,
    });
    atoms += 1;
    if (result.created) created += 1;
    else merged += 1;
    relationPass.push({ ...atom, id: result.id });
  }
  for (const atom of relationPass) {
    insertRelations(atom.id, atom.prerequisites, 'prerequisite_of');
    insertRelations(atom.id, atom.related, 'related_to');
  }
  return { atoms, created, merged, questions: 0 };
}

export function seedAll(options: { force?: boolean } = {}): {
  curated: SeedResult;
  file: SeedResult;
  skipped: boolean;
} {
  const curatedHash = hashText(JSON.stringify(CURATED_ATOMS));
  const fileHash = hashFile(config.seedFile);
  const marker = readAppSetting<SeedMarker>(SEED_MARKER_KEY);
  const unchanged = marker?.curated === curatedHash && marker?.file === fileHash;

  // Railway 같은 환경에서 재시작할 때마다 1,775개를 다시 병합하지 않도록,
  // 시드 내용과 DB가 그대로면 건너뛴다. bun run seed는 force로 항상 실행한다.
  if (!options.force && unchanged && countAtoms() > 0) {
    return { curated: emptySeedResult(), file: emptySeedResult(), skipped: true };
  }

  const curated = seedCuratedAtoms();
  const file = seedFromFile();

  // 시드 파일이 존재하는데 한 장도 읽지 못했다면 손상됐을 수 있으므로
  // 마커를 남기지 않고 다음 부팅에서 다시 시도한다.
  if (!existsSync(config.seedFile) || file.atoms > 0) {
    writeAppSetting(SEED_MARKER_KEY, {
      curated: curatedHash,
      file: fileHash,
    } satisfies SeedMarker);
  }

  return { curated, file, skipped: false };
}
