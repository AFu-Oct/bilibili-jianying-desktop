// 验证：音乐大分区图标、音效卡片间距、音乐封面/时长、音频轨波形密度、拉伸不重叠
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
async function evalJs(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}
const delay = (ms) => new Promise(r => setTimeout(r, ms));
await call('Page.reload', { ignoreCache: true });
await delay(1500);
async function mouse(type, x, y) {
  await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
}
async function drag(x0, y0, x1, y1, steps = 10) {
  await mouse('mouseMoved', x0, y0);
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= steps; i++) {
    await mouse('mouseMoved', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps);
    await delay(12);
  }
  await mouse('mouseReleased', x1, y1);
  await delay(180);
}

// 1) 大分区图标
const icon = await evalJs(`(() => {
  const b = document.querySelector('.jy-tab[data-tab="music"]');
  return b ? { html: b.innerHTML.slice(0, 120), hasSvg: !!b.querySelector('svg'), text: b.textContent.trim() } : null;
})()`);
console.log('MUSIC TAB ICON:', JSON.stringify(icon));

// 2) 音效卡片间距
await evalJs(`(() => document.querySelector('.jy-tab[data-tab="music"]')?.click())()`);
await delay(200);
const sfx = await evalJs(`(() => {
  const g = document.querySelector('#jy-audio-grid');
  const st = getComputedStyle(g);
  const cards = Array.from(g.querySelectorAll('.jy-audio-card'));
  const r0 = cards[0]?.getBoundingClientRect(), r1 = cards[1]?.getBoundingClientRect();
  return {
    folders: document.querySelectorAll('.jy-folders .jy-sticker-cat').length,
    firstCat: document.querySelector('.jy-folders .jy-sticker-cat')?.textContent.trim(),
    cards: cards.length,
    gap: st.gap, padding: st.padding, row: st.gridAutoRows,
    cardH: r0 ? Math.round(r0.height) : 0,
    verticalGap: r0 && r1 ? Math.round(r1.top - r0.bottom) : 0,
    coverSvg: !!cards[0]?.querySelector('.jy-audio-cover svg')
  };
})()`);
console.log('SFX GRID:', JSON.stringify(sfx));

// 3) 音乐小分区：封面与时长
await evalJs(`(() => document.querySelectorAll('.jy-folders .jy-sticker-cat')[1]?.click())()`);
await delay(200);
const music = await evalJs(`(() => {
  const cards = Array.from(document.querySelectorAll('#jy-audio-grid .jy-audio-card'));
  return {
    count: cards.length,
    withImg: cards.filter(c => !!c.querySelector('.jy-audio-cover img')).length,
    loaded: cards.filter(c => { const i = c.querySelector('img'); return i && i.complete && i.naturalWidth > 0; }).length,
    metas: cards.slice(0, 4).map(c => c.querySelector('.jy-audio-meta')?.textContent.trim())
  };
})()`);
console.log('MUSIC CAT:', JSON.stringify(music));

// 4) 拖音乐卡片进时间线，检查波形密度
const pts = await evalJs(`(() => {
  const c = document.querySelector('#jy-audio-grid .jy-audio-card')?.getBoundingClientRect();
  const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
  if (!c || !lane) return null;
  return { x0: c.left + c.width / 2, y0: c.top + c.height / 2, x1: lane.left + 100, y1: lane.bottom + 30 };
})()`);
if (pts) await drag(pts.x0, pts.y0, pts.x1, pts.y1);
const wave = await evalJs(`(() => {
  const c = document.querySelector('.jy-clip-audio');
  if (!c) return null;
  const svg = c.querySelector('.jy-wave');
  const path = svg?.querySelector('path');
  const bars = (path?.getAttribute('d') || '').split('M').length - 1;
  const vb = svg?.getAttribute('viewBox');
  const vbW = vb ? +vb.split(' ')[2] : 0;
  return { w: Math.round(c.getBoundingClientRect().width), bars, pitch: bars ? +(vbW / bars).toFixed(2) : 0, vb };
})()`);
console.log('AUDIO WAVE:', JSON.stringify(wave));

// 5) 再追加一个音频片段，测试右侧拉伸不越过下一片段开头
await evalJs(`(() => { const b=document.querySelector('#jy-audio-grid .jy-audio-card .jy-audio-add'); if(!b)return; const r=b.getBoundingClientRect(); b.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,clientX:r.left+r.width/2,clientY:r.top+r.height/2})); })()`);
await delay(180);
const before = await evalJs(`(() => Array.from(document.querySelectorAll('.jy-clip-audio')).map(c => ({id:c.dataset.clip, start:+c.dataset.start, dur:+c.dataset.dur, left:c.getBoundingClientRect().left, right:c.getBoundingClientRect().right})))()`);
console.log('BEFORE TRIM:', JSON.stringify(before));
if (before.length >= 2) {
  const first = before[0], second = before[1];
  const hy = await evalJs(`(() => { const h = document.querySelector('.jy-clip-audio .jy-clip-handle.r'); const r = h.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
  await drag(hy.x, hy.y, Math.max(hy.x + 800, second.right + 500), hy.y, 14);
  const after = await evalJs(`(() => Array.from(document.querySelectorAll('.jy-clip-audio')).map(c => ({id:c.dataset.clip, start:+c.dataset.start, dur:+c.dataset.dur, right:c.getBoundingClientRect().right})))()`);
  console.log('AFTER TRIM:', JSON.stringify(after));
  console.log('OVERLAP:', after.length >= 2 ? (after[0].start + after[0].dur > after[1].start + 1e-3) : 'n/a');
}
ws.close();
