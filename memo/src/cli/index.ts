#!/usr/bin/env bun
// M1 로컬 CLI — add / view / find / done / archive / edit / tag / link / undo / replay / retry / secret / vocab / relations / serve

import { createInterface } from 'node:readline/promises';
import { findCategoryByName } from '../core/categories.ts';
import type { GatewayClient } from '../core/gateway.ts';
import { Gateway, gatewayConfigFromEnv } from '../core/gateway.ts';
import { lookupSecret } from '../core/masker.ts';
import {
  type VocabChange,
  buildCategoryPatch,
  buildClassifyPatch,
  buildEditPatch,
  buildLinkPatch,
  buildStatusPatch,
  buildTagPatch,
  buildVocabPatch,
  commitPatch,
  previewDiff,
} from '../core/patcher.ts';
import {
  clearRenderCache,
  renderBriefing,
  renderDefault,
  renderKnowledge,
} from '../core/renderer.ts';
import { findNodes, findSimilar } from '../core/retriever.ts';
import type { ClarifyQuestion, RelationType } from '../core/schemas.ts';
import {
  buildUndoPatch,
  ensureMigrated,
  readConfirmedPatches,
  readGraph,
  readVault,
  replay,
  resolveDataDir,
} from '../core/store.ts';
import {
  answerDraft,
  commitDraft,
  pendingEvents,
  retryPending,
  startDraft,
} from '../core/workflow.ts';

const dataDir = resolveDataDir();
let gateway: GatewayClient | null = null;

function gatewayClient(): GatewayClient {
  if (!gateway) gateway = new Gateway(gatewayConfigFromEnv());
  return gateway;
}

function out(text = ''): void {
  process.stdout.write(`${text}\n`);
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return rl.question(question).finally(() => rl.close());
}

interface ParsedArgs {
  positional: string[];
  flags: Set<string>;
  sensitiveValues: string[];
  mergeInto?: string;
}

function parseArgs(args: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Set<string>();
  const sensitiveValues: string[] = [];
  let mergeInto: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--sensitive') {
      flags.add('sensitive');
      if (i + 1 < args.length && !args[i + 1].startsWith('--')) sensitiveValues.push(args[++i]);
    } else if (arg === '--merge') {
      flags.add('merge');
      mergeInto = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--')) {
      flags.add(arg.slice(2));
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags, sensitiveValues, mergeInto };
}

async function approve(text: string, autoYes: boolean): Promise<boolean> {
  if (autoYes) return true;
  const answer = (await ask(`${text} [Y/n] `)).trim().toLowerCase();
  return answer === '' || answer === 'y' || answer === 'yes' || answer === '네';
}

function maskHint(maskedText: string, secretRefs: string[]): void {
  out(`[마스킹된 원문] ${maskedText}`);
  if (secretRefs.length > 0) out(`[볼트에 격리] ${secretRefs.map((ref) => `@${ref}`).join(', ')}`);
}

async function collectAnswers(
  questions: ClarifyQuestion[]
): Promise<Array<{ id: string; answer: string }>> {
  out('\n조금 더 자세히 알려주세요. 건너뛰려면 빈 줄을 누르세요.');
  const answers: Array<{ id: string; answer: string }> = [];
  for (const question of questions) {
    out(`\n${question.question}`);
    question.options.forEach((option, index) => out(`  ${index + 1}. ${option}`));
    const input = (await ask('번호 또는 직접 입력: ')).trim();
    const index = Number(input) - 1;
    const answer =
      Number.isInteger(index) && index >= 0 && index < question.options.length
        ? question.options[index]
        : input;
    answers.push({ id: question.id, answer });
  }
  return answers;
}

