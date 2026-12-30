// 复现：点击主轨抖动 + 多次拖框多选失效
let list = null;
for (let i = 0; i < 40 && !list; i++) {
  try { list = await (await fetch('http://127.0.0.1:9222/json')).json(); }
  catch (e) { await new Promise(r => setTimeout(r, 500)); }
}
if (!list) throw new Error('debug port 9222 not ready');
const page = list.find(x => x.type === 'page' && x.url.includes('bilibili.com'));
if (!page) throw new Error('no bilibili page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const waiters = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } };
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const call = (method, params = {}) => new Promise(res => { const id = ++seq; waiters.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
async function evalJs(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}
const delay = (ms) => new Promise(r => setTimeout(r, ms));
async function mouse(type, x, y, button = 'left') {
  await call('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
}
async function drag(x0, y0, x1, y1, steps = 8) {
  await mouse('mouseMoved', x0, y0);
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= steps; i++) {
    await mouse('mouseMoved', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps);
    await delay(12);
  }
  await mouse('mouseReleased', x1, y1);
  await delay(120);
}

const snap = () => evalJs(`(() => ({
  tracks: Array.from(document.querySelectorAll('.jy-track')).map(el => ({ kind: el.className.replace('jy-track ',''), top: Math.round(el.getBoundingClientRect().top), h: Math.round(el.getBoundingClientRect().height) })),
  clips: Array.from(document.querySelectorAll('.jy-clip')).map(el => ({ kind: el.className.replace('jy-clip ',''), top: Math.round(el.getBoundingClientRect().top), left: Math.round(el.getBoundingClientRect().left), w: Math.round(el.getBoundingClientRect().width) })),
  sel: document.querySelectorAll('.jy-clip-selected').length,
  progress: document.getElementById('jy-tl-body')?.style.getPropertyValue('--jy-progress'),
  rect: !!document.querySelector('.jy-select-rect'),
  floats: document.querySelectorAll('.jy-clip-float').length
}))()`);

console.log('INIT', JSON.stringify(await snap()));
console.log('GEOM', JSON.stringify(await evalJs(`(() => {
  const tr=document.getElementById('jy-tracks').getBoundingClientRect();
  const lane=document.querySelector('.jy-track-lane')?.getBoundingClientRect();
  const card=document.querySelector('.jy-card')?.getBoundingClientRect();
  return {tr:{l:tr.left,t:tr.top,r:tr.right,b:tr.bottom},lane:lane?{l:lane.left,t:lane.top,r:lane.right,b:lane.bottom}:null,card:card?{x:card.left+card.width/2,y:card.top+card.height/2}:null};
})()`)));

// 1) 拖一个热门视频卡片到主轨
const geom = await evalJs(`(() => {
  const c=document.querySelector('.jy-card')?.getBoundingClientRect();
  const l=document.querySelector('.jy-track-lane')?.getBoundingClientRect();
  return {card:c?{x:c.left+c.width/2,y:c.top+c.height/2}:null, lane:l?{x:l.left+140,y:l.top+l.height/2}:null};
})()`);
if (geom.card && geom.lane) await drag(geom.card.x, geom.card.y, geom.lane.x, geom.lane.y, 10);
console.log('AFTER ADD VIDEO', JSON.stringify(await snap()));

// 2) 点击主轨片段中心：比较点击前后所有轨道/片段的 top 与轨道数
const before = await snap();
const clipPt = await evalJs(`(() => { const e=document.querySelector('.jy-clip'); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left+Math.min(40,r.width/2),y:r.top+r.height/2}; })()`);
if (clipPt) {
  await mouse('mousePressed', clipPt.x, clipPt.y);
  await mouse('mouseReleased', clipPt.x, clipPt.y);
  await delay(150);
}
const after = await snap();
console.log('CLICK CLIP AT', JSON.stringify(clipPt));
console.log('CLICK BEFORE', JSON.stringify(before));
console.log('CLICK AFTER ', JSON.stringify(after));
console.log('TOP DELTA', JSON.stringify(after.tracks.map((t, i) => (before.tracks[i] ? t.top - before.tracks[i].top : null))));

// 3) 连续 8 次在轨道 lane 内空白区拖框
for (let i = 0; i < 8; i++) {
  const box = await evalJs(`(() => {
    const lane = document.querySelector('.jy-track-lane').getBoundingClientRect();
    const clips = Array.from(document.querySelectorAll('.jy-clip')).map(e => e.getBoundingClientRect());
    const x0 = lane.left + 8;
    const y0 = lane.top + 4;
    const x1 = clips.length ? Math.max(lane.left + 260, clips[0].right + 40) : lane.left + 300;
    const y1 = Math.min(lane.bottom - 2, lane.top + 40);
    const t0 = document.elementFromPoint(x0,y0);
    return { x0, y0, x1, y1, hit0: t0 ? t0.className : null };
  })()`);
  await mouse('mouseMoved', box.x0, box.y0);
  await mouse('mousePressed', box.x0, box.y0);
  await mouse('mouseMoved', (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
  await mouse('mouseMoved', box.x1, box.y1);
  const mid = await evalJs(`(() => ({ rect: !!document.querySelector('.jy-select-rect'), floats: document.querySelectorAll('.jy-clip-float').length }))()`);
  await mouse('mouseReleased', box.x1, box.y1);
  await delay(80);
  const s = await snap();
  console.log(`BOX ${i + 1}`, JSON.stringify({ hit0: box.hit0, rectMid: mid.rect, sel: s.sel, tracks: s.tracks.length, clips: s.clips.length, progress: s.progress }));
}
// 4) 点击 clip 靠近上下边缘（模拟用户点在主轨片段边缘）
for (const dy of [2, -2, 6]) {
  const pt = await evalJs(`(() => { const e=document.querySelector('.jy-clip'); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left+Math.min(40,r.width/2),y:${dy}>0?r.top+${dy}:r.bottom+${dy}}; })()`);
  const b = await snap();
  if (pt) { await mouse('mousePressed', pt.x, pt.y); await mouse('mouseReleased', pt.x, pt.y); await delay(120); }
  const a = await snap();
  console.log('EDGE CLICK dy=' + dy, JSON.stringify({ pt, tracksBefore: b.tracks.length, tracksAfter: a.tracks.length, deltas: a.tracks.map((t, i) => b.tracks[i] ? t.top - b.tracks[i].top : null) }));
}
ws.close();
