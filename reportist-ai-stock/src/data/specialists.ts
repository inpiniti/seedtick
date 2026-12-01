import type { RelayStepEvent } from '../types.ts';

/** 게이트웨이 릴레이 순서와 동일한 12명의 전문가. */
export interface Specialist {
  order: number;
  id: string;
  species: string;
  /** 무대 역할 이름. 엔진의 ROLE/TO 지시에도 그대로 쓴다. */
  label: string;
  /** 패널에 보여주는 직무 이름. 게이트웨이의 role과 1:1. */
  role: string;
  /** 근거로 삼는 저자/서적. 게이트웨이의 book과 1:1. */
  book: string;
  /** 사용하는 Analyzer 도구. 게이트웨이의 tools와 1:1. */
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

/** reportist-ai-gateway/src/domain/stock-stage/specialists.ts 와 같은 순서·내용. */
export const SPECIALISTS: Specialist[] = [
  { order: 1, id: 'rabbit', species: 'rabbit', label: '토끼', role: '재료·뉴스·테마 헌터', book: '강창권·홍인기', tools: ['resolve_symbol', 'get_catalysts'] },
  { order: 2, id: 'dog', species: 'dog', label: '강아지', role: '거래대금·주도주 스캐너', book: '홍인기', tools: ['get_intraday_flow'] },
  { order: 3, id: 'owl', species: 'owl', label: '올빼미', role: '시황·섹터 풍향계', book: '원정연', tools: ['get_market_regime'] },
  { order: 4, id: 'raccoon', species: 'raccoon', label: '너구리', role: '장 초반 골든타임 특공대', book: '윤영준', tools: ['get_intraday_flow'] },
  { order: 5, id: 'cat', species: 'cat', label: '고양이', role: '캔들·차트 공식 분석관', book: '이창원', tools: ['get_technical_levels'] },
  { order: 6, id: 'fox', species: 'fox', label: '여우', role: '수급·위꼬리 함정 탐정', book: '홍인기·이창원', tools: ['get_intraday_flow'] },
  { order: 7, id: 'squirrel', species: 'squirrel', label: '다람쥐', role: '눌림목·지지/저항 설계사', book: '이창원·강창권', tools: ['get_technical_levels'] },
  { order: 8, id: 'koala', species: 'koala', label: '코알라', role: '타임프레임 분류관', book: '강창권', tools: ['get_technical_levels', 'get_catalysts'] },
  { order: 9, id: 'bear', species: 'bear', label: '곰', role: '재무·공시 지뢰 탐지기', book: '앤드루 아지즈', tools: ['get_fundamental_risks'] },
  { order: 10, id: 'hedgehog', species: 'hedgehog', label: '고슴도치', role: '손익비·자금관리 매니저', book: '앤드루 아지즈', tools: ['get_technical_levels'] },
  { order: 11, id: 'elephant', species: 'elephant', label: '코끼리', role: '멘탈·뇌동매매 브레이크', book: '제러드 텐틀러', tools: ['get_intraday_flow'] },
  { order: 12, id: 'penguin', species: 'penguin', label: '펭귄', role: '원칙 총괄 심판', book: '조훈현·원정연', tools: [] },
];

/** 게이트웨이 없이도 무대를 바로 볼 수 있는 샘플 릴레이. 분석·학습용 대사만 쓴다. */
export const DEMO_STEPS: RelayStepEvent[] = [
  {
    type: 'step', order: 1, animal: '토끼', species: 'rabbit', role: '재료·뉴스·테마 헌터',
    book: '강창권·홍인기', tool: 'resolve_symbol,get_catalysts', anchor: 'left', addressee: '',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 820,
    line: '하이닉스(000660.KS) 재료와 테마를 먼저 확인했어요. 오늘 공시가 신선한지 가려봤습니다.',
    handoffNote: '재료는 확인됐어요. 거래대금이 받쳐주는지 강아지가 이어서 볼게요.',
  },
  {
    type: 'step', order: 2, animal: '강아지', species: 'dog', role: '거래대금·주도주 스캐너',
    book: '홍인기', tool: 'get_intraday_flow', anchor: 'right', addressee: '토끼',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 1140,
    line: '거래대금이 상위권이에요. 회전율과 자금 흐름을 보면 관심이 집중된 종목입니다.',
    handoffNote: '자금 흐름은 우호적이에요. 시장 톤은 올빼미가 확인해 주세요.',
  },
  {
    type: 'step', order: 3, animal: '올빼미', species: 'owl', role: '시황·섹터 풍향계',
    book: '원정연', tool: 'get_market_regime', anchor: 'front', addressee: '강아지',
    verdict: '중립', model: 'hy4-flash', elapsedMs: 960,
    line: '지수는 보합권이고 섹터 온도는 조금 높아요. 개별 종목보다 흐름을 먼저 보게 됩니다.',
    handoffNote: '시황은 중립이에요. 장 초반 갭은 너구리가 짚어주세요.',
  },
  {
    type: 'step', order: 4, animal: '너구리', species: 'raccoon', role: '장 초반 골든타임 특공대',
    book: '윤영준', tool: 'get_intraday_flow', anchor: 'back', addressee: '올빼미',
    verdict: '우호', model: 'deepseek-v3.2', elapsedMs: 2310,
    line: '갭 상승 뒤 30분 고가를 지키고 있어요. 초반 골든타임 흐름을 관찰 중입니다.',
    handoffNote: '초반 흐름은 우호적이에요. 캔들 위치는 고양이가 해석해 주세요.',
  },
  {
    type: 'step', order: 5, animal: '고양이', species: 'cat', role: '캔들·차트 공식 분석관',
    book: '이창원', tool: 'get_technical_levels', anchor: 'left', addressee: '너구리',
    verdict: '중립', model: 'hy4-flash', elapsedMs: 870,
    line: '이평 정렬은 우호적이지만 VWAP 아래에서 등락을 반복해요. 위치를 차분히 읽습니다.',
    handoffNote: '차트는 중립이에요. 위꼬리 함정은 여우가 살펴봐 주세요.',
  },
  {
    type: 'step', order: 6, animal: '여우', species: 'fox', role: '수급·위꼬리 함정 탐정',
    book: '홍인기·이창원', tool: 'get_intraday_flow', anchor: 'right', addressee: '고양이',
    verdict: '경계', model: 'hy4-flash', elapsedMs: 1050,
    line: '상승 후 긴 위꼬리가 보여요. 거래대금과 괴리가 있는지 경계하며 확인합니다.',
    handoffNote: '함정 신호를 기억해 주세요. 눌림목은 다람쥐가 설계해 주세요.',
  },
  {
    type: 'step', order: 7, animal: '다람쥐', species: 'squirrel', role: '눌림목·지지/저항 설계사',
    book: '이창원·강창권', tool: 'get_technical_levels', anchor: 'spread', addressee: '여우',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 790,
    line: '첫 지지 구간에서 되돌림이 멈췄어요. 위험 대비 보상 비율도 함께 점검합니다.',
    handoffNote: '지지 반응은 확인됐어요. 타임프레임은 코알라가 나눠주세요.',
  },
  {
    type: 'step', order: 8, animal: '코알라', species: 'koala', role: '타임프레임 분류관',
    book: '강창권', tool: 'get_technical_levels,get_catalysts', anchor: 'center', addressee: '다람쥐',
    verdict: '중립', model: 'deepseek-v3.2', elapsedMs: 2480,
    line: '일봉 재료이고 분봉 흐름은 짧아요. 어느 타임프레임 관점인지 먼저 구분합니다.',
    handoffNote: '관점은 분리됐어요. 재무 지뢰는 곰이 확인해 주세요.',
  },
  {
    type: 'step', order: 9, animal: '곰', species: 'bear', role: '재무·공시 지뢰 탐지기',
    book: '앤드루 아지즈', tool: 'get_fundamental_risks', anchor: 'back', addressee: '코알라',
    verdict: '중립', model: 'hy4', elapsedMs: 1330,
    line: '부채와 현금 흐름은 무난해요. 다음 실적 발표일까지 공시를 살펴봤습니다.',
    handoffNote: '재무는 중립이에요. 손익비는 고슴도치가 계산해 주세요.',
  },
  {
    type: 'step', order: 10, animal: '고슴도치', species: 'hedgehog', role: '손익비·자금관리 매니저',
    book: '앤드루 아지즈', tool: 'get_technical_levels', anchor: 'front', addressee: '곰',
    verdict: '우호', model: 'hy4-flash', elapsedMs: 910,
    line: '위험 대비 보상 비율은 2대1에 가까워요. 규칙을 먼저 정하는 게 중요합니다.',
    handoffNote: '비율은 우호적이에요. 멘탈은 코끼리가 지켜주세요.',
  },
  {
    type: 'step', order: 11, animal: '코끼리', species: 'elephant', role: '멘탈·뇌동매매 브레이크',
    book: '제러드 텐틀러', tool: 'get_intraday_flow', anchor: 'gather', addressee: '고슴도치',
    verdict: '중립', model: 'hy4-flash', elapsedMs: 760,
    line: '조급한 추격보다 정해둔 규칙을 지키는 게 좋아요. 감정 판단을 잠시 멈춥니다.',
    handoffNote: '마음은 차분해요. 마지막 원칙은 펭귄이 묶어주세요.',
  },
  {
    type: 'step', order: 12, animal: '펭귄', species: 'penguin', role: '원칙 총괄 심판',
    book: '조훈현·원정연', tool: '', anchor: 'center', addressee: '코끼리',
    verdict: '중립', model: 'hy4', elapsedMs: 1280,
    line: '지금은 관찰 구간이에요. 재료·수급·차트를 함께 보고 원칙 3줄로 정리합니다.',
    handoffNote: '오늘 결론: 우호적이지만 비중은 낮게, 실적 발표까지 기다려요.',
  },
];

/** 데모 대사의 종목 이름을 요청한 종목/티커로 바꿔 새 객체를 돌려준다. */
export function createDemoSteps(query: string, symbol: string): RelayStepEvent[] {
  const replace = (text: string): string =>
    text
      .replaceAll('하이닉스', query || '하이닉스')
      .replaceAll('000660.KS', symbol || '000660.KS');

  return DEMO_STEPS.map((step) => ({
    ...step,
    line: replace(step.line),
    handoffNote: replace(step.handoffNote),
  }));
}
