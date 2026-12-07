"""Package actual Three.js frames and compare character pixels at default product zoom."""
import json
import math
import subprocess
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SCRATCH = ROOT / ".work-v2/preview"
OUT = ROOT / "renders"
PAPER = "#f7f7f0"
INK = "#213432"
GREEN = "#4e6961"
LINE = "#bacac0"
TILE = "#f1f2ec"


@lru_cache
def font(size, bold):
    weight = "Bold" if bold else "Regular"
    path = subprocess.check_output(["fc-match", "-f", "%{file}", f"Noto Sans CJK KR:style={weight}"], text=True)
    return ImageFont.truetype(path, size)


def label(im, x, y, text, size, color=INK, bold=False):
    ImageDraw.Draw(im).text((x, y), text, font=font(size, bold), fill=color, anchor="lt")


def rule(im, x0, y, x1):
    ImageDraw.Draw(im).line((x0, y, x1, y), fill=LINE, width=2)


def animate(clip):
    base = SCRATCH / clip["name"]
    n = max(2, round(clip["duration"] * 10 + 1e-6))
    frames = [Image.open(base / f"{i:03d}.png").convert("RGB") for i in range(n)]
    # The samples span the entire authored clip. Round endpoints in milliseconds.
    end = round(1000 * clip["duration"])
    durations = [round(end * (i + 1) / n) - round(end * i / n) for i in range(n)]
    if not clip["loop"]:
        durations[-1] += 350
    out = OUT / "anim-gifs" / (clip["name"] + ".webp")
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=durations,
                   loop=0, quality=88, method=4, minimize_size=False)
    with Image.open(out) as decoded:
        if not decoded.is_animated or decoded.size != (200, 220):
            raise ValueError(f"Invalid animation preview: {out}")
        total = 0
        for i in range(decoded.n_frames):
            decoded.seek(i)
            decoded.load()
            total += decoded.info["duration"]
        if abs(total - sum(durations)) > 2:
            raise ValueError(f"Incorrect animation preview duration: {out} ({total} ms)")


def animation_sheet(clips):
    cols, w, h = 5, 240, 266
    margin, top = 42, 142
    im = Image.new("RGB", (2*margin + cols*w, top + math.ceil(len(clips)/cols)*h + 32), PAPER)
    label(im, margin, 33, "AGENT OFFICE   /   후공정 분석팀", 16, GREEN)
    label(im, margin-2, 65, "공유 골격 동작표", 43, bold=True)
    label(im, im.width-340, 83, "리더 사무복   ·   34개 클립   ·   24 fps", 17, GREEN)
    rule(im, margin, top-17, im.width-margin)
    for n, clip in enumerate(clips):
        x = margin + n % cols * w
        y = top + n // cols * h
        tile_w = w - 12
        ImageDraw.Draw(im).rectangle((x, y, x+tile_w-1, y+193), fill=TILE)
        frame = Image.open(SCRATCH / clip["name"] / "representative.png").convert("RGB")
        frame.thumbnail((176,194), Image.Resampling.LANCZOS)
        im.paste(frame, (x+(tile_w-frame.width)//2, y+194-frame.height))
        label(im, x+2, y+202, clip["label"], 21, bold=True)
        label(im, x+2, y+233, clip["name"], 15, GREEN)
    im.save(OUT / "anim-contact-sheet.png", optimize=True)


def scene_sheet():
    results = json.loads((SCRATCH/"measurements.json").read_text())
    im = Image.new("RGB", (1010, 657), PAPER)
    label(im, 36, 27, "AGENT OFFICE   /   제품 카메라", 16, GREEN)
    label(im, 34, 59, "사무실 기본 줌에서의 크기", 39, bold=True)
    label(im, 717, 79, "920 × 560 CSS px    ·    줌 1.00", 16, GREEN)
    rule(im, 36, 120, 974)
    world = Image.open(SCRATCH / "scaled.png").convert("RGB")
    # The source is a 920×560 viewport. Crop only, preserving one CSS pixel per pixel.
    crop = world.crop((4, 31, 630, 470))
    im.paste(crop, (36,146))
    label(im, 36, 601, "사무실 영역 원본 픽셀 크기 · 제안 배율 1.35 · 기존 책상과 의자", 16, GREEN)
    label(im, 686, 146, "24벌 투영 높이", 22, bold=True)
    sizes = [m["pixels"] for m in results["measurements"] + results["rest"]]
    for i, (uid, title, desc) in enumerate([
        ("operator", "기존 캐릭터 × 1.42", f'{results["operatorSize"]["pixels"]:.1f} px'),
        ("1", "새 캐릭터 × 1.00", f'{min(sizes):.1f}–{max(sizes):.1f} px'),
        ("1.42", "새 캐릭터 × 1.42", f'{1.42*min(sizes):.1f}–{1.42*max(sizes):.1f} px'),
        ("1.35", "제안 배율 × 1.35", f'{1.35*min(sizes):.1f}–{1.35*max(sizes):.1f} px'),
    ]):
        y = 186 + i*99
        thumb = Image.open(SCRATCH / ("thumb-" + uid + ".png"))
        im.paste(thumb, (686, y))
        label(im, 792, y+16, title, 16, bold=True)
        label(im, 792, y+47, desc, 20, GREEN)
    label(im, 686, 605, f'{results["pixelsPerUnit"]:.2f} px / 월드 단위', 15, GREEN)
    im.save(OUT / "inscene-v2.png", optimize=True)


if __name__ == "__main__":
    clips = json.loads((ROOT/"export2/clips.json").read_text())["clips"]
    (OUT/"anim-gifs").mkdir(parents=True, exist_ok=True)
    scene_sheet()
    for clip in clips:
        animate(clip)
    animation_sheet(clips)
