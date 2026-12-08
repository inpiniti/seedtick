import type { ClinicData, LeechItem, Misconception } from '@shared/types';
import { getAtom, getAtomDetail } from '../db/atoms.ts';
import { getDb } from '../db/index.ts';
import { listLeeches, listTopMisconceptions } from '../db/reviews.ts';

export function getClinicData(): ClinicData {
  const db = getDb();
  const leechRows = listLeeches(50);
  const cache = new Map<string, LeechItem>();
  for (const row of leechRows) {
    const atom = getAtom(row.atom_id);
    if (!atom) continue;
    const detail = getAtomDetail(row.atom_id);
    const misconceptions = db
      .query(
        `SELECT description, occurrences, last_seen_at AS lastSeenAt FROM user_misconceptions
         WHERE atom_id = ? AND resolved = 0 ORDER BY occurrences DESC LIMIT 5`
      )
      .all(row.atom_id) as { description: string; occurrences: number; lastSeenAt: string }[];
    const lastWrong = db
      .query(
        `SELECT reviewed_at AS reviewedAt FROM review_logs
         WHERE atom_id = ? AND is_correct = 0 ORDER BY reviewed_at DESC LIMIT 1`
      )
      .get(row.atom_id) as { reviewedAt: string } | null;
    cache.set(row.atom_id, {
      atom,
      lapses: row.lapses,
      stability: row.stability,
      lastReviewAt: row.last_review_at,
      lastWrongAt: lastWrong?.reviewedAt ?? null,
      misconceptions,
      prerequisiteBottlenecks: (detail?.prerequisites ?? [])
        .filter((item) => item.retrievability == null || item.retrievability < 0.7)
        .map((item) => ({
          id: item.id,
          title: item.title,
          retrievability: item.retrievability,
        })),
    });
  }

  const bottleneckMap = new Map<
    string,
    { id: string; title: string; affectedLeeches: number; retrievability: number | null }
  >();
  for (const item of cache.values()) {
    for (const prerequisite of item.prerequisiteBottlenecks) {
      const current = bottleneckMap.get(prerequisite.id) ?? {
        id: prerequisite.id,
        title: prerequisite.title,
        affectedLeeches: 0,
        retrievability: prerequisite.retrievability,
      };
      current.affectedLeeches += 1;
      bottleneckMap.set(prerequisite.id, current);
    }
  }

  return {
    leeches: [...cache.values()].sort((a, b) => b.lapses - a.lapses),
    topMisconceptions: listTopMisconceptions(12),
    bottleneckSummary: [...bottleneckMap.values()].sort(
      (a, b) => b.affectedLeeches - a.affectedLeeches
    ),
  };
}

export function getAtomMisconceptions(atomId: string): Misconception[] {
  return getAtomDetail(atomId)?.misconceptions ?? [];
}
