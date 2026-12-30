# -*- coding: utf-8 -*-
"""把 assets/materials/materials-data.json 注入 src/jianying.user.js 的 MATERIAL_DATA。"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "assets", "materials", "materials-data.json")
JS = os.path.join(ROOT, "src", "jianying.user.js")
START = "// __MATERIAL_DATA_BEGIN__"
END = "// __MATERIAL_DATA_END__"


def main():
    data = json.load(open(DATA, encoding="utf-8"))
    src = open(JS, encoding="utf-8").read()
    assert START in src and END in src, "未找到素材数据注入标记"
    pat = re.compile(re.escape(START) + r"\s*const MATERIAL_DATA = .*?;\s*" + re.escape(END), re.S)
    replacement = START + "\n  const MATERIAL_DATA = " + json.dumps(data, separators=(",", ":")) + ";\n  " + END
    new_src, n = pat.subn(lambda _: replacement, src, count=1)
    assert n == 1, "注入失败"
    with open(JS, "w", encoding="utf-8", newline="\n") as f:
        f.write(new_src)
    print("注入完成：%d 张 WebP, jianying.user.js=%d B" % (len(data), len(new_src.encode("utf-8"))))


if __name__ == "__main__":
    main()
