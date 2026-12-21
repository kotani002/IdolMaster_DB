#!/usr/bin/env python3
"""
ページのアイコン（ブラウザのタブ・ブックマーク・スマホのホーム画面）と、SNS のカードの画像を作る。

  python scripts/make_icon.py

デザイン：6ブランドの色の斜め縞の上に、白い吹き出しと八分音符。公式ロゴ・ジャケットは使わない。

出力
  favicon.ico                 16/32/48px（サイト直下。/favicon.ico を見に来るブラウザ用）
  assets/icon-32.png          タブ用
  assets/icon-192.png         Android のホーム画面など
  assets/apple-touch-icon.png 180px。iPhone は自分で角を丸めるので、四角いまま塗りつぶす
  assets/card.png             600px。SNS に URL を貼ったときの小さいカード（twitter:card = summary）の画像。四角いまま
- 要 Pillow
"""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BASE = 512       # 図形の座標はこの大きさで書く
SCALE = 4        # 大きく描いてから縮小する（ふちをなめらかにするため）
N = BASE * SCALE
INK = (42, 39, 48)
WHITE = (255, 255, 255)
# 左上から順に：765PRO ALLSTARS / シンデレラガールズ / ミリオンライブ！ / SideM / シャイニーカラーズ / 学園アイドルマスター
BRAND_COLORS = ["#f34f6d", "#2681c8", "#ffc30b", "#0fbe94", "#8dbbff", "#f39800"]
# 縞の境目（左上の角からの距離。両端は角で細くなるので少し広くとる）
STRIPE_EDGES = [0, 165, 264, 362, 460, 559, 725]
# 音符の位置と大きさ（吹き出しの中）
NOTE_X, NOTE_Y, NOTE_SIZE = 136, 92, 248

Point = tuple[float, float]


def curve(*p: Point, steps: int = 40) -> list[Point]:
    """ベジェ曲線（制御点3つなら2次、4つなら3次）を点の列にする"""
    out = []
    for i in range(steps + 1):
        pts, t = list(p), i / steps
        while len(pts) > 1:
            pts = [((1 - t) * a[0] + t * b[0], (1 - t) * a[1] + t * b[1]) for a, b in zip(pts, pts[1:])]
        out.append(pts[0])
    return out


def fill(d: ImageDraw.ImageDraw, pts: list[Point], color) -> None:
    d.polygon([(x * SCALE, y * SCALE) for x, y in pts], fill=color)


def stripes(d: ImageDraw.ImageDraw) -> None:
    """左上から右下へ、6色の斜め縞"""
    r = math.sqrt(2)
    for a, b, c in zip(STRIPE_EDGES, STRIPE_EDGES[1:], BRAND_COLORS):
        fill(d, [(a * r, 0), (b * r, 0), (0, b * r), (0, a * r)], c)


def bubble(d: ImageDraw.ImageDraw) -> None:
    """白い吹き出し（左下にしっぽ）"""
    d.rounded_rectangle([v * SCALE for v in (52, 76, 460, 356)], radius=84 * SCALE, fill=WHITE)
    fill(d, [(140, 340), *curve((140, 356), (130, 442), (130, 442)), *curve((130, 442), (128, 460), (142, 450)), (250, 356), (250, 340)], WHITE)


def note(d: ImageDraw.ImageDraw) -> None:
    """八分音符。100×100 の枠で形を決める。棒の右端を玉の右端にぴったり合わせ、段差なくつなげる"""
    cx, cy, rx, ry, tilt = 37, 77, 21, 15.5, math.radians(-20)
    head = []
    for i in range(180):
        a = math.tau * i / 180
        x, y = rx * math.cos(a), ry * math.sin(a)
        head.append((cx + x * math.cos(tilt) - y * math.sin(tilt), cy + x * math.sin(tilt) + y * math.cos(tilt)))
    right, joint = max(head)  # 玉のいちばん右の点。ここで棒の右の線と玉の丸みが同じ向きになる
    left = 47
    stem = [
        (left, joint), (left, 14),
        *curve((left, 14), (left, 9), (52, 9)),
        *curve((54, 9), (58, 9), (59, 14)),
        *curve((59, 14), (62, 30), (88, 36), (82, 66)),   # 旗の外側
        *curve((82, 66), (78, 50), (68, 46), (right, 45)),  # 旗の内側
        (right, joint),
    ]
    k = NOTE_SIZE / 100
    for shape in (head, stem):
        fill(d, [(NOTE_X + x * k, NOTE_Y + y * k) for x, y in shape], INK)


def draw() -> Image.Image:
    img = Image.new("RGB", (N, N), WHITE)
    d = ImageDraw.Draw(img)
    stripes(d)
    bubble(d)
    note(d)
    return img


def rounded(img: Image.Image) -> Image.Image:
    """角を丸めて、外側を透明にする"""
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, N - 1, N - 1], radius=N * 0.22, fill=255)
    out = img.convert("RGBA")
    out.putalpha(mask)
    return out


def main() -> None:
    square = draw()
    icon = rounded(square)
    sized = lambda im, s: im.resize((s, s), Image.LANCZOS)
    assets = ROOT / "assets"
    assets.mkdir(exist_ok=True)
    sized(icon, 32).save(assets / "icon-32.png", optimize=True)
    sized(icon, 192).save(assets / "icon-192.png", optimize=True)
    sized(square, 180).save(assets / "apple-touch-icon.png", optimize=True)
    sized(square, 600).save(assets / "card.png", optimize=True)
    sized(icon, 256).save(ROOT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    for p in ["favicon.ico", "assets/icon-32.png", "assets/icon-192.png", "assets/apple-touch-icon.png", "assets/card.png"]:
        print(f"wrote {p} ({(ROOT / p).stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
