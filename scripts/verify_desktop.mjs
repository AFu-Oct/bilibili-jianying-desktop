// 通过 CDP 验证桌面版贴纸栏：分区、固定尺寸排列、随机重排、拖拽上轨、截图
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

await evalJs(`document.querySelector('.jy-tab[data-tab="sticker"]').click()`);
await new Promise(r => setTimeout(r, 500));
const state = await evalJs(`(() => {
  const g = document.getElementById('jy-sticker-grid');
  const items = [...g.querySelectorAll('.jy-sticker')];
  return {
    cats: document.querySelectorAll('.jy-sticker-cat').length,
    symbols: document.querySelectorAll('#jy-sticker-sprite-host symbol').length,
    stickers: items.length,
    cols: getComputedStyle(g).gridTemplateColumns.split(' ').length,
    size: items[0] ? items[0].getBoundingClientRect().width : 0,
    first: items.slice(0, 6).map(e => e.dataset.id).join(','),
    title: document.getElementById('jy-media-title').textContent,
    count: document.getElementById('jy-media-count').textContent,
    tlBody: !!document.getElementById('jy-tl-body')
  };
})()`);
console.log('STICKER TAB:', JSON.stringify(state));

// 点击其他分区，验证随机数量（>=25）与随机排列
const counts = [];
for (let i = 1; i <= 8; i++) {
  await evalJs(`document.querySelectorAll('.jy-sticker-cat')[${i}].click()`);
  await new Promise(r => setTimeout(r, 80));
  counts.push(await evalJs(`document.querySelectorAll('#jy-sticker-grid .jy-sticker').length`));
}
const shuffled = await evalJs(`[...document.querySelectorAll('#jy-sticker-grid .jy-sticker')].slice(0,6).map(e=>e.dataset.id).join(',')`);
console.log('OTHER CATS COUNTS:', counts.join(','), 'min>=25=', Math.min(...counts) >= 25, 'varied=', new Set(counts).size > 1);
console.log('CAT ORDER:', shuffled, 'changed=', shuffled !== state.first);

// 切回第一个分区，确认固定顺序
await evalJs(`document.querySelectorAll('.jy-sticker-cat')[0].click()`);
await new Promise(r => setTimeout(r, 200));
const fixed = await evalJs(`[...document.querySelectorAll('#jy-sticker-grid .jy-sticker')].slice(0,6).map(e=>e.dataset.id).join(',')`);
console.log('CAT1 FIXED:', fixed, 'same=', fixed === state.first);

// 模拟拖拽一个图标到时间线
const drag = await evalJs(`(() => {
  const it = document.querySelector('#jy-sticker-grid .jy-sticker');
  const body = document.getElementById('jy-tl-body');
  const ir = it.getBoundingClientRect(), br = body.getBoundingClientRect();
  const x = ir.left + ir.width/2, y = ir.top + ir.height/2;
  const tx = br.left + 400, ty = br.top + br.height/2;
  const mk = (type, cx, cy, target) => new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientX:cx, clientY:cy, view:window});
  it.dispatchEvent(mk('mousedown', x, y, it));
  window.dispatchEvent(mk('mousemove', tx, ty, body));
  window.dispatchEvent(mk('mouseup', tx, ty, body));
  const clips = [...document.querySelectorAll('#jy-sticker-lane .jy-clip-sticker-add')];
  return { count: clips.length, bg: clips[0] ? getComputedStyle(clips[0]).backgroundColor : '', width: clips[0] ? Math.round(clips[0].getBoundingClientRect().width) : 0, label: clips[0] ? clips[0].textContent : '' };
})()`);
console.log('DRAG TO TIMELINE:', JSON.stringify(drag));

const shot = await call('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(ROOT, 'assets', 'icons', '_desktop_sticker.png'), Buffer.from(shot.result.data, 'base64'));
console.log('SCREENSHOT SAVED');
ws.close();
