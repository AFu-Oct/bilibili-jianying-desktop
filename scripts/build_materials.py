# -*- coding: utf-8 -*-
"""把 3 张 8x8 实景精灵图裁成 64 格、压缩为 WebP，生成 manifest 与注入数据。

用法：python scripts/build_materials.py
原图目录只读，不修改或删除原文件。
"""
import base64
import io
import json
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "贴纸")
OUT_DIR = os.path.join(ROOT, "assets", "materials")
TILE = 112
QUALITY = 74
INSET = 4  # 去掉格子白边

GROUPS = [
    ("koubo", "口播", "🎙️", "8x8场景口播精灵图.png"),
    ("chanpin", "产品", "🛒", "生成8_8精灵图 (1).png"),
    ("kongjing", "空镜", "🌆", "生成8_8精灵图.png"),
]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = {"tile": TILE, "quality": QUALITY, "rows": 8, "cols": 8, "groups": []}
    data = {}
    total_bytes = 0
    total_src = 0
    for key, label, emoji, fname in GROUPS:
        src = os.path.join(SRC_DIR, fname)
        total_src += os.path.getsize(src)
        img = Image.open(src).convert("RGB")
        cw, ch = img.width // 8, img.height // 8
        items = []
        group_bytes = 0
        for r in range(8):
            for c in range(8):
                tile = img.crop((c * cw + INSET, r * ch + INSET,
                                 (c + 1) * cw - INSET, (r + 1) * ch - INSET))
                tile = tile.resize((TILE, TILE), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                tile.save(buf, "WEBP", quality=QUALITY, method=6)
                raw = buf.getvalue()
                total_bytes += len(raw)
                group_bytes += len(raw)
                iid = "mat-%s-%03d" % (key, r * 8 + c + 1)
                data[iid] = "data:image/webp;base64," + base64.b64encode(raw).decode("ascii")
                items.append({"id": iid, "row": r, "col": c})
        manifest["groups"].append({
            "key": key, "label": label, "emoji": emoji,
            "source": fname, "count": len(items), "items": items
        })
        print("%s (%s): %d 张, %d B" % (label, fname, len(items), group_bytes))

    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT_DIR, "materials-data.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    print("原图合计 %d B, WebP 合计 %d B, base64 约 %d B" % (
        total_src, total_bytes, int(total_bytes * 4 / 3)))


if __name__ == "__main__":
    main()
