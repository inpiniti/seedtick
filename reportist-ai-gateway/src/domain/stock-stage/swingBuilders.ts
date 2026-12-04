// swingBuilders.ts - 4계절 판정 · 19동물 팩트 폴백 · SwingPlan 헌법 안전 조립기

import { asRecord, firstSentence, pickNumber, pickString } from './llmFailover.ts';
import { SWING_KOREAN_ANIMAL } from './swingSpecialists.ts';
import {
  type HoldingStopSpec,
  type MarketSeason,
  SEASON_META,
  type SwingCandidateSummary,
  type SwingHoldingItem,
  type SwingPlan,
  type SwingPlanOrder,
  type SwingSeasonSummary,
} from './swingTypes.ts';
import type { Verdict } from './types.ts';

export interface FallbackDecision {
  verdict: Verdict;
  confidence: number;
  line: string;
  handoffNote: string;
  evidence: string[];
  result: Record<string, unknown>;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getUsTradingDateIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function normalizeSeason(raw: unknown, fallback: MarketSeason = 'THAW'): MarketSeason {
  if (raw === 'ICE_AGE' || raw === 'THAW' || raw === 'BOOM' || raw === 'PULLBACK') return raw;
  switch (raw) {
    case '빙하기':
      return 'ICE_AGE';
    case '해빙기':
      return 'THAW';
    case '호황기':
      return 'BOOM';
    case '반락기':
      return 'PULLBACK';
    default:
      return fallback;
  }
}

export function deriveSeasonSummary(tools: {
  stage: Record<string, unknown>;
  distribution: Record<string, unknown>;
  breadth: Record<string, unknown>;
  macro: Record<string, unknown>;
  calendar: Record<string, unknown>;
  sentiment: Record<string, unknown>;
}): SwingSeasonSummary {
  const indices = Array.isArray(tools.stage.indices) ? tools.stage.indices : [];
  const primary = asRecord(indices[0]);
  const spyStage = pickNumber(primary, 'stage_hint');
  const distDays = pickNumber(tools.distribution, 'distribution_days_25d');
  const ftdDetected = tools.distribution.ftd_detected === true;
  const above50 = pickNumber(tools.breadth, 'above_ma50_pct');
  const above200 = pickNumber(tools.breadth, 'above_ma200_pct');
  const divergence = pickString(tools.breadth, 'index_vs_breadth_divergence') ?? 'none';
  const vix = pickNumber(tools.sentiment, 'vix');
  const vixRatio = pickNumber(tools.sentiment, 'vix_ratio_vs_ma20');
  const rsi14 = pickNumber(tools.sentiment, 'rsi_spy_14');
  const highImpactSoon = tools.calendar.high_impact_within_3d === true;

  let season: MarketSeason = 'THAW';
  let confidence = 0.62;
  const reasons: string[] = [];

  if (
    spyStage === 4 ||
    (distDays !== null && distDays >= 6) ||
    (above50 !== null && above200 !== null && above50 < 30 && above200 < 40) ||
    (vix !== null && vix >= 30 && (spyStage ?? 3) >= 3)
  ) {
    season = 'ICE_AGE';
    confidence = 0.82;
    reasons.push('지수 약세 추세 또는 분배일·변동성 경계 기준을 초과했어요.');
  } else if (
    (spyStage === 2 || spyStage === 3) &&
    ((distDays !== null && distDays >= 4) ||
      divergence === 'bearish' ||
      (vixRatio !== null && vixRatio >= 1.15) ||
      (rsi14 !== null && rsi14 >= 72 && (distDays ?? 0) >= 3))
  ) {
    season = 'PULLBACK';
    confidence = 0.74;
    reasons.push('분배일 누적 또는 시장폭 다이버전스로 단기 숨 고르기 신호가 보여요.');
  } else if (
    spyStage === 2 &&
    (distDays === null || distDays <= 3) &&
    (above50 === null || above50 >= 50) &&
    (above200 === null || above200 >= 55) &&
    (vix === null || vix < 22)
  ) {
    season = 'BOOM';
    confidence = 0.8;
    reasons.push('2단계 상승 추세와 양호한 시장폭이 확인됐어요.');
  } else {
    season = 'THAW';
    confidence = ftdDetected ? 0.72 : 0.6;
    reasons.push(
      ftdDetected
        ? '팔로스루 데이(FTD)가 포착돼 점진적 해빙기 탐색이 유리해요.'
        : '혼조·바닥 다지기 구간으로 선별적 소액 진입이 적절해요.'
    );
  }

  if (spyStage !== null) reasons.push(`SPY 추세 Stage ${spyStage}`);
  if (distDays !== null) reasons.push(`최근 25일 분배일 ${distDays}회`);
  if (above50 !== null) reasons.push(`50일선 상회 종목 ${above50.toFixed(1)}%`);
  if (vix !== null) reasons.push(`VIX ${vix.toFixed(1)}`);
  if (highImpactSoon) reasons.push('3거래일 내 주요 거시 이벤트(D-3) 대기');

  const meta = SEASON_META[season];
  return {
    market_season: season,
    ko_label: meta.koLabel,
    emoji: meta.emoji,
    confidence: round2(confidence),
    exposure_min_pct: meta.exposureMinPct,
    exposure_max_pct: meta.exposureMaxPct,
    distribution_days_25d: distDays,
    breadth_above_ma50_pct: above50,
    vix,
    spy_stage: spyStage,
    reasons: reasons.slice(0, 4),
  };
}

export function pickAddressee(species: string, desk: string): string {
  switch (species) {
    case 'rabbit':
      return '강아지';
    case 'dog':
      return '고양이';
    case 'hedgehog':
      return '거북이';
    case 'turtle':
      return '코끼리';
    case 'elephant':
      return '독수리';
    case 'eagle':
      return '펭귄';
    case 'penguin':
      return '집행 엔진';
    case 'beaver':
      return '위원회 전체';
    default:
      if (desk === 'market') return '토끼';
      if (desk === 'review') return '고슴도치';
      return '펭귄';
  }
}

export function buildSpecialistFallback(params: {
  species: string;
  symbol: string;
  seasonSummary: SwingSeasonSummary;
  toolData: Record<string, unknown>;
  focusSectors?: string[];
}): FallbackDecision {
  const { species, symbol, seasonSummary, toolData, focusSectors = [] } = params;
  const seasonLabel = seasonSummary.ko_label;
  const season = seasonSummary.market_season;

  switch (species) {
    case 'owl': {
      const indices = Array.isArray(toolData.indices) ? toolData.indices : [];
      const spy = asRecord(indices[0]);
      const stage = pickNumber(spy, 'stage_hint') ?? seasonSummary.spy_stage ?? 2;
      const align = pickString(spy, 'ma_alignment') ?? '혼조';
      const close = pickNumber(spy, 'close');
      const verdict: Verdict = stage === 2 ? '우호' : stage === 4 ? '경계' : '중립';
      return {
        verdict,
        confidence: 0.72,
        line: `SPY 지수는 ${stage}단계(${align}) 흐름이에요. 오늘은 ${seasonLabel} 관점으로 추세를 지켜볼게요.`,
        handoffNote: `SPY Stage ${stage}, 배열 ${align}`,
        evidence: [
          `SPY Stage ${stage} (${align})`,
          ...(close !== null ? [`SPY 종가 ${close}`] : ['지수 추세 데이터 확인']),
        ],
        result: { stage, ma_alignment: align, season_vote: season },
      };
    }
    case 'polar-bear': {
      const dist = pickNumber(toolData, 'distribution_days_25d') ?? 0;
      const status = pickString(toolData, 'status_hint') ?? '관찰';
      const ftd = toolData.ftd_detected === true;
      const verdict: Verdict = dist >= 5 ? '경계' : dist <= 2 || ftd ? '우호' : '중립';
      return {
        verdict,
        confidence: 0.75,
        line: `최근 25거래일 분배일은 ${dist}회, 시장 상태는 '${status}'이에요.${ftd ? ' FTD 신호도 확인됐어요.' : ''}`,
        handoffNote: `분배일 ${dist}회 · ${status}`,
        evidence: [`25일 분배일 ${dist}회`, `FTD ${ftd ? '발생' : '미발생'} (${status})`],
        result: {
          distribution_days_25d: dist,
          market_status: status,
          ftd_valid: ftd,
          season_vote: season,
        },
      };
    }
    case 'deer': {
      const ma50 = pickNumber(toolData, 'above_ma50_pct');
      const ma200 = pickNumber(toolData, 'above_ma200_pct');
      const div = pickString(toolData, 'index_vs_breadth_divergence') ?? 'none';
      const verdict: Verdict =
        ma50 !== null && ma50 >= 55 && div !== 'bearish'
          ? '우호'
          : ma50 !== null && ma50 < 35
            ? '경계'
            : '중립';
      return {
        verdict,
        confidence: 0.72,
        line:
          ma50 !== null
            ? `유니버스 50일선 상회 비율은 ${ma50.toFixed(1)}%, 200일선은 ${(ma200 ?? 0).toFixed(1)}%로 내부 체력을 가늠해요.`
            : '시장폭 스냅샷이 비어 있어 지수 대비 확산 여부를 보수적으로 봐요.',
        handoffNote: `50일선 상회 ${ma50 ?? 'N/A'}% · 다이버전스 ${div}`,
        evidence: [
          `50일선 상회 ${ma50 ?? 'N/A'}%`,
          `200일선 상회 ${ma200 ?? 'N/A'}% · 다이버전스 ${div}`,
        ],
        result: {
          above_ma50_pct: ma50,
          above_ma200_pct: ma200,
          divergence: div,
          season_vote: season,
        },
      };
    }
    case 'panda': {
      const us10y = pickNumber(toolData, 'us10y');
      const usdkrw = pickNumber(toolData, 'usdkrw');
      const highSoon = toolData.high_impact_within_3d === true;
      const verdict: Verdict = highSoon ? '경계' : '중립';
      return {
        verdict,
        confidence: 0.68,
        line: `미 국채 10년물 ${us10y ?? '집계중'}%, 원달러 ${usdkrw ?? '집계중'}원이며 D-3 고위험 일정은 ${highSoon ? '있어요' : '없어요'}.`,
        handoffNote: `10Y ${us10y ?? 'N/A'} · D-3 이벤트 ${highSoon ? '경계' : '양호'}`,
        evidence: [
          `US10Y ${us10y ?? 'N/A'}% · USD/KRW ${usdkrw ?? 'N/A'}`,
          `D-3 주요 거시 이벤트: ${highSoon ? '대기' : '없음'}`,
        ],
        result: {
          rate_pressure: highSoon ? '경계' : '중립',
          upcoming_macro_risk: highSoon ? 'high' : 'low',
          season_vote: season,
        },
      };
    }
    case 'frog': {
      const vix = pickNumber(toolData, 'vix');
      const zone = pickString(toolData, 'fear_greed_zone') ?? 'neutral';
      const verdict: Verdict =
        vix !== null && vix >= 25 ? '경계' : vix !== null && vix < 19 ? '우호' : '중립';
      return {
        verdict,
        confidence: 0.7,
        line: `VIX는 ${vix !== null ? vix.toFixed(1) : 'N/A'}이고 심리 구간은 '${zone}'이에요. 변동성 균형을 지켜봐요.`,
        handoffNote: `VIX ${vix ?? 'N/A'} · 심리 ${zone}`,
        evidence: [`VIX ${vix ?? 'N/A'}`, `심리 존 ${zone}`],
        result: { vix_level: vix, crowd_zone: zone, season_vote: season },
      };
    }
    case 'rabbit': {
      const sectors = Array.isArray(toolData.sectors) ? toolData.sectors : [];
      const top = sectors
        .slice(0, 3)
        .map((s) => pickString(asRecord(s), 'etf') ?? '')
        .filter(Boolean);
      const chosen = top.length > 0 ? top : focusSectors;
      return {
        verdict: chosen.length > 0 ? '우호' : '중립',
        confidence: 0.74,
        line:
          chosen.length > 0
            ? `상대강도 상위 섹터는 ${chosen.join(', ')} 순으로 강해요. 이 섹터 중심으로 후보를 압축할게요.`
            : '섹터 순환 데이터가 제한적이라 핵심 대형주 풀에서 후보를 찾아요.',
        handoffNote: `주도 섹터 ${chosen.join(', ') || '전체'}`,
        evidence: [`상위 섹터 ETF: ${chosen.join(', ') || '미수집'}`],
        result: { focus_sectors: chosen, leading_sectors: chosen },
      };
    }
    case 'dog': {
      const watchOnly = toolData.watchlist_only === true || season === 'ICE_AGE';
      const candidates = Array.isArray(toolData.candidates) ? toolData.candidates : [];
      const topSyms = candidates
        .slice(0, 6)
        .map((c) => pickString(asRecord(c), 'symbol') ?? '')
        .filter(Boolean);
      return {
        verdict: watchOnly ? '경계' : topSyms.length > 0 ? '우호' : '중립',
        confidence: 0.76,
        line: watchOnly
          ? `오늘은 빙하기라 신규 매수 대신 관찰 목록만 추려 ${symbol} 위주로 점검해요.`
          : `트렌드 템플릿 통과 후보 ${candidates.length}개 중 핵심 종목 ${symbol}을 정밀 심사로 넘겨요.`,
        handoffNote: `${symbol} 심사 상정 (후보 ${candidates.length}종목)`,
        evidence: [`트렌드 템플릿 후보 ${candidates.length}종목`, `심사 대상: ${symbol}`],
        result: { watchlist_only: watchOnly, selected_top_k: topSyms, top_symbol: symbol },
      };
    }
    case 'cat': {
      const pattern = pickString(toolData, 'pattern_type') ?? '없음';
      const quality = pickString(toolData, 'base_quality') ?? 'C';
      const pivot = pickNumber(toolData, 'pivot_price');
      const verdict: Verdict =
        quality === 'A' || quality === 'B' ? '우호' : quality === '실패' ? '경계' : '중립';
      return {
        verdict,
        confidence: 0.74,
        line: `${symbol} 차트 베이스는 '${pattern}'(${quality}등급)이고 피벗 기준가는 ${pivot ?? '산출중'}이에요.`,
        handoffNote: `${pattern} (${quality}) · 피벗 ${pivot ?? 'N/A'}`,
        evidence: [`패턴 ${pattern} (품질 ${quality})`, `피벗가 ${pivot ?? 'N/A'}`],
        result: { pattern_type: pattern, base_quality: quality, pivot_price: pivot ?? 0 },
      };
    }
    case 'raccoon': {
      const mtf = toolData.mtf_aligned === true;
      const align = pickString(toolData, 'ma_alignment') ?? '혼조';
      const over = toolData.overextended === true;
      const verdict: Verdict = over ? '경계' : mtf ? '우호' : '중립';
      return {
        verdict,
        confidence: 0.72,
        line: `주봉·일봉 추세는 ${mtf ? '일치' : '비일치'}(${align}) 상태이고 과이격 여부는 ${over ? '과열 경계' : '적정'}이에요.`,
        handoffNote: `MTF ${mtf ? '일치' : '혼조'} · 과이격 ${over ? '주의' : '양호'}`,
        evidence: [`이평 배열 ${align}`, `MTF 일치 ${mtf} · 과이격 ${over}`],
        result: { mtf_aligned: mtf, ma_state: align, overextended: over },
      };
    }
    case 'squirrel': {
      const trigger =
        pickNumber(toolData, 'last_close') ?? pickNumber(toolData, 'volatility_breakout_level');
      const supports = Array.isArray(toolData.supports) ? toolData.supports : [];
      const resistances = Array.isArray(toolData.resistances) ? toolData.resistances : [];
      const chase = trigger !== null ? round2(trigger * 1.05) : 0;
      return {
        verdict: trigger !== null ? '우호' : '중립',
        confidence: 0.72,
        line: `${symbol} 기준 진입 트리거는 ${trigger ?? 'N/A'}, 추격 금지선은 ${chase || 'N/A'} (+5%)으로 계산했어요.`,
        handoffNote: `진입 ${trigger ?? 'N/A'} · 추격제한 ${chase || 'N/A'}`,
        evidence: [
          `기준 종가 ${trigger ?? 'N/A'}`,
          `지지 ${supports[0] ?? 'N/A'} · 저항 ${resistances[0] ?? 'N/A'}`,
        ],
        result: {
          setup_style: '돌파/눌림목',
          entry_trigger_price: trigger ?? 0,
          chase_limit_price: chase,
          support_levels: supports,
          resistance_levels: resistances,
        },
      };
    }
    case 'fox': {
      const supply = pickString(toolData, 'supply_verdict') ?? '중립';
      const ud = pickNumber(toolData, 'up_down_vol_ratio');
      const pocket = toolData.pocket_pivot_5d === true;
      const verdict: Verdict =
        supply === '매집' || pocket ? '우호' : supply === '분배' ? '경계' : '중립';
      return {
        verdict,
        confidence: 0.71,
        line: `${symbol} 거래량 수급은 '${supply}' 흐름이고 상승/하락 거래량 비는 ${ud ?? 'N/A'}, 포켓피봇은 ${pocket ? '포착' : '없음'}이에요.`,
        handoffNote: `수급 ${supply} · U/D ${ud ?? 'N/A'}`,
        evidence: [`수급 판정 ${supply}`, `U/D 비율 ${ud ?? 'N/A'} · 포켓피봇 ${pocket}`],
        result: {
          pocket_pivot: pocket,
          up_down_vol_ratio: ud,
          supply_verdict: supply,
        },
      };
    }
    case 'bear': {
      const fundamental = asRecord(toolData.fundamental);
      const guru = asRecord(toolData.guru);
      const epsAcc = fundamental.eps_accelerating === true;
      const buyVotes = pickNumber(guru, 'buy_votes') ?? 0;
      const flags = Array.isArray(fundamental.risk_flags) ? fundamental.risk_flags : [];
      const verdict: Verdict =
        flags.length >= 2 ? '경계' : epsAcc || buyVotes >= 5 ? '우호' : '중립';
      return {
        verdict,
        confidence: 0.72,
        line: `${symbol} 분기 EPS 가속은 ${epsAcc ? '확인' : '보통'}이고 13거장 리포트 매수 표는 ${buyVotes}표예요.`,
        handoffNote: `EPS 가속 ${epsAcc} · 거장 매수 ${buyVotes}표`,
        evidence: [`EPS 가속 ${epsAcc ? '예' : '아니오'}`, `Seedtick 거장 BUY ${buyVotes}표`],
        result: {
          eps_accelerating: epsAcc,
          guru_buy_votes: buyVotes,
          financial_risk_flags: flags,
        },
      };
    }
    case 'koala': {
      const blackout = toolData.earnings_blackout === true;
      const days = pickNumber(toolData, 'days_to_earnings');
      const mines = Array.isArray(toolData.minefield_flags) ? toolData.minefield_flags : [];
      const verdict: Verdict = blackout || mines.length > 0 ? '경계' : '우호';
      return {
        verdict,
        confidence: 0.78,
        line: blackout
          ? `실적 발표가 ${days ?? '?'}일 안쪽이라 어닝 블랙아웃! 신규 진입을 보류해야 해요.`
          : '어닝 블랙아웃(D-3)과 공시 지뢰 키워드가 없어 이벤트 리스크는 통과예요.',
        handoffNote: `실적 D-${days ?? 'N/A'} · 블랙아웃 ${blackout}`,
        evidence: [
          `실적 D-day: ${days ?? '미정'} (블랙아웃 ${blackout})`,
          `지뢰 플래그 ${mines.length}건`,
        ],
        result: {
          days_to_earnings: days,
          earnings_blackout: blackout,
          minefield_flags: mines,
        },
      };
    }
    case 'hedgehog': {
      const passed = toolData.passed === true;
      const stopPct = pickNumber(toolData, 'stop_loss_pct') ?? 8;
      const stopPrice = pickNumber(toolData, 'effective_stop_price') ?? 0;
      const t1 = pickNumber(toolData, 'target_1') ?? 0;
      const rr = pickNumber(toolData, 'rr_ratio') ?? 0;
      const verdict: Verdict = passed ? '우호' : '경계';
      return {
        verdict,
        confidence: 0.85,
        line: `${symbol} 유효 손절가는 $${stopPrice} (-${stopPct.toFixed(1)}%), 1차 목표가 $${t1} 기준 손익비 ${rr.toFixed(2)}R로 ${passed ? '통과' : '미달'}이에요.`,
        handoffNote: `손절 -$${stopPrice}(-${stopPct}%) · R:R ${rr}`,
        evidence: [
          `손절 -${stopPct.toFixed(1)}% (한도 8%)`,
          `손익비 ${rr.toFixed(2)}R · 통과 ${passed}`,
        ],
        result: {
          stop_loss_price: stopPrice,
          stop_loss_pct: stopPct,
          target_price_1: t1,
          rr_ratio: rr,
          pass: passed,
        },
      };
    }
    case 'turtle': {
      const sizing = asRecord(toolData.sizing);
      const clamped = pickNumber(sizing, 'clamped_exposure_pct') ?? seasonSummary.exposure_max_pct;
      const allocs = Array.isArray(sizing.allocations) ? sizing.allocations : [];
      const violations = Array.isArray(sizing.violations) ? sizing.violations : [];
      const verdict: Verdict =
        season === 'ICE_AGE' || violations.length > 0
          ? '경계'
          : allocs.length > 0
            ? '우호'
            : '중립';
      return {
        verdict,
        confidence: 0.82,
        line: `${seasonLabel} 밴드 기준 목표 주식 비중은 ${clamped.toFixed(1)}%이고 배분 가능 주문은 ${allocs.length}건이에요.`,
        handoffNote: `목표 노출 ${clamped.toFixed(1)}% · 주문 ${allocs.length}건`,
        evidence: [`클램핑 목표 비중 ${clamped.toFixed(1)}%`, `배분 주문 ${allocs.length}건`],
        result: {
          target_equity_exposure_pct: clamped,
          allocations: allocs,
          sector_check_pass: violations.length === 0,
        },
      };
    }
    case 'elephant': {
      const portfolio = asRecord(toolData.portfolio);
      const holdings = Array.isArray(portfolio.holdings) ? portfolio.holdings : [];
      const health = asRecord(toolData.health);
      const hint = pickString(health, 'action_hint') ?? 'HOLD';
      const trail = pickNumber(health, 'trailing_stop_suggestion');
      const verdict: Verdict = hint === 'SELL_ALL' || hint === 'TRIM_HALF' ? '경계' : '우호';
      return {
        verdict,
        confidence: 0.78,
        line:
          holdings.length === 0
            ? '현재 보유 종목이 없어 100% 현금 대기 상태로 손절·트레일링 부담이 없어요.'
            : `보유 ${holdings.length}종목을 점검한 결과 '${hint}'${trail ? `(권고 스톱 $${trail})` : ''} 판단이에요.`,
        handoffNote: `보유 ${holdings.length}종목 · 권고 ${hint}`,
        evidence: [`현재 보유 ${holdings.length}종목`, `트레일링 권고 ${hint}`],
        result: {
          holding_actions:
            holdings.length === 0
              ? []
              : [
                  {
                    symbol: pickString(health, 'symbol') ?? '',
                    action: hint,
                    new_stop_price: trail ?? 0,
                  },
                ],
        },
      };
    }
    case 'eagle': {
      const perf = asRecord(toolData.performance);
      const dec = asRecord(toolData.decisions);
      const flips = pickNumber(dec, 'season_flip_count_10d') ?? 0;
      const streak = pickNumber(perf, 'loss_streak') ?? 0;
      const verdict: Verdict = flips >= 3 || streak >= 3 ? '경계' : '중립';
      return {
        verdict,
        confidence: 0.76,
        line: `최근 10일 계절 번복 ${flips}회, 연패 ${streak}회를 감안해 확증편향과 추격 매수를 경계하고 원칙만 남겼어요.`,
        handoffNote: `번복 ${flips}회 · 연패 ${streak}회 레드팀 점검 완료`,
        evidence: [`10일 계절 번복 ${flips}회`, `최근 연패 ${streak}회`],
        result: {
          challenges: [
            {
              target: symbol,
              argument: '추격 매수 및 계절 과신 경계',
              severity: verdict === '경계' ? 'high' : 'med',
            },
          ],
          bias_warnings: flips >= 3 ? ['잦은 계절 전환 주의'] : [],
        },
      };
    }
    case 'penguin': {
      const meta = SEASON_META[season];
      const verdict: Verdict = season === 'ICE_AGE' ? '경계' : season === 'BOOM' ? '우호' : '중립';
      return {
        verdict,
        confidence: seasonSummary.confidence,
        line: `위원장 최종 판정: 오늘은 ${meta.emoji} ${meta.koLabel}입니다. 목표 비중 밴드 ${meta.exposureMinPct}~${meta.exposureMaxPct}% 원칙대로 실행안을 확정했어요.`,
        handoffNote: `${meta.koLabel} 확정 · 목표 비중 내 SwingPlan 생성`,
        evidence: seasonSummary.reasons.slice(0, 3),
        result: {
          market_season: season,
          season_confidence: seasonSummary.confidence,
          target_equity_exposure_pct: round2((meta.exposureMinPct + meta.exposureMaxPct) / 2),
        },
      };
    }
    default: {
      // beaver (#19)
      const perf = asRecord(toolData.performance);
      const winRate = pickNumber(perf, 'win_rate_pct') ?? 0;
      const avgR = pickNumber(perf, 'avg_r') ?? 0;
      return {
        verdict: winRate >= 50 ? '우호' : '중립',
        confidence: 0.74,
        line: `최근 체결 복기 결과 승률 ${winRate.toFixed(1)}%, 평균 손익비 ${avgR.toFixed(2)}R예요. 손절 규율을 유지하며 규칙을 다듬어요.`,
        handoffNote: `주간 승률 ${winRate.toFixed(1)}% · 평균 ${avgR.toFixed(2)}R`,
        evidence: [`승률 ${winRate.toFixed(1)}%`, `평균 R배수 ${avgR.toFixed(2)}R`],
        result: {
          weekly_stats: { win_rate_pct: winRate, avg_r: avgR },
        },
      };
    }
  }
}

export function normalizeStepResult(
  species: string,
  llmText: string,
  fallback: FallbackDecision,
  extra: { parsed: Record<string, unknown> | null; targetSymbol?: string }
): {
  verdict: Verdict;
  confidence: number;
  line: string;
  handoffNote: string;
  evidence: string[];
  result: Record<string, unknown>;
} {
  const parsed = extra.parsed;
  if (!parsed) {
    const rawLine = llmText.trim();
    const cleaned =
      rawLine && !rawLine.startsWith('{') ? firstSentence(rawLine).slice(0, 180) : fallback.line;
    return {
      verdict: fallback.verdict,
      confidence: fallback.confidence,
      line: cleaned || fallback.line,
      handoffNote: fallback.handoffNote,
      evidence: fallback.evidence,
      result: fallback.result,
    };
  }

  const verdictRaw = pickString(parsed, 'verdict');
  const verdict: Verdict =
    verdictRaw === '우호' || verdictRaw === '중립' || verdictRaw === '경계'
      ? verdictRaw
      : fallback.verdict;
  const confRaw = pickNumber(parsed, 'confidence');
  const confidence = confRaw !== null ? round2(clamp(confRaw, 0, 1)) : fallback.confidence;
  const line = (pickString(parsed, 'line') ?? fallback.line).slice(0, 200);
  const handoffNote = (pickString(parsed, 'handoffNote') ?? fallback.handoffNote).slice(0, 160);
  const llmEvidence = Array.isArray(parsed.evidence)
    ? parsed.evidence.map((e) => String(e).trim()).filter(Boolean)
    : [];
  const evidence = llmEvidence.length > 0 ? llmEvidence.slice(0, 4) : fallback.evidence;
  const mergedResult = {
    ...fallback.result,
    ...asRecord(parsed.result),
  };

  void species;
  void SWING_KOREAN_ANIMAL;
  return { verdict, confidence, line, handoffNote, evidence, result: mergedResult };
}

export function assembleSwingPlan(params: {
  planId: string;
  usDate: string;
  market: 'US' | 'KR';
  mode: 'SHADOW' | 'LIVE';
  seasonSummary: SwingSeasonSummary;
  targetSymbol: string;
  targetSector: string;
  penguinResult: Record<string, unknown>;
  candidates: SwingCandidateSummary[];
  levelsTool: Record<string, unknown>;
  patternsTool: Record<string, unknown>;
  eventsTool: Record<string, unknown>;
  hedgehogTool: Record<string, unknown>;
  sizingTool: Record<string, unknown>;
  holdings: SwingHoldingItem[];
  holdingHealthTool: Record<string, unknown>;
}): SwingPlan {
  const {
    planId,
    usDate,
    market,
    mode,
    seasonSummary,
    targetSymbol,
    targetSector,
    penguinResult,
    candidates,
    levelsTool,
    patternsTool,
    eventsTool,
    hedgehogTool,
    sizingTool,
    holdings,
    holdingHealthTool,
  } = params;

  const finalSeason = normalizeSeason(penguinResult.market_season, seasonSummary.market_season);
  const band = SEASON_META[finalSeason];
  const rawExposure =
    pickNumber(penguinResult, 'target_equity_exposure_pct') ??
    pickNumber(sizingTool, 'clamped_exposure_pct') ??
    (finalSeason === 'ICE_AGE' ? 0 : round2((band.exposureMinPct + band.exposureMaxPct) / 2));
  const targetExposure = round2(clamp(rawExposure, band.exposureMinPct, band.exposureMaxPct));
  const conf = round2(
    clamp(pickNumber(penguinResult, 'season_confidence') ?? seasonSummary.confidence, 0, 1)
  );

  const now = new Date();
  const validUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const orders: SwingPlanOrder[] = [];

  // 1) 기존 보유 종목에 대한 매도/축소 및 트레일링 스톱
  const holdingStops: Record<string, HoldingStopSpec> = {};
  const healthSymbol = pickString(holdingHealthTool, 'symbol');
  const healthHint = pickString(holdingHealthTool, 'action_hint');
  const trailSuggestion = pickNumber(holdingHealthTool, 'trailing_stop_suggestion');

  for (const holding of holdings) {
    const hardFloor = round2(holding.avg_price * 0.92);
    const defaultStop =
      holding.active_stop_price && holding.active_stop_price > 0
        ? Math.max(hardFloor, holding.active_stop_price)
        : hardFloor;
    const updatedStop =
      holding.symbol === healthSymbol && trailSuggestion !== null && trailSuggestion > defaultStop
        ? round2(trailSuggestion)
        : defaultStop;
    holdingStops[holding.symbol] = {
      stop_price: updatedStop,
      reason:
        holding.symbol === healthSymbol && healthHint
          ? `코끼리 보유 점검(${healthHint}) 반영`
          : '기존 -8% 하드 스톱 유지',
    };

    if (
      holding.symbol === healthSymbol &&
      (healthHint === 'SELL_ALL' || healthHint === 'TRIM_HALF')
    ) {
      orders.push({
        action: healthHint,
        symbol: holding.symbol,
        sector: holding.sector || 'ETF',
        target_weight_pct: healthHint === 'SELL_ALL' ? 0 : round2(holding.weight_pct / 2),
        entry_trigger_price: round2(holding.last_price),
        chase_limit_price: round2(holding.last_price),
        stop_loss_price: updatedStop,
        target_price_1: round2(holding.last_price * 1.1),
        reason: `코끼리 보유 관리 판정 (${healthHint})`,
        evidence_refs: [`${holding.symbol}: action_hint=${healthHint}`, `plan:${planId}`],
      });
    }
  }

  // 2) 신규 진입 / 피라미딩 주문 (빙하기 제외, 어닝 블랙아웃 제외, 고슴도치/거북이 통과 시)
  const allocations = Array.isArray(sizingTool.allocations) ? sizingTool.allocations : [];
  const firstAlloc = asRecord(allocations[0]);
  const blackout = eventsTool.earnings_blackout === true;
  const daysToEarnings = pickNumber(eventsTool, 'days_to_earnings');
  const hedgehogPass = hedgehogTool.passed === true;
  const allocWeight = pickNumber(firstAlloc, 'weight_pct') ?? 0;
  const entryPrice =
    pickNumber(levelsTool, 'last_close') ?? pickNumber(patternsTool, 'pivot_price') ?? 0;
  const rawStop = pickNumber(hedgehogTool, 'effective_stop_price') ?? round2(entryPrice * 0.92);
  const effectiveStop = entryPrice > 0 ? Math.max(round2(entryPrice * 0.92), round2(rawStop)) : 0;
  const target1 = pickNumber(hedgehogTool, 'target_1') ?? round2(entryPrice * 1.15);

  if (
    finalSeason !== 'ICE_AGE' &&
    !blackout &&
    hedgehogPass &&
    entryPrice > 0 &&
    allocWeight > 0 &&
    orders.length < 4
  ) {
    const actionRaw = pickString(firstAlloc, 'action');
    const action = actionRaw === 'PYRAMID_ADD' ? 'PYRAMID_ADD' : 'NEW_BUY';
    orders.push({
      action,
      symbol: targetSymbol,
      sector: targetSector || 'Technology',
      target_weight_pct: round2(clamp(allocWeight, 1, band.maxSingleWeightPct)),
      entry_trigger_price: round2(entryPrice),
      chase_limit_price: round2(entryPrice * 1.05),
      stop_loss_price: effectiveStop,
      target_price_1: round2(target1),
      reason: `${band.koLabel} 주도주 심사 및 R:R(${pickNumber(hedgehogTool, 'rr_ratio') ?? 2}R) 통과`,
      evidence_refs: [
        `${targetSymbol}: entry $${round2(entryPrice)}, stop $${effectiveStop}`,
        `plan:${planId} (${band.koLabel})`,
      ],
      days_to_earnings: daysToEarnings,
    });
  }

  const rawSummary = Array.isArray(penguinResult.summary_3lines)
    ? penguinResult.summary_3lines.map((line) => String(line).trim()).filter(Boolean)
    : [];
  const summary3Lines =
    rawSummary.length >= 3
      ? rawSummary.slice(0, 3)
      : [
          `오늘 시장 계절은 ${band.emoji} ${band.koLabel}(신뢰도 ${Math.round(conf * 100)}%)이며 목표 비중은 ${targetExposure}%예요.`,
          orders.length > 0
            ? `${targetSymbol} 포함 ${orders.length}건의 주문 계획과 손절선(-8% 이내)을 확정했어요.`
            : `${finalSeason === 'ICE_AGE' ? '빙하기 방어 원칙' : '손익비·이벤트 필터'}에 따라 신규 매수 없이 관찰 목록을 유지해요.`,
          '모든 계획은 24시간 유효하며 로컬 toss-broker R1~R10 헌법 검증을 거칩니다.',
        ];

  const watchlist = candidates
    .map((c) => c.symbol)
    .filter((sym) => sym && sym !== targetSymbol)
    .slice(0, 6);
  if (!watchlist.includes(targetSymbol)) watchlist.unshift(targetSymbol);

  return {
    plan_id: planId,
    market,
    us_date: usDate,
    created_at: now.toISOString(),
    valid_until: validUntil,
    mode,
    market_season: finalSeason,
    season_confidence: conf,
    target_equity_exposure_pct: targetExposure,
    orders,
    holding_stops: holdingStops,
    watchlist: watchlist.slice(0, 6),
    summary_3lines: summary3Lines,
    status: 'PENDING',
    reject_reason: null,
  };
}
