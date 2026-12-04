import type {
  DeskMeta,
  MarketSeason,
  SeasonMeta,
  SwingCandidateSummary,
  SwingPlan,
  SwingSeasonSummary,
  SwingSpecialistMeta,
  SwingStepEvent,
  Verdict,
} from '../types.ts';

export const SWING_DESKS: DeskMeta[] = [
  { id: 'market', label: 'A. 시장 국면', shortLabel: '시장국면', description: '5개 거시·추세 축으로 오늘의 4계절을 판정해요.' },
  { id: 'discovery', label: 'B. 발굴', shortLabel: '종목발굴', description: '주도 섹터와 트렌드 템플릿 Top K를 추려요.' },
  { id: 'review', label: 'C. 종목 심사', shortLabel: '정밀심사', description: '패턴·이평·타점·수급·실적·이벤트를 검증해요.' },
  { id: 'risk', label: 'D. 리스크·운용', shortLabel: '리스크', description: '손절(-8% 상한), 손익비, 계절 비중을 설계해요.' },
  { id: 'decision', label: 'E. 심의·복기', shortLabel: '심의·복기', description: '레드팀 반대 심문 후 SwingPlan을 확정해요.' },
];

export const SEASON_META: Record<MarketSeason, SeasonMeta> = {
  ICE_AGE: {
    season: 'ICE_AGE',
    koLabel: '빙하기',
    emoji: '❄️',
    exposureMinPct: 0,
    exposureMaxPct: 15,
    maxSingleWeightPct: 10,
    summary: '지수 약세 · 분배일 경계 구간이에요. 현금을 우선 지키고 관찰 목록만 추려요.',
  },
  THAW: {
    season: 'THAW',
    koLabel: '해빙기',
    emoji: '🌱',
    exposureMinPct: 20,
    exposureMaxPct: 50,
    maxSingleWeightPct: 15,
    summary: '팔로스루 초기 탐색 구간이에요. 20~50% 범위에서 선별적으로 진입해요.',
  },
  BOOM: {
    season: 'BOOM',
    koLabel: '호황기',
    emoji: '☀️',
    exposureMinPct: 60,
    exposureMaxPct: 100,
    maxSingleWeightPct: 20,
    summary: '2단계 상승 추세와 건강한 시장폭이 확인된 적극 운용 구간이에요.',
  },
  PULLBACK: {
    season: 'PULLBACK',
    koLabel: '반락기',
    emoji: '🍂',
    exposureMinPct: 30,
    exposureMaxPct: 60,
    maxSingleWeightPct: 15,
    summary: '단기 과열 · 분배일 누적으로 신규 매수를 줄이고 트레일링 스톱을 조여요.',
  },
};

