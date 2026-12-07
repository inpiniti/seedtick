"""성향별 고정 공유 페이지와 카카오톡 미리보기용 OG 이미지를 생성한다.

실행: python timing-drill/scripts/generate_archetype_pages.py
필요: Pillow (이미지 생성 시에만). 생성된 파일은 public/archetypes/ 에 커밋한다.
"""

from __future__ import annotations

import html
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SITE_URL = "https://timing-drill.vercel.app"
OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "archetypes"
FONT_DIR = Path("C:/Windows/Fonts")
REGULAR_FONT = FONT_DIR / "malgun.ttf"
BOLD_FONT = FONT_DIR / "malgunbd.ttf"

ARCHETYPES = [
    {
        "slug": "watcher",
        "tag": "#신중한_관망가",
        "title": "신중한 관망가",
        "headline": "매수보다 패스가 익숙한 사람",
        "description": "차트를 오래 지켜보다가 확신이 생길 때 한 번에 베팅하는 스타일이에요. 기다릴 줄 아는 인내심이 가장 큰 무기입니다.",
        "traits": ["관망형", "저빈도 매매", "인내심"],
        "color": "#3182f6",
    },
    {
        "slug": "holder",
        "tag": "#버티기_수행자",
        "title": "버티기 수행자",
        "headline": "손실 앞에서도 쉽게 손을 놓지 않아요",
        "description": "익절한 거래는 없어도 끝까지 버텼어요. 회복을 기다리는 힘이 강하지만, 미리 손절 기준을 정해두면 더 오래 갈 수 있어요.",
        "traits": ["장기 보유", "회복 기대", "손절 기준 필요"],
        "color": "#f59e0b",
    },
    {
        "slug": "sniper",
        "tag": "#무패_스나이퍼",
        "title": "무패 스나이퍼",
        "headline": "한 번도 손절한 적 없는 저격수",
        "description": "모든 거래를 수익으로 마쳤어요. 적은 횟수로 정확도를 증명하는 스타일입니다.",
        "traits": ["고정확도", "선별 매매", "저빈도"],
        "color": "#03b26c",
    },
    {
        "slug": "hold-on",
        "tag": "#손실_존버주의",
        "title": "손실 존버주의",
        "headline": "익절은 빠르게, 손실은 길게",
        "description": "수익은 빨리 챙기지만 손실은 오래 끌고 가요. 손실 평균 보유일이 익절보다 1.5배 이상 길었다는 신호입니다.",
        "traits": ["처분 효과", "손실 회피", "익절 선호"],
        "color": "#f04452",
    },
    {
        "slug": "cutter",
        "tag": "#칼손절_추세추종",
        "title": "칼손절 추세추종",
        "headline": "손실은 짧게, 수익은 길게",
        "description": "손실은 금방 끊고 수익은 끝까지 가져가는 전형적인 추세추종 스타일이에요. 규칙을 잘 지키고 있습니다.",
        "traits": ["추세추종", "손절 규칙", "기대값 플러스"],
        "color": "#0d9488",
    },
    {
        "slug": "balance",
        "tag": "#밸런스_트레이더",
        "title": "밸런스 트레이더",
        "headline": "익절과 손절의 호흡이 균형 잡혔어요",
        "description": "수익과 손실 모두 비슷한 보유 기간으로 대응했어요. 흔들리지 않는 일관성이 가장 큰 강점입니다.",
        "traits": ["균형형", "일관성", "규칙 기반"],
        "color": "#3366cc",
    },
]

