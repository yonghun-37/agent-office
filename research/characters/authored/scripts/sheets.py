"""Assemble labeled contact sheets. Character pixels come directly from Cycles."""

import argparse
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HOME = Path(__file__).resolve().parent.parent
p = argparse.ArgumentParser()
p.add_argument("passes", type=Path, help="Directory containing r1, r2 and r3 studio passes")
args = p.parse_args()
OUT = HOME / "renders"
OUT.mkdir(exist_ok=True)
PAPER = "#F5F5EF"
INK = "#213432"
STEEL = "#5D706E"
RULE = "#C5CFC8"
ROLES = ["리더", "데이터 스튜어드", "쿼리 엔지니어", "문서 리서처", "구조 분석가"]
COLORS = ["#2E6FD0", "#368367", "#477E9D", "#A66F58", "#816BAB"]
CLOTH = ["네이비 · 베이지", "세이지 · 차콜", "블루그레이 · 네이비", "브라운 · 그레이", "라일락 · 올리브"]


def font(pattern, size):
    path = subprocess.check_output(["fc-match", "-f", "%{file}", pattern], text=True)
    return ImageFont.truetype(path, size)


def label(im, xy, word, size=21, color=INK, bold=False, anchor="la"):
    f = font("Noto Sans CJK KR:style=" + ("Bold" if bold else "Regular"), size)
    ImageDraw.Draw(im).text(xy, word, font=f, fill=color, anchor=anchor)


def rule(im, x1, y, x2, color=RULE):
    ImageDraw.Draw(im).line((x1, y, x2, y), fill=color, width=2)


def canvas(w, h):
    return Image.new("RGB", (w, h), PAPER)


def read(name, rev=3):
    return Image.open(args.passes / f"r{rev}" / (name + ".png")).convert("RGB")


def header(im, title, right):
    label(im, (44, 28), "AGENT OFFICE   /   후공정 분석팀", 20, STEEL)
    label(im, (42, 59), title, 47, bold=True)
    label(im, (im.width - 44, 92), right, 21, STEEL, anchor="ra")
    rule(im, 44, 137, im.width - 44)


def save(im, name):
    im.save(OUT / (name + ".png"), compress_level=8)


def lineup(suit):
    im = canvas(1888, 1072)
    header(
        im, "클린룸 방진복" if suit else "오피스 캐릭터", "CLEANROOM   /   3D" if suit else "OFFICE   /   3D"
    )
    im.paste(read("suit" if suit else "office"), (44, 155))
    for i, role in enumerate(ROLES):
        center = 44 + round(900 + (i - 2) * 1.28 * 1800 / 6.48)
        rule(im, center - 126, 960, center + 126)
        ImageDraw.Draw(im).rectangle((center - 126, 960, center - 81, 964), fill=COLORS[i])
        label(im, (center - 126, 971), role, 26, bold=True)
        detail = (
            ["블루 패치", "그린 패치", "스틸블루 패치", "브라운 패치", "퍼플 패치"][i] if suit else CLOTH[i]
        )
        label(im, (center - 126, 1013), detail, 19, STEEL)
    save(im, "lineup-suit" if suit else "lineup-office")


def turnaround(k):
    im = canvas(1568, 1700)
    header(im, ROLES[0 if k == "leader" else 2] + " 회전도", "OFFICE   /   CLEANROOM")
    for i, view in enumerate(["정면", "측면", "후면", "사선"]):
        label(im, (44 + round(740 + (i - 1.5) * 1.3 * 1480 / 5.35), 150), view, 21, STEEL, anchor="ma")
    im.paste(read(k + "-office"), (44, 189))
    im.paste(read(k + "-suit"), (44, 941))
    save(im, "turnaround-" + k)


def pose_sheet():
    im = canvas(1600, 1005)
    header(im, "쿼리 엔지니어 포즈 테스트", "공유 골격   /   16개 본")
    im.paste(read("typing"), (44, 162))
    im.paste(read("walk"), (910, 162))
    # The inset retains the actual palm and key positions from the same posed scene.
    keys = read("keys").resize((304, 171), Image.Resampling.LANCZOS)
    ImageDraw.Draw(im).rectangle((51, 167, 361, 344), fill=PAPER)
    im.paste(keys, (54, 170))
    label(im, (46, 895), "착석 · 타이핑", 30, bold=True)
    label(im, (46, 945), "손과 키보드의 접점은 왼쪽 위 확대 시점에서 확인할 수 있습니다.", 21, STEEL)
    label(im, (910, 895), "걷기", 30, bold=True)
    label(im, (910, 945), "한쪽 발을 들고 반대쪽 팔을 앞으로 보낸 순간", 21, STEEL)
    save(im, "pose-test")


def camera_sheet():
    im = canvas(736, 796)
    label(im, (44, 29), "제품 카메라에서 본 분석팀", 37, bold=True)
    label(im, (44, 100), "기본 줌", 23, bold=True)
    label(im, (692, 104), "20 px / world unit", 18, STEEL, anchor="ra")
    rule(im, 44, 141, 692)
    im.paste(read("office-1x"), (206, 157))
    label(im, (44, 339), "2배 줌", 23, bold=True)
    label(im, (692, 343), "40 px / world unit", 18, STEEL, anchor="ra")
    rule(im, 44, 380, 692)
    im.paste(read("office-2x"), (44, 397))
    rule(im, 44, 729, 692)
    label(im, (44, 744), "두 장 모두 원본 픽셀 크기 · 동일한 직교 카메라 방향", 19, STEEL)
    save(im, "inscene")


def concept():
    im = canvas(2340, 1010)
    header(im, "콘셉트와 3D 캐릭터 비교", "인물 순서와 의상 색상 대응")
    reference = Image.open(HOME.parent / "round3/custom-direction.png").convert("RGB")
    reference.thumbnail((1080, 733), Image.Resampling.LANCZOS)
    im.paste(reference, (44, 217 + (733 - reference.height) // 2))
    for i, n in enumerate(["office", "suit"]):
        model = read(n)
        # Crop only empty floor and ceiling. Leave the silhouettes intact.
        model = model.crop((0, 55, 1800, 715))
        model.thumbnail((1110, 367), Image.Resampling.LANCZOS)
        im.paste(model, (1173 + (1110 - model.width) // 2, 209 + i * 385))
    label(im, (44, 153), "원안   /   custom-direction.png", 24, STEEL)
    label(im, (1173, 153), "3D   /   사무복과 방진복", 24, STEEL)
    save(im, "compare-concept")


for rev in (1, 2, 3):
    save(read("office", rev), f"iter-{rev:02d}")
lineup(False)
lineup(True)
for k in ("leader", "query"):
    turnaround(k)
pose_sheet()
camera_sheet()
concept()