export const SWING_SPECIALISTS: SwingSpecialistMeta[] = [
  { order: 1, id: 'owl', species: 'owl', label: '올빼미', desk: 'market', deskLabel: 'A. 시장 국면', role: '지수 추세·4단계 판정관', book: '미너비니 · 정경재 · 리버모어', tools: ['get_index_stage'] },
  { order: 2, id: 'polar-bear', species: 'polar-bear', label: '북극곰', desk: 'market', deskLabel: 'A. 시장 국면', role: '분배일·FTD 감시관', book: '윌리엄 오닐 (시장 방향 M)', tools: ['get_distribution_and_ftd'] },
  { order: 3, id: 'deer', species: 'deer', label: '사슴', desk: 'market', deskLabel: 'A. 시장 국면', role: '시장폭·다이버전스 탐지관', book: '미너비니 · laya market_breadth', tools: ['get_market_breadth'] },
  { order: 4, id: 'panda', species: 'panda', label: '판다', desk: 'market', deskLabel: 'A. 시장 국면', role: '거시·금리·환율·이벤트 분석관', book: '캐시 리엔 (글로벌 매크로)', tools: ['get_macro_regime', 'get_macro_calendar'] },
  { order: 5, id: 'frog', species: 'frog', label: '개구리', desk: 'market', deskLabel: 'A. 시장 국면', role: '시장 심리·변동성 균형 감시관', book: '김진수 · 마크 더글라스', tools: ['get_sentiment_volatility'] },
  { order: 6, id: 'rabbit', species: 'rabbit', label: '토끼', desk: 'discovery', deskLabel: 'B. 발굴', role: '주도 섹터·테마 순환 헌터', book: '유목민 · 홍인기 · 오닐', tools: ['get_sector_rotation'] },
  { order: 7, id: 'dog', species: 'dog', label: '강아지', desk: 'discovery', deskLabel: 'B. 발굴', role: '트렌드 템플릿·RS 스캐너', book: '미너비니 · 태쏘 · systrader79', tools: ['scan_swing_candidates'] },
  { order: 8, id: 'cat', species: 'cat', label: '고양이', desk: 'review', deskLabel: 'C. 종목 심사', role: '베이스·차트 패턴 분석관', book: '미너비니(VCP) · 오닐 · 벨레즈', tools: ['get_chart_patterns'] },
  { order: 9, id: 'raccoon', species: 'raccoon', label: '너구리', desk: 'review', deskLabel: 'C. 종목 심사', role: '이평 배열·캔들 맥점 분석관', book: '강창권 · 정경재 · 민경인 · 니슨', tools: ['get_ma_and_candles'] },
  { order: 10, id: 'squirrel', species: 'squirrel', label: '다람쥐', desk: 'review', deskLabel: 'C. 종목 심사', role: '박스권·눌림목·돌파 타점 설계사', book: '태쏘 · 랜드리 · 래리 윌리엄스', tools: ['get_swing_levels'] },
  { order: 11, id: 'fox', species: 'fox', label: '여우', desk: 'review', deskLabel: 'C. 종목 심사', role: '거래량·포켓 피봇·수급 탐정', book: '모랄레스 · 박병창 · 김진수', tools: ['get_volume_supply'] },
  { order: 12, id: 'bear', species: 'bear', label: '곰', desk: 'review', deskLabel: 'C. 종목 심사', role: '실적 성장·재무·13거장 검증관', book: 'CAN SLIM · SEPA · 13거장 리포트', tools: ['get_fundamental_growth', 'get_guru_consensus'] },
  { order: 13, id: 'koala', species: 'koala', label: '코알라', desk: 'review', deskLabel: 'C. 종목 심사', role: '뉴스·어닝·공시 지뢰 탐지기', book: '강창권 · 이벤트 리스크 차단', tools: ['get_event_catalysts'] },
  { order: 14, id: 'hedgehog', species: 'hedgehog', label: '고슴도치', desk: 'risk', deskLabel: 'D. 리스크·운용', role: '손절가·손익비(R:R) 설계사', book: '오닐 · 미너비니(8% 룰) · 팔리', tools: ['calc_trade_risk_reward'] },
  { order: 15, id: 'turtle', species: 'turtle', label: '거북이', desk: 'risk', deskLabel: 'D. 리스크·운용', role: '계절 비중·포지션 사이징·피라미딩', book: '미너비니 · 리버모어 · 윌리엄스', tools: ['calc_position_sizing'] },
  { order: 16, id: 'elephant', species: 'elephant', label: '코끼리', desk: 'risk', deskLabel: 'D. 리스크·운용', role: '보유 종목·트레일링 스톱 관리자', book: '모랄레스(50일선) · 박병창', tools: ['get_holding_health'] },
  { order: 17, id: 'eagle', species: 'eagle', label: '독수리', desk: 'decision', deskLabel: 'E. 심의·복기', role: '레드팀 반대 심문·심리 감시관', book: '마크 더글라스 · 올리버 벨레즈', tools: ['get_recent_decisions', 'get_performance_metrics'] },
  { order: 18, id: 'penguin', species: 'penguin', label: '펭귄', desk: 'decision', deskLabel: 'E. 심의·복기', role: '위원장 · 최종 SwingPlan 확정관', book: '리버모어 · 마크 더글라스', tools: ['synthesis'] },
  { order: 19, id: 'beaver', species: 'beaver', label: '비버', desk: 'decision', deskLabel: 'E. 심의·복기', role: '매매 일지·주간 오답노트 복기관', book: '올리버 벨레즈 · 미너비니 사후 복기', tools: ['get_trade_journal', 'get_agent_accuracy_report'] },
];

export const SWING_KOREAN_ANIMAL: Record<string, string> = Object.fromEntries(
  SWING_SPECIALISTS.map((item) => [item.species, item.label])
);

export const VERDICT_LABEL: Record<Verdict, string> = {
  우호: '우호',
  중립: '중립',
  경계: '경계',
};

export function createDemoSeason(): SwingSeasonSummary {
  return {
    market_season: 'THAW',
    ko_label: '해빙기',
    emoji: '🌱',
    confidence: 0.74,
    exposure_min_pct: 20,
    exposure_max_pct: 50,
    distribution_days_25d: 2,
    breadth_above_ma50_pct: 54.2,
    vix: 17.8,
    spy_stage: 2,
    reasons: ['SPY 2단계 상승 복귀', '25일 분배일 2회', '50일선 상회 종목 54.2%', 'VIX 17.8 안정권'],
  };
}