async function cmdAdd(args: string[]): Promise<void> {
  const parsed = parseArgs(args);
  const text = parsed.positional.join(' ').trim();
  if (!text) {
    out('사용법: memo add "메모 내용" [--quick] [--sensitive 비밀값] [--yes]');
    return;
  }
  const finalText =
    parsed.sensitiveValues.length > 0
      ? `${text} ${parsed.sensitiveValues.map((value) => `||${value}||`).join(' ')}`.trim()
      : text;
  const deps = { dataDir, gateway: gatewayClient() };
  const draft = await startDraft(finalText, deps, {
    quick: parsed.flags.has('quick'),
    mergeInto: parsed.mergeInto,
  });
  maskHint(draft.maskedText, draft.secretRefs);
  if (!parsed.mergeInto && draft.similar.length > 0) {
    out('\n[비슷한 기존 지식 — 새 노드 대신 병합할 수 있어요]');
    for (const item of draft.similar) {
      out(`  ${item.id} (${item.score.toFixed(2)}) ${item.title}`);
    }
    out('  병합하려면: memo add "내용" --merge <id>');
  }

  if (draft.status === 'awaiting_answers' && draft.questions.length > 0) {
    const answers = await collectAnswers(draft.questions);
    await answerDraft(draft.draftId, answers, deps);
  }
  if (draft.patch === null) {
    out(`패치를 만들지 않았어요: ${draft.reason ?? '대상이 명확하지 않아요.'}`);
    out('원문은 보류로 남겼어요. 나중에 memo retry 로 다시 시도할 수 있어요.');
    return;
  }
  out('\n[변경 미리보기]');
  for (const line of draft.diff) out(`  ${line}`);
  for (const warning of draft.warnings) out(`  ⚠ ${warning}`);
  if (!(await approve('\n이대로 저장할까요?', parsed.flags.has('yes')))) {
    out('저장하지 않았어요. 원문은 보류 상태로 남아 있어요.');
    return;
  }
  const patch = await commitDraft(draft.draftId, deps);
  out(`저장했어요! (${patch.ops.length}개 변경, graph rev ${patch.resultingGraphRevision})`);
}

async function cmdView(args: string[]): Promise<void> {
  const parsed = parseArgs(args);
  const graph = await readGraph(dataDir);
  if (parsed.flags.has('ai')) {
    const briefing = await renderBriefing({
      graph,
      tags: parsed.positional,
      gateway: gatewayClient(),
      dataDir,
    });
    out(briefing.markdown);
    out(`\n— ${briefing.included}/${briefing.total}건 반영${briefing.cached ? ' (캐시)' : ''}`);
    if (briefing.omitted > 0) out(`— ${briefing.omitted}건은 생략했어요`);
    return;
  }
  if (parsed.flags.has('tag')) {
    out(renderDefault(graph, parsed.positional));
    return;
  }
  const category = parsed.positional[0]
    ? findCategoryByName(graph, parsed.positional[0])
    : undefined;
  if (parsed.positional[0] && !category) {
    out(`카테고리를 찾을 수 없어요: ${parsed.positional[0]}`);
    return;
  }
  out(renderKnowledge(graph, category?.id));
}

async function cmdCategories(): Promise<void> {
  const graph = await readGraph(dataDir);
  const nodes = Object.values(graph.nodes);
  for (const category of Object.values(graph.categories)) {
    const count = nodes.filter((node) => node.categoryIds.includes(category.id)).length;
    const indent = '  '.repeat(depthOf(graph, category.id));
    out(`${indent}${category.id} ${category.name} (${count}건)`);
  }
}

function depthOf(graph: Awaited<ReturnType<typeof readGraph>>, id: string): number {
  let depth = 0;
  let current = graph.categories[id];
  while (current?.parentId && depth < 10) {
    current = graph.categories[current.parentId];
    depth += 1;
  }
  return depth;
}

async function cmdFind(args: string[]): Promise<void> {
  const query = args.join(' ').trim();
  if (!query) {
    out('사용법: memo find "검색어"');
    return;
  }
  const graph = await readGraph(dataDir);
  const nodes = findNodes(graph, query);
  if (nodes.length === 0) {
    out('일치하는 메모가 없어요. 다른 단어로 찾아보세요.');
    return;
  }
  for (const node of nodes) {
    out(
      `${node.id} [${node.status}/${node.kind}] ${node.content} (tags: ${node.tags.join(', ') || '-'})`
    );
  }
}

async function cmdSimilar(args: string[]): Promise<void> {
  const text = args.join(' ').trim();
  if (!text) {
    out('사용법: memo similar "비슷한 메모 찾을 내용"');
    return;
  }
  const results = findSimilar(await readGraph(dataDir), text);
  if (results.length === 0) {
    out('비슷한 메모가 아직 없어요.');
    return;
  }
  for (const item of results) out(`${item.id} (${item.score.toFixed(3)}) ${item.content}`);
}

async function manual(
  patch: Awaited<ReturnType<typeof buildStatusPatch>>,
  message: string
): Promise<void> {
  const applied = await commitPatch(patch, dataDir);
  out(`${message} (graph rev ${applied.resultingGraphRevision})`);
}

async function cmdEdit(args: string[]): Promise<void> {
  const [id, ...rest] = args;
  const content = rest.join(' ').trim();
  if (!id || !content) {
    out('사용법: memo edit <id> <새 내용>');
    return;
  }
  const graph = await readGraph(dataDir);
  await manual(buildEditPatch(graph, id, content), '수정했어요.');
}

