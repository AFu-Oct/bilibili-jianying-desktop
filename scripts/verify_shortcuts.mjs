// 验证：菜单「快捷键方式」子菜单、分割键切换、Q/W 剪辑、Ctrl+C/V 复制粘贴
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
  const code = 'Key' + k.toUpperCase();
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), modifiers: mod });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), modifiers: mod });
  await delay(120);
}
const CTRL = 2;
const mouse = (type, x, y) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function drag(x0, y0, x1, y1, n = 8) {
  await mouse('mouseMoved', x0, y0);
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= n; i++) { await mouse('mouseMoved', x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); await delay(12); }
  await mouse('mouseReleased', x1, y1);
  await delay(180);
}
const clips = () => evalJs(`(() => Array.from(document.querySelectorAll('.jy-clip')).map(c=>({s:+c.dataset.start,d:+c.dataset.dur,sel:c.classList.contains('jy-clip-selected')})))()`);
async function addMaterialClip() {
  await evalJs(`(() => document.querySelector('#jy-tabs .jy-tab[data-tab="material"]').click())()`);
  await delay(150);
  const pts = await evalJs(`(() => {
    const c = document.querySelector('.jy-material')?.getBoundingClientRect();
    const lane = document.querySelector('.jy-track-lane')?.getBoundingClientRect();
    return c && lane ? { x0: c.left+c.width/2, y0: c.top+c.height/2, x1: lane.left+20, y1: lane.top+lane.height/2 } : null;
  })()`);
  if (pts) await drag(pts.x0, pts.y0, pts.x1, pts.y1);
}
async function seekMiddle() {
  await evalJs(`(() => { const c=document.querySelector('.jy-clip'); const r=c.getBoundingClientRect(); const p=r.left+r.width/2; const y=document.querySelector('.jy-ruler').getBoundingClientRect().top+10; document.querySelector('.jy-ruler').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,clientX:p,clientY:y,button:0})); document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,clientX:p,clientY:y,button:0})); })()`);
  await delay(100);
}
async function selectFirst() {
  await evalJs(`(() => document.querySelector('.jy-clip').click())()`);
  await delay(80);
}

await call('Page.reload', { ignoreCache: true });
for (let i = 0; i < 80; i++) {
  await delay(250);
  if (await evalJs(`!!document.querySelector('#jy-tabs .jy-tab[data-tab="material"]')`)) break;
}
await addMaterialClip();
console.log('INITIAL CLIPS:', JSON.stringify(await clips()));

// 1) 菜单与子菜单
await evalJs(`(() => document.querySelector('#jy-menu-btn').click())()`);
await delay(100);
await evalJs(`(() => document.querySelector('#jy-menu-shortcuts').click())()`);
await delay(100);
const menu = await evalJs(`(() => {
  const row = document.querySelector('#jy-menu-shortcuts-row');
  const sub = document.querySelector('#jy-menu-shortcuts-sub');
  const r = row.getBoundingClientRect(), s = sub.getBoundingClientRect();
  return { open: row.classList.contains('open'), visible: getComputedStyle(sub).display !== 'none',
    toRight: s.left >= r.right - 2, label: document.querySelector('#jy-menu-shortcuts small').textContent,
    options: Array.from(sub.querySelectorAll('button')).map(b=>b.textContent.trim()) };
})()`);
console.log('MENU:', JSON.stringify(menu));

// 2) 默认 Premiere Pro：Ctrl+K 分割生效，Ctrl+B 不分割
await evalJs(`(() => document.querySelector('#jy-menu-btn').click())()`);
await delay(80);
await selectFirst();
await seekMiddle();
await selectFirst();
await key('b', CTRL);
console.log('PREMIERE Ctrl+B (expect 1):', JSON.stringify(await clips()));
await key('k', CTRL);
console.log('PREMIERE Ctrl+K (expect 2):', JSON.stringify(await clips()));

// 3) 切换 Final Cut Pro X：Ctrl+B 分割生效，Ctrl+K 不分割
await evalJs(`(() => document.querySelector('#jy-menu-btn').click())()`);
await delay(80);
await evalJs(`(() => document.querySelector('#jy-menu-shortcuts').click())()`);
await delay(80);
await evalJs(`(() => document.querySelector('#jy-menu-shortcuts-sub button[data-keymap="fcpx"]').click())()`);
await delay(120);
const km = await evalJs(`(() => ({label:document.querySelector('#jy-menu-shortcuts small').textContent, splitTitle:document.querySelector('.jy-tool[data-act="split"]').title, ls:localStorage.getItem('jy_shortcut_mode_v1')}))()`);
console.log('FCPX MODE:', JSON.stringify(km));
await evalJs(`(() => document.querySelector('#jy-tl-add-btn').click())()`);
await delay(150);
await addMaterialClip();
await selectFirst();
await seekMiddle();
await selectFirst();
await key('k', CTRL);
console.log('FCPX Ctrl+K (expect 1):', JSON.stringify(await clips()));
await key('b', CTRL);
console.log('FCPX Ctrl+B (expect 2):', JSON.stringify(await clips()));

// 4) Q / W 剪辑：Q 删左侧保留右侧，W 删右侧保留左侧
await evalJs(`(() => document.querySelector('#jy-tl-add-btn').click())()`);
await delay(150);
await addMaterialClip();
const base = (await clips())[0];
await selectFirst();
await seekMiddle();
await selectFirst();
await key('q');
console.log('Q TRIM LEFT:', JSON.stringify(await clips()), 'base=', JSON.stringify(base));
await key('z', CTRL);
await delay(150);
await selectFirst();
await key('w');
console.log('W TRIM RIGHT:', JSON.stringify(await clips()), 'base=', JSON.stringify(base));
await key('z', CTRL);
await delay(150);

// 5) Ctrl+C / Ctrl+V
await selectFirst();
await key('c', CTRL);
await key('v', CTRL);
console.log('COPY/PASTE:', JSON.stringify(await clips()));
ws.close();
