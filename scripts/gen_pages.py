# -*- coding: utf-8 -*-
"""生成独立响应式展示页 index.html 与 README.md（内联 sprite，file:// 可直接打开）。"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "assets", "icons")

CATS = [
    ("🎨", "水墨喵喵"), ("🎄", "圣诞"), ("🐶", "小刘鸭"), ("👍", "互动"),
    ("🎉", "新年"), ("😜", "遮挡"), ("🐝", "小熊虫"), ("❄️", "冬日"),
    ("🐰", "艾丝乐小兔"), ("🛍️", "电商"), ("📹", "vlog"), ("😜", "小猪嘟嘟"),
    ("😊", "情绪"), ("🎊", "节日"), ("🖼️", "边框"), ("✍️", "手写字"),
    ("😎", "hajimi"), ("🍁", "秋日"), ("🏃", "运动"), ("✈️", "旅行"), ("❤️", "浪漫"),
]


def main():
    sprite = open(os.path.join(ICON_DIR, "icons.svg"), encoding="utf-8").read()
    manifest = json.load(open(os.path.join(ICON_DIR, "manifest.json"), encoding="utf-8"))
    ids = [e["id"] for e in manifest["icons"]]
    cats_js = json.dumps(CATS, ensure_ascii=False)
    ids_js = json.dumps(ids)

    html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>贴纸 · 192 图标</title>
<style>
  :root { --size: 56px; --gap: 6px; --pad: 8px; }
  * { box-sizing: border-box; }
  body { margin: 0; height: 100vh; display: flex; flex-direction: column; background: #1b1b1b; color: #ddd; font: 12px/1.4 "Microsoft YaHei", sans-serif; overflow: hidden; }
  .bar { height: 34px; flex: none; display: flex; align-items: center; gap: 12px; padding: 0 12px; background: #2b2b2b; border-bottom: 1px solid #171717; }
  .bar b { color: #00c1cd; font-size: 13px; }
  .bar span { color: #888; }
  .main { flex: 1; min-height: 0; display: flex; }
  .cats { width: 132px; flex: none; padding: 6px; overflow-y: auto; background: #202020; border-right: 1px solid #171717; display: flex; flex-direction: column; gap: 2px; }
  .cat { height: 30px; flex: none; border: 0; border-radius: 5px; background: transparent; color: #b4b4b4; font: 12px/30px inherit; text-align: left; padding: 0 8px; display: flex; align-items: center; gap: 7px; cursor: pointer; white-space: nowrap; }
  .cat:hover { background: #2f2f2f; color: #eee; }
  .cat.active { background: #333; color: #00c1cd; }
  .cat i { font-style: normal; font-size: 15px; flex: none; }
  .stage { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 8px; }
  .grid { display: grid; grid-template-columns: repeat(5, var(--size)); grid-auto-rows: var(--size); gap: var(--gap); align-content: start; overflow-y: auto; }
  .item { width: var(--size); height: var(--size); border-radius: 6px; background: #242424; display: flex; align-items: center; justify-content: center; cursor: grab; user-select: none; }
  .item:hover { background: #303030; box-shadow: inset 0 0 0 1px #555; }
  .item svg { width: 100%; height: 100%; pointer-events: none; }
  .drag { position: fixed; z-index: 99; width: var(--size); height: var(--size); pointer-events: none; opacity: .85; filter: drop-shadow(0 5px 10px #000); }
  .tl { height: 92px; flex: none; background: #232323; border-top: 1px solid #171717; display: flex; flex-direction: column; }
  .tl-head { height: 26px; padding: 0 12px; display: flex; align-items: center; gap: 8px; color: #888; border-bottom: 1px solid #171717; }
  .tl-head em { font-style: normal; color: #b28a20; }
  .tl-lane { flex: 1; position: relative; overflow: hidden; background: #1a1a1a; }
  .tl-lane.over { outline: 1px dashed #b28a20; outline-offset: -2px; }
  .clip { position: absolute; top: 4px; bottom: 4px; background: #6f5512; border: 1px solid #b28a20; color: #ffefc2; border-radius: 4px; display: flex; align-items: center; gap: 4px; padding: 0 6px; font-size: 10px; }
  .clip svg { width: 18px; height: 18px; flex: none; }
</style>
</head>
<body>
__SPRITE__
<div class="bar"><b>贴纸</b><span id="info"></span><span>拖到下方时间线生成暗黄片段</span></div>
<div class="main">
  <nav class="cats" id="cats"></nav>
  <div class="stage"><div class="grid" id="grid"></div></div>
</div>
<div class="tl">
  <div class="tl-head"><em>贴纸轨道</em><span id="tl-info">把图标拖到下方轨道</span></div>
  <div class="tl-lane" id="lane"></div>
</div>
<script>
const CATS = __CATS__;
const IDS = __IDS__;
const SIZE = 56, GAP = 6, PAD = 8, MIN_COUNT = 25;
let curCat = 0, order = IDS.slice(), dragEl = null, dragId = null;
const catsEl = document.getElementById('cats'), grid = document.getElementById('grid');
const lane = document.getElementById('lane'), info = document.getElementById('info');

function randomOrder() {
  const r = IDS.slice();
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  const count = MIN_COUNT + Math.floor(Math.random() * (r.length - MIN_COUNT + 1));
  return r.slice(0, count);
}
function renderCats() {
  catsEl.innerHTML = CATS.map(([emoji, label], i) =>
    `<button class="cat${i === curCat ? ' active' : ''}" data-i="${i}"><i>${emoji}</i><span>${label}</span></button>`).join('');
}
function renderGrid() {
  const stage = grid.parentElement;
  const availW = Math.max(0, stage.clientWidth - PAD * 2);
  const availH = Math.max(0, stage.clientHeight - PAD * 2);
  const cols = Math.max(1, Math.floor((availW + GAP) / (SIZE + GAP)));
  const rows = Math.max(1, Math.floor((availH + GAP) / (SIZE + GAP)));
  grid.style.gridTemplateColumns = `repeat(${cols}, ${SIZE}px)`;
  grid.style.maxHeight = (rows * (SIZE + GAP) - GAP) + 'px';
  grid.innerHTML = order.map(id =>
    `<div class="item" data-id="${id}" title="${id}"><svg viewBox="0 0 100 100"><use href="#${id}"/></svg></div>`).join('');
  info.textContent = `${CATS[curCat][0]} ${CATS[curCat][1]} · ${cols} 列 × ${rows} 行 · 共 ${order.length} 个（${curCat === 0 ? '固定顺序' : '随机排列'}）`;
}
catsEl.addEventListener('click', e => {
  const b = e.target.closest('.cat'); if (!b) return;
  curCat = Number(b.dataset.i);
  order = curCat === 0 ? IDS.slice() : randomOrder();
  renderCats(); renderGrid();
});
grid.addEventListener('mousedown', e => {
  const it = e.target.closest('.item'); if (!it || e.button !== 0) return;
  e.preventDefault();
  dragId = it.dataset.id;
  const ghost = document.createElement('div');
  ghost.className = 'drag';
  ghost.innerHTML = `<svg viewBox="0 0 100 100"><use href="#${dragId}"/></svg>`;
  ghost.style.left = (e.clientX - SIZE / 2) + 'px';
  ghost.style.top = (e.clientY - SIZE / 2) + 'px';
  document.body.appendChild(ghost);
  dragEl = ghost;
  const lr = lane.getBoundingClientRect();
  const onMove = ev => {
    ghost.style.left = (ev.clientX - SIZE / 2) + 'px';
    ghost.style.top = (ev.clientY - SIZE / 2) + 'px';
    lane.classList.toggle('over', ev.clientY >= lr.top && ev.clientY <= lr.bottom);
  };
  const onUp = ev => {
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    ghost.remove(); dragEl = null;
    lane.classList.remove('over');
    if (ev.clientY >= lr.top && ev.clientY <= lr.bottom) addClip(dragId, ev.clientX - lr.left);
  };
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
});
function addClip(id, x) {
  const el = document.createElement('div');
  el.className = 'clip';
  el.style.left = Math.max(0, Math.min(lane.clientWidth - 80, x - 30)) + 'px';
  el.innerHTML = `<svg viewBox="0 0 100 100"><use href="#${id}"/></svg><span>${id}</span>`;
  lane.appendChild(el);
  document.getElementById('tl-info').textContent = '已添加 ' + id + ' · 共 ' + lane.children.length + ' 个片段';
}
new ResizeObserver(() => renderGrid()).observe(grid.parentElement);
renderCats(); renderGrid();
</script>
</body>
</html>
"""
    sprite = sprite.replace("<svg xmlns=", '<svg aria-hidden="true" width="0" height="0" style="position:absolute;overflow:hidden" xmlns=', 1)
    html = (html.replace("__SPRITE__", sprite)
                .replace("__CATS__", cats_js)
                .replace("__IDS__", ids_js))
    with open(os.path.join(ROOT, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)

    readme = """# 贴纸图标资源（192 个通用矢量图标）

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
2. 运行 `C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\python.exe scripts/build_icons.py`
3. 运行 `python scripts/gen_pages.py` 更新展示页。
4. 运行 `python scripts/inject_stickers.py` 同步到桌面版源码，再运行 `python build_desktop.py` 重编译。

## 依赖
- Python 3.14 + Pillow、numpy、opencv-python、vtracer：`pip install pillow numpy opencv-python vtracer`
- 原图目录 `贴纸/` 只读，脚本不会删除或覆盖原文件。
"""
    with open(os.path.join(ROOT, "README.md"), "w", encoding="utf-8") as f:
        f.write(readme)
    print("index.html=%d B README.md=%d B ids=%d" % (
        os.path.getsize(os.path.join(ROOT, "index.html")),
        os.path.getsize(os.path.join(ROOT, "README.md")), len(ids)))


if __name__ == "__main__":
    main()
