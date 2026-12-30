// 验证：右边缘拉长超过当前区域时即时扩展画布（单次拖动可连续拉长）；缩短时画布保持冻结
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
const mouse = (type, x, y, btn = 'left') => call('Input.dispatchMouseEvent', { type, x, y, button: btn, buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function click(x, y) { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await delay(110); }
async function key(k) {
  const code = 'Key' + k.toUpperCase(), vk = k.toUpperCase().charCodeAt(0);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  await delay(140);
}
const snap = () => evalJs(`(() => {
  const cs = Array.from(document.querySelectorAll('.jy-clip'));
  const c = cs.find(x => x.classList.contains('jy-clip-audio')) || cs[0];
  const content = document.querySelector('#jy-tl-content').getBoundingClientRect().width;
  const ruler = document.querySelector('#jy-ruler');
  const ticks = ruler ? ruler.querySelectorAll('.jy-tick:not(.minor)').length : 0;
  const cr = c ? c.getBoundingClientRect() : null;
  return { dur: c ? +(c.dataset.dur) : 0, liveW: cr ? Math.round(cr.width) : 0,
           contentW: Math.round(content), ticks,
           info: document.querySelector('#jy-tl-info')?.textContent };
})()`);

await call('Page.reload', { ignoreCache: true });
await delay(1600);
await evalJs(`document.querySelector('#jy-tl-add-btn').click()`); await delay(150);
await evalJs(`document.querySelector('#jy-tabs .jy-tab[data-tab="music"]').click()`); await delay(150);
await evalJs(`document.querySelectorAll('.jy-folders .jy-sticker-cat')[1].click()`); await delay(150);
const add = await evalJs(`(() => { const b=document.querySelector('#jy-audio-grid .jy-audio-add'); const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await click(add.x, add.y);
// 播放轴移到音频中点并 W 保留左半，形成有尾部余量的可延长片段
const pos = await evalJs(`(() => { const c=document.querySelector('.jy-clip-audio'); const r=c.getBoundingClientRect(); return {x:r.left+r.width*0.4,y:document.querySelector('.jy-ruler').getBoundingClientRect().top+10}; })()`);
await click(pos.x, pos.y);
const mid = await evalJs(`(() => { const c=document.querySelector('.jy-clip-audio'); const r=c.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await click(mid.x, mid.y);
await key('w');
console.log('BASE:', JSON.stringify(await snap()));

const h = await evalJs(`(() => { const h=document.querySelector('.jy-clip-audio .jy-clip-handle.r'); const r=h.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await mouse('mouseMoved', h.x, h.y);
await mouse('mousePressed', h.x, h.y);
const samples = [];
for (let i = 1; i <= 60; i++) {
  await mouse('mouseMoved', h.x + i * 22, h.y);
  await delay(16);
  if (i % 10 === 0) samples.push({ step: i, ...(await snap()) });
}
await mouse('mouseReleased', h.x + 60 * 22, h.y);
await delay(220);
console.log('EXTEND SAMPLES (single drag):');
samples.forEach(s => console.log('  ', JSON.stringify(s)));
console.log('AFTER RELEASE:', JSON.stringify(await snap()));

// 缩短：拖动中画布宽度/时长信息应保持不变，松手后更新
const h2 = await evalJs(`(() => { const h=document.querySelector('.jy-clip-audio .jy-clip-handle.r'); const r=h.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
const beforeShrink = await snap();
await mouse('mouseMoved', h2.x, h2.y);
await mouse('mousePressed', h2.x, h2.y);
await mouse('mouseMoved', h2.x - 240, h2.y); await delay(40);
await mouse('mouseMoved', h2.x - 420, h2.y); await delay(80);
const duringShrink = await snap();
await mouse('mouseReleased', h2.x - 420, h2.y); await delay(220);
const afterShrink = await snap();
console.log('SHRINK BEFORE:', JSON.stringify(beforeShrink));
console.log('SHRINK DURING:', JSON.stringify(duringShrink));
console.log('SHRINK AFTER :', JSON.stringify(afterShrink));
ws.close();