PAGE_TEMPLATE = """<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#070c16" />
    <title>{title} — 타이밍 드릴 매매 성향</title>
    <meta name="description" content="{description}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="타이밍 드릴" />
    <meta property="og:title" content="{title} — 타이밍 드릴 매매 성향" />
    <meta property="og:description" content="{headline}" />
    <meta property="og:url" content="{url}" />
    <meta property="og:image" content="{image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="{title} — 타이밍 드릴 매매 성향" />
    <meta name="twitter:description" content="{headline}" />
    <meta name="twitter:image" content="{image}" />
    <link rel="stylesheet" as="style" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
    <style>
      :root {{
        --primary: {color};
        --toss-blue: #4d8dff;
        --up: #ff5468;
        --down: #00d28a;
        --text: #e8eef8;
        --sub: #9aa9c0;
        --muted: #6c7a92;
        --bg: #070c16;
        --surface: #0e1728;
        --surface-soft: #131f33;
        --line: #1e2c44;
      }}
      * {{ box-sizing: border-box; }}
      body {{
        margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
        padding: 20px 14px; background: var(--bg); color: var(--text);
        font-family: Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
      }}
      [hidden] {{ display: none !important; }}
      .card {{
        width: 100%; max-width: 480px; overflow: hidden; background: var(--surface);
        border: 1px solid var(--line); border-radius: 16px;
        box-shadow: 0 10px 34px rgba(0, 0, 0, 0.36);
      }}
      .top {{ height: 6px; background: var(--primary); }}
      .body {{ padding: 24px 22px 22px; }}
      .brand {{ color: var(--muted); font-size: 12px; font-weight: 700; }}

      /* 공유된 플레이 결과 블록 */
      .play-result {{ margin-top: 16px; }}
      .play-head {{
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        flex-wrap: wrap;
      }}
      .play-player {{ color: var(--sub); font-size: 13px; font-weight: 600; }}
      .play-player strong {{ color: var(--text); font-weight: 800; }}
      .tier-pill {{
        display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px;
        font-size: 12px; font-weight: 800; background: rgba(77, 141, 255, 0.16); color: #7aa8ff;
      }}
      .tier-0 {{ color: #ffcf6b; background: rgba(255, 181, 71, 0.16); }}
      .tier-1 {{ color: #a8b6ff; background: rgba(120, 140, 255, 0.16); }}
      .tier-2 {{ color: #6fd8ef; background: rgba(0, 190, 220, 0.16); }}
      .tier-3 {{ color: #b6c3d6; background: rgba(140, 160, 190, 0.16); }}
      .tier-4 {{ color: #ffd98a; background: rgba(245, 158, 11, 0.16); }}
      .tier-5 {{ color: #a9b6c8; background: rgba(130, 150, 175, 0.16); }}
      .tier-6 {{ color: #ffb48f; background: rgba(220, 120, 80, 0.16); }}

      .play-hero {{
        display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap;
        margin-top: 12px;
      }}
      .play-verdict {{ font-size: 24px; font-weight: 800; letter-spacing: -0.02em; }}
      .play-return {{
        font-size: 32px; font-weight: 800; letter-spacing: -0.03em;
        font-variant-numeric: tabular-nums;
      }}
      .up {{ color: var(--up); }}
      .down {{ color: var(--down); }}
      .play-compare {{ margin: 6px 0 0; color: var(--sub); font-size: 13px; line-height: 1.5; }}
      .play-compare strong {{ color: var(--text); font-weight: 700; }}
      .play-sub {{
        margin: 4px 0 0; color: var(--muted); font-size: 12px; line-height: 1.5;
        font-variant-numeric: tabular-nums;
      }}

      .chart-box {{
        margin-top: 14px; padding: 12px 12px 10px; border-radius: 14px;
        background: var(--surface-soft);
      }}
      .chart-box-head {{
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-bottom: 6px; font-size: 11px; font-weight: 700; color: var(--muted);
      }}
      .chart-box-head strong {{
        color: var(--toss-blue); font-size: 12px; font-variant-numeric: tabular-nums;
      }}
      .chart-svg {{ display: block; width: 100%; height: auto; overflow: visible; }}

      .stats-grid {{
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
        margin-top: 10px;
      }}
      .stat-cell {{
        display: flex; flex-direction: column; gap: 3px; padding: 10px 8px;
        border-radius: 12px; background: var(--surface-soft); text-align: center;
      }}
      .stat-cell span {{ color: var(--muted); font-size: 11px; font-weight: 600; }}
      .stat-cell strong {{
        color: var(--text); font-size: 13px; font-weight: 800;
        font-variant-numeric: tabular-nums;
      }}

      .divider {{
        border: 0; height: 1px; margin: 20px 0; background: var(--line);
      }}

      /* 매매 성향 섹션 */
      .tag {{
        display: inline-block; margin-top: 16px; padding: 6px 12px; border-radius: 999px;
        background: rgba(77, 141, 255, 0.14); color: var(--primary); font-size: 13px; font-weight: 800;
      }}
      .play-result:not([hidden]) ~ .archetype-section .tag {{ margin-top: 0; }}
      h1 {{ margin: 12px 0 6px; font-size: 28px; line-height: 1.25; letter-spacing: -0.03em; }}
      .headline {{ margin: 0; color: var(--primary); font-size: 15px; font-weight: 700; }}
      .desc {{ margin: 14px 0 0; color: var(--sub); font-size: 14px; line-height: 1.65; }}

      .hold-box {{
        margin-top: 14px; padding: 12px; border-radius: 12px; background: var(--surface-soft);
        display: grid; gap: 8px;
      }}
      .hold-row {{
        display: grid; grid-template-columns: 88px minmax(0, 1fr) 42px;
        align-items: center; gap: 8px; color: var(--sub); font-size: 12px; font-weight: 600;
      }}
      .hold-row strong {{
        color: var(--text); font-size: 12px; font-weight: 800; text-align: right;
        font-variant-numeric: tabular-nums;
      }}
      .hold-track {{ height: 7px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); overflow: hidden; }}
      .hold-fill {{ height: 100%; border-radius: 999px; }}
      .hold-fill.win {{ background: var(--up); }}
      .hold-fill.loss {{ background: var(--down); }}

      .traits {{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 16px; }}
      .trait {{
        padding: 5px 10px; border: 1px solid var(--line); border-radius: 999px;
        color: var(--sub); font-size: 12px; font-weight: 600;
      }}
      .cta {{
        display: block; margin-top: 24px; padding: 14px; border-radius: 12px;
        background: var(--toss-blue); color: #fff; font-size: 15px; font-weight: 700;
        text-align: center; text-decoration: none;
        transition: background-color 0.15s ease, transform 0.1s ease;
      }}
      .cta:hover {{ background: #7aa8ff; }}
      .cta:active {{ transform: scale(0.98); }}
      .cta:focus-visible {{ outline: 2px solid var(--toss-blue); outline-offset: 2px; }}
      .foot {{
        margin: 16px 0 0; color: var(--muted); font-size: 11px; text-align: center; line-height: 1.5;
      }}
    </style>
  </head>
  <body>
    <main class="card">
      <div class="top"></div>
      <div class="body">
        <div class="brand" id="brand-label">타이밍 드릴 · 내 매매 성향</div>

        <section class="play-result" id="play-result" hidden aria-label="공유된 완주 기록">
          <div class="play-head">
            <span class="play-player"><strong id="p-name">아무개</strong>님의 <span id="p-meta"></span></span>
            <span class="tier-pill" id="p-tier"></span>
          </div>
          <div class="play-hero">
            <span class="play-verdict" id="p-verdict"></span>
            <strong class="play-return" id="p-return"></strong>
          </div>
          <p class="play-compare" id="p-compare"></p>
          <p class="play-sub" id="p-sub"></p>

          <div class="chart-box" id="p-chart-box" hidden>
            <div class="chart-box-head">
              <span>자산 추이 (시드 1천만원)</span>
              <strong id="p-capital-end"></strong>
            </div>
            <svg class="chart-svg" id="p-chart" viewBox="0 0 360 112" aria-label="자산 변화 그래프"></svg>
          </div>

          <div class="stats-grid">
            <div class="stat-cell">
              <span>총 거래 · 승률</span>
              <strong id="p-trades"></strong>
            </div>
            <div class="stat-cell">
              <span>최대 낙폭</span>
              <strong id="p-mdd"></strong>
            </div>
            <div class="stat-cell">
              <span id="p-rounds-label">플레이</span>
              <strong id="p-rounds"></strong>
            </div>
          </div>

          <hr class="divider" />
        </section>

        <section class="archetype-section" aria-label="매매 성향 설명">
          <span class="tag">{tag}</span>
          <h1>{title}</h1>
          <p class="headline">{headline}</p>
          <p class="desc">{description}</p>

          <div class="hold-box" id="play-holds" hidden>
            <div class="hold-row">
              <span>익절 평균 보유</span>
              <div class="hold-track"><div class="hold-fill win" id="p-win-bar"></div></div>
              <strong id="p-win-days"></strong>
            </div>
            <div class="hold-row">
              <span>손절 평균 보유</span>
              <div class="hold-track"><div class="hold-fill loss" id="p-loss-bar"></div></div>
              <strong id="p-loss-days"></strong>
            </div>
          </div>

          <div class="traits">{traits}</div>
        </section>

        <a class="cta" href="{site}/">나도 도전해 보기</a>
        <p class="foot">시드 1천만원 · 실제 주문은 나가지 않는 모의 트레이딩<br />내 결과는 타이밍 드릴에서 확인할 수 있어요</p>
      </div>
    </main>

    <script>
      (function () {{
        var MODES = {{ "1s": "1초", "3s": "3초", "5s": "5초", "manual": "수동" }};
        var TIERS = ["챌린저", "마스터", "다이아몬드", "플래티넘", "골드", "실버", "브론즈"];
        var ARCHETYPE_TITLE = "{title_js}";

        function signed(n, digits) {{
          var num = Number(n);
          return (num > 0 ? "+" : "") + num.toFixed(digits === undefined ? 2 : digits) + "%";
        }}

        function decodeToken(token) {{
          if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
          var padded = token.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((token.length + 3) % 4);
          var binary = atob(padded);
          var bytes = new Uint8Array(binary.length);
          for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          return new TextDecoder().decode(bytes);
        }}

        function isNum(v) {{
          return typeof v === "number" && Number.isFinite(v);
        }}

        function parsePayload() {{
          var params = new URLSearchParams(window.location.search);
          var token = params.get("s");
          if (!token) return null;
          var json = decodeToken(token);
          if (!json) return null;
          var d = JSON.parse(json);
          if (!d || typeof d !== "object" || d.v !== 1) return null;
          if (typeof d.n !== "string") return null;
          if ([1, 3, 5, 10].indexOf(d.y) === -1) return null;
          if (typeof d.m !== "string" || !Object.prototype.hasOwnProperty.call(MODES, d.m)) return null;
          if (TIERS.indexOf(d.t) === -1) return null;
          if (d.w !== 0 && d.w !== 1) return null;
          if (!isNum(d.r) || !isNum(d.b) || !isNum(d.a) || !isNum(d.c) || !isNum(d.d)) return null;
          if (!isNum(d.tc) || !isNum(d.wr) || !isNum(d.mdd) || !isNum(d.wh) || !isNum(d.lh)) return null;
          return d;
        }}

        function renderChart(svg, points, benchmarkPct) {{
          var NS = "http://www.w3.org/2000/svg";
          while (svg.firstChild) svg.removeChild(svg.firstChild);
          var W = 360, H = 112, PAD_X = 6, PAD_TOP = 14, PAD_BOT = 10;
          var innerW = W - PAD_X * 2;
          var innerH = H - PAD_TOP - PAD_BOT;
          var vals = [0, benchmarkPct];
          for (var i = 0; i < points.length; i++) vals.push(points[i][1]);
          var min = Math.min.apply(null, vals);
          var max = Math.max.apply(null, vals);
          var span = max - min || 1;
          var xAt = function (idx) {{
            return PAD_X + (points.length <= 1 ? 0 : (idx / (points.length - 1)) * innerW);
          }};
          var yAt = function (val) {{
            return PAD_TOP + innerH - ((val - min) / span) * innerH;
          }};

          function el(tag, attrs) {{
            var node = document.createElementNS(NS, tag);
            for (var k in attrs) node.setAttribute(k, String(attrs[k]));
            return node;
          }}

          svg.appendChild(el("line", {{
            x1: PAD_X, y1: yAt(0).toFixed(1), x2: W - PAD_X, y2: yAt(0).toFixed(1),
            stroke: "#2b3b56", "stroke-width": 1, "stroke-dasharray": "4 4"
          }}));

          var benchY = yAt(benchmarkPct);
          svg.appendChild(el("line", {{
            x1: PAD_X, y1: benchY.toFixed(1), x2: W - PAD_X, y2: benchY.toFixed(1),
            stroke: "#4d8dff", "stroke-width": 1.2, "stroke-dasharray": "4 4"
          }}));
          var benchLabel = el("text", {{
            x: PAD_X + 2, y: Math.max(10, benchY - 4).toFixed(1),
            fill: "#8b9bb4", "font-size": 10, "font-weight": 700
          }});
          benchLabel.textContent = "S&P 500 (" + signed(benchmarkPct, 2) + ")";
          svg.appendChild(benchLabel);

          var linePts = [];
          for (var j = 0; j < points.length; j++) {{
            linePts.push(xAt(j).toFixed(1) + "," + yAt(points[j][1]).toFixed(1));
          }}
          var areaPts = [xAt(0).toFixed(1) + "," + (H - PAD_BOT)].concat(
            linePts,
            [xAt(points.length - 1).toFixed(1) + "," + (H - PAD_BOT)]
          );
          svg.appendChild(el("polygon", {{
            points: areaPts.join(" "),
            fill: "rgba(77, 141, 255, 0.18)"
          }}));
          svg.appendChild(el("polyline", {{
            points: linePts.join(" "),
            fill: "none",
            stroke: "#4d8dff",
            "stroke-width": 2.6,
            "stroke-linecap": "round",
            "stroke-linejoin": "round"
          }}));
          var lastPt = points[points.length - 1];
          svg.appendChild(el("circle", {{
            cx: xAt(points.length - 1).toFixed(1),
            cy: yAt(lastPt[1]).toFixed(1),
            r: 4,
            fill: "#4d8dff"
          }}));
        }}

        try {{
          var d = parsePayload();
          if (!d) return;

          var name = (d.n.trim() || "아무개").slice(0, 12);
          document.title = name + "님의 타이밍 드릴 결과 — " + ARCHETYPE_TITLE;
          document.getElementById("brand-label").textContent = "타이밍 드릴 · 완주 리포트";
          document.getElementById("p-name").textContent = name;
          document.getElementById("p-meta").textContent = d.y + "년 챌린지 · " + MODES[d.m];

          var tierEl = document.getElementById("p-tier");
          tierEl.textContent = d.t;
          tierEl.className = "tier-pill tier-" + TIERS.indexOf(d.t);

          var isWin = d.w === 1;
          var verdictEl = document.getElementById("p-verdict");
          verdictEl.textContent = isWin ? "승리" : "패배";
          verdictEl.className = "play-verdict " + (isWin ? "up" : "down");

          var retEl = document.getElementById("p-return");
          retEl.textContent = signed(d.r, 2);
          retEl.className = "play-return " + (d.r > 0 ? "up" : d.r < 0 ? "down" : "");

          var compareEl = document.getElementById("p-compare");
          compareEl.textContent = "";
          compareEl.appendChild(document.createTextNode("S&P 500 " + d.y + "년 (" + signed(d.b, 2) + ") 대비 초과 수익 "));
          var alphaStrong = document.createElement("strong");
          alphaStrong.textContent = signed(d.a, 2);
          compareEl.appendChild(alphaStrong);

          var days = Math.max(0, Math.round(d.d));
          var subParts = [
            "최종 자산 " + Math.max(0, Math.round(d.c)).toLocaleString("ko-KR") + "원",
            "누적 " + days.toLocaleString("ko-KR") + "일"
          ];
          if (isNum(d.rk) && d.rk >= 1 && isNum(d.tot) && d.tot >= 1) {{
            var rankStr = "전체 " + Math.round(d.rk) + "위/" + Math.round(d.tot).toLocaleString("ko-KR") + "명";
            if (isNum(d.pct) && d.pct >= 0 && d.pct <= 100) rankStr += " (상위 " + Math.round(d.pct) + "%)";
            subParts.push(rankStr);
          }} else if (isNum(d.pct) && d.pct >= 0 && d.pct <= 100) {{
            subParts.push("상위 " + Math.round(d.pct) + "%");
          }}
          document.getElementById("p-sub").textContent = subParts.join(" · ");

          if (Array.isArray(d.ec)) {{
            var pts = d.ec.filter(function (p) {{
              return Array.isArray(p) && p.length >= 2 && isNum(p[0]) && isNum(p[1]);
            }}).slice(0, 60);
            if (pts.length >= 2) {{
              document.getElementById("p-capital-end").textContent = Math.max(0, Math.round(d.c)).toLocaleString("ko-KR") + "원";
              renderChart(document.getElementById("p-chart"), pts, d.b);
              document.getElementById("p-chart-box").hidden = false;
            }}
          }}

          var trades = Math.max(0, Math.round(d.tc));
          var winRate = Math.max(0, Math.min(100, Math.round(d.wr)));
          document.getElementById("p-trades").textContent = trades + "회 (" + winRate + "%)";
          document.getElementById("p-mdd").textContent = "-" + Math.abs(d.mdd).toFixed(1) + "%";
          if (isNum(d.rp) && d.rp >= 0) {{
            document.getElementById("p-rounds-label").textContent = "플레이 라운드";
            document.getElementById("p-rounds").textContent = Math.round(d.rp) + "라운드";
          }} else {{
            document.getElementById("p-rounds-label").textContent = "누적 기간";
            document.getElementById("p-rounds").textContent = days.toLocaleString("ko-KR") + "일";
          }}

          var wh = Math.max(0, Math.round(d.wh));
          var lh = Math.max(0, Math.round(d.lh));
          var maxHold = Math.max(wh, lh, 1);
          document.getElementById("p-win-bar").style.width = ((wh / maxHold) * 100).toFixed(1) + "%";
          document.getElementById("p-loss-bar").style.width = ((lh / maxHold) * 100).toFixed(1) + "%";
          document.getElementById("p-win-days").textContent = wh + "일";
          document.getElementById("p-loss-days").textContent = lh + "일";
          document.getElementById("play-holds").hidden = false;
          document.getElementById("play-result").hidden = false;
        }} catch (_) {{}}
      }})();
    </script>
  </body>
</html>
"""


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    path = BOLD_FONT if bold else REGULAR_FONT
    return ImageFont.truetype(str(path), size)