async function cmdTag(args: string[]): Promise<void> {
  const [id, mode, ...tags] = args;
  if (!id || (mode !== 'add' && mode !== 'remove') || tags.length === 0) {
    out('사용법: memo tag <id> add|remove <태그...>');
    return;
  }
  const graph = await readGraph(dataDir);
  await manual(
    buildTagPatch(graph, id, mode === 'add' ? tags : [], mode === 'remove' ? tags : []),
    '태그를 바꿨어요.'
  );
}

async function cmdLink(args: string[]): Promise<void> {
  const [from, to, type = 'references'] = args;
  if (!from || !to) {
    out('사용법: memo link <from> <to> [references|follows_up|duplicates]');
    return;
  }
  const graph = await readGraph(dataDir);
  await manual(buildLinkPatch(graph, from, to, type as RelationType), '관계를 연결했어요.');
}

async function cmdUndo(): Promise<void> {
  const graph = await readGraph(dataDir);
  const patch = buildUndoPatch(await readConfirmedPatches(dataDir), graph);
  if (!patch) {
    out('되돌릴 변경이 없어요.');
    return;
  }
  out('[되돌리기 미리보기]');
  for (const line of previewDiff(patch, graph)) out(`  ${line}`);
  if (!(await approve('이대로 되돌릴까요?', false))) {
    out('되돌리지 않았어요.');
    return;
  }
  await commitPatch(patch, dataDir);
  out('직전 변경을 되돌렸어요.');
}

async function cmdReplay(): Promise<void> {
  const result = await replay(dataDir);
  out(
    `패치 ${result.patches}건으로 그래프를 다시 만들었어요. (graph rev ${result.graph.graphRevision})`
  );
}

async function cmdRetry(args: string[]): Promise<void> {
  const pending = await pendingEvents(dataDir);
  if (pending.length === 0) {
    out('다시 처리할 보류 메모가 없어요.');
    return;
  }
  const requested = args[0];
  const events = requested ? pending.filter((event) => event.eventId === requested) : pending;
  if (events.length === 0 || events.length > 1) {
    out('대상이 여러 건이에요. eventId를 지정해 주세요:');
    for (const event of pending) out(`  ${event.eventId} ${event.maskedText}`);
    return;
  }
  const event = events[0];
  const draft = await retryPending(event.eventId, { dataDir, gateway: gatewayClient() });
  if (draft.patch === null) {
    out(`여전히 패치를 만들지 못했어요: ${draft.reason ?? '알 수 없는 이유'}`);
    return;
  }
  out('[다시 만든 변경 미리보기]');
  for (const line of draft.diff) out(`  ${line}`);
  if (!(await approve('이대로 저장할까요?', false))) return;
  await commitDraft(draft.draftId, { dataDir, gateway: gatewayClient() });
  out('보류 메모를 저장했어요.');
}

async function cmdSecret(args: string[]): Promise<void> {
  const ref = args[0];
  if (!ref) {
    out('사용법: memo secret @secret_001');
    return;
  }
  const vault = await readVault(dataDir);
  const value = lookupSecret(vault, ref);
  out(value === null ? '해당 별칭을 찾을 수 없어요.' : `${ref} = ${value}`);
}

async function cmdCategory(args: string[]): Promise<void> {
  const [action, name, ...rest] = args;
  if (!action || action === 'list') {
    await cmdCategories();
    return;
  }
  const change =
    action === 'rename'
      ? { type: 'rename' as const, name, into: rest[0] }
      : action === 'move'
        ? { type: 'move' as const, name, parentId: rest[0] ?? null }
        : action === 'merge'
          ? { type: 'merge' as const, name, into: rest[0] }
          : action === 'remove'
            ? { type: 'remove' as const, name }
            : action === 'reclassify'
              ? { type: 'reclassify' as const, id: name, categoryIds: rest }
              : { type: 'add' as const, name, parentId: rest[0] ?? null };
  await manual(buildCategoryPatch(await readGraph(dataDir), change), '카테고리를 바꿨어요.');
}

async function cmdClassify(args: string[]): Promise<void> {
  const [id, kind] = args;
  if (!id || (kind !== 'note' && kind !== 'task' && kind !== 'credential')) {
    out('사용법: memo classify <id> note|task|credential');
    return;
  }
  const graph = await readGraph(dataDir);
  await manual(buildClassifyPatch(graph, id, kind), '성격을 바꿨어요.');
}

