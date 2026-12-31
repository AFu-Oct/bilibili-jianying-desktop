# -*- coding: utf-8 -*-
"""编译桌面调试版（WebView2 + WinForms，.NET Framework 4.x 自带 csc 编译器）。

用法：C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\python.exe build_desktop.py
产物：dist\\desktop-debug\\哔剪.exe 及依赖 DLL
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
SRC_JS = os.path.join(ROOT, "src", "bijian.user.js")
PROGRAM_CS = os.path.join(ROOT, "src", "desktop", "Program.cs")
SDK_DIR = os.path.join(ROOT, "desktop", "sdk")
OUT_DIR = os.path.join(ROOT, "dist", "desktop-debug")
CSC = r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
WV2_VERSION = "1.0.4402.50"
EXE_NAME = "哔剪.exe"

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


README = """哔剪 · 桌面调试版（v1.0.1）
====================================

这是 B 站桌面版，带可视化剪辑时间线（仅桌面端，不再提供浏览器扩展 / 脚本版本）。

怎么打开
--------
1. 双击本目录下的 哔剪.exe（也可以从桌面快捷方式打开）。
2. 程序会打开一个标题为“哔剪”的独立窗口，里面是哔剪的 B 站桌面界面。
3. 首次打开是未登录状态；需要看评论 / 发评论 / 发弹幕时，点顶栏右上角的「登录」按钮，在打开的 B 站登录页扫码登录即可，登录后自动回到哔剪界面；不想登录时点登录页右上角「× 关闭登录页」返回首页，无需关闭软件。
4. 退出登录：点击顶栏右上角头像 →「退出登录」，会直接清除本地登录 Cookie 并返回首页，无需再去官网账号页操作。
5. 恢复初始设置：点左上角「菜单 → 恢复初始设置」，确认后清除登录信息、时间线与全部界面记忆，恢复成刚安装时的状态并重新加载。

