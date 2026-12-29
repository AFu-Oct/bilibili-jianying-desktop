# -*- coding: utf-8 -*-
"""编译桌面调试版（WebView2 + WinForms，.NET Framework 4.x 自带 csc 编译器）。

用法：C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\python.exe build_desktop.py
产物：dist\\desktop-debug\\剪映专业版.exe 及依赖 DLL
"""
import io
import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC_JS = os.path.join(ROOT, "src", "jianying.user.js")
PROGRAM_CS = os.path.join(ROOT, "src", "desktop", "Program.cs")
SDK_DIR = os.path.join(ROOT, "desktop", "sdk")
OUT_DIR = os.path.join(ROOT, "dist", "desktop-debug")
CSC = r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
WV2_VERSION = "1.0.4402.50"
EXE_NAME = "剪映专业版.exe"

NEEDED = {
    "Microsoft.Web.WebView2.Core.dll": "lib/net462/Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll": "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.dll": "runtimes/win-x64/native/WebView2Loader.dll",
}


def ensure_sdk():
    missing = [k for k in NEEDED if not os.path.exists(os.path.join(SDK_DIR, k))]
    if not missing:
        return
    os.makedirs(SDK_DIR, exist_ok=True)
    url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/%s/microsoft.web.webview2.%s.nupkg" % (WV2_VERSION, WV2_VERSION)
    print("下载 WebView2 SDK:", url)
    data = urllib.request.urlopen(url, timeout=90).read()
    z = zipfile.ZipFile(io.BytesIO(data))
    for name, member in NEEDED.items():
        with open(os.path.join(SDK_DIR, name), "wb") as f:
            f.write(z.read(member))
    print("SDK 就绪:", SDK_DIR)


def make_ico(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    size = 256
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = int(size * 0.22)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=(0, 193, 205, 255))
    d.polygon([(size * 0.38, size * 0.28), (size * 0.38, size * 0.72), (size * 0.74, size * 0.5)], fill=(255, 255, 255, 255))
    img.save(path, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])


README = """剪映专业版 · 桌面调试版（v1.0.0）
====================================

这是剪映界面风格的 B 站桌面版（仅桌面端，不再提供浏览器扩展 / 脚本版本）。

怎么打开
--------
1. 双击本目录下的 剪映专业版.exe（也可以从桌面快捷方式打开）。
2. 程序会打开一个标题为“剪映专业版”的独立窗口，里面直接是剪映界面风格的 B 站。
3. 首次打开是未登录状态；需要看评论 / 发评论 / 发弹幕时，点顶栏右上角的「登录」按钮，在打开的 B 站登录页扫码登录即可，登录后自动回到剪映界面；不想登录时点登录页右上角「× 关闭登录页」返回首页，无需关闭软件。
4. 退出登录：点击顶栏右上角头像 →「退出登录」，会直接清除本地登录 Cookie 并返回首页，无需再去官网账号页操作。

界面操作
--------
- 左侧小分区：启动时先显示第一个小分区，其余小分区后台预加载并缓存；切换小分区直接显示已加载的预览图，预览图固定不变，只有点「预览图显示数量」左边的「刷新」按钮才会换一批完全不同的视频。
- 「刷新」按钮左边的横竖屏按钮：切换预览图 16:9 横屏 / 9:16 竖屏裁切显示。
- 搜索框：在当前界面内搜索，不刷新页面。
- 点击素材卡片或时间线主轨片段：直接在监视器里切换视频，不刷新页面；播放视频不会改变左侧预览图。
- 模块大小：拖动模块之间的分隔缝隙可调整左栏 / 播放窗口 / 右栏宽度和时间线高度，其余模块自动补位；双击分隔条恢复默认大小，大小自动记住。
- 时间线：右下角滑块或 Ctrl+滚轮缩放；鼠标放在左侧轨道头下边缘上下拖动可调整轨道高度。

查 bug 用的功能
---------------
- F12（或 顶栏“菜单 → 打开开发者工具”）：打开开发者工具，可看 Console 报错和页面元素。
- Alt+Shift+D（或 菜单 → 运行诊断）：打开诊断面板，显示模式、素材数、播放器、时间线、模块大小和最近日志。
  面板里有「复制」按钮，点一下把诊断信息复制下来发给开发者即可定位问题。
- 顶栏可以按住拖动窗口、双击最大化；顶栏右上角的 — □ × 是真实的最小化 / 最大化 / 关闭窗口，窗口四边可拖动缩放。
- 时间线工具栏「导入时间线」：列出本机剪映草稿（也可手动选择草稿文件夹里的 draft_content.json），点击即可按草稿真实轨道、片段、文字和时长显示时间线；只替换时间线，播放仍是当前视频，时间线结尾自动循环，视频片段画面取自当前视频；「切回演示」恢复原演示时间线。
- 运行日志文件：%LOCALAPPDATA%\\JianyingSkin\\desktop-debug.log
- 登录状态和缓存目录：%LOCALAPPDATA%\\JianyingSkin\\WebView2

说明
----
- 这是调试版：默认不开放远程调试端口，只保留 F12 开发者工具方便排查；如需用调试工具连接，可在命令行加参数 `--debug-port` 启动（会开启本机 9222 端口，平时不要加）。
- 依赖系统自带的 Microsoft Edge WebView2 运行时（Win10/11 一般已自带）。
- 只改变页面外观；B 站本身的账号、评论等仍按真实账号生效。
- 脚本边界：不读取 Cookie、不调用 B 站的签名或私有接口、不绕过验证码；搜索、热门、相关推荐、评论均取自页面内 B 站原生页面的显示内容，发评论/弹幕仍由 B 站原生组件提交。
"""


