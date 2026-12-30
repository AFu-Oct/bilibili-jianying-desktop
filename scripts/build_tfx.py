# -*- coding: utf-8 -*-
"""裁切转场/特效/滤镜 8x7 精灵图，输出 WebP 与内联数据。"""
import base64
import io
import json
import os
from PIL import Image

ROOT = r"D:\Python\伪B站"
SRC = r"C:\Users\Administrator\Documents\Trae-CN\temp_20261230_01"
OUT = os.path.join(ROOT, "assets", "tfx")
os.makedirs(OUT, exist_ok=True)

# 逐图拟合的网格参数：(行起点, 行周期, 卡片安全高度)
GROUPS = [
    ("trans", "转场", "transition_8x8.jpg", (66, 254.8, 156)),
    ("eff", "特效", "effect_8x8.jpg", (92, 253.0, 116)),
    ("filt", "滤镜", "filter_8x8.jpg", (34, 264.8, 156)),
]
COL_START, COL_STEP, COL_L, COL_W = 54.0, 230.4, 8, 188
SIZE, QUALITY = 112, 74

manifest = {"count": 0, "groups": {}, "icons": []}
data = {}
raw_total = 0
for prefix, label, fname, (row_start, row_step, card_h) in GROUPS:
    im = Image.open(os.path.join(SRC, fname)).convert("RGB")
    ids = []
    for r in range(7):
        for c in range(8):
            x0 = round(COL_START + c * COL_STEP + COL_L)
            y0 = round(row_start + r * row_step + 6)
            tile = im.crop((x0, y0, x0 + COL_W, y0 + card_h)).resize((SIZE, SIZE), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            tile.save(buf, "WEBP", quality=QUALITY, method=6)
            raw = buf.getvalue()
            raw_total += len(raw)
            iid = "%s-%03d" % (prefix, r * 8 + c + 1)
            ids.append(iid)
            data[iid] = "data:image/webp;base64," + base64.b64encode(raw).decode("ascii")
            manifest["icons"].append({"id": iid, "group": label, "row": r, "col": c,
                                      "name": "%s %02d" % (label, r * 8 + c + 1), "bytes": len(raw)})
    manifest["groups"][label] = {"file": fname, "count": len(ids), "ids": ids}
    print("%s (%s): %d 张" % (label, fname, len(ids)))

manifest["count"] = len(manifest["icons"])
with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)
with open(os.path.join(OUT, "tfx-data.json"), "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
print("TOTAL:", manifest["count"], "raw WebP:", raw_total, "B (%.1f KB)" % (raw_total / 1024),
      "inline:", os.path.getsize(os.path.join(OUT, "tfx-data.json")), "B")
