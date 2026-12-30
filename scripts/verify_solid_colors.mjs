// 验证：素材大分区「纯色」小分区 104 个色块、纯黑/纯白、拖入轨道后整块纯色且显示内部 ID
let list = null;
for (let i = 0; i < 60 && !list; i++) {
  try { list = await (await fetch('http://127.0.0.1:9222/json')).json(); }
  catch (e) { await new Promise(r => setTimeout(r, 500)); }
}
if (!list) throw new Error('debug port 9222 not ready');
const page = list.find(x => x.type === 'page');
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
const mouse = (type, x, y) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function drag(x0, y0, x1, y1) {
  await mouse('mouseMoved', x0, y0);
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10); await delay(16); }
  await mouse('mouseReleased', x1, y1);
  await delay(180);
}

await call('Page.reload', { ignoreCache: true });
await delay(1600);
for (let i = 0; i < 40; i++) {
  if (await evalJs(`!!document.querySelector('#jy-tl-add-btn') && !!document.querySelector('#jy-tabs .jy-tab[data-tab="material"]')`)) break;
  await delay(250);
}
await delay(300);
await evalJs(`document.querySelector('#jy-tl-add-btn').click()`); await delay(150);
await evalJs(`document.querySelector('#jy-tabs .jy-tab[data-tab="material"]').click()`); await delay(150);
const cats = await evalJs(`Array.from(document.querySelectorAll('.jy-folders .jy-sticker-cat')).map(b=>b.textContent)`);
console.log('CATEGORIES:', JSON.stringify(cats));
await evalJs(`Array.from(document.querySelectorAll('.jy-folders .jy-sticker-cat')).find(b=>b.textContent.includes('纯色')).click()`); await delay(180);
const grid = await evalJs(`(() => {
  const els = Array.from(document.querySelectorAll('#jy-material-grid .jy-material'));
  const color = id => els.find(e=>e.dataset.id===id)?.style.background;
  return { count: els.length, first: els[0]?.dataset.id, last: els[els.length-1]?.dataset.id,
    grays: ['mat-solid-097','mat-solid-098','mat-solid-099','mat-solid-100','mat-solid-101','mat-solid-102','mat-solid-103','mat-solid-104'].map(color),
    title: els[0]?.title, hexInTitle: /#/.test(els[0]?.title || '') };
})()`);
console.log('GRID:', JSON.stringify(grid));

// 拖入纯白与纯黑
const lane = await evalJs(`(() => { const r=document.querySelector('.jy-track-lane').getBoundingClientRect(); return {x:r.left+20,y:r.top+r.height/2}; })()`);
for (const id of ['mat-solid-104', 'mat-solid-097']) {
  const pts = await evalJs(`(() => { const e=document.querySelector('#jy-material-grid .jy-material[data-id="${id}"]'); e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
  await delay(80);
  await drag(pts.x, pts.y, lane.x, lane.y);
}
console.log('CLIPS:', JSON.stringify(await evalJs(`(() => Array.from(document.querySelectorAll('.jy-clip-solid')).map(c => ({
  label: c.querySelector('.jy-clip-label')?.textContent,
  bg: getComputedStyle(c).backgroundColor,
  bgImg: getComputedStyle(c).backgroundImage,
  title: c.title
})))()`)));
ws.close();
