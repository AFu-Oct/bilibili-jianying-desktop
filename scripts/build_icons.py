# -*- coding: utf-8 -*-
"""从 8x8 贴纸精灵图裁剪、矢量化、合并 sprite、生成 WebP 对比与 manifest。

用法：
  python scripts/build_icons.py --limit 8     # 试跑前 8 个
  python scripts/build_icons.py               # 全量 192 个
  python scripts/build_icons.py --svgo        # 用 svgo 压缩 sprite（需 npm i -g svgo）

原图目录只读，绝不修改或删除。
"""
import argparse
import gzip
import io
import json
import math
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

import cv2
import numpy as np
import vtracer
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "贴纸")
OUT_DIR = os.path.join(ROOT, "assets", "icons")
ROWS, COLS = 8, 8
VIEWBOX = 100
PAD = 6  # 100x100 viewBox 内安全留白


def cell_rgba(cell_rgb):
    """把一格深色底上的图标裁成透明背景、100x100 的 RGBA。"""
    h, w = cell_rgb.shape[:2]
    # 格子背景色：取四角小块中位数（深色卡片）
    corners = np.concatenate([
        cell_rgb[0:6, 0:6].reshape(-1, 3),
        cell_rgb[0:6, -6:].reshape(-1, 3),
        cell_rgb[-6:, 0:6].reshape(-1, 3),
        cell_rgb[-6:, -6:].reshape(-1, 3),
    ], axis=0)
    bg = np.median(corners, axis=0).astype(np.float32)
    diff = np.linalg.norm(cell_rgb.astype(np.float32) - bg, axis=2)
    thr = 60.0  # 深色底与白描边/彩色内容的分界
    mask = (diff > thr).astype(np.uint8)
    # 去掉细小噪点
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    ys, xs = np.where(mask)
    if len(xs) < 20:
        return None
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    side = max(x1 - x0 + 1, y1 - y0 + 1) + 8
    half = side / 2.0
    bx0, by0 = max(0, int(math.floor(cx - half))), max(0, int(math.floor(cy - half)))
    bx1, by1 = min(w, int(math.ceil(cx + half))), min(h, int(math.ceil(cy + half)))
    crop = cell_rgb[by0:by1, bx0:bx1].astype(np.float32)
    d = np.linalg.norm(crop - bg, axis=2)
    alpha = (d > thr).astype(np.float32) * 255.0
    # 边缘中性灰像素吸附到白色描边，避免矢量化后出现灰褐色描边
    mx, mn = crop.max(axis=2), crop.min(axis=2)
    neutral = (mx - mn < 45) & (mx > 75)
    crop[neutral] = 255.0
    rgba = np.concatenate([crop, alpha[..., None]], axis=2).astype(np.uint8)
    # 四周补成正方形，不拉伸
    ch, cw = rgba.shape[:2]
    s = max(ch, cw)
    canvas = np.zeros((s, s, 4), np.uint8)
    oy, ox = (s - ch) // 2, (s - cw) // 2
    canvas[oy:oy + ch, ox:ox + cw] = rgba
    im = Image.fromarray(canvas, "RGBA")
    inner = VIEWBOX - 2 * PAD
    im = im.resize((inner, inner), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (VIEWBOX, VIEWBOX), (0, 0, 0, 0))
    out.paste(im, (PAD, PAD))
    return out


def vectorize(im):
    """vtracer 彩色描边图标矢量化，输出 100x100 viewBox 的 SVG。"""
    cfg = vtracer.Config(
        mode="polygon",
        filter_speckle=8,
        color_precision=3,
        layer_difference=20,
        length_threshold=5.0,
        path_precision=0,
        optimize=1,
    )
    svg = vtracer.convert_pixels(np.asarray(im, dtype=np.uint8).tobytes(), im.width, im.height, cfg)
    return svg


def strip_svg_wrapper(svg):
    """提取 <svg> 内部内容，供 <symbol> 复用。"""
    inner = re.sub(r"<\?xml[^>]*\?>\s*", "", svg)
    inner = re.sub(r"<!--.*?-->", "", inner)
    inner = re.sub(r"<svg[^>]*>", "", inner, count=1)
    inner = re.sub(r"</svg>\s*$", "", inner)
    return inner.strip()


