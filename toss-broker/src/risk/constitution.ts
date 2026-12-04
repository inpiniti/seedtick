// risk/constitution.ts - 리스크 헌법 10조 (R1~R10) 순수 결정론적 검증기

import type {
  ApprovedOrderPlan,
  ConstitutionDecision,
  ConstitutionViolation,
  MarketSeason,
  PortfolioHolding,
  PortfolioSnapshot,
  SeasonHistoryPoint,
  SwingPlan,
} from '../types.ts';

export const SEASON_EXPOSURE_BANDS: Record<MarketSeason, readonly [number, number]> = {
  ICE_AGE: [0, 10],
  THAW: [10, 40],
  BOOM: [60, 100],
  PULLBACK: [20, 50],
};

export const MAX_SINGLE_WEIGHT_PCT = 20;
export const MAX_DAILY_EXPOSURE_DELTA_PCT = 30;
export const HARD_STOP_LOSS_PCT = 0.08; // -8.0%
export const DAILY_LOSS_KILL_PCT = -0.05; // -5.0%

export interface ConstitutionContext {
  plan: SwingPlan;
  portfolio: PortfolioSnapshot;
  livePrices: Record<string, number>;
  now?: Date;
  previousSeason?: MarketSeason | null;
  recentSeasons?: SeasonHistoryPoint[];
  existingClientOrderIds?: Set<string>;
  openOrderClientIds?: Set<string>;
  earningsBlackoutSymbols?: Set<string>;
  killSwitch?: boolean;
  liveCapitalCapPct?: number;
  allowTwoPerSectorInBoom?: boolean;
}

/** 토스 clientOrderId(최대 36자) 규칙: 멱등 키를 결정론적으로 생성한다. */
export function buildClientOrderId(planId: string, symbol: string, side: 'BUY' | 'SELL'): string {
  const cleanPlan = planId.replace(/[^a-zA-Z0-9-]/g, '').slice(-16);
  const cleanSym = symbol
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  const tag = side === 'BUY' ? 'B' : 'S';
  return `asw-${cleanPlan}-${cleanSym}-${tag}`.slice(0, 36);
}

/** R1: 계절별 주식 비중 밴드로 클램핑한다. */
export function clampExposureBySeason(season: MarketSeason, targetPct: number): number {
  const [minPct, maxPct] = SEASON_EXPOSURE_BANDS[season];
  if (!Number.isFinite(targetPct)) return minPct;
  return Math.min(maxPct, Math.max(minPct, Number(targetPct.toFixed(2))));
}

/**
 * R2: 계절 전환 히스테리시스.
 * 직전 계절과 다를 때 `2거래일 연속 동일 판정` 또는 `confidence >= 0.70`일 때만 전환한다.
 */
export function resolveEffectiveSeason(
  proposed: MarketSeason,
  confidence: number,
  previousSeason?: MarketSeason | null,
  recentSeasons: SeasonHistoryPoint[] = []
): MarketSeason {
  if (!previousSeason || proposed === previousSeason) {
    return proposed;
  }
  if (confidence >= 0.7) {
    return proposed;
  }
  const latestPrev = recentSeasons[0]?.market_season;
  if (latestPrev === proposed) {
    return proposed;
  }
  return previousSeason;
}

/** R5: 손절가는 평단(또는 진입가) 대비 최대 -8% 아래로 내려갈 수 없다. */
export function enforceHardStopFloor(proposedStopPrice: number, referencePrice: number): number {
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
    return Math.max(0, Number(proposedStopPrice.toFixed(4)));
  }
  const hardFloor = referencePrice * (1 - HARD_STOP_LOSS_PCT);
  const effective =
    Number.isFinite(proposedStopPrice) && proposedStopPrice > 0
      ? Math.max(proposedStopPrice, hardFloor)
      : hardFloor;
  return Number(effective.toFixed(4));
}