界面操作
--------
- 左侧小分区：启动时先显示第一个小分区，其余小分区后台预加载并缓存；切换小分区直接显示已加载的预览图，预览图固定不变，只有点「预览图显示数量」左边的「刷新」按钮才会换一批完全不同的视频。
- 「刷新」按钮左边的横竖屏按钮：切换预览图 16:9 横屏 / 9:16 竖屏裁切显示。
- 搜索框：在当前界面内搜索，不刷新页面。
- 点击素材卡片或时间线主轨片段：直接在监视器里切换视频，不刷新页面；播放视频不会改变左侧预览图。
- 播放区：「缩放」按钮左边的喇叭按钮可静音 / 取消静音；顶栏「菜单 → 启动后静音」开启后以后每次启动都自动静音；按 1 左边的 ` / ~ 键切换全屏，全屏后按 Esc 或 ` / ~ 均可退出。
- 模块大小：拖动模块之间的分隔缝隙可调整左栏 / 播放窗口 / 右栏宽度和时间线高度，其余模块自动补位；双击分隔条恢复默认大小，大小自动记住。
- 音乐：「素材」和「文本」之间的「音乐」大分区首个为「音效」（64 个），另有 21 个音乐小分区，每区 16 首、时长随机 2~4 分钟并配 64 张专辑封面之一；按住卡片拖到时间线（鼠标对准片段开头）或点右侧按钮追加，音频片段只能放在主轨下方，波形按实际宽度密集生成；星标可收藏。
- 收藏：「热门」与「素材」之间的「收藏」大分区读取当前登录账号的收藏夹目录，小分区名称与账号自建收藏夹一致；切到「收藏」后顶栏搜索框改为在「全部收藏夹」范围内搜索，结果取自 B 站原生收藏夹页面。
- 时间线：顶部「＋」新建空白时间线并可多标签切换，右键时间线名称可「复制」「重命名」「删除」该时间线，空时间线自带一条「主轨」；主轨及主轨上方只能放非音频素材，主轨下方只能放音频素材，落到不合规区域会自动新建对应类型轨道；从左侧拖动预览图/素材到时间线，拖到轨道主体区即落在该轨，拖到轨道上下边缘或轨间空隙插入新轨道，同轨素材不重叠，也可点卡片「＋」追加；已有片段按住可自由跨轨拖动，拖动中浮在其它素材上层、松手自动避让不重叠；「主轨磁吸」开启时主轨素材按时间顺序紧挨靠左排列，关闭后主轨自由落位且不重叠，不影响其它轨道；「自动吸附」控制非主轨素材开头靠近前一片段结尾时自动贴齐，关闭后保留原始间隔；左上角菜单「快捷键方式」可选 Premiere Pro（分割 Ctrl+K，默认）或 Final Cut Pro X（分割 Ctrl+B），全选 Ctrl+A，复制粘贴均为 Ctrl+C/X/V/D（剪切 Ctrl+X 复制并删除选中片段；粘贴起点在预览轴，多选片段保持复制时的相对时间差与轨道上下关系，若目标位置有重叠则整体平移或新建同结构轨道组，绝不覆盖已有素材）；「自动重复时间线」开启后按原排布循环铺满时间线，重复片段与正常片段一样可选中/拖动/修边/分割/停用/删除，所有改动同步回原片段并联动所有副本，关闭即删除重复片段，自动保存只保存原片段；选中片段后可分割、Q 向左剪辑（删掉预览轴左侧，保留右侧）、W 向右剪辑（删掉预览轴右侧，保留左侧）、修边、停用/启用（右键菜单）、删除（Delete / Backspace）、撤销重做（Ctrl+Z / Ctrl+Shift+Z）；轨道头可锁定（不可选中，斜线覆盖）或隐藏（变暗但仍可选中）；「转场」分区的 56 个转场拖到视频轨两个素材的接缝处添加，可选中删除、拉两端调整长度；「贴纸」「文本」「特效」「滤镜」分区的图标拖到对应轨道生成片段，文本与贴纸分轨不混放，片段分别显示暗黄、砖红、紫红、蓝紫背景；「素材」分区拖到视频轨后图片上下带约轨道高度 1/5 的蓝绿色粗边；时间线全部改动自动保存（新建、删除、重命名、复制、编辑片段等，无需手动点保存），下次打开自动加载；首次打开自带内置预设时间线「时间线02」，删除后自动保存，不会复活；点击时间线空白处定位播放时间，在空白处按住拖动可框选多个素材，上方时间条可定位播放时间；暂停后继续播放（空格键 / 播放按钮）时若预览轴不在可视区，时间线自动横向滚动到预览轴居中，当前缩放下滚不到中心则贴住 0 刻度或末端边界、不改变播放时间；右下角滑块或 Ctrl+滚轮以预览轴为中心缩放（预览轴不在可见区时先移到中间），Alt+滚轮或拖动底部横向滚动条左右平移，普通滚轮在轨道超出可视区时上下滚动；鼠标放在左侧轨道头边缘上下拖动可调整轨道高度（主轨及主轨以上拖上边缘，主轨以下拖下边缘）；时间线末尾保留一段可编辑空白，最右侧素材仍可向右拉长（拖动片段边缘时画布长度保持不变，松开鼠标后才重算）；片段右键菜单超出窗口时自动夹在窗口内并可用滚轮滚动，点击菜单外任意位置即关闭。

查 bug 用的功能
---------------
- F12（或 顶栏“菜单 → 打开开发者工具”）：打开开发者工具，可看 Console 报错和页面元素。
- Alt+Shift+D（或 菜单 → 运行诊断）：打开诊断面板，显示模式、素材数、播放器、时间线、模块大小和最近日志。
  面板里有「复制」按钮，点一下把诊断信息复制下来发给开发者即可定位问题。
- 顶栏可以按住拖动窗口、双击最大化；顶栏右上角的 — □ × 是真实的最小化 / 最大化 / 关闭窗口，窗口四边可拖动缩放。
- 时间线只做视觉剪辑效果，不修改正在播放的视频内容；时间线总时长等于当前视频时长，播放竖线跟随播放进度。未保存过时间线时启动为空轨，播放照常。
- 运行日志文件：%LOCALAPPDATA%\\Bijian\\desktop-debug.log
- 登录状态和缓存目录：%LOCALAPPDATA%\\Bijian\\WebView2

说明
----
- 这是调试版：默认不开放远程调试端口，只保留 F12 开发者工具方便排查；如需用调试工具连接，可在命令行加参数 `--debug-port` 启动（会开启本机 9222 端口，平时不要加）。
- 依赖系统自带的 Microsoft Edge WebView2 运行时（Win10/11 一般已自带）。
- 只改变页面外观；B 站本身的账号、评论等仍按真实账号生效。
- 脚本边界：不读取 Cookie、不调用 B 站的签名或私有接口、不绕过验证码；搜索、热门、收藏、相关推荐、评论均取自页面内 B 站原生页面的显示内容，发评论/弹幕仍由 B 站原生组件提交。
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
        "/resource:" + SRC_JS + ",bijian.user.js",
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
