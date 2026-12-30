# -*- coding: utf-8 -*-
"""把「贴纸/新建文件夹」中的 5 张文字贴纸精灵图裁成单个透明图标并矢量化合并 sprite。

- hua_8x8_v1.jpg: 8x8 = 64 格（240x240/格）
- q1..q4.jpg:     4x4 = 16 格/张（480x480/格）
合计 128 个，统一 viewBox="0 0 100 100"，剔除黑底与右下角浅灰 AI 水印。
原图只读，不修改、不删除。
"""
import gzip
import io
import json
import math
import os
import re

import cv2
import numpy as np
import vtracer
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "贴纸", "新建文件夹")
OUT_DIR = os.path.join(ROOT, "assets", "text-icons")
VIEWBOX = 100
PAD = 5
GRIDS = [
    ("hua_8x8_v1.jpg", 8, 3),   # 文件, 行列数, 每边裁掉的像素（去网格线）
    ("q1.jpg", 4, 2),
    ("q2.jpg", 4, 2),
    ("q3.jpg", 4, 2),
    ("q4.jpg", 4, 2),
]

CFG = vtracer.Config(
    mode="polygon",
    filter_speckle=10,
    color_precision=3,
    layer_difference=24,
    length_threshold=5.0,
    path_precision=0,
    optimize=1,
)


def cell_rgba(cell_rgb):
    """黑底发光文字 -> 透明背景正方形 RGBA。"""
    arr = cell_rgb.astype(np.float32)
    lum = arr.max(axis=2)  # 发光文字按最亮通道抠图，保留彩色光晕
    bg = float(np.median(np.concatenate([
        cell_rgb[0:5, 0:5].reshape(-1, 3),
        cell_rgb[0:5, -5:].reshape(-1, 3),
        cell_rgb[-5:, 0:5].reshape(-1, 3),
        cell_rgb[-5:, -5:].reshape(-1, 3),
    ]).max(axis=1)))
    strong = (lum > 58).astype(np.uint8)
    strong = cv2.morphologyEx(strong, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    ys, xs = np.where(strong)
    if len(xs) < 40:
        return None
    # 内容包围盒外扩一点保留光晕，但限制在格子内
    x0, x1 = max(0, int(xs.min()) - 6), min(arr.shape[1], int(xs.max()) + 7)
    y0, y1 = max(0, int(ys.min()) - 6), min(arr.shape[0], int(ys.max()) + 7)
    crop = arr[y0:y1, x0:x1]
    clum = crop.max(axis=2)
    # 平滑 alpha：52 以下全透明（滤掉 AI 生成水印），92 以上不透明
    alpha = np.clip((clum - 52.0) / 40.0, 0.0, 1.0)
    # 去黑底预混合，防止矢量化出现黑边
    safe = np.maximum(alpha[..., None], 0.12)
    color = np.clip((crop - (1.0 - alpha[..., None]) * bg) / safe, 0, 255)
    rgba = np.concatenate([color, (alpha * 255)[..., None]], axis=2).astype(np.uint8)
    h, w = rgba.shape[:2]
    s = max(h, w)
    canvas = np.zeros((s, s, 4), np.uint8)
    canvas[(s - h) // 2:(s - h) // 2 + h, (s - w) // 2:(s - w) // 2 + w] = rgba
    im = Image.fromarray(canvas, "RGBA")
    inner = VIEWBOX - 2 * PAD
    im = im.resize((inner, inner), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (VIEWBOX, VIEWBOX), (0, 0, 0, 0))
    out.paste(im, (PAD, PAD))
    return out


def vectorize(im):
    return vtracer.convert_pixels(np.asarray(im, dtype=np.uint8).tobytes(),
                                  im.width, im.height, CFG)


def strip_svg_wrapper(svg):
    inner = re.sub(r"<\?xml[^>]*\?>\s*", "", svg)
    inner = re.sub(r"<!--.*?-->", "", inner)
    inner = re.sub(r"<svg[^>]*>", "", inner, count=1)
    inner = re.sub(r"</svg>\s*$", "", inner)
    return inner.strip()


def dominant_color(im):
    a = np.asarray(im)
    px = a[..., :3][a[..., 3] > 160]
    if not len(px):
        return ""
    q = (px // 48).astype(np.int32)
    keys, counts = np.unique(q, axis=0, return_counts=True)
    c = np.clip(keys[int(np.argmax(counts))] * 48 + 24, 0, 255)
    return "#%02x%02x%02x" % tuple(int(v) for v in c)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    entries, tiles, data = [], [], {}
    raw_svg_total = webp_total = 0
    for fname, n, inset in GRIDS:
        img = Image.open(os.path.join(SRC_DIR, fname)).convert("RGB")
        cw, ch = img.width // n, img.height // n
        for r in range(n):
            for c in range(n):
                cell = img.crop((c * cw + inset, r * ch + inset,
                                 (c + 1) * cw - inset, (r + 1) * ch - inset))
                im = cell_rgba(np.asarray(cell))
                if im is None:
                    print("跳过空图标", fname, r, c)
                    continue
                svg = vectorize(im)
                raw_svg_total += len(svg.encode("utf-8"))
                buf = io.BytesIO()
                im.save(buf, format="WEBP", quality=74, method=6)
                webp_bytes = buf.getvalue()
                webp_total += len(webp_bytes)
                iid = "text-%03d" % (len(entries) + 1)
                data[iid] = "data:image/webp;base64," + __import__("base64").b64encode(webp_bytes).decode("ascii")
                entries.append({
                    "id": iid,
                    "source": fname,
                    "row": r,
                    "col": c,
                    "viewBox": "0 0 100 100",
                    "color": dominant_color(im),
                    "inner": strip_svg_wrapper(svg),
                })
                tiles.append(im)

    sprite = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' + "".join(
        '<symbol id="%s" viewBox="0 0 100 100">%s</symbol>' % (e["id"], e["inner"])
        for e in entries) + "</svg>"
    sprite = re.sub(r">\s+<", "><", sprite)
    with open(os.path.join(OUT_DIR, "text-icons.svg"), "w", encoding="utf-8") as f:
        f.write(sprite)
    manifest = {
        "count": len(entries),
        "viewBox": "0 0 100 100",
        "sprite": "text-icons.svg",
        "source_dir": "贴纸/新建文件夹",
        "icons": [{k: v for k, v in e.items() if k != "inner"} for e in entries],
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT_DIR, "text-data.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))

    cols = 8
    rows = math.ceil(len(tiles) / cols)
    sheet = Image.new("RGBA", (cols * 100, rows * 100), (34, 34, 34, 255))
    for k, im in enumerate(tiles):
        sheet.paste(im, ((k % cols) * 100, (k // cols) * 100), im)
    sheet.save(os.path.join(OUT_DIR, "_preview.png"))

    sz = len(sprite.encode("utf-8"))
    print("count=%d sprite=%d B gzip=%d B single_svg=%d B webp=%d B" %
          (len(entries), sz, len(gzip.compress(sprite.encode())), raw_svg_total, webp_total))


if __name__ == "__main__":
    main()
