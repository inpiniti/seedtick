/**
 * JSONL 파일을 현재 DB에 시드한다.
 *
 * 사용:
 *   bun scripts/import-file.ts ./my-atoms.jsonl
 *   bun run import:file ./my-atoms.jsonl
 *
 * 한 줄에 카드 1개. 최소 필드는 title, elevatorPitch.
 * 이미 있는 카드는 canonical key 기준으로 병합된다.
 */
import { config } from '../server/src/config.ts';
import { seedFromFile } from '../server/src/seed/index.ts';

const file = process.argv[2];
if (!file) {
  console.error('사용법: bun scripts/import-file.ts <파일.jsonl>');
  process.exit(1);
}

const result = seedFromFile(file);
console.log(
  `가져오기 완료 — 카드 ${result.atoms}개 (생성 ${result.created} · 병합 ${result.merged})`
);
console.log(`DB: ${config.dbPath}`);
