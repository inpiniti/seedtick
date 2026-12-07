import { SHARE_SITE_URL } from "./shareCard";

/** 처분 효과 분석 결과인 성향 태그별로 미리 만들어 둔 공유 페이지. */
export interface Archetype {
  slug: string;
  tag: string;
  title: string;
  headline: string;
  description: string;
  traits: readonly string[];
  color: string;
}

export const ARCHETYPES: readonly Archetype[] = [
  {
    slug: "watcher",
    tag: "#신중한_관망가",
    title: "신중한 관망가",
    headline: "매수보다 패스가 익숙한 사람",
    description:
      "차트를 오래 지켜보다가 확신이 생길 때 한 번에 베팅하는 스타일이에요. 기다릴 줄 아는 인내심이 가장 큰 무기입니다.",
    traits: ["관망형", "저빈도 매매", "인내심"],
    color: "#3182f6",
  },
  {
    slug: "holder",
    tag: "#버티기_수행자",
    title: "버티기 수행자",
    headline: "손실 앞에서도 쉽게 손을 놓지 않아요",
    description:
      "익절한 거래는 없어도 끝까지 버텼어요. 회복을 기다리는 힘이 강하지만, 미리 손절 기준을 정해두면 더 오래 갈 수 있어요.",
    traits: ["장기 보유", "회복 기대", "손절 기준 필요"],
    color: "#f59e0b",
  },
  {
    slug: "sniper",
    tag: "#무패_스나이퍼",
    title: "무패 스나이퍼",
    headline: "한 번도 손절한 적 없는 저격수",
    description:
      "모든 거래를 수익으로 마쳤어요. 적은 횟수로 정확도를 증명하는 스타일입니다.",
    traits: ["고정확도", "선별 매매", "저빈도"],
    color: "#03b26c",
  },
  {
    slug: "hold-on",
    tag: "#손실_존버주의",
    title: "손실 존버주의",
    headline: "익절은 빠르게, 손실은 길게",
    description:
      "수익은 빨리 챙기지만 손실은 오래 끌고 가요. 손실 평균 보유일이 익절보다 1.5배 이상 길었다는 신호입니다.",
    traits: ["처분 효과", "손실 회피", "익절 선호"],
    color: "#f04452",
  },
  {
    slug: "cutter",
    tag: "#칼손절_추세추종",
    title: "칼손절 추세추종",
    headline: "손실은 짧게, 수익은 길게",
    description:
      "손실은 금방 끊고 수익은 끝까지 가져가는 전형적인 추세추종 스타일이에요. 규칙을 잘 지키고 있습니다.",
    traits: ["추세추종", "손절 규칙", "기대값 플러스"],
    color: "#0d9488",
  },
  {
    slug: "balance",
    tag: "#밸런스_트레이더",
    title: "밸런스 트레이더",
    headline: "익절과 손절의 호흡이 균형 잡혔어요",
    description:
      "수익과 손실 모두 비슷한 보유 기간으로 대응했어요. 흔들리지 않는 일관성이 가장 큰 강점입니다.",
    traits: ["균형형", "일관성", "규칙 기반"],
    color: "#3366cc",
  },
];

const BY_TAG = new Map(ARCHETYPES.map((item) => [item.tag, item]));

export function archetypeOf(tag: string): Archetype | null {
  return BY_TAG.get(tag.startsWith("#") ? tag : `#${tag}`) ?? null;
}

/** 성향 태그에 해당하는 고정 공유 페이지 URL. 매칭이 안 되면 기본 페이지를 쓴다. */
export function archetypePageUrl(tag: string): string {
  const slug = archetypeOf(tag)?.slug ?? "balance";
  return `${SHARE_SITE_URL}/archetypes/${slug}/`;
}
