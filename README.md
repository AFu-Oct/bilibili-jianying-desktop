# 贴纸图标资源（192 个通用矢量图标）

## 运行
直接双击 `index.html`，或本地起服务：`python -m http.server 8000` 后访问 `http://localhost:8000/`。
sprite 已内联进页面，`file://` 下无需担心 `<use>` 跨域问题。

## 目录
- `assets/icons/icons.svg`：192 个 `<symbol>` 合并的 SVG sprite（viewBox 均为 `0 0 100 100`）
- `assets/icons/manifest.json`：id、来源图、行列、主色、尺寸
- `scripts/build_icons.py`：从 `贴纸/` 裁剪、矢量化、合并 sprite，并统计 WebP 对比体积
- `scripts/gen_pages.py`：生成 `index.html` 与 `README.md`
- `scripts/inject_stickers.py`：把 sprite 注入 `src/jianying.user.js`，然后 `python build_desktop.py` 重编译

## 排列规则
图标固定尺寸，不随窗口拉伸；列数 = `floor((容器宽 - 内边距) / (图标宽 + 间距))`，行数 = `floor((容器高 - 内边距) / (图标高 + 间距))`。窗口变宽自动多列，变窄自动少列，超出部分滚动。
第一个小分区「🎨 水墨喵喵」固定 192 个、固定顺序；点击其余小分区每次随机显示 25–192 个并重新随机排列。

## 新增 / 修改图标
1. 把新精灵图放进 `贴纸/`（或调整 `scripts/build_icons.py` 的 `ROWS/COLS` 网格）。
2. 运行 `C:\Users\Administrator\AppData\Local\Programs\Python\Python314\python.exe scripts/build_icons.py`
3. 运行 `python scripts/gen_pages.py` 更新展示页。
4. 运行 `python scripts/inject_stickers.py` 同步到桌面版源码，再运行 `python build_desktop.py` 重编译。

## 依赖
- Python 3.14 + Pillow、numpy、opencv-python、vtracer：`pip install pillow numpy opencv-python vtracer`
- 原图目录 `贴纸/` 只读，脚本不会删除或覆盖原文件。
