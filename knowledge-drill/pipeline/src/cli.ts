import { countAtoms } from '../../server/src/db/atoms.ts';
import { closeDb } from '../../server/src/db/index.ts';
import { countAllQuestions } from '../../server/src/db/questions.ts';
import { getDueCounts } from '../../server/src/db/reviews.ts';
import { ensureSources } from '../../server/src/db/sources.ts';
import { seedAll } from '../../server/src/seed/index.ts';
import { getAuditReport } from './audit.ts';
import { exportKnowledgeBase } from './export.ts';
import { ingestAll, ingestSource } from './ingest.ts';
import { SOURCE_REGISTRY, enabledSources, getSourceConfig } from './registry.ts';

interface Args {
  command: string;
  all: boolean;
  force: boolean;
  sourceIds: string[];
  maxDocs: number | null;
  maxAtoms: number | null;
  audit: boolean;
}

function parseArgs(argv: string[]): Args {
  const command = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'ingest';
  const rest = argv[0] && !argv[0].startsWith('--') ? argv.slice(1) : argv;
  const args: Args = {
    command,
    all: false,
    force: false,
    sourceIds: [],
    maxDocs: null,
    maxAtoms: null,
    audit: true,
  };
  for (const item of rest) {
    if (item === '--all') args.all = true;
    else if (item === '--force') args.force = true;
    else if (item === '--no-audit') args.audit = false;
    else if (item.startsWith('--source=')) args.sourceIds.push(item.slice('--source='.length));
    else if (item.startsWith('--max-docs='))
      args.maxDocs = Number(item.slice('--max-docs='.length));
    else if (item.startsWith('--max-atoms='))
      args.maxAtoms = Number(item.slice('--max-atoms='.length));
    else if (!item.startsWith('--')) args.sourceIds.push(item);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === 'seed') {
    ensureSources(
      SOURCE_REGISTRY.map((source) => ({
        id: source.id,
        name: source.name,
        tier: source.tier,
        repoUrl: source.repoUrl,
        defaultBranch: source.defaultBranch,
        sparsePaths: source.sparsePaths,
        domain: source.domain,
        enabled: source.enabled,
      }))
    );
    const result = seedAll({ force: true });
    console.log(
      `큐레이션 ${result.curated.atoms}개 (생성 ${result.curated.created} · 병합 ${result.curated.merged} · 문제 ${result.curated.questions})`
    );
    console.log(
      `시드 파일 ${result.file.atoms}개 (생성 ${result.file.created} · 병합 ${result.file.merged})`
    );
    reportCounts();
    return;
  }

  if (args.command === 'audit') {
    const report = getAuditReport();
    console.log(
      `소스 ${report.totals.sources}개 · 문서 ${report.totals.documents} · 원자 ${report.totals.atoms} · 커버리지 ${report.totals.coveragePct}%`
    );
    for (const source of report.sources) {
      console.log(
        `- ${source.sourceId}: 문서 ${source.documents} (유지 ${source.keptDocuments}) · 섹션 ${source.mappedOutlines}/${source.mappedOutlines + source.droppedOutlines} · 원자 ${source.mappedAtoms} · ${source.status}`
      );
    }
    return;
  }

  if (args.command === 'export') {
    const result = exportKnowledgeBase();
    console.log(
      `지식 베이스 내보내기 완료 — 원자 ${result.atoms}개, 도메인 ${result.domainFiles}개, 시드 ${(result.bytes / 1024).toFixed(1)}KB`
    );
    return;
  }

  if (args.command !== 'ingest') {
    console.log(`알 수 없는 명령이에요: ${args.command}`);
    console.log(
      '사용법: bun pipeline/src/cli.ts [ingest|seed|export|audit] [--all|--source=ID] [--force]'
    );
    process.exitCode = 1;
    return;
  }

  ensureSources(
    SOURCE_REGISTRY.map((source) => ({
      id: source.id,
      name: source.name,
      tier: source.tier,
      repoUrl: source.repoUrl,
      defaultBranch: source.defaultBranch,
      sparsePaths: source.sparsePaths,
      domain: source.domain,
      enabled: source.enabled,
    }))
  );
  seedAll();

  const requested =
    args.sourceIds.length > 0 ? args.sourceIds : enabledSources().map((source) => source.id);
  if (!args.all && args.sourceIds.length === 0) {
    console.log('수집할 소스를 지정해 주세요. 예: --all 또는 --source=leonardomso/33-js-concepts');
    console.log(`사용 가능: ${SOURCE_REGISTRY.map((source) => source.id).join(', ')}`);
    process.exitCode = 1;
    return;
  }

  const started = Date.now();
  for (const sourceId of requested) {
    if (!getSourceConfig(sourceId)) {
      console.log(`건너뜀 — 등록되지 않은 소스: ${sourceId}`);
      continue;
    }
    try {
      await ingestSource(sourceId, {
        force: args.force,
        maxDocs: args.maxDocs ?? undefined,
        maxAtoms: args.maxAtoms ?? undefined,
        onProgress: (message) => console.log(message),
      });
    } catch (error) {
      console.error(
        `[${sourceId}] 수집 실패: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  console.log(`수집 종료 — ${((Date.now() - started) / 1000).toFixed(1)}초`);
  reportCounts();

  if (args.audit) {
    const exported = exportKnowledgeBase();
    console.log(
      `지식 베이스 내보내기 완료 — 원자 ${exported.atoms}개, 시드 ${(exported.bytes / 1024).toFixed(1)}KB`
    );
  }
}

function reportCounts(): void {
  const counts = getDueCounts();
  console.log(
    `현재 DB — 원자 ${countAtoms()}개 · 문제 ${countAllQuestions()}개 · 신규 ${counts.newCount} · 복습 대기 ${counts.dueCount} · 취약 ${counts.leechCount}`
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDb();
  });
