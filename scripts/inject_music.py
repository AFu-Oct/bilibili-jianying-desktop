# -*- coding: utf-8 -*-
"""把 assets/music/music-covers.json 注入 src/jianying.user.js 的 MUSIC_DATA。"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "assets", "music", "music-covers.json")
JS = os.path.join(ROOT, "src", "jianying.user.js")
START = "// __MUSIC_DATA_BEGIN__"
END = "// __MUSIC_DATA_END__"


def main():
    data = json.load(open(DATA, encoding="utf-8"))
    src = open(JS, encoding="utf-8").read()
    assert START in src and END in src, "未找到音乐数据注入标记"
    pat = re.compile(re.escape(START) + r"\s*const MUSIC_DATA = .*?;\s*" + re.escape(END), re.S)
    replacement = START + "\n  const MUSIC_DATA = " + json.dumps(data, separators=(",", ":")) + ";\n  " + END
    new_src, n = pat.subn(lambda _: replacement, src, count=1)
    assert n == 1, "注入失败"
    with open(JS, "w", encoding="utf-8", newline="\n") as f:
        f.write(new_src)
    print("注入完成：%d 张封面, jianying.user.js=%d B" % (len(data), len(new_src.encode("utf-8"))))


if __name__ == "__main__":
    main()