def make_sprite(entries):
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">']
    for e in entries:
        parts.append('<symbol id="%s" viewBox="0 0 100 100">%s</symbol>' % (e["id"], e["inner"]))
    parts.append("</svg>")
    return "".join(parts)


def svgo_compress(svg_text):
    try:
        r = subprocess.run(["svgo", "-"], input=svg_text.encode("utf-8"),
                           capture_output=True, timeout=120)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.decode("utf-8")
    except Exception as ex:
        print("svgo 不可用，使用内建精简:", ex, file=sys.stderr)
    return re.sub(r">\s+<", "><", svg_text).strip()


def dominant_color(im):
    """取图标非透明区域的主色（粗分类用）。"""
    arr = np.asarray(im)
    a = arr[..., 3] > 160
    px = arr[..., :3][a]
    if not len(px):
        return ""
    q = (px // 48).astype(np.int32)
    keys, counts = np.unique(q, axis=0, return_counts=True)
    c = np.clip(keys[int(np.argmax(counts))] * 48 + 24, 0, 255)
    return "#%02x%02x%02x" % tuple(int(v) for v in c)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--svgo", action="store_true")
    ap.add_argument("--webp", action="store_true", help="同时导出 WebP 单图用于体积对比")
    args = ap.parse_args()

    files = sorted(f for f in os.listdir(SRC_DIR) if f.lower().endswith(".png"))
    os.makedirs(OUT_DIR, exist_ok=True)
    entries = []
    preview_tiles = []
    t0 = len(entries)
    raw_svg_total = 0
    webp_total = 0

    for fi, fname in enumerate(files):
        img = Image.open(os.path.join(SRC_DIR, fname)).convert("RGB")
        cw, ch = img.width // COLS, img.height // ROWS
        for r in range(ROWS):
            for c in range(COLS):
                idx = len(entries) + 1
                if args.limit and idx > args.limit:
                    break
                cell = img.crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch))
                im = cell_rgba(np.asarray(cell))
                if im is None:
                    print("跳过空图标", fname, r, c)
                    continue
                svg = vectorize(im)
                inner = strip_svg_wrapper(svg)
                raw_svg_total += len(svg.encode("utf-8"))
                iid = "icon-%03d" % idx
                entries.append({
                    "id": iid,
                    "file": "%s.svg" % iid,
                    "source": fname,
                    "row": r,
                    "col": c,
                    "viewBox": "0 0 100 100",
                    "color": dominant_color(im),
                    "inner": inner,
                })
                preview_tiles.append(im)
                if args.webp:
                    buf = io.BytesIO()
                    im.save(buf, format="WEBP", quality=88, method=6)
                    webp_total += len(buf.getvalue())
            if args.limit and len(entries) >= args.limit:
                break
        if args.limit and len(entries) >= args.limit:
            break

    sprite = make_sprite(entries)
    if args.svgo:
        sprite = svgo_compress(sprite)
    else:
        sprite = re.sub(r">\s+<", "><", sprite)

    with open(os.path.join(OUT_DIR, "icons.svg"), "w", encoding="utf-8") as f:
        f.write(sprite)
    manifest = {
        "count": len(entries),
        "viewBox": "0 0 100 100",
        "sprite": "icons.svg",
        "source_dir": "贴纸",
        "icons": [{k: v for k, v in e.items() if k != "inner"} for e in entries],
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))

    # 输出预览拼图，便于目视核对裁切与矢量化质量
    if preview_tiles:
        cols = 8
        rows = math.ceil(len(preview_tiles) / cols)
        sheet = Image.new("RGBA", (cols * 100, rows * 100), (30, 30, 30, 255))
        for k, im in enumerate(preview_tiles):
            sheet.paste(im, ((k % cols) * 100, (k // cols) * 100), im)
        sheet.save(os.path.join(OUT_DIR, "_preview.png"))

    sz = len(sprite.encode("utf-8"))
    print("count=%d sprite=%d B gzip=%d B single_svg_total=%d B webp_total=%d B" % (
        len(entries), sz, len(gzip.compress(sprite.encode("utf-8"))), raw_svg_total, webp_total))


if __name__ == "__main__":
    main()
