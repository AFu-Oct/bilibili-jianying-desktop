// 采样点击主轨道过程中的瞬态布局变化（抖动）
const list = await (await fetch('http://127.0.0.1:9222/json')).json();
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
async function testAt(label, pt) {
  await evalJs(`(() => {
    window.__samples = [];
    window.__sampling = true;
    const rec = () => {
      if (!window.__sampling) return;
      const tr = Array.from(document.querySelectorAll('.jy-track')).map(e => Math.round(e.getBoundingClientRect().top));
      const cl = Array.from(document.querySelectorAll('.jy-clip')).map(e => Math.round(e.getBoundingClientRect().top));
      const sc = document.getElementById('jy-tl-scroll');
      const box = (id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; };
      const geo = { body: box('jy-tl-body'), tracks: box('jy-tracks'), ruler: box('jy-ruler-row'), foot: box('jy-tl-foot'), scroll: sc ? [sc.scrollTop, sc.scrollLeft] : null, rect: (() => { const e=document.querySelector('.jy-select-rect'); return e ? e.getBoundingClientRect().height : null; })() };
      const s = window.__samples[window.__samples.length - 1];
      const key = JSON.stringify([tr,cl,geo]);
      if (!s || s.key !== key) window.__samples.push({ key, tr, cl, geo });
      requestAnimationFrame(rec);
    };
    requestAnimationFrame(rec);
  })()`);
  await delay(60);
  await mouse('mousePressed', pt.x, pt.y);
  await delay(80);
  await mouse('mouseReleased', pt.x, pt.y);
  await delay(180);
  const samples = await evalJs(`(() => { window.__sampling = false; return window.__samples; })()`);
  console.log(label, JSON.stringify(samples));
}

const pts = await evalJs(`(() => {
  const clip = document.querySelector('.jy-clip')?.getBoundingClientRect();
  const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
  const head = document.querySelector('.jy-track-head')?.getBoundingClientRect();
  return {
    clip: clip ? { x: clip.left + Math.min(40, clip.width / 2), y: clip.top + clip.height / 2 } : null,
    laneBlank: lane ? { x: lane.right - 30, y: lane.top + lane.height / 2 } : null,
    headBlank: head ? { x: head.left + 35, y: head.top + head.height / 2 } : null
  };
})()`);
console.log('PTS', JSON.stringify(pts));
for (const k of ['clip', 'laneBlank', 'headBlank']) if (pts[k]) await testAt(k, pts[k]);
ws.close();