async function cmdVocab(args: string[]): Promise<void> {
  const [action, name, ...rest] = args;
  const graph = await readGraph(dataDir);
  if (!action || action === 'list') {
    for (const [tag, def] of Object.entries(graph.tags))
      out(`${tag} | ${def.aliases.join(', ') || '-'}`);
    return;
  }
  const change: VocabChange =
    action === 'alias'
      ? { type: 'alias', name, aliases: rest, description: graph.tags[name]?.description ?? '' }
      : action === 'merge'
        ? { type: 'merge', name, into: rest[0] }
        : action === 'remove'
          ? { type: 'remove', name }
          : { type: 'add', name, aliases: rest };
  await manual(buildVocabPatch(graph, change), '태그 사전을 바꿨어요.');
}

async function cmdRelations(args: string[]): Promise<void> {
  const id = args[0];
  const graph = await readGraph(dataDir);
  if (id) {
    const node = graph.nodes[id];
    if (!node) {
      out('노드를 찾을 수 없어요.');
      return;
    }
    out(`${node.id}: ${node.content}`);
    for (const rel of node.relations) out(`  → ${rel.type} → ${rel.target}`);
    const incoming = Object.values(graph.nodes).filter((candidate) =>
      candidate.relations.some((rel) => rel.target === id)
    );
    for (const candidate of incoming) out(`  ← ${candidate.id}`);
    return;
  }
  const related = Object.values(graph.nodes).filter((node) => node.relations.length > 0);
  for (const node of related) {
    out(`${node.id}: ${node.relations.map((rel) => `${rel.type}→${rel.target}`).join(', ')}`);
  }
}

function help(): void {
  out(`memo — 지식이 자라는 개인 메모장
  memo add "내용" [--quick] [--merge <id>] [--yes]         지식 추가 (유사 지식 병합 가능)
  memo view [카테고리] [--ai] [--tag 태그...]              카테고리 트리 보기 / AI 브리핑
  memo categories                                          카테고리 트리 목록
  memo category add|rename|move|merge|remove|reclassify    카테고리 직접 관리
  memo knowledge [카테고리]                                view 와 같음
  memo find "검색어" / memo similar "내용"                  전문 검색 / 유사 지식 검색
  memo classify <id> note|task|credential                  지식·할일 성격 변경
  memo done <id> / archive <id> / edit <id> <새 내용>       직접 조작 (0토큰)
  memo tag <id> add|remove <태그...>                        태그 조작
  memo link <from> <to> [type]                              관계 연결
  memo undo / replay / retry [eventId]                      되돌리기 / 결정적 복원 / 보류 재처리
  memo secret @secret_001                                   로컬 볼트 열람
  memo vocab list|add|alias|remove|merge ...                태그 사전 관리
  memo relations [id]                                       관계 양방향 조회
  memo cache:clear                                          AI 브리핑 캐시 비우기
  memo serve [--port 8787]                                  로컬 BFF + 웹 UI 실행`);
}

async function main(): Promise<void> {
  await ensureMigrated(dataDir);
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'add':
      await cmdAdd(args);
      break;
    case 'view':
    case 'knowledge':
      await cmdView(args);
      break;
    case 'categories':
      await cmdCategories();
      break;
    case 'category':
      await cmdCategory(args);
      break;
    case 'classify':
      await cmdClassify(args);
      break;
    case 'find':
    case 'search':
      await cmdFind(args);
      break;
    case 'similar':
      await cmdSimilar(args);
      break;
    case 'done':
      await manual(buildStatusPatch(await readGraph(dataDir), args[0], 'done'), '완료했어요.');
      break;
    case 'archive':
      await manual(buildStatusPatch(await readGraph(dataDir), args[0], 'archived'), '보관했어요.');
      break;
    case 'reopen':
      await manual(buildStatusPatch(await readGraph(dataDir), args[0], 'open'), '다시 열었어요.');
      break;
    case 'edit':
      await cmdEdit(args);
      break;
    case 'tag':
      await cmdTag(args);
      break;
    case 'link':
      await cmdLink(args);
      break;
    case 'undo':
      await cmdUndo();
      break;
    case 'replay':
      await cmdReplay();
      break;
    case 'retry':
      await cmdRetry(args);
      break;
    case 'secret':
      await cmdSecret(args);
      break;
    case 'vocab':
      await cmdVocab(args);
      break;
    case 'relations':
      await cmdRelations(args);
      break;
    case 'cache:clear':
      await clearRenderCache(dataDir);
      out('AI 브리핑 캐시를 비웠어요.');
      break;
    case 'serve': {
      const portArg = args[args.indexOf('--port') + 1];
      const port = portArg ? Number(portArg) : Number(process.env.MEMO_PORT ?? 8787);
      const { startServer } = await import('../server/index.ts');
      await startServer({ port });
      break;
    }
    case 'help':
    case undefined:
      help();
      break;
    default:
      out(`모르는 명령이에요: ${command}`);
      help();
      process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[memo] ${message}\n`);
  process.exitCode = 1;
});
