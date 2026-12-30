# -*- coding: utf-8 -*-
"""把 assets/text-icons/text-data.json 内联进 src/jianying.user.js 的标记区间。"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = os.path.join(ROOT, "src", "jianying.user.js")
DATA = os.path.join(ROOT, "assets", "text-icons", "text-data.json")
BEGIN = "// __TEXT_DATA_BEGIN__"
END = "// __TEXT_DATA_END__"


def main():
    src = open(JS, encoding="utf-8").read()
    data = json.load(open(DATA, encoding="utf-8"))
    payload = "const TEXT_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";"
    pat = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END), re.S)
    if not pat.search(src):
        raise SystemExit("未找到 TEXT_DATA 注入标记")
    src = pat.sub(lambda m: BEGIN + "\n  " + payload + "\n  " + END, src, count=1)
    with open(JS, "w", encoding="utf-8") as f:
        f.write(src)
    print("injected", len(data), "icons,", len(payload), "chars")


if __name__ == "__main__":
    main()
