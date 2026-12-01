import type { RelayStepEvent } from '../types.ts';

/** 게이트웨이 릴레이 순서와 동일한 12명의 전문가. */
export interface Specialist {
  order: number;
  id: string;
  species: string;
  /** 무대 역할 이름. 엔진의 ROLE/TO 지시에도 그대로 쓴다. */
  label: string;
  /** 패널에 보여주는 직무 이름. */
  role: string;
  book: string;
  tools: string[];
}

export const KOREAN_ANIMAL: Record<string, string> = {
  rabbit: '토끼',
  dog: '강아지',
  owl: '올빼미',
  raccoon: '너구리',
  cat: '고양이',
  fox: '여우',
  squirrel: '다람쥐',
  koala: '코알라',
  bear: '곰',
  hedgehog: '고슴도치',
  elephant: '코끼리',
  penguin: '펭귄',
};

export const VERDICT_LABEL: Record<string, string> = {
  우호: '우호',
  중립: '중립',
  경계: '경계',
};

export const SPECIALISTS: Specialist[] = [
  { order: 1, id: 'rabbit', species: 'rabbit', label: '토끼', role: '재료 헌터', book: '재료 발굴 노트', tools: ['news-scan', 'disclosure'] },
  { order: 2, id: 'dog', species: 'dog', label: '강아지', role: '수급 추적', book: '수급 관찰 일지', tools: ['flow-check', 'investor'] },
  { order: 3, id: 'owl', species: 'owl', label: '올빼미', role: '차트 해석', book: '차트 해독법', tools: ['candle-read', 'indicator'] },
  { order: 4, id: 'raccoon', species: 'raccoon', label: '너구리', role: '밸류에이션', book: '가치 계산법', tools: ['peer-compare', 'valuation'] },
  { order: 5, id: 'cat', species: 'cat', label: '고양이', role: '리스크 감시', book: '리스크 점검표', tools: ['risk-scan', 'alert'] },
  { order: 6, id: 'fox', species: 'fox', label: '여우', role: '모멘텀', book: '모멘텀 전략', tools: ['momentum', 'volume'] },
  { order: 7, id: 'squirrel', species: 'squirrel', label: '다람쥐', role: '이벤트 캘린더', book: '이벤트 달력', tools: ['event-calendar', 'earnings-date'] },
  { order: 8, id: 'koala', species: 'koala', label: '코알라', role: '펀더멘탈', book: '실적 읽기', tools: ['earnings-read', 'fundamental'] },
  { order: 9, id: 'bear', species: 'bear', label: '곰', role: '거시 환경', book: '거시 나침반', tools: ['macro-rates', 'fx'] },
  { order: 10, id: 'hedgehog', species: 'hedgehog', label: '고슴도치', role: '역발상', book: '역발상 메모', tools: ['sentiment', 'contrarian'] },
  { order: 11, id: 'elephant', species: 'elephant', label: '코끼리', role: '자금 관리', book: '자금 관리 원칙', tools: ['position-size', 'risk'] },
  { order: 12, id: 'penguin', species: 'penguin', label: '펭귄', role: '최종 정리', book: '투자 원칙 12조', tools: ['checklist', 'summary'] },
];

