// 验证：复制粘贴不覆盖同轨或上层轨素材，粘贴片段开头仍在预览轴
let list = null;
for (let i = 0; i < 40 && !list; i++) {
  try { list = await (await fetch('http://127.0.0.1:9222/json')).json(); }
  catch (e) { await new Promise(r => setTimeout(r, 500)); }
}
if (!list) throw new Error('debug port 9222 not ready');
const page = list.find(x => x.type === 'page' && x.url.includes('bilibili.com'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const waiters = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } };
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const call = (method, params = {}) => new Promise(res => { const id = ++seq; waiters.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const delay = (ms) => new Promise(r => setTimeout(r, ms));
async function evalJs(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}
async function key(k, mod = 0) {
  const code = 'Key' + k.toUpperCase();
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), modifiers: mod });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), modifiers: mod });
  await delay(140);
}
const CTRL = 2;
const mouse = (type, x, y) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function drag(x0, y0, x1, y1, n = 8) {
  await mouse('mouseMoved', x0, y0);
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= n; i++) { await mouse('mouseMoved', x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); await delay(12); }
  await mouse('mouseReleased', x1, y1);
  await delay(180);
}
const state = () => evalJs(`(() => {
  const rows = Array.from(document.querySelectorAll('.jy-track')).map((tr, i) => ({
    i, cls: tr.className,
    clips: Array.from(tr.querySelectorAll('.jy-clip')).map(c => ({ s: +c.dataset.start, d: +c.dataset.dur, sel: c.classList.contains('jy-clip-selected') }))
  }));
  const overlaps = [];
  rows.forEach(r => {
    const cs = r.clips.slice().sort((a,b) => a.s - b.s);
    for (let k = 1; k < cs.length; k++) if (cs[k-1].s + cs[k-1].d > cs[k].s + 1e-3) overlaps.push({ row: r.i, a: cs[k-1], b: cs[k] });
  });
  return { rows: rows.filter(r => r.clips.length), overlaps, info: document.querySelector('#jy-tl-info')?.textContent };
})()`);
async function seekTime(sec) {
  // 用 pps 把秒换算成屏幕 x；标尺起点 = lane.left
  const x = await evalJs(`(() => {
    const lane = document.querySelector('.jy-track-lane').getBoundingClientRect();
    const ruler = document.querySelector('.jy-ruler').getBoundingClientRect();
    const pps = parseFloat(getComputedStyle(document.querySelector('#jy-tl-body')).getPropertyValue('--jy-pps')) || 0;
    return null;
  })()`);
  return x;
}
async function seekByClipRatio(ratio) {
  await evalJs(`(() => {
    const c = document.querySelector('.jy-clip'); const r = c.getBoundingClientRect();
    const p = r.left + r.width * ${ratio};
    const y = document.querySelector('.jy-ruler').getBoundingClientRect().top + 10;
    document.querySelector('.jy-ruler').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: p, clientY: y, button: 0 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: p, clientY: y, button: 0 }));
  })()`);
  await delay(120);
}
async function selectFirst() { await evalJs(`(() => document.querySelector('.jy-clip').click())()`); await delay(80); }
async function addMaterialClip() {
  await evalJs(`(() => document.querySelector('#jy-tabs .jy-tab[data-tab="material"]').click())()`);
  await delay(150);
  const pts = await evalJs(`(() => {
    const c = document.querySelector('.jy-material')?.getBoundingClientRect();
    const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
    return c && lane ? { x0: c.left+c.width/2, y0: c.top+c.height/2, x1: lane.left+20, y1: lane.top+lane.height/2 } : null;
  })()`);
  if (pts) await drag(pts.x0, pts.y0, pts.x1, pts.y1);
}

await call('Page.reload', { ignoreCache: true });
for (let i = 0; i < 80; i++) {
  await delay(250);
  if (await evalJs(`!!document.querySelector('#jy-tl-add-btn')`)) break;
}
await evalJs(`(() => document.querySelector('#jy-tl-add-btn').click())()`);
await delay(150);
await addMaterialClip();
console.log('INITIAL:', JSON.stringify(await state()));

await selectFirst();
await key('c', CTRL);
await seekByClipRatio(0.5);
console.log('PLAYHEAD:', (await state()).info);
await key('v', CTRL);
let s = await state();
console.log('PASTE INSIDE CLIP:', JSON.stringify(s));

// 再在已有片段内部粘贴一次：应再开新轨，起点仍在播放头
await seekByClipRatio(0.25);
await key('v', CTRL);
s = await state();
console.log('PASTE AGAIN:', JSON.stringify(s));

// 原地复制也不得覆盖
await selectFirst();
await key('d', CTRL);
s = await state();
console.log('DUPLICATE:', JSON.stringify(s));
ws.close();
