// 验证真实视频播放时的静音同步、启动静音与 iframe 内 ~ 快捷键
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
const snap = () => evalJs(`(() => {
  const f = document.querySelector('iframe.jy-frame');
  const w = f && f.contentWindow;
  const v = w && w.__jyFrame ? w.__jyFrame.video() : null;
  return {
    cinema: document.documentElement.classList.contains('jy-cinema'),
    muteBtnOn: document.getElementById('jy-mute-btn')?.classList.contains('on'),
    stored: localStorage.getItem('jy_start_muted_v1'),
    frameFlag: w ? w.__jyMuted : null,
    videoMuted: v ? v.muted : null,
    videoReady: !!(v && v.readyState >= 1)
  };
})()`);

console.log('BEFORE', JSON.stringify(await evalJs(`(() => ({
  cards: document.querySelectorAll('.jy-card').length,
  iframes: Array.from(document.querySelectorAll('iframe')).map(f=>f.className+' '+f.src.slice(0,60)),
  activeTab: document.querySelector('.jy-tab.active')?.textContent,
  muteBtnOn: document.getElementById('jy-mute-btn')?.classList.contains('on'),
  startMutedMenu: document.getElementById('jy-menu-start-muted')?.textContent.trim(),
  stored: localStorage.getItem('jy_start_muted_v1'),
  loading: document.getElementById('jy-transport-loading')?.className,
  toast: document.getElementById('jy-toast')?.textContent
}))()`)));
await evalJs(`localStorage.setItem('jy_start_muted_v1','1')`);
await evalJs(`document.querySelector('.jy-card')?.click()`);
await delay(1000);
console.log('AFTER CLICK', JSON.stringify(await evalJs(`(() => ({
  iframes: Array.from(document.querySelectorAll('iframe')).map(f=>f.className+' '+f.src.slice(0,60)),
  toast: document.getElementById('jy-toast')?.textContent,
  loading: document.getElementById('jy-transport-loading')?.className
}))()`)));
for (let i = 0; i < 60; i++) {
  const s = await snap();
  if (s.videoReady) break;
  await delay(400);
}
console.log('VIDEO READY', JSON.stringify(await snap()));

await evalJs(`document.getElementById('jy-mute-btn').click()`);
await delay(250);
console.log('UNMUTE', JSON.stringify(await snap()));
await evalJs(`document.getElementById('jy-mute-btn').click()`);
await delay(250);
console.log('REMUTE', JSON.stringify(await snap()));

// iframe 内 document 上触发 Backquote
const frameKey = async (key, code) => {
  await evalJs(`(() => {
    const w = document.querySelector('iframe.jy-frame')?.contentWindow;
    if (w) w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, bubbles: true, cancelable: true }));
  })()`);
  await delay(180);
};
await frameKey('`', 'Backquote');
console.log('FRAME ~ ENTER', JSON.stringify(await snap()));
await frameKey('~', 'Backquote');
console.log('FRAME ~ EXIT', JSON.stringify(await snap()));
await frameKey('`', 'Backquote');
await evalJs(`(() => {
  const w = document.querySelector('iframe.jy-frame')?.contentWindow;
  if (w) w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
})()`);
await delay(180);
console.log('FRAME ESC EXIT', JSON.stringify(await snap()));
ws.close();
