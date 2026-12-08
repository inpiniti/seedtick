import type { DashboardData } from '@shared/types';
import { listDomainNodes } from '../db/atoms.ts';
import {
  averageRetrievability,
  calculateStreak,
  countReviewedToday,
  getDueCounts,
  listTopMisconceptions,
  recentLogs,
} from '../db/reviews.ts';

export function getDashboard(): DashboardData {
  const counts = getDueCounts();
  const domains = listDomainNodes();
  const avg = averageRetrievability();
  return {
    dueCount: counts.dueCount,
    leechCount: counts.leechCount,
    newCount: counts.newCount,
    masteredCount: counts.masteredCount,
    totalAtoms: counts.totalAtoms,
    todayReviewed: countReviewedToday(),
    streakDays: calculateStreak(),
    avgRetrievability: avg,
    domains,
    topMisconceptions: listTopMisconceptions(8),
    recentLogs: recentLogs(12),
  };
}
