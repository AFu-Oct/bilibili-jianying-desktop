# -*- coding: utf-8 -*-
"""把 8x8 专辑封面拼图裁成 64 格、压缩为 WebP，生成注入数据。

用法：python scripts/build_music_covers.py
原图只读，不修改或删除原文件。
"""
import base64
import io
import json
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = r"C:\Users\Administrator\Documents\Trae-CN\temp_20261230_01\album_8x8_v2.jpg"
OUT_DIR = os.path.join(ROOT, "assets", "music")
TILE = 112
QUALITY = 74
INSET = 6  # 去掉格子黑边


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    img = Image.open(SOURCE).convert("RGB")
    cw, ch = img.width // 8, img.height // 8
    data = {}
    for r in range(8):
        for c in range(8):
            tile = img.crop((c * cw + INSET, r * ch + INSET,
                             (c + 1) * cw - INSET, (r + 1) * ch - INSET))
            tile = tile.resize((TILE, TILE), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            tile.save(buf, "WEBP", quality=QUALITY, method=6)
            raw = buf.getvalue()
            data["music-cover-%03d" % (r * 8 + c + 1)] = "data:image/webp;base64," + base64.b64encode(raw).decode("ascii")
    with open(os.path.join(OUT_DIR, "music-covers.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    total = sum(len(v) for v in data.values())
    print("裁切完成：%d 张 WebP, JSON %d B, base64 约 %d B" % (len(data), total, int(total * 4 / 3)))


if __name__ == "__main__":
    main()
