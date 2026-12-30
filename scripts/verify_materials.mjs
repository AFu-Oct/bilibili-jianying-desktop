// 通过 CDP 验证素材大分区、红框 bug 修复与视频轨重复平铺效果
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const list = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = list.find(x => x.type === 'page' && x.url.includes('bilibili.com'));
if (!page) throw new Error('未找到 B 站主页面');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const waiters = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
function call(method, params = {}) {
  const id = ++seq;
  return new Promise(res => { waiters.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
}
async function evalJs(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}

console.log('TABS:', await evalJs(`[...document.querySelectorAll('.jy-tab span')].map(e=>e.textContent).join(' | ')`));

await evalJs(`document.querySelector('.jy-tab[data-tab="material"]').click()`);
await new Promise(r => setTimeout(r, 400));
console.log('MATERIAL:', JSON.stringify(await evalJs(`(() => {
  const g = document.getElementById('jy-material-grid');
  const items = [...g.querySelectorAll('.jy-material')];
  return {
    cats: [...document.querySelectorAll('.jy-sticker-cat')].map(e=>e.textContent.trim()),
    emojis: [...document.querySelectorAll('.jy-sticker-cat .jy-cat-emoji')].map(e=>e.textContent + ':' + Math.round(e.getBoundingClientRect().width)),
    count: items.length, first: items[0]?.dataset.id, last: items[items.length-1]?.dataset.id,
    isWebp: items[0]?.querySelector('img')?.src.startsWith('data:image/webp'),
    headHidden: getComputedStyle(document.querySelector('.jy-media-head')).display === 'none',
    cols: getComputedStyle(g).gridTemplateColumns.split(' ').length,
    size: items[0]?.getBoundingClientRect().width
  };
})()`)));

// 切换小分区，验证固定 64 张与固定顺序
const orders = {};
for (const i of [1, 2, 0, 1]) {
  await evalJs(`document.querySelectorAll('.jy-sticker-cat')[${i}].click()`);
  await new Promise(r => setTimeout(r, 120));
  const o = await evalJs(`(() => {
    const a = [...document.querySelectorAll('#jy-material-grid .jy-material')];
    return a.length + ':' + a.slice(0,3).map(e=>e.dataset.id).join(',');
  })()`);
  (orders[i] = orders[i] || []).push(o);
}
console.log('FIXED ORDERS:', JSON.stringify(orders));

// 拖一个素材到时间线
const drag = await evalJs(`(() => {
  const it = document.querySelector('#jy-material-grid .jy-material');
  const body = document.getElementById('jy-tl-body');
  const ir = it.getBoundingClientRect(), br = body.getBoundingClientRect();
  const x = ir.left + ir.width/2, y = ir.top + ir.height/2;
  const tx = br.left + 320, ty = br.top + br.height/2;
  const mk = (type, cx, cy) => new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientX:cx, clientY:cy, view:window});
  it.dispatchEvent(mk('mousedown', x, y));
  window.dispatchEvent(mk('mousemove', x + 20, y - 20));
  window.dispatchEvent(mk('mousemove', tx, ty));
  window.dispatchEvent(mk('mouseup', tx, ty));
  const clip = document.querySelector('.jy-clip-material');
  if (!clip) return { ok:false };
  const cs = getComputedStyle(clip);
  const track = clip.closest('.jy-track');
  return {
    ok:true, label: clip.title.split('\\n')[0],
    trackKind: track?.querySelector('.jy-track-lane')?.dataset.kind,
    repeat: cs.backgroundRepeat, size: cs.backgroundSize,
    bg: cs.backgroundColor, border: cs.borderTopColor,
    hasWebp: cs.backgroundImage.includes('data:image/webp'),
    width: Math.round(clip.getBoundingClientRect().width)
  };
})()`);
console.log('DRAG TO VIDEO TRACK:', JSON.stringify(drag));

// 切到文本tab，检查红框残留
await evalJs(`document.querySelector('.jy-tab[data-tab="text"]').click()`);
await new Promise(r => setTimeout(r, 150));
console.log('TEXT TAB HEAD:', JSON.stringify(await evalJs(`(() => ({
  title: document.getElementById('jy-media-title').textContent,
  count: document.getElementById('jy-media-count').textContent,
  visible: getComputedStyle(document.querySelector('.jy-media-head')).display !== 'none'
}))()`)));

// 切到贴纸tab，检查隐藏与随机数量
await evalJs(`document.querySelector('.jy-tab[data-tab="sticker"]').click()`);
await new Promise(r => setTimeout(r, 200));
console.log('STICKER TAB:', JSON.stringify(await evalJs(`(() => ({
  count: document.querySelectorAll('#jy-sticker-grid .jy-sticker').length,
  headHidden: getComputedStyle(document.querySelector('.jy-media-head')).display === 'none',
  title: document.getElementById('jy-media-title').textContent
}))()`)));

await evalJs(`document.querySelector('.jy-tab[data-tab="material"]').click()`);
await new Promise(r => setTimeout(r, 250));
const shot = await call('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(ROOT, 'assets', 'materials', '_verify.png'), Buffer.from(shot.result.data, 'base64'));
console.log('SCREENSHOT SAVED');
ws.close();
