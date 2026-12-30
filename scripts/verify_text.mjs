// 通过 CDP 验证「文本」大分区小分区、128 图标、随机规则与时间线拖拽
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
await evalJs(`document.querySelector('.jy-tab[data-tab="text"]').click()`);
await new Promise(r => setTimeout(r, 400));
console.log('TEXT TAB:', JSON.stringify(await evalJs(`(() => {
  const g = document.getElementById('jy-sticker-grid');
  const items = [...g.querySelectorAll('.jy-sticker')];
  return {
    cats: [...document.querySelectorAll('.jy-sticker-cat')].map(e=>e.textContent.trim()),
    catCount: document.querySelectorAll('.jy-sticker-cat').length,
    count: items.length, first: items[0]?.dataset.id, last: items[items.length-1]?.dataset.id,
    isWebp: items[0]?.querySelector('img')?.src.startsWith('data:image/webp'),
    headHidden: getComputedStyle(document.querySelector('.jy-media-head')).display === 'none',
    cols: getComputedStyle(g).gridTemplateColumns.split(' ').length,
    size: items[0]?.getBoundingClientRect().width
  };
})()`)));

// 首分区固定顺序，其余随机数量≥25且顺序不同
const samples = [];
for (const i of [1, 2, 1, 0, 0]) {
  await evalJs(`document.querySelectorAll('.jy-sticker-cat')[${i}].click()`);
  await new Promise(r => setTimeout(r, 120));
  samples.push(await evalJs(`(() => {
    const a = [...document.querySelectorAll('#jy-sticker-grid .jy-sticker')];
    return { cat: ${i}, count: a.length, head: a.slice(0,3).map(e=>e.dataset.id).join(',') };
  })()`));
}
console.log('CAT SAMPLES:', JSON.stringify(samples));

// 拖拽一个文本图标到时间线，验证暗黄贴纸轨
const drag = await evalJs(`(() => {
  const it = document.querySelector('#jy-sticker-grid .jy-sticker');
  const body = document.getElementById('jy-tl-body');
  const ir = it.getBoundingClientRect(), br = body.getBoundingClientRect();
  const x = ir.left + ir.width/2, y = ir.top + ir.height/2;
  const tx = br.left + 320, ty = br.top + br.height/2;
  const mk = (type, cx, cy) => new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientX:cx, clientY:cy, view:window});
  it.dispatchEvent(mk('mousedown', x, y));
  window.dispatchEvent(mk('mousemove', x + 20, y - 20));
  window.dispatchEvent(mk('mousemove', tx, ty));
  window.dispatchEvent(mk('mouseup', tx, ty));
  const clip = document.querySelector('.jy-clip-sticker');
  if (!clip) return { ok:false };
  const cs = getComputedStyle(clip);
  return { ok:true, label: clip.title.split('\\n')[0], bg: cs.backgroundColor,
    hasImg: !!clip.querySelector('img'), width: Math.round(clip.getBoundingClientRect().width) };
})()`);
console.log('DRAG TO TIMELINE:', JSON.stringify(drag));

// 切回贴纸栏检查不互相污染
await evalJs(`document.querySelector('.jy-tab[data-tab="sticker"]').click()`);
await new Promise(r => setTimeout(r, 200));
console.log('STICKER STILL OK:', JSON.stringify(await evalJs(`(() => ({
  count: document.querySelectorAll('#jy-sticker-grid .jy-sticker').length,
  hasUse: !!document.querySelector('#jy-sticker-grid .jy-sticker svg use')
}))()`)));

await evalJs(`document.querySelector('.jy-tab[data-tab="text"]').click()`);
await new Promise(r => setTimeout(r, 250));
const shot = await call('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(ROOT, 'assets', 'text-icons', '_verify.png'), Buffer.from(shot.result.data, 'base64'));
console.log('SCREENSHOT SAVED');
ws.close();