export function evaluateConstitution(ctx: ConstitutionContext): ConstitutionDecision {
  const { plan, portfolio, livePrices } = ctx;
  const now = ctx.now ?? new Date();
  const skippedOrders: ConstitutionViolation[] = [];
  const approvedOrders: ApprovedOrderPlan[] = [];
  const updatedStops: Record<string, number> = {};

  // R8: 신선도 및 상태 가드
  const planStatus = plan.status ?? 'PENDING';
  if (planStatus !== 'PENDING') {
    return {
      accepted: false,
      effectiveSeason: plan.market_season,
      clampedExposurePct: 0,
      approvedOrders: [],
      skippedOrders: [
        {
          rule: 'R8',
          code: 'SKIP_STATUS',
          message: `계획 상태가 PENDING이 아닙니다 (${planStatus}).`,
        },
      ],
      updatedStops,
      rejectReason: `PLAN_STATUS_${planStatus}`,
    };
  }

  const validUntilMs = Date.parse(plan.valid_until);
  if (Number.isNaN(validUntilMs) || now.getTime() > validUntilMs) {
    return {
      accepted: false,
      effectiveSeason: plan.market_season,
      clampedExposurePct: 0,
      approvedOrders: [],
      skippedOrders: [
        {
          rule: 'R8',
          code: 'SKIP_EXPIRED',
          message: `계획 유효시한이 만료되었습니다 (${plan.valid_until}).`,
        },
      ],
      updatedStops,
      rejectReason: 'PLAN_EXPIRED',
    };
  }

  // R2 + R1: 계절 전환 히스테리시스 & 계절 비중 밴드 클램핑
  const effectiveSeason = resolveEffectiveSeason(
    plan.market_season,
    plan.season_confidence,
    ctx.previousSeason,
    ctx.recentSeasons
  );
  const clampedExposurePct = clampExposureBySeason(
    effectiveSeason,
    plan.target_equity_exposure_pct
  );

  // R10: 킬 스위치 또는 일일 계좌 손실 -5% 확인
  const dailyStart = portfolio.daily_start_equity_usd;
  const dailyLossPct =
    dailyStart && dailyStart > 0 ? (portfolio.total_equity_usd - dailyStart) / dailyStart : 0;
  const dailyLossTripped = dailyLossPct <= DAILY_LOSS_KILL_PCT;
  const buysBlockedByKillSwitch = Boolean(ctx.killSwitch) || dailyLossTripped;
  if (buysBlockedByKillSwitch) {
    skippedOrders.push({
      rule: 'R10',
      code: ctx.killSwitch ? 'KILL_SWITCH' : 'DAILY_LOSS_LIMIT',
      message: ctx.killSwitch
        ? '비상 정지(킬 스위치) 활성화로 모든 신규 매수를 차단합니다.'
        : `일일 손실(${(dailyLossPct * 100).toFixed(2)}%)이 -5% 한도를 초과해 신규 매수를 차단합니다.`,
    });
  }

  const holdingsMap = new Map<string, PortfolioHolding>(
    portfolio.holdings.map((h) => [h.symbol.toUpperCase(), h])
  );

  // 보유 종목 손절선 R5 상한 적용
  for (const [rawSym, stopSpec] of Object.entries(plan.holding_stops ?? {})) {
    const sym = rawSym.toUpperCase();
    const holding = holdingsMap.get(sym);
    const refPrice = holding?.avg_price ?? livePrices[sym] ?? stopSpec.stop_price;
    updatedStops[sym] = enforceHardStopFloor(stopSpec.stop_price, refPrice);
  }

  // R4: 섹터당 보유 종목 수 추적 (매도 예정 종목 먼저 차감)
  const sectorCounts = new Map<string, number>();
  for (const h of portfolio.holdings) {
    const sec = h.sector || 'Other';
    sectorCounts.set(sec, (sectorCounts.get(sec) ?? 0) + 1);
  }
  const maxPerSector = effectiveSeason === 'BOOM' && ctx.allowTwoPerSectorInBoom ? 2 : 1;

  const existingIds = ctx.existingClientOrderIds ?? new Set<string>();
  const openIds = ctx.openOrderClientIds ?? new Set<string>();
  const blackoutSet = ctx.earningsBlackoutSymbols ?? new Set<string>();
  const capitalScale =
    plan.mode === 'LIVE' ? Math.min(1, Math.max(0.05, ctx.liveCapitalCapPct ?? 0.3)) : 1;

  // 1) 매도 주문 먼저 검증 (R9 멱등성 확인, R10/R1/R6와 무관하게 리스크 축소 허용)
  let projectedExposurePct = portfolio.exposure_pct;
  for (const order of plan.orders) {
    if (order.action !== 'SELL_ALL' && order.action !== 'TRIM_HALF') continue;
    const sym = order.symbol.toUpperCase();
    const holding = holdingsMap.get(sym);
    if (!holding || holding.qty <= 0) {
      skippedOrders.push({
        rule: 'R8',
        symbol: sym,
        code: 'SKIP_NO_HOLDING',
        message: `${sym}: 보유 수량이 없어 매도 주문을 건너뜁니다.`,
      });
      continue;
    }

    const clientOrderId = buildClientOrderId(plan.plan_id, sym, 'SELL');
    if (existingIds.has(clientOrderId) || openIds.has(clientOrderId)) {
      skippedOrders.push({
        rule: 'R9',
        symbol: sym,
        code: 'SKIP_DUPLICATE',
        message: `${sym}: 동일 주문 키(${clientOrderId})가 이미 존재합니다.`,
      });
      continue;
    }

    const sellRatio = order.action === 'SELL_ALL' ? 1.0 : 0.5;
    const estPrice = livePrices[sym] ?? holding.last_price ?? holding.avg_price;
    const requestedUsd = Number((holding.qty * sellRatio * estPrice).toFixed(2));
    approvedOrders.push({
      action: order.action,
      symbol: sym,
      sector: order.sector || holding.sector || 'Other',
      side: 'SELL',
      targetWeightPct:
        order.action === 'SELL_ALL' ? 0 : Number((holding.weight_pct * 0.5).toFixed(2)),
      requestedUsd,
      sellQuantityRatio: sellRatio,
      effectiveStopPrice: updatedStops[sym] ?? holding.active_stop_price ?? 0,
      clientOrderId,
      reason: order.reason,
    });

    projectedExposurePct = Math.max(0, projectedExposurePct - holding.weight_pct * sellRatio);
    if (order.action === 'SELL_ALL') {
      const sec = holding.sector || order.sector || 'Other';
      sectorCounts.set(sec, Math.max(0, (sectorCounts.get(sec) ?? 1) - 1));
    }
  }

  // R3: 일일 순 주식 비중 변화 +30%p 상한 계산
  const maxAllowedExposureToday = Math.min(
    clampedExposurePct,
    portfolio.exposure_pct + MAX_DAILY_EXPOSURE_DELTA_PCT
  );

  // 2) 매수 주문 검증 (NEW_BUY / PYRAMID_ADD)
  for (const order of plan.orders) {
    if (order.action !== 'NEW_BUY' && order.action !== 'PYRAMID_ADD') continue;
    const sym = order.symbol.toUpperCase();

    if (buysBlockedByKillSwitch) {
      skippedOrders.push({
        rule: 'R10',
        symbol: sym,
        code: 'SKIP_KILL_SWITCH',
        message: `${sym}: 비상 정지 상태이므로 매수를 건너뜁니다.`,
      });
      continue;
    }

    // R8: 근거 인용(evidence_refs) 필수
    if (!Array.isArray(order.evidence_refs) || order.evidence_refs.length === 0) {
      skippedOrders.push({
        rule: 'R8',
        symbol: sym,
        code: 'SKIP_NO_EVIDENCE',
        message: `${sym}: 도구 근거(evidence_refs)가 비어 있어 매수를 차단합니다.`,
      });
      continue;
    }

    // R9: 중복 주문 방지
    const clientOrderId = buildClientOrderId(plan.plan_id, sym, 'BUY');
    if (existingIds.has(clientOrderId) || openIds.has(clientOrderId)) {
      skippedOrders.push({
        rule: 'R9',
        symbol: sym,
        code: 'SKIP_DUPLICATE',
        message: `${sym}: 동일 주문 키(${clientOrderId})가 이미 존재합니다.`,
      });
      continue;
    }

    // R7: 어닝 블랙아웃 (D-3 ~ D+1)
    const dte = order.days_to_earnings;
    if (blackoutSet.has(sym) || (typeof dte === 'number' && dte >= -1 && dte <= 3)) {
      skippedOrders.push({
        rule: 'R7',
        symbol: sym,
        code: 'SKIP_EARNINGS',
        message: `${sym}: 실적 발표 임박(D=${dte ?? 'blackout'})으로 신규 매수를 차단합니다.`,
      });
      continue;
    }

    const holding = holdingsMap.get(sym);
    const livePrice = livePrices[sym] ?? order.entry_trigger_price;

    // R5: 손실 중인 종목 물타기(PYRAMID_ADD) 전면 차단
    if (order.action === 'PYRAMID_ADD') {
      if (!holding || holding.qty <= 0) {
        skippedOrders.push({
          rule: 'R5',
          symbol: sym,
          code: 'SKIP_PYRAMID_NO_BASE',
          message: `${sym}: 기존 보유 없이 피라미딩 추가 매수를 할 수 없습니다.`,
        });
        continue;
      }
      if (livePrice <= holding.avg_price) {
        skippedOrders.push({
          rule: 'R5',
          symbol: sym,
          code: 'SKIP_AVERAGING_DOWN',
          message: `${sym}: 현재가(${livePrice})가 평단(${holding.avg_price}) 이하이므로 물타기를 차단합니다.`,
        });
        continue;
      }
    }

    // R6: 추격 매수 금지 (현재가 > 피벗 +5% chase_limit_price)
    if (
      Number.isFinite(order.chase_limit_price) &&
      order.chase_limit_price > 0 &&
      livePrice > order.chase_limit_price
    ) {
      skippedOrders.push({
        rule: 'R6',
        symbol: sym,
        code: 'SKIP_CHASE',
        message: `${sym}: 현재가(${livePrice})가 추격 상한(${order.chase_limit_price})을 초과했습니다.`,
      });
      continue;
    }

    // R4: 섹터당 상한 체크 (신규 매수 시에만 카운트 증가)
    const sector = order.sector || 'Other';
    if (order.action === 'NEW_BUY' && !holding) {
      const currentSectorCount = sectorCounts.get(sector) ?? 0;
      if (currentSectorCount >= maxPerSector) {
        skippedOrders.push({
          rule: 'R4',
          symbol: sym,
          code: 'SKIP_SECTOR_CAP',
          message: `${sym}: 섹터(${sector}) 보유 한도(${maxPerSector})를 초과해 건너뜁니다.`,
        });
        continue;
      }
    }

    // R4(종목 20% 상한) + R1/R3(남은 비중 여력) 계산
    const remainingExposureRoom = Math.max(0, maxAllowedExposureToday - projectedExposurePct);
    const desiredTotalWeight = Math.min(
      MAX_SINGLE_WEIGHT_PCT,
      Math.max(0, order.target_weight_pct)
    );
    const currentWeight = holding?.weight_pct ?? 0;
    const rawDeltaWeight = Math.max(0, desiredTotalWeight - currentWeight);
    const allowedDeltaWeight = Math.min(rawDeltaWeight, remainingExposureRoom);

    if (allowedDeltaWeight < 1.0) {
      skippedOrders.push({
        rule: 'R3',
        symbol: sym,
        code: 'SKIP_EXPOSURE_CAP',
        message: `${sym}: 남은 일일/계절 비중 여력(${remainingExposureRoom.toFixed(1)}%)이 부족합니다.`,
      });
      continue;
    }

    const requestedUsd = Number(
      (portfolio.total_equity_usd * (allowedDeltaWeight / 100) * capitalScale).toFixed(2)
    );
    if (requestedUsd < 1.0) {
      skippedOrders.push({
        rule: 'R3',
        symbol: sym,
        code: 'SKIP_MIN_NOTIONAL',
        message: `${sym}: 주문 금액($${requestedUsd})이 최소 금액 미만입니다.`,
      });
      continue;
    }

    const effectiveStopPrice = enforceHardStopFloor(order.stop_loss_price, livePrice);
    updatedStops[sym] = effectiveStopPrice;
    projectedExposurePct += allowedDeltaWeight;
    if (order.action === 'NEW_BUY' && !holding) {
      sectorCounts.set(sector, (sectorCounts.get(sector) ?? 0) + 1);
    }

    approvedOrders.push({
      action: order.action,
      symbol: sym,
      sector,
      side: 'BUY',
      targetWeightPct: Number((currentWeight + allowedDeltaWeight).toFixed(2)),
      requestedUsd,
      effectiveStopPrice,
      clientOrderId,
      reason: order.reason,
    });
  }

  return {
    accepted: true,
    effectiveSeason,
    clampedExposurePct,
    approvedOrders,
    skippedOrders,
    updatedStops,
  };
}
