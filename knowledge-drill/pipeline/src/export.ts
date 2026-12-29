import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { config } from '../../server/src/config.ts';
import { getAllAtomsForExport } from '../../server/src/db/atoms.ts';
import { getDb, parseJson } from '../../server/src/db/index.ts';
import { DOMAINS, slugify } from '../../server/src/domain/taxonomy.ts';
import { getAuditReport } from './audit.ts';

interface ExportAtom {
  id: string;
  title: string;
  english_term: string;
  domain: string;
  subdomain: string;
  difficulty: number;
  frequency: number;
  elevator_pitch: string;
  why_needed: string;
  mechanism_md: string;
  comparison_md: string | null;
  code_example_md: string | null;
  misconceptions_json: string;
  edge_cases_md: string | null;
  rubric_json: string;
  sources_json: string;
  tags_json: string;
  quality: string;
  updated_at: string;
}

export interface ExportResult {
  atoms: number;
  domainFiles: number;
  bytes: number;
}

export function exportKnowledgeBase(): ExportResult {
  const kbDir = config.kbDir;
  const atomsDir = join(kbDir, 'domains');
  const auditDir = join(kbDir, 'audit');
  mkdirSync(atomsDir, { recursive: true });
  mkdirSync(auditDir, { recursive: true });

  const rows = getAllAtomsForExport(50_000) as unknown as ExportAtom[];
  const lines = rows.map((row) => JSON.stringify(row)).join('\n');
  const gz = gzipSync(Buffer.from(`${lines}\n`, 'utf8'), { level: 9 });
  writeFileSync(config.seedFile, gz);

  // 배포 서버가 시드와 같은 시점의 원천 commit을 기준선(baseline)으로 삼도록 스냅샷을 함께 남긴다.
  const sourceRows = getDb()
    .query('SELECT id, last_commit_sha, last_synced_at FROM sources ORDER BY id')
    .all() as { id: string; last_commit_sha: string | null; last_synced_at: string | null }[];
  const sourceState = {
    generatedAt: new Date().toISOString(),
    sources: Object.fromEntries(
      sourceRows.map((row) => [
        row.id,
        { commitSha: row.last_commit_sha, syncedAt: row.last_synced_at },
      ])
    ),
  };
  writeFileSync(config.sourceStateFile, `${JSON.stringify(sourceState, null, 2)}\n`);

  let domainFiles = 0;
  for (const domain of DOMAINS) {
    const domainAtoms = rows
      .filter((row) => row.domain === domain.id)
      .sort(
        (a, b) =>
          Number(a.difficulty) - Number(b.difficulty) ||
          Number(b.frequency) - Number(a.frequency) ||
          a.title.localeCompare(b.title)
      );
    const linesOut: string[] = [
      `# ${domain.name}`,
      '',
      `> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 ${domainAtoms.length}개 · ${new Date().toISOString().slice(0, 10)}`,
      '',
      '## 목차',
      '',
      ...domainAtoms.map((atom, index) => `${index + 1}. [${atom.title}](#${slugify(atom.title)})`),
      '',
      '---',
      '',
    ];
    for (const atom of domainAtoms) {
      linesOut.push(`## ${atom.title}`);
      linesOut.push('');
      linesOut.push(
        `- **ID**: \`${atom.id}\` · **난이도**: ${'★'.repeat(Number(atom.difficulty))}${'☆'.repeat(
          Math.max(0, 5 - Number(atom.difficulty))
        )} · **빈출**: ${atom.frequency}/5 · **품질**: ${atom.quality}`
      );
      if (atom.english_term) linesOut.push(`- **English**: ${atom.english_term}`);
      linesOut.push('');
      linesOut.push('### 1. 한 줄 핵심 정의');
      linesOut.push('');
      linesOut.push(atom.elevator_pitch);
      linesOut.push('');
      if (atom.why_needed) {
        linesOut.push('### 2. 왜 필요한가');
        linesOut.push('');
        linesOut.push(atom.why_needed);
        linesOut.push('');
      }
      if (atom.mechanism_md) {
        linesOut.push('### 3. 내부 동작 메커니즘');
        linesOut.push('');
        linesOut.push(atom.mechanism_md);
        linesOut.push('');
      }
      if (atom.comparison_md) {
        linesOut.push('### 4. 비교와 트레이드오프');
        linesOut.push('');
        linesOut.push(atom.comparison_md);
        linesOut.push('');
      }
      if (atom.code_example_md) {
        linesOut.push('### 5. 코드 예시');
        linesOut.push('');
        linesOut.push(atom.code_example_md);
        linesOut.push('');
      }
      const misconceptions = parseJson<{ wrong: string; actual: string }[]>(
        atom.misconceptions_json,
        []
      );
      if (misconceptions.length > 0) {
        linesOut.push('### 6. 흔한 오개념');
        linesOut.push('');
        for (const item of misconceptions) {
          linesOut.push(`- **오개념**: ${item.wrong}`);
          linesOut.push(`  - **실제**: ${item.actual}`);
        }
        linesOut.push('');
      }
      if (atom.edge_cases_md) {
        linesOut.push('### 7. 엣지 케이스');
        linesOut.push('');
        linesOut.push(atom.edge_cases_md);
        linesOut.push('');
      }
      const rubric = parseJson<string[]>(atom.rubric_json, []);
      if (rubric.length > 0) {
        linesOut.push('### 8. 인출 체크포인트');
        linesOut.push('');
        for (const item of rubric) linesOut.push(`- [ ] ${item}`);
        linesOut.push('');
      }
      const sources = parseJson<{ repo: string; path: string; anchor?: string }[]>(
        atom.sources_json,
        []
      );
      if (sources.length > 0) {
        linesOut.push('### 9. 원문 근거');
        linesOut.push('');
        for (const source of sources) {
          linesOut.push(
            `- \`${source.repo}/${source.path}${source.anchor ?? ''}\` — https://github.com/${source.repo}/blob/HEAD/${source.path}`
          );
        }
        linesOut.push('');
      }
      linesOut.push('---', '');
    }
    writeFileSync(join(atomsDir, `${domain.id}.md`), linesOut.join('\n'));
    domainFiles += 1;
  }

  const audit = getAuditReport();
  writeFileSync(join(auditDir, 'coverage.json'), JSON.stringify(audit, null, 2));
  const auditLines = [
    '# 소스 커버리지 감사',
    '',
    `생성 시각: ${audit.generatedAt}`,
    '',
    `- 전체 소스: ${audit.totals.sources}`,
    `- 수집 문서: ${audit.totals.documents}`,
    `- 매핑된 원자: ${audit.totals.atoms}`,
    `- 섹션 커버리지: ${audit.totals.coveragePct}% (mapped ${audit.totals.mappedOutlines} / dropped ${audit.totals.droppedOutlines})`,
    '',
    '| 소스 | Tier | 문서 | 유지 | 제외 | 섹션 매핑 | 섹션 제외 | 커버리지 | 원자 |',
    '| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...audit.sources.map(
      (source) =>
        `| ${source.sourceId} | ${source.tier} | ${source.documents} | ${source.keptDocuments} | ${source.droppedDocuments} | ${source.mappedOutlines} | ${source.droppedOutlines} | ${source.coveragePct}% | ${source.mappedAtoms} |`
    ),
    '',
    '> `dropped`는 링크 목록·도구 카탈로그·채용/뉴스·얇은 스니펫처럼 지식 반감기가 짧은 항목을 감사 기록한 것입니다. 원문은 `raw_documents`에 남아 있으므로 언제든 복구·재검토할 수 있습니다.',
    '',
  ];
  writeFileSync(join(auditDir, 'coverage.md'), auditLines.join('\n'));

  const indexLines = [
    '# Knowledge Drill 지식 베이스',
    '',
    '이 폴더는 `server/src/seed`의 큐레이션 카드와 10개 GitHub 소스 수집 결과를 합쳐 자동 컴파일한 결과입니다.',
    '',
    '## 도메인 백과사전',
    '',
    ...DOMAINS.map((domain) => `- [${domain.name}](./domains/${domain.id}.md)`),
    '',
    '## 감사',
    '',
    '- [커버리지 리포트](./audit/coverage.md)',
    '- [커버리지 JSON](./audit/coverage.json)',
    '',
    '## 원자 카드 시드',
    '',
    `- \`atoms.jsonl.gz\` — ${rows.length}개 원자 카드 (gzip JSONL)`,
    '- `sources-state.json` — 시드 시점의 소스별 GitHub commit 기준선',
    '',
  ];
  writeFileSync(join(kbDir, 'README.md'), indexLines.join('\n'));

  return { atoms: rows.length, domainFiles, bytes: gz.byteLength };
}