def wrap(draw: ImageDraw.ImageDraw, text: str, max_width: int, fnt: ImageFont.FreeTypeFont, max_lines: int) -> list[str]:
    lines: list[str] = []
    line = ""
    for char in text:
        if line and draw.textlength(line + char, font=fnt) > max_width:
            lines.append(line)
            line = char
        else:
            line += char
    if line:
        lines.append(line)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1][:-1] + "…"
    return lines


CARD_BG = "#0e1728"
CARD_LINE = "#1e2c44"
TEXT = "#e8eef8"
SUB = "#9aa9c0"
MUTED = "#6c7a92"
ACCENT = "#4d8dff"


def make_og_image(item: dict, path: Path) -> None:
    width, height = 1200, 630
    image = Image.new("RGB", (width, height), "#070c16")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        (40, 36, 1160, 594), radius=28, fill=CARD_BG, outline=CARD_LINE, width=2
    )
    draw.rounded_rectangle((100, 36, 1100, 44), radius=4, fill=item["color"])

    draw.text((100, 88), "타이밍 드릴 · 내 매매 성향", font=font(24), fill=MUTED)

    tag_font = font(28, bold=True)
    tag_width = draw.textlength(item["tag"], font=tag_font) + 44
    draw.rounded_rectangle((100, 140, 100 + tag_width, 196), radius=28, fill="#131f33")
    draw.text((122, 151), item["tag"], font=tag_font, fill=item["color"])

    color = item["color"]
    draw.text((100, 222), item["title"], font=font(66, bold=True), fill=TEXT)
    draw.text((100, 318), item["headline"], font=font(30, bold=True), fill=color)

    desc_font = font(26)
    for index, line in enumerate(wrap(draw, item["description"], 980, desc_font, 3)):
        draw.text((100, 380 + index * 40), line, font=desc_font, fill=SUB)

    trait_x = 100
    trait_font = font(24, bold=True)
    for trait in item["traits"]:
        trait_width = draw.textlength(trait, font=trait_font) + 36
        draw.rounded_rectangle(
            (trait_x, 520, trait_x + trait_width, 568),
            radius=24,
            outline=CARD_LINE,
            width=2,
            fill="#131f33",
        )
        draw.text((trait_x + 18, 530), trait, font=trait_font, fill=SUB)
        trait_x += trait_width + 12

    draw.text((1100, 552), "나도 도전해 보세요 →", font=font(24, bold=True), fill=color, anchor="ra")
    image.save(path, "PNG", optimize=True)