export function createDemoCandidates(): SwingCandidateSummary[] {
  return [
    { symbol: 'NVDA', name: 'NVIDIA', sector: 'Technology', close: 142.5, rs_rank_120d: 94, trend_template_score: 8, dist_52w_high_pct: -2.4, setup_hint: 'VCP 피벗 인접', selected: true },
    { symbol: 'AVGO', name: 'Broadcom', sector: 'Technology', close: 218.2, rs_rank_120d: 91, trend_template_score: 7, dist_52w_high_pct: -3.1, setup_hint: '플랫 베이스' },
    { symbol: 'JPM', name: 'JPMorgan', sector: 'Financials', close: 244.0, rs_rank_120d: 86, trend_template_score: 7, dist_52w_high_pct: -1.9, setup_hint: '박스 상단' },
  ];
}

export function createDemoPlan(): SwingPlan {
  const now = new Date();
  const validUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  return {
    plan_id: 'demo-thaw-nvda',
    market: 'US',
    us_date: now.toISOString().slice(0, 10),
    created_at: now.toISOString(),
    valid_until: validUntil,
    mode: 'SHADOW',
    market_season: 'THAW',
    season_confidence: 0.74,
    target_equity_exposure_pct: 35,
    orders: [
      {
        action: 'NEW_BUY',
        symbol: 'NVDA',
        sector: 'Technology',
        target_weight_pct: 12,
        entry_trigger_price: 142.5,
        chase_limit_price: 149.63,
        stop_loss_price: 134.5,
        target_price_1: 162.0,
        reason: '해빙기 선도 반도체 섹터 VCP 피벗 돌파 (2.4R)',
        evidence_refs: ['NVDA: VCP 3차 수축', '손절 -$134.5 (-5.6%)'],
        days_to_earnings: 28,
      },
    ],
    holding_stops: {},
    watchlist: ['NVDA', 'AVGO', 'JPM'],
    summary_3lines: [
      '오늘은 🌱 해빙기(신뢰도 74%)로 목표 주식 비중을 35%로 제한해요.',
      '주도 섹터 XLK 내 NVDA가 VCP 피벗·포켓 피봇과 손익비 2.4R 기준을 통과했어요.',
      '손절 -5.6%($134.50)와 추격 금지선($149.63)을 넘기면 즉시 주문 보류 원칙을 지켜요.',
    ],
    status: 'PENDING',
  };
}

