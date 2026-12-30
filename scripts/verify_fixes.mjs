// 验证四项修复：点击不抖动 / 反复框选 / 素材粗蓝绿边 / 文本贴纸分轨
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
async function mouse(type, x, y) {
  await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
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

// 1) 先加两条视频素材，制造多片段场景
await evalJs(`(() => { document.querySelector('#jy-tabs .jy-tab[data-tab="media"]')?.click(); })()`);
await delay(150);
for (let i = 0; i < 2; i++) {
  const pts = await evalJs(`(() => {
    const cards = document.querySelectorAll('.jy-card');
    const c = cards[${i}]?.getBoundingClientRect();
    const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
    if (!c || !lane) return null;
    return { x0: c.left + c.width / 2, y0: c.top + c.height / 2, x1: lane.left + 120 + ${i} * 200, y1: lane.top + lane.height / 2 };
  })()`);
  if (pts) await drag(pts.x0, pts.y0, pts.x1, pts.y1, 10);
}
console.log('AFTER VIDEO', JSON.stringify(await evalJs(`(() => Array.from(document.querySelectorAll('.jy-track')).map(t=>({kind:t.className.replace('jy-track ',''),top:Math.round(t.getBoundingClientRect().top),clips:t.querySelectorAll('.jy-clip').length})))()`)));

// 2) 抖动：点击主轨空白与片段，采样每帧所有轨道 top
async function jitterTest(label, getPt) {
  await evalJs(`(() => {
    window.__tops = []; window.__rec = true;
    const f = () => { if (!window.__rec) return; window.__tops.push(Array.from(document.querySelectorAll('.jy-track')).map(e=>Math.round(e.getBoundingClientRect().top)).join(',')); requestAnimationFrame(f); };
    requestAnimationFrame(f);
  })()`);
  await delay(50);
  const pt = await evalJs(getPt);
  if (pt) { await mouse('mousePressed', pt.x, pt.y); await delay(60); await mouse('mouseReleased', pt.x, pt.y); await delay(120); }
  const tops = await evalJs(`(() => { window.__rec = false; return Array.from(new Set(window.__tops)); })()`);
  console.log('JITTER', label, JSON.stringify({ pt, stable: tops.length === 1, distinctTopSets: tops }));
}
await jitterTest('laneBlank', `(() => { const l=document.querySelector('.jy-track-lane').getBoundingClientRect(); const c=document.querySelector('.jy-clip')?.getBoundingClientRect(); return { x: c ? Math.max(l.left+20, c.right+40) : l.right-30, y: l.top + l.height/2 }; })()`);
await jitterTest('clip', `(() => { const c=document.querySelector('.jy-clip').getBoundingClientRect(); return { x: c.left+Math.min(30,c.width/2), y: c.top+c.height/2 }; })()`);

// 3) 反复框选：分别从轨道上方空白区与 lane 内起拖，验证 10 次均生效且预览轴不动
for (let i = 0; i < 10; i++) {
  const fromTopBlank = i % 2 === 0;
  const box = await evalJs(`(() => {
    const tr = document.getElementById('jy-tracks').getBoundingClientRect();
    const lane = document.querySelector('.jy-track-lane').getBoundingClientRect();
    const clips = Array.from(document.querySelectorAll('.jy-clip')).map(e => e.getBoundingClientRect());
    const x0 = lane.left + 8;
    const y0 = ${fromTopBlank} ? tr.top + 10 : lane.top + 10;
    const x1 = clips.length ? Math.max(lane.left + 260, clips[clips.length-1].right + 40) : lane.left + 300;
    const y1 = lane.bottom - 2;
    const hit = document.elementFromPoint(x0, y0);
    return { x0, y0, x1, y1, hit: hit ? hit.className : null };
  })()`);
  const before = await evalJs(`document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress')`);
  await mouse('mouseMoved', box.x0, box.y0);
  await mouse('mousePressed', box.x0, box.y0);
  await mouse('mouseMoved', (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
  await mouse('mouseMoved', box.x1, box.y1);
  const rect = await evalJs(`!!document.querySelector('.jy-select-rect')`);
  await mouse('mouseReleased', box.x1, box.y1);
  await delay(60);
  const res = await evalJs(`(() => ({ sel: document.querySelectorAll('.jy-clip-selected').length, progress: document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress') }))()`);
  console.log(`BOX ${i + 1} from=${fromTopBlank ? 'topBlank' : 'lane'}`, JSON.stringify({ hit: box.hit, rect, sel: res.sel, progressUnchanged: before === res.progress }));
}

// 4) 素材分区：拖入视频轨，验证上下蓝绿粗边
await evalJs(`(() => { document.querySelector('#jy-tabs .jy-tab[data-tab="material"]')?.click(); })()`);
await delay(200);
const matPts = await evalJs(`(() => {
  const m = document.querySelector('.jy-material')?.getBoundingClientRect();
  const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
  if (!m || !lane) return null;
  return { x0: m.left + m.width/2, y0: m.top + m.height/2, x1: lane.left + 40, y1: lane.top + lane.height/2 };
})()`);
if (matPts) await drag(matPts.x0, matPts.y0, matPts.x1, matPts.y1, 10);
console.log('MATERIAL', JSON.stringify(await evalJs(`(() => {
  const el = document.querySelector('.jy-clip-material');
  if (!el) return null;
  const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  const size = cs.backgroundSize;
  const pct = parseFloat(size.split(' ').pop());
  const band = isFinite(pct) ? Math.round(r.height * (1 - pct/100) / 2) : null;
  return { bgColor: cs.backgroundColor, bgSize: size, bgPos: cs.backgroundPosition, bgRepeat: cs.backgroundRepeat, clipH: Math.round(r.height), bandPx: band, trackH: Math.round(el.closest('.jy-track').getBoundingClientRect().height) };
})()`)));

// 5) 文本与贴纸分轨
for (const [tab, name] of [['text', 'TEXT'], ['sticker', 'STICKER']]) {
  await evalJs(`(() => { document.querySelector('#jy-tabs .jy-tab[data-tab="${tab}"]')?.click(); })()`);
  await delay(220);
  const pts = await evalJs(`(() => {
    const it = document.querySelector('.jy-sticker')?.getBoundingClientRect();
    const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
    if (!it || !lane) return null;
    return { x0: it.left + it.width/2, y0: it.top + it.height/2, x1: lane.left + 35, y1: lane.top + lane.height/2 };
  })()`);
  if (pts) await drag(pts.x0, pts.y0, pts.x1, pts.y1, 10);
  console.log(name, JSON.stringify(await evalJs(`(() => Array.from(document.querySelectorAll('.jy-track')).map(t=>({kind:t.className.replace('jy-track ',''),clips:Array.from(t.querySelectorAll('.jy-clip')).map(c=>c.className.replace('jy-clip ',''))})))()`)));
}
console.log('MIXED CHECK', JSON.stringify(await evalJs(`(() => {
  const bad = Array.from(document.querySelectorAll('.jy-track')).filter(t => {
    const k = Array.from(t.querySelectorAll('.jy-clip')).map(c => c.kind || (c.classList.contains('jy-clip-text') && !c.classList.contains('jy-clip-sticker') ? 'text' : c.classList.contains('jy-clip-sticker') ? 'sticker' : 'other'));
    return k.includes('text') && k.includes('sticker');
  }).length;
  const textTracks = Array.from(document.querySelectorAll('.jy-track')).filter(t => t.className.includes('jy-track-text')).length;
  const stickerTracks = Array.from(document.querySelectorAll('.jy-track')).filter(t => t.className.includes('jy-track-sticker')).length;
  return { mixedTracks: bad, textTracks, stickerTracks };
})()`)));
ws.close();
