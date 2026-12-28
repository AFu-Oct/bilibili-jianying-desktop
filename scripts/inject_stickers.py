# -*- coding: utf-8 -*-
"""把 assets/icons/icons.svg 内联注入 src/jianying.user.js，随后运行 build_desktop.py 重编译。"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPRITE = os.path.join(ROOT, "assets", "icons", "icons.svg")
JS = os.path.join(ROOT, "src", "jianying.user.js")

START = "// __STICKER_SPRITE_BEGIN__"
END = "// __STICKER_SPRITE_END__"


def main():
    sprite = open(SPRITE, encoding="utf-8").read()
    sprite = sprite.replace("<svg xmlns=", '<svg aria-hidden="true" width="0" height="0" xmlns=', 1)
    src = open(JS, encoding="utf-8").read()
    assert START in src and END in src, "未找到 sprite 注入标记"
    pat = re.compile(re.escape(START) + r"\s*const STICKER_SPRITE = .*?;\s*" + re.escape(END), re.S)
    replacement = START + "\n  const STICKER_SPRITE = " + json.dumps(sprite, ensure_ascii=False) + ";\n  " + END
    new_src, n = pat.subn(lambda _: replacement, src, count=1)
    assert n == 1, "注入失败"
    with open(JS, "w", encoding="utf-8", newline="\n") as f:
        f.write(new_src)
    print("注入完成：sprite=%d B, jianying.user.js=%d B" % (len(sprite.encode("utf-8")), len(new_src.encode("utf-8"))))


if __name__ == "__main__":
    main()
