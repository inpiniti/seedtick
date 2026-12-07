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
    <meta name="theme-color" content="#f7f9fc" />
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
      :root {{ --primary: {color}; --text: #191f28; --sub: #6b7684; --muted: #8b95a1; --line: #e5e8eb; }}
      * {{ box-sizing: border-box; }}
      body {{ margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
        padding: 24px 16px; background: #f2f4f6; color: var(--text);
        font-family: Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif; }}
      .card {{ width: 100%; max-width: 480px; overflow: hidden; background: #fff; border-radius: 20px;
        box-shadow: 0 8px 28px rgba(25, 31, 40, 0.08); }}
      .top {{ height: 6px; background: var(--primary); }}
      .body {{ padding: 28px 24px 24px; }}
      .brand {{ color: var(--muted); font-size: 12px; font-weight: 700; }}
      .tag {{ display: inline-block; margin-top: 20px; padding: 6px 12px; border-radius: 999px;
        background: #e8f2ff; color: var(--primary); font-size: 13px; font-weight: 800; }}
      h1 {{ margin: 14px 0 8px; font-size: 32px; line-height: 1.25; letter-spacing: -0.03em; }}
      .headline {{ margin: 0; color: var(--primary); font-size: 16px; font-weight: 700; }}
      .desc {{ margin: 20px 0 0; color: var(--sub); font-size: 14px; line-height: 1.7; }}
      .traits {{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 20px; }}
      .trait {{ padding: 5px 10px; border: 1px solid var(--line); border-radius: 999px;
        color: var(--sub); font-size: 12px; font-weight: 600; }}
      .cta {{ display: block; margin-top: 28px; padding: 14px; border-radius: 12px; background: var(--primary);
        color: #fff; font-size: 15px; font-weight: 700; text-align: center; text-decoration: none; }}
      .foot {{ margin: 18px 0 0; color: var(--muted); font-size: 11px; text-align: center; line-height: 1.5; }}
    </style>
  </head>
  <body>
    <main class="card">
      <div class="top"></div>
      <div class="body">
        <div class="brand">타이밍 드릴 · 내 매매 성향</div>
        <span class="tag">{tag}</span>
        <h1>{title}</h1>
        <p class="headline">{headline}</p>
        <p class="desc">{description}</p>
        <div class="traits">{traits}</div>
        <a class="cta" href="{site}/">나도 도전해 보기</a>
        <p class="foot">시드 1천만원 · 실제 주문은 나가지 않는 모의 트레이딩<br />내 결과는 타이밍 드릴에서 확인할 수 있어요</p>
      </div>
    </main>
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


def make_og_image(item: dict, path: Path) -> None:
    width, height = 1200, 630
    image = Image.new("RGB", (width, height), "#f2f4f6")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((40, 36, 1160, 594), radius=28, fill="#ffffff")
    draw.rounded_rectangle((100, 36, 1100, 44), radius=4, fill=item["color"])

    draw.text((100, 88), "타이밍 드릴 · 내 매매 성향", font=font(24), fill="#8b95a1")

    tag_font = font(28, bold=True)
    tag_width = draw.textlength(item["tag"], font=tag_font) + 44
    draw.rounded_rectangle((100, 140, 100 + tag_width, 196), radius=28, fill="#e8f2ff")
    draw.text((122, 151), item["tag"], font=tag_font, fill=item["color"])

    color = item["color"]
    draw.text((100, 222), item["title"], font=font(66, bold=True), fill="#191f28")
    draw.text((100, 318), item["headline"], font=font(30, bold=True), fill=color)

    desc_font = font(26)
    for index, line in enumerate(wrap(draw, item["description"], 980, desc_font, 3)):
        draw.text((100, 380 + index * 40), line, font=desc_font, fill="#6b7684")

    trait_x = 100
    trait_font = font(24, bold=True)
    for trait in item["traits"]:
        trait_width = draw.textlength(trait, font=trait_font) + 36
        draw.rounded_rectangle(
            (trait_x, 520, trait_x + trait_width, 568), radius=24, outline="#e5e8eb", width=2, fill="#ffffff"
        )
        draw.text((trait_x + 18, 530), trait, font=trait_font, fill="#6b7684")
        trait_x += trait_width + 12

    draw.text((1100, 552), "나도 도전해 보세요 →", font=font(24, bold=True), fill=color, anchor="ra")
    image.save(path, "PNG", optimize=True)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for item in ARCHETYPES:
        folder = OUT_DIR / item["slug"]
        folder.mkdir(parents=True, exist_ok=True)
        url = f"{SITE_URL}/archetypes/{item['slug']}/"
        image_url = f"{url}og.png"
        traits = "".join(f'<span class="trait">{html.escape(t)}</span>' for t in item["traits"])
        page = PAGE_TEMPLATE.format(
            title=html.escape(item["title"]),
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