export function createDemoSwingSteps(): SwingStepEvent[] {
  const sampleLines: Record<string, { line: string; handoff: string; verdict: Verdict; evidence: string[] }> = {
    owl: { line: 'SPY가 2단계 정배열을 회복하고 200일선 기울기도 우상향이에요. 해빙기 전환에 힘을 실어볼게요.', handoff: 'SPY Stage 2 · 정배열', verdict: '우호', evidence: ['SPY Stage 2', 'SMA200 기울기 +0.4%'] },
    'polar-bear': { line: '최근 25거래일 분배일이 2회뿐이고 팔로스루 데이(FTD)도 유효해요.', handoff: '분배일 2회 · FTD 확인', verdict: '우호', evidence: ['25일 분배일 2회', 'FTD 유효'] },
    deer: { line: '50일선 상회 종목 비율이 54.2%까지 회복해 내부 체력이 뒷받침되고 있어요.', handoff: '50일선 상회 54.2%', verdict: '중립', evidence: ['50일선 상회 54.2%', '다이버전스 없음'] },
    panda: { line: '미 국채 10년물은 4.18%로 안정권이고 3거래일 내 FOMC/CPI 일정도 비어 있어요.', handoff: '거시 이벤트 D-3 공백', verdict: '우호', evidence: ['US10Y 4.18%', 'D-3 고위험 일정 없음'] },
    frog: { line: 'VIX 17.8로 변동성 공포가 진정됐고 과열 영역도 아직 아니에요.', handoff: 'VIX 17.8 안정권', verdict: '우호', evidence: ['VIX 17.8', '심리 중립'] },
    rabbit: { line: '최근 1개월 SPY 대비 상대강도는 XLK(기술), XLF(금융), XLI(산업) 순으로 강해요.', handoff: '주도 섹터 XLK·XLF·XLI', verdict: '우호', evidence: ['XLK 1M RS +3.2%', 'XLF +1.1%'] },
    dog: { line: '트렌드 템플릿 통과 후보 중 상대강도 94인 NVDA를 1순위 정밀 심사 종목으로 올립니다.', handoff: 'NVDA 본선 상정', verdict: '우호', evidence: ['NVDA RS 94', '52주 고점 대비 -2.4%'] },
    cat: { line: 'NVDA 주봉·일봉에서 3단계 변동성 수축(VCP)이 완성되며 피벗 $143 부근에 다가섰어요.', handoff: 'VCP A등급 · 피벗 $143', verdict: '우호', evidence: ['VCP 3차 수축', '피벗 $143'] },
    raccoon: { line: '일봉·주봉 정배열이 일치하고 20일선 이격도 과열 없이 매끈한 수렴 상태예요.', handoff: 'MTF 일치 · 과이격 아님', verdict: '우호', evidence: ['주봉·일봉 정배열', '과이격 없음'] },
    squirrel: { line: '진입 트리거는 $142.50, 추격 금지 상한(+5%)은 $149.63으로 설정할게요.', handoff: '트리거 $142.5 · 추격상한 $149.63', verdict: '우호', evidence: ['기준 종가 $142.50', '지지선 $135.00'] },
    fox: { line: '최근 5일 내 포켓 피봇이 잡혔고 상승일 거래량이 하락일 대비 1.45배 우위예요.', handoff: '포켓피봇 포착 · 매집 우위', verdict: '우호', evidence: ['포켓 피봇 발생', 'U/D 비율 1.45'] },
    bear: { line: '분기 EPS 가속이 이어지고 Seedtick 13거장 리포트에서도 매수 8표로 우호적이에요.', handoff: 'EPS 가속 · 거장 8표 BUY', verdict: '우호', evidence: ['EPS 가속 확인', '13거장 BUY 8표'] },
    koala: { line: '실적 발표까지 28일 남아 어닝 블랙아웃(D-3)과 공시 지뢰가 전혀 없어요.', handoff: '실적 D-28 · 블랙아웃 통과', verdict: '우호', evidence: ['실적 D-28', '공시 지뢰 0건'] },
    hedgehog: { line: '유효 손절가 $134.50(-5.6%)과 1차 목표가 $162.00 기준으로 손익비 2.44R이 나와요.', handoff: '손절 -5.6% · 2.44R 통과', verdict: '우호', evidence: ['손절 -5.6% (8% 한도 이내)', '손익비 2.44R'] },
    turtle: { line: '해빙기 한도(20~50%)와 1R 리스크(0.75%)에 맞춰 NVDA 목표 비중 12%만 태울게요.', handoff: '해빙기 비중 35% (NVDA 12%)', verdict: '우호', evidence: ['해빙기 노출 35%', 'NVDA 배분 12%'] },
    elephant: { line: '기존 보유 물량 손절선과 충돌이 없어 신규 12% 진입 시 계좌 리스크가 깔끔해요.', handoff: '계좌 리스크 이상 없음', verdict: '우호', evidence: ['보유 0종목 · 현금 100%', 'R4 집중도 통과'] },
    eagle: { line: '레드팀 점검 결과 추격 매수만 피하면 해빙기 첫 탐색 포지션으로 근거가 탄탄해요.', handoff: '레드팀 조건부 승인', verdict: '중립', evidence: ['계절 번복 0회', '추격 제한 준수 필수'] },
    penguin: { line: '최종 판정: 오늘은 🌱 해빙기입니다! 총 비중 35% 내 NVDA 12% 진입안을 확정합니다.', handoff: '해빙기 확정 · SwingPlan 발급', verdict: '우호', evidence: ['SEASON: THAW (35%)', 'NVDA $142.50 진입 / $134.50 손절'] },
  };

  return SWING_SPECIALISTS.slice(0, 18).map((spec) => {
    const sample = sampleLines[spec.id]!;
    return {
      type: 'step',
      order: spec.order,
      desk: spec.desk,
      deskLabel: spec.deskLabel,
      animal: spec.label,
      species: spec.species,
      role: spec.role,
      book: spec.book,
      tool: spec.tools.join(', '),
      targetSymbol: spec.order >= 7 && spec.order <= 18 ? 'NVDA' : undefined,
      line: sample.line,
      anchor: sample.verdict === '우호' ? 'left' : sample.verdict === '경계' ? 'right' : 'center',
      addressee: spec.order === 18 ? '집행 엔진' : SWING_SPECIALISTS[spec.order]?.label ?? '펭귄',
      handoffNote: sample.handoff,
      verdict: sample.verdict,
      confidence: 0.78,
      evidence: sample.evidence,
      result: {},
      model: 'demo-preview',
      elapsedMs: 120,
    };
  });
}