def main():
    if not os.path.exists(CSC):
        raise SystemExit("找不到 csc.exe：" + CSC)
    if not os.path.exists(SRC_JS):
        raise SystemExit("找不到皮肤脚本：" + SRC_JS)
    if not os.path.exists(PROGRAM_CS):
        raise SystemExit("找不到桌面程序源码：" + PROGRAM_CS)

    ensure_sdk()
    ico = os.path.join(ROOT, "desktop", "app.ico")
    make_ico(ico)

    if os.path.isdir(OUT_DIR):
        try:
            shutil.rmtree(OUT_DIR)
        except OSError as e:
            print("清理输出目录失败，改用覆盖模式：", e)
    os.makedirs(OUT_DIR, exist_ok=True)

    exe = os.path.join(OUT_DIR, EXE_NAME)
    core = os.path.join(SDK_DIR, "Microsoft.Web.WebView2.Core.dll")
    winforms = os.path.join(SDK_DIR, "Microsoft.Web.WebView2.WinForms.dll")

    cmd = [
        CSC, "/nologo", "/target:winexe", "/platform:x64", "/optimize+",
        "/out:" + exe,
        "/win32icon:" + ico,
        "/r:System.dll",
        "/r:System.Drawing.dll",
        "/r:System.Web.Extensions.dll",
        "/r:System.Windows.Forms.dll",
        "/r:" + core,
        "/r:" + winforms,
        "/resource:" + SRC_JS + ",jianying.user.js",
        PROGRAM_CS,
    ]
    print("编译中…")
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="gbk", errors="ignore")
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise SystemExit("编译失败")
    if r.stdout.strip():
        print(r.stdout.strip())

    for name in NEEDED:
        shutil.copyfile(os.path.join(SDK_DIR, name), os.path.join(OUT_DIR, name))

    with open(os.path.join(OUT_DIR, "调试说明.txt"), "w", encoding="utf-8-sig", newline="\r\n") as f:
        f.write(README)

    print("编译完成：", exe)
    print("输出目录  :", OUT_DIR)
    for n in sorted(os.listdir(OUT_DIR)):
        print("  ", n, round(os.path.getsize(os.path.join(OUT_DIR, n)) / 1024, 1), "KB")


if __name__ == "__main__":
    main()
