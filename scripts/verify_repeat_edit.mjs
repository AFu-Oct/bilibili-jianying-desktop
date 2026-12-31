// 验证：自动重复片段可编辑并同步回原片段；暂停后继续播放时预览轴自动回到可视区
let list = null;
for (let i = 0; i < 60 && !list; i++) {
  try { list = await (await fetch('http://127.0.0.1:9222/json')).json(); }
  catch (e) { await new Promise(r => setTimeout(r, 500)); }
}
if (!list) throw new Error('debug port 9222 not ready');
const page = list.find(x => x.type === 'page' && x.url.includes('bilibili.com'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const waiters = new Map();
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const call = (method, params = {}) => new Promise(res => { const id = ++seq; waiters.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
await call('Runtime.enable');
const delay = (ms) => new Promise(r => setTimeout(r, ms));
async function evalJs(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}
const mouse = (type, x, y, button = 'left') => call('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function click(x, y, button = 'left') { await mouse('mousePressed', x, y, button); await mouse('mouseReleased', x, y, button); await delay(130); }
async function key(k, mod = 0) {
  const code = 'Key' + k.toUpperCase(), vk = k.toUpperCase().charCodeAt(0);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
  await delay(160);
}
const CTRL = 2;
const center = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width }; })()`);

const clip = (label, start, dur, kind) => ({
  id: label + '_' + start, kind, start, dur, label, color: '#0d5a63', disabled: false,
  waveSeed: 1, waveKind: 'sfx', stickerId: '', stickerSrc: '', textLike: false,
  tfxSrc: '', materialSrc: '', solidColor: '', href: '', item: null
});
const doc = {
  id: 'doc_verify_repeat_edit', name: '重复编辑测试',
  tracks: [
    { id: 'tr_v', kind: 'video', name: '主轨', height: 62, locked: false, hidden: false, isMain: true, clips: [clip('A', 0, 4, 'video'), clip('B', 4, 4, 'video')] },
    { id: 'tr_a', kind: 'audio', name: '音频', height: 38, locked: false, hidden: false, clips: [clip('F', 0, 6, 'audio')] }
  ],
  transitions: []
};
const origShortcutMode = await evalJs(`localStorage.getItem('jy_shortcut_mode_v1')`);
await evalJs(`(() => {
  const key = 'jy_timeline_docs_v1';
  const data = JSON.parse(localStorage.getItem(key) || 'null') || { activeId: '', docs: [] };
  data.docs = data.docs.filter(d => d.id !== 'doc_verify_repeat_edit');
  data.docs.push(${JSON.stringify(doc)});
  localStorage.setItem(key, JSON.stringify(data));
  localStorage.setItem('jy_shortcut_mode_v1', 'premiere');
})()`);
await call('Page.reload', { ignoreCache: true });
for (let i = 0; i < 80; i++) {
  await delay(250);
  if (await evalJs(`!!document.querySelector('.jy-tl-tab')`)) break;
}
await evalJs(`(() => {
  const tab = Array.from(document.querySelectorAll('.jy-tl-tab')).find(x => x.querySelector('span')?.textContent === '重复编辑测试');
  if (tab) tab.click();
})()`);
await delay(200);

// 1) 开启自动重复：重复片段为可编辑 .jy-clip，并带 data-clip 指向原片段
await evalJs(`document.querySelector('#jy-tl-repeat-btn').click()`);
await delay(220);
console.log('REPEAT ON:', JSON.stringify(await evalJs(`(() => {
  const reps = Array.from(document.querySelectorAll('.jy-clip[data-repeat]'));
  const r = reps[0];
  return {
    repeatCount: reps.length,
    ghostCount: document.querySelectorAll('.jy-ghost-clip').length,
    hasDataClip: !!(r && r.dataset.clip),
    pointerEvents: r ? getComputedStyle(r).pointerEvents : '',
    handles: r ? r.querySelectorAll('.jy-clip-handle').length : 0,
    title: r ? r.title.replace(/\\n/g, ' | ') : ''
  };
})()`)));

// 2) 点击第 1 轮中的 A 重复片段（k=1，start=8s）：选中原片段并联动高亮所有副本
const repA = '.jy-clip[data-repeat="1"][data-clip="A_0"]';
const pA = await center(repA);
await click(pA.x, pA.y);
console.log('SELECT REPEAT:', JSON.stringify(await evalJs(`(() => {
  const sel = document.querySelectorAll('.jy-clip-selected');
  const a = Array.from(document.querySelectorAll('.jy-clip[data-clip="A_0"]'));
  return { selected: sel.length, copiesA: a.length, selectedA: a.filter(x => x.classList.contains('jy-clip-selected')).length,
           selectedIds: Array.from(new Set(Array.from(sel).map(x => x.dataset.clip))) };
})()`)));

// 3) 拖动第 1 轮 B 重复片段右边缘（B 是主轨最后一段，无右邻居限制）+100px：原片段 B 时长增加，所有副本同步
const repB = '.jy-clip[data-repeat="1"][data-clip="B_4"]';
const origDurB = await evalJs(`+document.querySelector(${JSON.stringify(repB)}).dataset.dur`);
const hB = await center(repB + ' .jy-clip-handle.r');
await mouse('mouseMoved', hB.x, hB.y);
await mouse('mousePressed', hB.x, hB.y);
for (let i = 1; i <= 10; i++) await mouse('mouseMoved', hB.x + i * 10, hB.y);
await mouse('mouseReleased', hB.x + 100, hB.y);
await delay(200);
console.log('TRIM REPEAT:', JSON.stringify(await evalJs(`(() => {
  const b = Array.from(document.querySelectorAll('.jy-clip[data-clip="B_4"]'));
  return { origDur: +b[0].dataset.dur, durs: Array.from(new Set(b.map(x => +x.dataset.dur))), copies: b.length };
})()`)), 'before=', origDurB);

// 4) 右键重复片段 -> 停用片段：原片段停用，所有副本同步变暗；再右键启用
const repA2 = await center('.jy-clip[data-repeat="2"][data-clip="A_0"]');
await click(repA2.x, repA2.y, 'right');
await evalJs(`document.querySelector('.jy-tl-menu button[data-m="disable"]')?.click()`);
await delay(150);
const disabledCount = await evalJs(`Array.from(document.querySelectorAll('.jy-clip[data-clip="A_0"]')).filter(x => x.classList.contains('jy-clip-disabled')).length`);
const repA2Enable = await center('.jy-clip[data-repeat="2"][data-clip="A_0"]');
await click(repA2Enable.x, repA2Enable.y, 'right');
await evalJs(`document.querySelector('.jy-tl-menu button[data-m="disable"]')?.click()`);
await delay(150);
console.log('DISABLE/ENABLE REPEAT:', JSON.stringify({ disabledCount, enabledCount: await evalJs(`Array.from(document.querySelectorAll('.jy-clip[data-clip="A_0"]')).filter(x => !x.classList.contains('jy-clip-disabled')).length`) }));
await key('Escape');

// 5) 在重复片段内部按播放头分割（Ctrl+K）：原片段按相对位置分割，所有轮次同步出现两段
const splitInfo = await evalJs(`(() => {
  const e = document.querySelector('.jy-clip[data-repeat="2"][data-clip="A_0"]');
  const sc = document.querySelector('#jy-tl-scroll');
  const ticks = Array.from(document.querySelectorAll('#jy-ruler .jy-tick:not(.minor)'));
  const p = ticks[1].querySelector('b').textContent.split(':').map(Number);
  const sec = p.length === 2 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60 + p[2];
  return { t: +e.dataset.start + +e.dataset.dur * 0.4, left: sc.getBoundingClientRect().left, top: document.querySelector('#jy-ruler').getBoundingClientRect().top + 8, scrollLeft: sc.scrollLeft, pps: parseFloat(ticks[1].style.left) / sec };
})()`);
await click(splitInfo.left + 86 + splitInfo.t * splitInfo.pps - splitInfo.scrollLeft, splitInfo.top);
const repA2Now = await center('.jy-clip[data-repeat="2"][data-clip="A_0"]');
console.log('HIT TEST:', JSON.stringify(await evalJs(`(() => { const e = document.querySelector('.jy-clip[data-repeat="2"][data-clip="A_0"]'); const r = e.getBoundingClientRect(); const x = r.left + r.width/2, y = r.top + r.height/2; const hit = document.elementFromPoint(x, y); return { x: Math.round(x), y: Math.round(y), w: Math.round(r.width), hitCls: hit?.className, hitClip: hit?.closest?.('.jy-clip')?.dataset?.clip, hitRep: hit?.closest?.('.jy-clip')?.dataset?.repeat, scrollLeft: document.querySelector('#jy-tl-scroll').scrollLeft }; })()`)));
await click(repA2Now.x, repA2Now.y);
console.log('BEFORE SPLIT:', JSON.stringify(await evalJs(`({ info: document.querySelector('#jy-tl-info').textContent, sel: Array.from(document.querySelectorAll('.jy-clip-selected')).slice(0,2).map(x => x.dataset.clip) })`)));
const beforeSplit = await evalJs(`document.querySelectorAll('.jy-track-lane[data-kind="video"] .jy-clip:not([data-repeat])').length`);
await key('k', CTRL);
await delay(180);
console.log('SPLIT REPEAT:', JSON.stringify(await evalJs(`(() => {
  const origins = Array.from(document.querySelectorAll('.jy-track-lane[data-kind="video"] .jy-clip:not([data-repeat])'));
  const newClip = origins.find(c => c.dataset.clip !== 'A_0' && c.dataset.clip !== 'B_4');
  const newReps = newClip ? Array.from(document.querySelectorAll('.jy-clip[data-repeat][data-clip="' + newClip.dataset.clip + '"]')) : [];
  return { originsBefore: ${beforeSplit}, originsAfter: origins.length, newClipId: newClip?.dataset.clip || null,
           newRepeatCount: newReps.length, newRepeatCycles: Array.from(new Set(newReps.map(x => x.dataset.repeat))).slice(0, 5) };
})()`)));

// 6) 保存时间线：只保存原片段（不含重复片段）
await evalJs(`document.querySelector('#jy-tl-save-btn').click()`);
await delay(160);
console.log('SAVE:', JSON.stringify(await evalJs(`(() => {
  const d = JSON.parse(localStorage.getItem('jy_timeline_docs_v1'));
  const doc = d.docs.find(x => x.id === 'doc_verify_repeat_edit');
  return { clips: doc.tracks.map(t => t.clips.map(c => c.id)), hasRepeatField: JSON.stringify(doc).includes('data-repeat') };
})()`)));

// 7) 关闭自动重复：重复片段全部删除，原片段保留
await evalJs(`document.querySelector('#jy-tl-repeat-btn').click()`);
await delay(160);
console.log('REPEAT OFF:', JSON.stringify(await evalJs(`(() => ({
  repeatCount: document.querySelectorAll('.jy-clip[data-repeat]').length,
  clips: document.querySelectorAll('.jy-clip').length
}))()`)));

// 8) 继续播放时预览轴回可见区：打开真实视频，等待时间线按真实时长重算
await key('Escape');
for (let attempt = 0; attempt < 3; attempt++) {
  const card = await center(`.jy-card:nth-child(${attempt + 1})`);
  if (!card) break;
  await click(card.x, card.y);
  let ok = false;
  for (let i = 0; i < 90; i++) {
    await delay(250);
    ok = await evalJs(`(() => {
      const f = document.querySelector('.jy-frame');
      const v = f && f.contentDocument && f.contentDocument.querySelector('#playerWrap video');
      const m = document.querySelector('#jy-tl-info')?.textContent.match(/\\/ (\\d\\d):(\\d\\d):(\\d\\d):/);
      const totalSec = m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0;
      return !!(f && !f.classList.contains('jy-frame-loading') && v && v.duration > 200 && totalSec > 200);
    })()`);
    if (ok) break;
    const short = await evalJs(`(() => { const f = document.querySelector('.jy-frame'); const v = f && f.contentDocument && f.contentDocument.querySelector('#playerWrap video'); return !!(f && !f.classList.contains('jy-frame-loading') && v && v.duration > 0 && v.duration <= 200); })()`);
    if (short || !await evalJs(`!!document.querySelector('.jy-frame')`)) break;
  }
  if (ok) break;
}
console.log('VIDEO:', JSON.stringify(await evalJs(`(() => {
  const f = document.querySelector('.jy-frame');
  const v = f && f.contentDocument && f.contentDocument.querySelector('#playerWrap video');
  return { hasVideo: !!v, duration: v ? Math.round(v.duration) : 0, info: document.querySelector('#jy-tl-info')?.textContent };
})()`)));
// 设缩放 4 倍
await evalJs(`(() => {
  const range = document.querySelector('#jy-zoom-range');
  range.value = String(Math.round(Math.log(4) / Math.log(24) * 100));
  range.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await delay(180);
const tl = await evalJs(`(() => {
  const sc = document.querySelector('#jy-tl-scroll');
  const cs = document.querySelector('#jy-tl-content');
  const ticks = Array.from(document.querySelectorAll('#jy-ruler .jy-tick:not(.minor)'));
  const p = ticks[1].querySelector('b').textContent.split(':').map(Number);
  const sec = p.length === 2 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60 + p[2];
  return { view: Math.max(160, sc.clientWidth - 86), maxScroll: sc.scrollWidth - sc.clientWidth,
           contentW: cs.getBoundingClientRect().width - 86, pps: parseFloat(ticks[1].style.left) / sec };
})()`);
const pps = tl.pps;
console.log('ZOOM4:', JSON.stringify(tl));

const scLeft = () => evalJs(`document.querySelector('#jy-tl-scroll').scrollLeft`);
const setScroll = (v) => evalJs(`(() => { const sc = document.querySelector('#jy-tl-scroll'); sc.scrollLeft = ${v}; return sc.scrollLeft; })()`);
// 标尺点击定位播放头（需保证目标 x 在窗口内）
const totalSec = tl.contentW / pps;
const seek = async (tSec) => {
  const wantScroll = Math.max(0, Math.min(tl.maxScroll, tSec * pps - tl.view / 2));
  await setScroll(wantScroll);
  const left = await evalJs(`document.querySelector('#jy-tl-scroll').getBoundingClientRect().left`);
  const y = await evalJs(`document.querySelector('#jy-ruler').getBoundingClientRect().top`) + 8;
  const x = left + 86 + tSec * pps - wantScroll;
  await click(x, y);
};
const pauseVideo = () => evalJs(`(() => { const v = document.querySelector('.jy-frame')?.contentDocument?.querySelector('#playerWrap video'); if (!v) return null; v.pause(); return v.paused; })()`);
const resumeSpace = async () => { await pauseVideo(); await key(' '); await delay(220); };
const st = () => evalJs(`(() => {
  const sc = document.querySelector('#jy-tl-scroll');
  const v = document.querySelector('.jy-frame')?.contentDocument?.querySelector('#playerWrap video');
  return { scrollLeft: Math.round(sc.scrollLeft), info: document.querySelector('#jy-tl-info')?.textContent,
           playing: v ? !v.paused : null, currentTime: v ? +v.currentTime.toFixed(2) : null };
})()`);

// A：预览轴在靠左位置（当前缩放下 0 刻度无法到中心），视口平移到远处 -> 0 刻度贴左端，预览轴不动
const tA = Math.min(10, tl.view / (2 * pps) * 0.5);
await seek(tA);
await setScroll(Math.min(tl.maxScroll, Math.round(tl.view * 1.2)));
const beforeA = await st();
await resumeSpace();
console.log('RESUME CLAMP LEFT:', JSON.stringify({ before: beforeA, after: await st(), expectScroll: 0, tA: +tA.toFixed(2) }));

// B：预览轴在中段，视口平移到远处 -> 预览轴居中
const tB = totalSec * 0.4;
await seek(tB);
await setScroll(0);
const beforeB = await st();
await resumeSpace();
console.log('RESUME CENTER:', JSON.stringify({ before: beforeB, after: await st(), expectScroll: Math.round(tB * pps - tl.view / 2), tB: +tB.toFixed(2) }));

// C：预览轴已在可视区 -> 不动
const beforeC = await st();
await resumeSpace();
console.log('RESUME VISIBLE:', JSON.stringify({ before: beforeC, after: await st() }));

// D：预览轴靠右端，无法居中 -> 末端贴右端
const tD = totalSec * 0.97;
await seek(tD);
await setScroll(0);
const beforeD = await st();
await resumeSpace();
console.log('RESUME CLAMP RIGHT:', JSON.stringify({ before: beforeD, after: await st(), maxScroll: tl.maxScroll, tD: +tD.toFixed(2) }));
await evalJs(`(() => { const v = localStorage.getItem('jy_shortcut_mode_v1'); if (${JSON.stringify(origShortcutMode)} == null) localStorage.removeItem('jy_shortcut_mode_v1'); else localStorage.setItem('jy_shortcut_mode_v1', ${JSON.stringify(origShortcutMode)}); })()`);
console.log('JS ERRORS:', JSON.stringify(errors));
ws.close();
