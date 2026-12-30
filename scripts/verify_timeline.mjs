// 通过 CDP 验证新版时间线：空启动、拖入纯色素材、转场、停用、锁定/隐藏、分割、保存、多标签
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
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
  if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await call('Runtime.enable');
function call(method, params = {}) {
  const id = ++seq;
  return new Promise(res => { waiters.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
}
async function evalJs(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}

await evalJs(`localStorage.removeItem('jy_timeline_docs_v1'); location.reload();`);
await new Promise(r => setTimeout(r, 2500));
const initial = await evalJs(`(() => ({
  tabs: document.querySelectorAll('.jy-tl-tab').length,
  tracks: document.querySelectorAll('#jy-tracks .jy-track').length,
  addBtn: !!document.getElementById('jy-tl-add-btn'),
  saveBtn: !!document.getElementById('jy-tl-save-btn'),
  importBtn: !!document.getElementById('jy-tl-import-btn'),
  empty: document.querySelector('.jy-tl-empty')?.textContent || ''
}))()`);
console.log('INITIAL:', JSON.stringify(initial));

// 拖两张预览图进同一条视频轨，第二张紧接第一张
const dragCards = await evalJs(`(() => {
  const cards = [...document.querySelectorAll('#jy-grid .jy-card')];
  const body = document.getElementById('jy-tl-body');
  const br = body.getBoundingClientRect();
  const mk = (type, cx, cy, target) => new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientX:cx, clientY:cy, view:window});
  const firstRow = (document.querySelector('#jy-tracks .jy-track') || document.querySelector('.jy-tl-empty')).getBoundingClientRect();
  const y = firstRow.top + firstRow.height / 2; // 主轨垂直居中，动态取轨道中心
  const drag = (i, tx) => {
    const cr = cards[i].getBoundingClientRect();
    const sx = cr.left + cr.width/2, sy = cr.top + cr.height/2;
    cards[i].dispatchEvent(mk('mousedown', sx, sy, cards[i]));
    window.dispatchEvent(mk('mousemove', sx + 12, sy + 12, window));
    window.dispatchEvent(mk('mousemove', tx, y, window));
    window.dispatchEvent(mk('mouseup', tx, y, window));
  };
  drag(0, br.left + 160);
  const lane = document.querySelector('.jy-track-lane').getBoundingClientRect();
  const pps = (document.getElementById('jy-tl-content').getBoundingClientRect().width - 86) / 60;
  const c0 = document.querySelector('#jy-tracks .jy-clip-video');
  const seam = Number(c0.dataset.start) + Number(c0.dataset.dur);
  drag(1, lane.left + seam * pps + 3);
  const clips = [...document.querySelectorAll('#jy-tracks .jy-clip-video')];
  return {
    tracks: document.querySelectorAll('#jy-tracks .jy-track').length,
    clips: clips.length,
    colors: clips.map(c => c.style.backgroundColor),
    starts: clips.map(c => Number(c.dataset.start)),
    durs: clips.map(c => Number(c.dataset.dur))
  };
})()`);
console.log('DRAG CARDS:', JSON.stringify(dragCards));

// 转场分区
await evalJs(`document.querySelector('.jy-tab[data-tab="transition"]').click()`);
await new Promise(r => setTimeout(r, 200));
const trCat = await evalJs(`(() => ({
  cats: [...document.querySelectorAll('.jy-folder')].map(b=>b.textContent),
  cards: document.querySelectorAll('.jy-transition-card').length,
  thumb: document.querySelector('.jy-transition-card img')?.src.slice(0, 30) || '',
  label: document.querySelector('.jy-transition-card span')?.textContent || ''
}))()`);
console.log('TRANSITION TAB:', JSON.stringify(trCat));

// 转场拖到接缝
const trDrag = await evalJs(`(() => {
  const clips = [...document.querySelectorAll('#jy-tracks .jy-clip-video')];
  if (clips.length < 2) return {err:'need 2 clips'};
  const seam = Number(clips[0].dataset.start) + Number(clips[0].dataset.dur);
  const card = document.querySelector('.jy-transition-card');
  const body = document.getElementById('jy-tl-body');
  const cr = card.getBoundingClientRect(), br = body.getBoundingClientRect();
  const lane = document.querySelector('.jy-track-lane').getBoundingClientRect();
  const pps = (document.getElementById('jy-tl-content').getBoundingClientRect().width - 86) / 60;
  const row = document.querySelector('#jy-tracks .jy-track').getBoundingClientRect();
  const tx = lane.left + seam * pps, ty = row.top + row.height / 2;
  const mk = (type, cx, cy, target) => new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientX:cx, clientY:cy, view:window});
  card.dispatchEvent(mk('mousedown', cr.left + 30, cr.top + 30, card));
  window.dispatchEvent(mk('mousemove', cr.left + 45, cr.top + 45, window));
  window.dispatchEvent(mk('mousemove', tx, ty, window));
  window.dispatchEvent(mk('mouseup', tx, ty, window));
  const tr = document.querySelector('.jy-transition');
  return { transitions: document.querySelectorAll('.jy-transition').length, seam, width: tr ? Math.round(tr.getBoundingClientRect().width) : 0 };
})()`);
console.log('TRANSITION DRAG:', JSON.stringify(trDrag));

// 右键停用 + 锁定/隐藏轨道
const ctx = await evalJs(`(() => {
  const mk = (type, cx, cy, button) => new MouseEvent(type, {bubbles:true, cancelable:true, button, clientX:cx, clientY:cy, view:window});
  let clip = document.querySelector('#jy-tracks .jy-clip-video');
  let r = clip.getBoundingClientRect();
  clip.dispatchEvent(mk('mousedown', r.left+10, r.top+10, 0));
  window.dispatchEvent(mk('mouseup', r.left+10, r.top+10, 0));
  clip = document.querySelector('#jy-tracks .jy-clip-video');
  r = clip.getBoundingClientRect();
  clip.dispatchEvent(mk('contextmenu', r.left+10, r.top+10, 2));
  const menu = document.querySelector('.jy-tl-menu');
  const labels = menu ? [...menu.querySelectorAll('button')].map(b=>b.textContent) : [];
  const disBtn = menu ? [...menu.querySelectorAll('button')].find(b=>b.textContent.includes('停用')) : null;
  if (disBtn) disBtn.click();
  const disabled = document.querySelectorAll('.jy-clip-disabled').length;
  document.querySelector('[data-track-act="lock"]')?.click();
  const locked = document.querySelectorAll('.jy-track.locked').length;
  const overlay = document.querySelectorAll('.jy-track-lock-overlay').length;
  document.querySelector('[data-track-act="hidden"]')?.click();
  const hidden = document.querySelectorAll('.jy-track.hidden').length;
  return { labels, disabled, locked, overlay, hidden };
})()`);
console.log('CONTEXT + TRACK:', JSON.stringify(ctx));

// 解锁并显示轨道，拖动标尺定位播放头后分割
const split = await evalJs(`(() => {
  document.querySelector('[data-track-act="lock"]')?.click();
  document.querySelector('[data-track-act="hidden"]')?.click();
  const clip = document.querySelector('#jy-tracks .jy-clip-video');
  const cr = clip.getBoundingClientRect();
  const ruler = document.getElementById('jy-ruler').getBoundingClientRect();
  const mx = cr.left + cr.width * 0.5;
  const mk = (type, cx, cy) => new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientX:cx, clientY:cy, view:window});
  document.getElementById('jy-ruler').dispatchEvent(mk('mousedown', mx, ruler.top + 8));
  window.dispatchEvent(mk('mouseup', mx, ruler.top + 8));
  clip.dispatchEvent(mk('mousedown', cr.left+15, cr.top+10));
  window.dispatchEvent(mk('mouseup', cr.left+15, cr.top+10));
  const before = document.querySelectorAll('#jy-tracks .jy-clip-video').length;
  document.querySelector('[data-act="split"]')?.click();
  return { before, after: document.querySelectorAll('#jy-tracks .jy-clip-video').length, playhead: document.getElementById('jy-tl-info').textContent };
})()`);
console.log('SPLIT:', JSON.stringify(split));

// 新建时间线 + 保存
const saved = await evalJs(`(() => {
  document.getElementById('jy-tl-add-btn').click();
  document.getElementById('jy-tl-save-btn').click();
  const raw = localStorage.getItem('jy_timeline_docs_v1');
  const d = raw ? JSON.parse(raw) : null;
  return { tabs: document.querySelectorAll('.jy-tl-tab').length, docs: d?.docs?.length, clips: d?.docs?.reduce((n,x)=>n+x.tracks.reduce((m,t)=>m+t.clips.length,0),0), transitions: d?.docs?.reduce((n,x)=>n+x.transitions.length,0) };
})()`);
console.log('SAVE:', JSON.stringify(saved));
console.log('JS ERRORS:', errors.length, errors.slice(0, 5));

const shot = await call('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(ROOT, 'assets', 'icons', '_desktop_timeline.png'), Buffer.from(shot.result.data, 'base64'));
console.log('SCREENSHOT SAVED');
ws.close();