def make_default_og_image(path: Path) -> None:
    """메인 주소·미등록 앱에서 쓰는 기본 다크 테마 OG 이미지."""
    width, height = 1200, 630
    image = Image.new("RGB", (width, height), "#070c16")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        (40, 36, 1160, 594), radius=28, fill=CARD_BG, outline=CARD_LINE, width=2
    )
    draw.rounded_rectangle((100, 36, 1100, 44), radius=4, fill=ACCENT)

    draw.text((100, 92), "타이밍 드릴", font=font(26, bold=True), fill=ACCENT)
    draw.text((100, 170), "매수·매도 감각을", font=font(70, bold=True), fill=TEXT)
    draw.text((100, 258), "연습하는 모의 트레이딩", font=font(70, bold=True), fill=TEXT)

    draw.text(
        (100, 382),
        "랜덤 종목 · 랜덤 시점 · 1년~10년 챌린지 · S&P 500 대비 승패",
        font=font(28),
        fill=SUB,
    )
    draw.text((100, 430), "완주 결과를 링크 하나로 공유해 보세요.", font=font(28), fill=SUB)

    for index, label in enumerate(["1초", "3초", "5초", "수동"]):
        x = 100 + index * 150
        draw.rounded_rectangle((x, 510, x + 130, 566), radius=28, fill="#131f33", outline=CARD_LINE, width=2)
        label_font = font(24, bold=True)
        draw.text(
            (x + 65, 524),
            label,
            font=label_font,
            fill=ACCENT,
            anchor="ma",
        )

    draw.text(
        (1100, 552),
        "timing-drill.vercel.app",
        font=font(24, bold=True),
        fill=MUTED,
        anchor="ra",
    )
    image.save(path, "PNG", optimize=True)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    make_default_og_image(OUT_DIR.parent / "og.png")
    print(f"generated {OUT_DIR.parent / 'og.png'}")
    for item in ARCHETYPES:
        folder = OUT_DIR / item["slug"]
        folder.mkdir(parents=True, exist_ok=True)
        url = f"{SITE_URL}/archetypes/{item['slug']}/"
        image_url = f"{url}og.png"
        traits = "".join(f'<span class="trait">{html.escape(t)}</span>' for t in item["traits"])
        page = PAGE_TEMPLATE.format(
            title=html.escape(item["title"]),
            title_js=item["title"].replace('"', '\\"'),
            tag=html.escape(item["tag"]),
            headline=html.escape(item["headline"]),
            description=html.escape(item["description"]),
            traits=traits,
            color=item["color"],
            url=url,
            image=image_url,
            site=SITE_URL,
        )
        (folder / "index.html").write_text(page, encoding="utf-8")
        make_og_image(item, folder / "og.png")
        print(f"generated {folder}/index.html and og.png")


if __name__ == "__main__":
    main()
