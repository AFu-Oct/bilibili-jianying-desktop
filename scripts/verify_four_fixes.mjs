// 验证：时间线尾部余量+向右可延长、Delete/Backspace 删除、右键菜单不越界可滚动、点击非菜单即关闭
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
  const code = k === 'Delete' || k === 'Backspace' ? k : 'Key' + k.toUpperCase();
  const vk = k === 'Delete' ? 46 : k === 'Backspace' ? 8 : k.toUpperCase().charCodeAt(0);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
  await delay(140);
}
const mouse = (type, x, y, btn = 'left') => call('Input.dispatchMouseEvent', { type, x, y, button: btn, buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function click(x, y, btn = 'left') { await mouse('mousePressed', x, y, btn); await mouse('mouseReleased', x, y, btn); await delay(110); }
async function drag(x0, y0, x1, y1, n = 12) {
  await mouse('mouseMoved', x0, y0);
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= n; i++) { await mouse('mouseMoved', x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); await delay(14); }
  await mouse('mouseReleased', x1, y1);
  await delay(180);
}
const clips = () => evalJs(`(() => Array.from(document.querySelectorAll('.jy-clip')).map(c=>({cls:c.className,s:+c.dataset.start,d:+c.dataset.dur,sel:c.classList.contains('jy-clip-selected'),r:c.getBoundingClientRect().toJSON()})))()`);
const info = () => evalJs(`(() => ({info:document.querySelector('#jy-tl-info').textContent, tailPx: (() => { const cs=Array.from(document.querySelectorAll('.jy-clip')); const body=document.querySelector('#jy-tl-body').getBoundingClientRect(); return cs.length ? Math.round(body.right - Math.max(...cs.map(c=>c.getBoundingClientRect().right))) : -1; })()}))()`);

await call('Page.reload', { ignoreCache: true });
await delay(1400);
await evalJs(`(() => document.querySelector('#jy-tl-add-btn').click())()`);
await delay(150);

// 1) 加入长音乐
await evalJs(`(() => document.querySelector('#jy-tabs .jy-tab[data-tab="music"]').click())()`); await delay(150);
await evalJs(`(() => document.querySelectorAll('.jy-folders .jy-sticker-cat')[1].click())()`); await delay(150);
const add = await evalJs(`(() => { const b=document.querySelector('#jy-audio-grid .jy-audio-add'); const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await click(add.x, add.y);
let cs = await clips();
console.log('1. MUSIC ADDED:', JSON.stringify(cs.map(c => [c.s, c.d.toFixed(2)])), JSON.stringify(await info()));

// 播放轴移到音频中点，选中，按 W（向右剪辑 = 保留左侧）
const pos = await evalJs(`(() => { const c=document.querySelector('.jy-clip-audio'); const r=c.getBoundingClientRect(); const y=document.querySelector('.jy-ruler').getBoundingClientRect().top+10; return {x:r.left+r.width*0.5,y}; })()`);
await click(pos.x, pos.y);
const mid = await evalJs(`(() => { const c=document.querySelector('.jy-clip-audio'); const r=c.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await click(mid.x, mid.y);
await key('w');
cs = await clips();
console.log('1. AFTER W:', JSON.stringify(cs.map(c => [c.s.toFixed(2), c.d.toFixed(2)])), JSON.stringify(await info()));

// 拖动右 handle 大幅向右延长
const handle = await evalJs(`(() => { const h=document.querySelector('.jy-clip-audio .jy-clip-handle.r'); const r=h.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await drag(handle.x, handle.y, handle.x + 500, handle.y, 22);
cs = await clips();
console.log('1. AFTER EXTEND RIGHT:', JSON.stringify(cs.map(c => [c.s.toFixed(2), c.d.toFixed(2)])), JSON.stringify(await info()));

// 视频轨同样测试：加素材、W、向右延长
await evalJs(`(() => document.querySelector('#jy-tabs .jy-tab[data-tab="material"]').click())()`); await delay(150);
const pts = await evalJs(`(() => { const c=document.querySelector('.jy-material').getBoundingClientRect(); const l=document.querySelector('.jy-track-lane').getBoundingClientRect(); return {x0:c.left+c.width/2,y0:c.top+c.height/2,x1:l.left+20,y1:l.top+l.height/2}; })()`);
await drag(pts.x0, pts.y0, pts.x1, pts.y1);
const vpos = await evalJs(`(() => { const c=document.querySelector('.jy-clip-video'); const r=c.getBoundingClientRect(); const y=document.querySelector('.jy-ruler').getBoundingClientRect().top+10; return {x:r.left+r.width*0.5,y}; })()`);
await click(vpos.x, vpos.y);
const vmid = await evalJs(`(() => { const c=document.querySelector('.jy-clip-video'); const r=c.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await click(vmid.x, vmid.y);
await key('w');
const vBefore = (await clips()).find(c => c.cls.includes('jy-clip-video'));
const vh = await evalJs(`(() => { const h=document.querySelector('.jy-clip-video .jy-clip-handle.r'); const r=h.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
await drag(vh.x, vh.y, vh.x + 380, vh.y, 18);
const vAfter = (await clips()).find(c => c.cls.includes('jy-clip-video'));
console.log('1. VIDEO W+EXTEND:', JSON.stringify([vBefore.s.toFixed(2), vBefore.d.toFixed(2)]), '->', JSON.stringify([vAfter.s.toFixed(2), vAfter.d.toFixed(2)]), JSON.stringify(await info()));

// 2) Delete / Backspace 删除
const beforeDel = (await clips()).length;
await click(vAfter.r.left + vAfter.r.width / 2, vAfter.r.top + vAfter.r.height / 2);
await key('Delete');
const afterDel = (await clips()).length;
const aClip = (await clips()).find(c => c.cls.includes('jy-clip-audio'));
await click(aClip.r.left + aClip.r.width / 2, aClip.r.top + aClip.r.height / 2);
await key('Backspace');
const afterBack = (await clips()).length;
console.log('2. DELETE/BACKSPACE:', beforeDel, '->', afterDel, '->', afterBack);

// 3) 右键菜单靠近窗口底部：不越界、可滚动；4) 点击非菜单即关闭
await evalJs(`(() => document.querySelector('#jy-tl-add-btn').click())()`); await delay(150);
await evalJs(`(() => document.querySelector('#jy-tabs .jy-tab[data-tab="material"]').click())()`); await delay(150);
await drag(pts.x0, pts.y0, pts.x1, pts.y1);
const c0 = (await clips())[0];
await evalJs(`(() => document.querySelectorAll('.jy-folders .jy-sticker-cat') && null)()`);
// 再追加一条音频，在下部轨道造多个片段
await evalJs(`(() => document.querySelector('#jy-tabs .jy-tab[data-tab="music"]').click())()`); await delay(150);
await evalJs(`(() => document.querySelectorAll('.jy-folders .jy-sticker-cat')[1].click())()`); await delay(150);
await click(add.x, add.y);
const ring = await evalJs(`(() => { const c=document.querySelector('.jy-clip-audio'); const r=c.getBoundingClientRect(); return {x:r.left+r.width*0.4,y:r.top+r.height/2}; })()`);
const winH = await evalJs(`window.innerHeight`);
await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: ring.x, y: ring.y, button: 'right', buttons: 2, clickCount: 1 });
await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ring.x, y: ring.y, button: 'right', buttons: 0, clickCount: 1 });
await delay(160);
const menu1 = await evalJs(`(() => { const m=document.querySelector('.jy-tl-menu'); if(!m) return null; const r=m.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,height:r.height,scrollHeight:m.scrollHeight,clientHeight:m.clientHeight,vh:window.innerHeight}; })()`);
console.log('3. MENU AT Y=' + Math.round(ring.y) + '/' + winH + ':', JSON.stringify(menu1));
await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: menu1 ? ring.x : 100, y: menu1 ? menu1.top + 60 : 100, deltaX: 0, deltaY: 120 });
await delay(120);
console.log('3. MENU SCROLL TOP:', await evalJs(`document.querySelector('.jy-tl-menu')?.scrollTop`));
// 4) 左键点击视频素材，菜单应消失
const vv = (await clips()).find(c => c.cls.includes('jy-clip-video'));
await click(vv.r.left + vv.r.width / 2, vv.r.top + vv.r.height / 2);
console.log('4. MENU AFTER CLIP CLICK:', await evalJs(`!!document.querySelector('.jy-tl-menu')`));
ws.close();