/** 게이트웨이 없이도 무대를 바로 볼 수 있는 샘플 릴레이. */
export const DEMO_STEPS: RelayStepEvent[] = [
  {
    type: 'step', order: 1, animal: '토끼', species: 'rabbit', role: '재료 헌터',
    book: '재료 발굴 노트', tool: 'news-scan', anchor: 'left', addressee: '',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 820,
    line: 'HBM4 양산 소식이 오늘 공시로 확인됐어요. 재료가 신선하고 시장 반응도 빠릅니다.',
    handoffNote: '재료는 확인됐어요. 수급이 받쳐주는지 강아지에게 넘겨볼게요.',
  },
  {
    type: 'step', order: 2, animal: '강아지', species: 'dog', role: '수급 추적',
    book: '수급 관찰 일지', tool: 'flow-check', anchor: 'right', addressee: '토끼',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 1140,
    line: '외국인이 3일 연속 순매수 중이에요. 기관도 오늘 매수 우위로 바통이 이어졌습니다.',
    handoffNote: '수급은 우호적이에요. 차트가 같은 방향인지 올빼미가 확인해 주세요.',
  },
  {
    type: 'step', order: 3, animal: '올빼미', species: 'owl', role: '차트 해석',
    book: '차트 해독법', tool: 'candle-read', anchor: 'front', addressee: '강아지',
    verdict: '중립', model: 'hy4-flash', elapsedMs: 960,
    line: '일봉은 20일선 위지만 거래량이 조금 줄었어요. 추세는 유지, 속도는 한 박자 늦습니다.',
    handoffNote: '추세는 살아 있어요. 밸류 부담이 있는지 너구리에게 물어볼게요.',
  },
  {
    type: 'step', order: 4, animal: '너구리', species: 'raccoon', role: '밸류에이션',
    book: '가치 계산법', tool: 'peer-compare', anchor: 'back', addressee: '올빼미',
    verdict: '우호', model: 'deepseek-v3.2', elapsedMs: 2310,
    line: '동종사 대비 PER이 낮은 편이에요. 실적이 받쳐주면 밸류 부담은 크지 않습니다.',
    handoffNote: '가격 부담은 낮아요. 다만 변동성이 커서 고양이의 점검이 필요해요.',
  },
  {
    type: 'step', order: 5, animal: '고양이', species: 'cat', role: '리스크 감시',
    book: '리스크 점검표', tool: 'risk-scan', anchor: 'left', addressee: '너구리',
    verdict: '경계', model: 'hy4-flash', elapsedMs: 870,
    line: '공시 직후 갭이 벌어질 수 있어요. 진입가는 낮춰 잡고 손절선을 먼저 정해두세요.',
    handoffNote: '리스크는 경계예요. 추격보다 템포 조절이 여우의 몫이에요.',
  },
  {
    type: 'step', order: 6, animal: '여우', species: 'fox', role: '모멘텀',
    book: '모멘텀 전략', tool: 'momentum', anchor: 'right', addressee: '고양이',
    verdict: '중립', model: 'hy4-flash', elapsedMs: 1050,
    line: '모멘텀은 아직 살아있지만 과열권에 가까워요. 추격 매수는 한 템포 쉬는 게 좋아요.',
    handoffNote: '모멘텀은 중립이에요. 다음 이벤트 일정을 다람쥐가 짚어주세요.',
  },
  {
    type: 'step', order: 7, animal: '다람쥐', species: 'squirrel', role: '이벤트 캘린더',
    book: '이벤트 달력', tool: 'event-calendar', anchor: 'spread', addressee: '여우',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 790,
    line: '다음 주 실적 발표와 주요 고객사 행사가 예정돼 있어요. 이벤트 공백이 짧습니다.',
    handoffNote: '이벤트가 촘촘해요. 실적 숫자는 코알라가 뜯어봐 주세요.',
  },
  {
    type: 'step', order: 8, animal: '코알라', species: 'koala', role: '펀더멘탈',
    book: '실적 읽기', tool: 'earnings-read', anchor: 'center', addressee: '다람쥐',
    verdict: '우호', model: 'deepseek-v3.2', elapsedMs: 2480,
    line: '영업이익률이 전분기보다 개선됐어요. 메모리 가격 회복이 실적으로 이어졌습니다.',
    handoffNote: '기본 체력은 좋아요. 큰 흐름은 곰이 확인해 주시면 좋겠어요.',
  },
  {
    type: 'step', order: 9, animal: '곰', species: 'bear', role: '거시 환경',
    book: '거시 나침반', tool: 'macro-rates', anchor: 'back', addressee: '코알라',
    verdict: '중립', model: 'hy4', elapsedMs: 1330,
    line: '금리 기대는 중립이에요. 달러 강세만 심하지 않으면 수출주에 우호적인 환경입니다.',
    handoffNote: '거시 변수는 무난해요. 다만 기대가 앞섰는지 고슴도치가 짚어주세요.',
  },
  {
    type: 'step', order: 10, animal: '고슴도치', species: 'hedgehog', role: '역발상',
    book: '역발상 메모', tool: 'sentiment', anchor: 'front', addressee: '곰',
    verdict: '경계', model: 'hy4-flash', elapsedMs: 910,
    line: '호재가 이미 널리 알려졌어요. 기대가 앞서면 되돌림도 빠를 수 있습니다.',
    handoffNote: '과열 신호를 기억해 주세요. 비중은 코끼리가 정리해 주세요.',
  },
  {
    type: 'step', order: 11, animal: '코끼리', species: 'elephant', role: '자금 관리',
    book: '자금 관리 원칙', tool: 'position-size', anchor: 'gather', addressee: '고슴도치',
    verdict: '중립', model: 'hy4-flash', elapsedMs: 760,
    line: '한 종목 비중은 10% 이내로 잡아요. 손절 기준을 먼저 정해두면 마음이 편합니다.',
    handoffNote: '비중 원칙을 지켰어요. 마지막으로 펭귄이 결론을 묶어주세요.',
  },
  {
    type: 'step', order: 12, animal: '펭귄', species: 'penguin', role: '최종 정리',
    book: '투자 원칙 12조', tool: 'checklist', anchor: 'center', addressee: '코끼리',
    verdict: '우호', model: 'hy4', elapsedMs: 1280,
    line: '재료·수급·차트·원칙이 모두 맞았어요. 관심 후보로 등록하고 내일 시가를 확인해요.',
    handoffNote: '오늘의 결론: 우호적이지만 비중은 낮게, 실적 발표까지 기다려요.',
  },
];
