"""Compose the two 12-member lineups and the spare / runtime-swatch plate."""

import argparse
from functools import lru_cache
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont

PAPER, INK, MUTED, RULE = "#F5F4EF", "#233738", "#526765", "#B7C5BF"
KEYS = "leader steward query research structure spc equipment qa junior senior infra generic".split()
NAMES = [
    "팀 리더",
    "데이터 스튜어드",
    "쿼리 엔지니어",
    "문서 리서처",
    "구조 분석가",
    "공정 데이터 분석가",
    "설비 엔지니어",
    "품질 엔지니어",
    "신입 분석가",
    "시니어 연구원",
    "보안·인프라 담당",
    "공통 멤버",
]
COLORS = [
    "2E6FD0",
    "368367",
    "477E9D",
    "A66F58",
    "816BAB",
    "E4A95B",
    "CC7049",
    "4C88AC",
    "D99260",
    "765880",
    "6CB5A8",
    "AD7557",
]
SWATCHES = [
    ("슬레이트", ("8D999E", "4B5462", "AD7557")),
    ("베리", ("AD7C84", "50475D", "D9B972")),
    ("민트", ("7EAA9E", "4A6374", "E0A379")),
]

ap = argparse.ArgumentParser()
ap.add_argument("passes", type=Path)
ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "renders")
args = ap.parse_args()
args.out.mkdir(parents=True, exist_ok=True)


@lru_cache(None)
def font(size, bold=False):
    path = subprocess.check_output(
        ["fc-match", "-f", "%{file}", "Noto Sans CJK KR:style=" + ("Bold" if bold else "Regular")], text=True
    )
    return ImageFont.truetype(path, size)


def sheet(title, subtitle, grid, filename):
    cols = len(grid[0])
    tile = 300
    margin, top, row = 48, 157, 593
    width = cols * tile + 2 * margin
    result = Image.new("RGB", (width, top + row * len(grid) + 8), PAPER)
    pen = ImageDraw.Draw(result)
    pen.text((margin, 23), "AGENT OFFICE   /   후공정 분석팀", font=font(19), fill=MUTED)
    pen.text((margin - 2, 57), title, font=font(46, True), fill=INK)
    pen.text((width - margin, 96), subtitle, font=font(18), fill=MUTED, anchor="ra")
    pen.line((margin, 137, width - margin, 137), fill=RULE, width=2)
    for r, items in enumerate(grid):
        for c, (image, label, sub, swatches) in enumerate(items):
            x, y = margin + c * tile, top + r * row
            result.paste(image, (x, y))
            bottom = y + image.height
            pen.line((x + 13, bottom + 8, x + tile - 13, bottom + 8), fill=RULE, width=1)
            for i, sw in enumerate(swatches):
                pen.rectangle((x + 13 + i * 30, bottom + 7, x + 42 + i * 30, bottom + 11), fill="#" + sw)
            pen.text((x + 13, bottom + 16), label, font=font(24, True), fill=INK)
            pen.text((x + tile - 13, bottom + 24), sub, font=font(15), fill=MUTED, anchor="ra")
    result.save(args.out / filename, compress_level=8)


def split(raw, n):
    with Image.open(args.passes / (raw + ".png")) as im:
        tile = im.width // n
        return [im.crop((i * tile, 0, (i + 1) * tile, im.height)).convert("RGB") for i in range(n)]


for kind, title, subtitle in (
    ("office", "사무복 캐릭터", "OFFICE   /   12명"),
    ("suit", "클린룸 방진복", "CLEANROOM   /   12명"),
):
    shots = split(kind + "-0", 6) + split(kind + "-1", 6)
    tiles = [(im, NAMES[i], KEYS[i].upper(), [COLORS[i]]) for i, im in enumerate(shots)]
    sheet(title, subtitle, [tiles[:6], tiles[6:]], f"lineup-{kind}-v2.png")
office = split("office-0", 6) + split("office-1", 6)
extras = [(office[i], NAMES[i], KEYS[i].upper(), [COLORS[i]]) for i in range(5, 11)]
swatches = [
    (im, "공통 멤버 · " + label, "GENERIC", colors)
    for im, (label, colors) in zip(split("swatches", 3), SWATCHES)
]
sheet(
    "확장 멤버와 공통 의상",
    "예비 6명  /  공통 멤버 3배색",
    [extras[:3], extras[3:], swatches],
    "lineup-spares.png",
)
