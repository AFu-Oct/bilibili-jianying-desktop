# -*- coding: utf-8 -*-
"""把 assets/preset/timeline-preset.json 内联注入 src/bijian.user.js 的 TIMELINE_PRESETS。"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = os.path.join(ROOT, "src", "bijian.user.js")
DATA = os.path.join(ROOT, "assets", "preset", "timeline-preset.json")
BEGIN = "// __TIMELINE_PRESET_BEGIN__"
END = "// __TIMELINE_PRESET_END__"


def main():
    src = open(JS, encoding="utf-8").read()
    data = json.load(open(DATA, encoding="utf-8"))
    payload = "const TIMELINE_PRESETS = " + json.dumps([data], ensure_ascii=False, separators=(",", ":")) + ";"
    pat = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END), re.S)
    if not pat.search(src):
        raise SystemExit("未找到 TIMELINE_PRESETS 注入标记")
    src = pat.sub(lambda m: BEGIN + "\n  " + payload + "\n  " + END, src, count=1)
    with open(JS, "w", encoding="utf-8") as f:
        f.write(src)
    print("injected preset:", data["name"], len(payload), "chars")


if __name__ == "__main__":
    main()
