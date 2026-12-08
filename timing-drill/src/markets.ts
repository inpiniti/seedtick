import type { Market } from "./types";

/** 전 세계 주요 증시. 미국·한국뿐 아니라 아시아·유럽·아메리카·오세아니아를 포함한다. */
export const MARKET_LABELS: Record<Market, string> = {
  US: "미국", KR: "한국", JP: "일본", CN: "중국", HK: "홍콩", TW: "대만",
  IN: "인도", SG: "싱가포르", AU: "호주", DE: "독일", GB: "영국", FR: "프랑스",
  CH: "스위스", NL: "네덜란드", IT: "이탈리아", ES: "스페인", SE: "스웨덴",
  CA: "캐나다", BR: "브라질", MX: "멕시코", ZA: "남아프리카", ID: "인도네시아",
  TR: "튀르키예", NZ: "뉴질랜드",
};

const ASIAN_MARKETS: Market[] = ["JP", "CN", "HK", "TW", "IN", "SG", "ID", "TR"];
const EUROPEAN_MARKETS: Market[] = ["DE", "GB", "FR", "CH", "NL", "IT", "ES", "SE"];
const OCEANIAN_MARKETS: Market[] = ["AU", "NZ"];
const AMERICAS_MARKETS: Market[] = ["CA", "BR", "MX"];

/** 시장 뱃지 색상 클래스. 게임 화면과 리플레이 화면이 같은 토큰을 쓴다. */
export function marketBadgeClass(market: Market | undefined): string {
  if (!market) return "hidden";
  if (market === "KR") return "kr";
  if (market === "US") return "us";
  if (ASIAN_MARKETS.includes(market)) return "asia";
  if (EUROPEAN_MARKETS.includes(market)) return "europe";
  if (OCEANIAN_MARKETS.includes(market)) return "oceania";
  if (AMERICAS_MARKETS.includes(market)) return "americas";
  if (market === "ZA") return "africa";
  return "global";
}
