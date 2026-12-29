import { SOURCE_REGISTRY } from '../../pipeline/src/registry.ts';
import { app } from './app.ts';
import { config } from './config.ts';
import { countAtoms } from './db/atoms.ts';
import { countAllQuestions } from './db/questions.ts';
import { getDueCounts } from './db/reviews.ts';
import { ensureSources } from './db/sources.ts';
import { seedAll } from './seed/index.ts';
import { applySourceStateSnapshot, startAutoSync, stopAutoSync } from './services/source-sync.ts';

function registerSources(): void {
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
}

function bootstrap(): void {
  registerSources();
  const baselineApplied = applySourceStateSnapshot();
  if (baselineApplied > 0) {
    console.log(`시드 스냅샷 기준선 적용 — 소스 ${baselineApplied}개 commit 기록`);
  }
  const seed = seedAll();
  const counts = getDueCounts();
  if (seed.skipped) {
    console.log('시드 변경 없음 — 기존 지식 카드를 그대로 사용합니다.');
  } else {
    console.log(
      `큐레이션 카드 ${seed.curated.atoms}개 확인 (생성 ${seed.curated.created} · 병합 ${seed.curated.merged})`
    );
    if (seed.file.atoms > 0) {
      console.log(
        `수집 시드 ${seed.file.atoms}개 로드 (생성 ${seed.file.created} · 병합 ${seed.file.merged})`
      );
    }
  }
  console.log(
    `지식 카드 ${countAtoms()}개 · 문제 ${countAllQuestions()}개 · 신규 ${counts.newCount} · 복습 대기 ${counts.dueCount} · 취약 ${counts.leechCount}`
  );
}

bootstrap();

const server = app.listen({ port: config.port, hostname: '0.0.0.0' });
startAutoSync();

console.log('');
console.log(`Knowledge Drill API  → http://localhost:${config.port} (0.0.0.0 바인딩)`);
console.log(`웹 UI               → http://localhost:${config.port} (빌드된 경우)`);
console.log(`DB                  → ${config.dbPath}`);
console.log(
  `인증                → ${config.auth.user && config.auth.pass ? 'HTTP Basic Auth 활성화' : '비활성화 (KD_AUTH_USER · KD_AUTH_PASS 미설정)'}`
);
console.log(
  `LLM                 → ${process.env.KD_LLM_PROVIDER ?? 'seedtick-gateway'} (설정 화면에서 변경 가능)`
);
console.log(
  `자동 동기화         → ${
    config.env.autoSyncHours > 0
      ? `${config.env.autoSyncHours}시간마다 원천 변경 확인`
      : '비활성화 (KD_AUTO_SYNC_HOURS=0)'
  }`
);
console.log('');

const shutdown = () => {
  console.log('\n서버를 정리할게요…');
  stopAutoSync();
  server.stop();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
