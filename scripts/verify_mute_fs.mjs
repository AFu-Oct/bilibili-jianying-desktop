// 验证：~ 全屏切换 / Esc 退出 / 静音按钮 / 菜单启动后静音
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
async function keyBackquote(key = '`', shift = false) {
  const params = { type: 'keyDown', key, code: 'Backquote', windowsVirtualKeyCode: 192, nativeVirtualKeyCode: 192, modifiers: shift ? 8 : 0 };
  await call('Input.dispatchKeyEvent', params);
  await call('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
  await delay(120);
}
async function keyEsc() {
  const params = { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
  await call('Input.dispatchKeyEvent', params);
  await call('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
  await delay(120);
}
const snap = () => evalJs(`(() => ({
  cinema: document.documentElement.classList.contains('jy-cinema'),
  muteBtn: (() => { const b=document.getElementById('jy-mute-btn'); if(!b) return null; const r=b.getBoundingClientRect(); const z=document.getElementById('jy-video-zoom-btn')?.getBoundingClientRect(); return { cls:b.className, title:b.title, hasMuteIcon:!!b.querySelector('svg path[d^="M17 9l5 6"]'), leftOfZoom: z ? r.right <= z.left + 1 : null }; })(),
  startMutedMenu: document.getElementById('jy-menu-start-muted')?.textContent.trim(),
  stored: localStorage.getItem('jy_start_muted_v1'),
  videoMuted: document.querySelector('iframe.jy-frame')?.contentWindow?.__jyFrame?.video()?.muted ?? null,
  frameFlag: document.querySelector('iframe.jy-frame')?.contentWindow?.__jyMuted ?? null
}))()`);

console.log('INIT', JSON.stringify(await snap()));

// 1) 全屏 ~ 切换、再按 ~ 退出、Esc 退出
await keyBackquote('`');
console.log('AFTER ~ #1', JSON.stringify(await snap()));
await keyBackquote('~', true);
console.log('AFTER ~ #2', JSON.stringify(await snap()));
await keyBackquote('`');
console.log('AFTER ~ #3', JSON.stringify(await snap()));
await keyEsc();
console.log('AFTER ESC', JSON.stringify(await snap()));

// 2) 静音按钮点击切换
await evalJs(`document.getElementById('jy-mute-btn').click()`);
await delay(150);
console.log('MUTE ON', JSON.stringify(await snap()));
await evalJs(`document.getElementById('jy-mute-btn').click()`);
await delay(150);
console.log('MUTE OFF', JSON.stringify(await snap()));

// 3) 菜单「启动后静音」开启 / 关闭
await evalJs(`document.getElementById('jy-menu-btn').click(); document.getElementById('jy-menu-start-muted').click();`);
await delay(200);
console.log('START MUTED ON', JSON.stringify(await snap()));
await evalJs(`document.getElementById('jy-menu-btn').click(); document.getElementById('jy-menu-start-muted').click();`);
await delay(200);
console.log('START MUTED OFF', JSON.stringify(await snap()));

// 4) 开启启动后静音后，从 iframe 内按 ~ 也能切换/退出全屏
await evalJs(`document.getElementById('jy-menu-btn').click(); document.getElementById('jy-menu-start-muted').click();`);
await delay(150);
await evalJs(`(() => { const w=document.querySelector('iframe.jy-frame')?.contentWindow; if(w) w.dispatchEvent(new KeyboardEvent('keydown',{key:'~',code:'Backquote',bubbles:true})); })()`);
await delay(150);
console.log('FRAME ~ ENTER', JSON.stringify(await snap()));
await evalJs(`(() => { const w=document.querySelector('iframe.jy-frame')?.contentWindow; if(w) w.dispatchEvent(new KeyboardEvent('keydown',{key:'~',code:'Backquote',bubbles:true})); })()`);
await delay(150);
console.log('FRAME ~ EXIT', JSON.stringify(await snap()));
ws.close();
