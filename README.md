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
第一个小分区「🎨 水墨国风」固定 192 个、固定顺序；点击其余小分区每次随机显示 25–192 个并重新随机排列。

## 素材大分区（口播 / 产品 / 空镜）
- 三张 8×8 实景精灵图各裁成 64 格，缩至 112×112 WebP（质量 74），共 192 张，合计 450 KB，内联进 JS 约 600 KB。
- 每个小分区固定 64 张、顺序固定不随机；拖到时间线会进入视频轨，从前往后重复平铺，带蓝绿边缘（`#0d5a63 / #1f8e98`）。
- 资源：`assets/materials/manifest.json`、`assets/materials/materials-data.json`
- 脚本：`scripts/build_materials.py` → `scripts/inject_materials.py` → `python build_desktop.py`

## 文本大分区（24 个小分区）
- `贴纸/新建文件夹/` 里的 5 张文字精灵图（`hua_8x8_v1.jpg` 8×8、`q1~q4.jpg` 各 4×4）裁成 128 个透明文字图标，统一 `viewBox="0 0 100 100"`。
- 发光文字矢量化会糊成色块且体积更大（SVG 1012 KB vs WebP 550 KB），因此采用 100×100 WebP（质量 74），内联约 721 KB。
- 小分区 24 个，版权形象已改名（小熊虫→萌系小熊、小刘鸭→可爱鸭子、艾丝乐小兔→软萌小兔、小猪菊苣→粉红小猪、hajimi→搞怪表情）；首个「🧡 我的」固定 128 张顺序排列，其余点击随机显示 25–128 张并重新洗牌。
- 拖拽到时间线进入贴纸轨，与「贴纸」大分区同规则。
- 资源：`assets/text-icons/manifest.json`、`assets/text-icons/text-data.json`、`assets/text-icons/text-icons.svg`（矢量化对比用）
- 脚本：`scripts/build_text_icons.py` → `scripts/inject_text_icons.py` → `python build_desktop.py`

## 转场 / 特效 / 滤镜大分区（各 56 张）
- 三张 8 列 × 7 行精灵图（`transition_8x8.jpg`、`effect_8x8.jpg`、`filter_8x8.jpg`），按逐图拟合的网格裁切并多切掉底部文字带与右下角水印，缩至 112×112 WebP（质量 74），168 张合计 291.7 KB，内联约 405 KB。
- 小分区：转场 17 个、特效 23 个、滤镜 17 个，emoji + 文字；首个分区固定 56 张原顺序，其余点击随机 25–56 张并洗牌。
- 拖放：转场沿用接缝转场（拖到视频轨两个片段接缝处）；特效、滤镜生成独立轨片段，带对应图标与编号。
- 轨道片段背景色（仅影响轨道片段）：滤镜 `#47418b`、特效 `#744a82`、贴纸 `#d69329`、文字 `#9c4937`。
- 资源：`assets/tfx/manifest.json`、`assets/tfx/tfx-data.json`
- 脚本：`scripts/build_tfx.py` → `scripts/inject_tfx.py` → `python build_desktop.py`

## 新增 / 修改图标
1. 把新精灵图放进 `贴纸/`（或调整 `scripts/build_icons.py` 的 `ROWS/COLS` 网格）。
2. 运行 `C:\Users\Administrator\AppData\Local\Programs\Python\Python314\python.exe scripts/build_icons.py`
3. 运行 `python scripts/gen_pages.py` 更新展示页。
4. 运行 `python scripts/inject_stickers.py` 同步到桌面版源码，再运行 `python build_desktop.py` 重编译。

## 依赖
- Python 3.14 + Pillow、numpy、opencv-python、vtracer：`pip install pillow numpy opencv-python vtracer`
- 原图目录 `贴纸/` 只读，脚本不会删除或覆盖原文件。
