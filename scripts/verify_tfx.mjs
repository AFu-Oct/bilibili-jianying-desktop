// 通过 CDP 验证转场/特效/滤镜大分区、随机规则、轨道颜色与接缝转场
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
const mouse = async (type, x, y, buttons = 0) =>
  call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
async function dragFromGridTo(predicate, tx, ty, selector = '#jy-sticker-grid .jy-sticker') {
  const p = await evalJs(`(() => {
    const it = [...document.querySelectorAll('${selector}')].find(${predicate});
    if (!it) return null;
    const r = it.getBoundingClientRect();
    return { x: r.left + r.width/2, y: r.top + r.height/2 };
  })()`);
  if (!p) return false;
  await mouse('mousePressed', p.x, p.y, 1);
  await mouse('mouseMoved', p.x + 20, p.y + 20, 1);
  await mouse('mouseMoved', tx, ty, 1);
  await mouse('mouseReleased', tx, ty, 0);
  await new Promise(r => setTimeout(r, 200));
  return true;
}

// 清空已保存的时间线，避免累积片段干扰
await evalJs(`localStorage.removeItem('jy_timeline_docs_v1'); location.reload()`);
await new Promise(r => setTimeout(r, 3000));
console.log('TABS:', await evalJs(`[...document.querySelectorAll('.jy-tab span')].map(e=>e.textContent).join(' | ')`));
const info = {};
for (const tab of ['transition', 'effect', 'filter']) {
  await evalJs(`document.querySelector('.jy-tab[data-tab="${tab}"]').click()`);
  await new Promise(r => setTimeout(r, 350));
  info[tab] = await evalJs(`(() => {
    const g = document.getElementById('jy-sticker-grid');
    const items = [...g.querySelectorAll('.jy-sticker')];
    return {
      cats: document.querySelectorAll('.jy-sticker-cat').length,
      firstCat: document.querySelector('.jy-sticker-cat')?.textContent.trim(),
      count: items.length, first: items[0]?.dataset.id, last: items[items.length-1]?.dataset.id,
      isWebp: items[0]?.querySelector('img')?.src.startsWith('data:image/webp'),
      headHidden: getComputedStyle(document.querySelector('.jy-media-head')).display === 'none',
      cols: getComputedStyle(g).gridTemplateColumns.split(' ').length,
      size: items[0]?.getBoundingClientRect().width
    };
  })()`);
  const samples = [];
  for (const i of [1, 2, 1, 0]) {
    await evalJs(`document.querySelectorAll('.jy-sticker-cat')[${i}].click()`);
    await new Promise(r => setTimeout(r, 100));
    samples.push(await evalJs(`(() => {
      const a = [...document.querySelectorAll('#jy-sticker-grid .jy-sticker')];
      return { cat: ${i}, count: a.length, head: a.slice(0,3).map(e=>e.dataset.id).join(',') };
    })()`));
  }
  info[tab].samples = samples;
}
console.log('TFX TABS:', JSON.stringify(info, null, 1));

// 清空时间线，拖入两个素材视频形成接缝，再拖转场
await evalJs(`(() => {
  const d = document.getElementById('jy-tl-del');
  if (d) d.click();
})()`);
await new Promise(r => setTimeout(r, 150));
await evalJs(`document.querySelector('.jy-tab[data-tab="material"]').click()`);
await new Promise(r => setTimeout(r, 300));
const area = await evalJs(`(() => {
  const b = document.getElementById('jy-tl-body').getBoundingClientRect();
  const tr = [...document.querySelectorAll('.jy-track-video')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top)[0];
  const rr = tr.getBoundingClientRect();
  return { x: b.left + 320, y: rr.top + rr.height / 2, seamX: b.left + 260, seamY: rr.top + rr.height / 2 };
})()`);
await dragFromGridTo(`e=>e.dataset.id==='mat-koubo-001'`, area.x, area.y, '#jy-material-grid .jy-material');
const firstRight = await evalJs(`(() => { const e = document.querySelector('.jy-clip-video'); return e ? e.getBoundingClientRect().right + 2 : 0; })()`);
await dragFromGridTo(`e=>e.dataset.id==='mat-koubo-002'`, firstRight, area.y, '#jy-material-grid .jy-material');
console.log('VIDEO CLIPS:', await evalJs(`document.querySelectorAll('.jy-clip-video').length`));

// 特效与滤镜拖入独立轨
await evalJs(`document.querySelector('.jy-tab[data-tab="effect"]').click()`);
await new Promise(r => setTimeout(r, 250));
await dragFromGridTo(`e=>e.dataset.id==='eff-001'`, area.x, area.y + 80);
await evalJs(`document.querySelector('.jy-tab[data-tab="filter"]').click()`);
await new Promise(r => setTimeout(r, 250));
await dragFromGridTo(`e=>e.dataset.id==='filt-001'`, area.x, area.y + 110);
console.log('CLIP COLORS:', JSON.stringify(await evalJs(`(() =>
  ['effect','filter','sticker','text'].map(k => {
    const el = document.querySelector('.jy-clip-' + k);
    return { kind: k, bg: el ? getComputedStyle(el).backgroundColor : null, hasImg: !!(el && el.querySelector('img')) };
  })
)()`)));

// 转场拖到视频接缝
await evalJs(`document.querySelector('.jy-tab[data-tab="transition"]').click()`);
await new Promise(r => setTimeout(r, 250));
const seam = await evalJs(`(() => {
  const tracks = [...document.querySelectorAll('.jy-track-video')];
  for (const tr of tracks) {
    const cs = [...tr.querySelectorAll('.jy-clip-video')].sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left);
    if (cs.length >= 2) {
      const r = cs[1].getBoundingClientRect();
      return { x: r.left - 3, y: r.top + r.height / 2, track: tr.className };
    }
  }
  return null;
})()`);
console.log('SEAM:', JSON.stringify(seam));
if (seam) await dragFromGridTo(`e=>e.dataset.id==='trans-001'`, seam.x, seam.y);
console.log('TRANSITIONS:', await evalJs(`(() => [...document.querySelectorAll('.jy-transition')].map(e=>({label:e.textContent.trim(), track:e.dataset.track})))()`));

// 贴纸与文本片段色值（各拖一个）
await evalJs(`document.querySelector('.jy-tab[data-tab="sticker"]').click()`);
await new Promise(r => setTimeout(r, 250));
await dragFromGridTo(`()=>true`, area.x, area.y + 140);
await evalJs(`document.querySelector('.jy-tab[data-tab="text"]').click()`);
await new Promise(r => setTimeout(r, 250));
await dragFromGridTo(`()=>true`, area.x, area.y + 170);
console.log('ALL COLORS:', JSON.stringify(await evalJs(`(() =>
  ['effect','filter','sticker','text'].map(k => {
    const el = document.querySelector('.jy-clip-' + k);
    return { kind: k, bg: el ? getComputedStyle(el).backgroundColor : null };
  })
)()`)));

// 切回文本栏截图
await evalJs(`document.querySelector('.jy-tab[data-tab="filter"]').click()`);
await new Promise(r => setTimeout(r, 250));
const shot = await call('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(ROOT, 'assets', 'tfx', '_verify.png'), Buffer.from(shot.result.data, 'base64'));
console.log('SCREENSHOT SAVED');
ws.close();
