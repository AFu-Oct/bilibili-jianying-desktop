// 验证：Ctrl+X 剪切、多选复制/粘贴保持相对排布、自动重复时间线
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
  await delay(140);
}
const CTRL = 2;
const layout = () => evalJs(`(() => Array.from(document.querySelectorAll('.jy-track')).map((tr, i) => ({
  i, kind: tr.querySelector('.jy-track-lane')?.dataset.kind,
  clips: Array.from(tr.querySelectorAll('.jy-clip')).map(c => ({ s: +c.dataset.start, d: +c.dataset.dur, sel: c.classList.contains('jy-clip-selected') }))
})).filter(r => r.clips.length))()`);
async function seek(sec) {
  await evalJs(`(() => {
    const sc = document.querySelector('#jy-tl-scroll');
    const ruler = document.querySelector('.jy-ruler');
    const ref = Array.from(document.querySelectorAll('.jy-clip')).find(c => +c.dataset.start > 0);
    const pps = ref ? parseFloat(ref.style.left) / (+ref.dataset.start) : 1;
    const x = ruler.getBoundingClientRect().left + ${sec} * pps;
    const y = ruler.getBoundingClientRect().top + 10;
    ruler.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y, button: 0 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y, button: 0 }));
  })()`);
  await delay(120);
}
const clip = (label, start, dur, kind) => ({
  id: label + '_' + start, kind, start, dur, label, color: '#0d5a63', disabled: false,
  waveSeed: 1, waveKind: 'sfx', stickerId: '', stickerSrc: '', textLike: false,
  tfxSrc: '', materialSrc: '', solidColor: '', href: '', item: null
});
const doc = {
  id: 'doc_verify_cut_repeat', name: '验证剪切重复',
  tracks: [
    { id: 'tr_overlay', kind: 'video', name: '画中画', height: 62, locked: false, hidden: false, clips: [clip('A', 0, 4, 'video'), clip('B', 10, 4, 'video')] },
    { id: 'tr_main', kind: 'video', name: '主轨', height: 62, locked: false, hidden: false, isMain: true, clips: [clip('C', 0, 4, 'video'), clip('D', 4, 4, 'video')] },
    { id: 'tr_audio', kind: 'audio', name: '音频', height: 38, locked: false, hidden: false, clips: [clip('F', 0, 6, 'audio')] }
  ],
  transitions: []
};
await evalJs(`(() => {
  const key = 'jy_timeline_docs_v1';
  const data = JSON.parse(localStorage.getItem(key) || 'null') || { activeId: '', docs: [] };
  data.docs = data.docs.filter(d => d.id !== 'doc_verify_cut_repeat');
  data.docs.push(${JSON.stringify(doc)});
  data.activeId = 'doc_verify_cut_repeat';
  localStorage.setItem(key, JSON.stringify(data));
})()`);
await call('Page.reload', { ignoreCache: true });
await delay(1600);
console.log('INITIAL:', JSON.stringify(await layout()));

await key('a', CTRL); // 全选 5 个片段
await seek(30);
await key('c', CTRL);
await key('v', CTRL);
console.log('AFTER COPY+PASTE @30:', JSON.stringify(await layout()));

// 选中的就是刚粘贴的 5 个片段；剪切后应消失，再粘到 55 保持排布
await key('x', CTRL);
console.log('AFTER CUT:', JSON.stringify(await layout()));
await seek(55);
await key('v', CTRL);
console.log('AFTER CUT+PASTE @55:', JSON.stringify(await layout()));

// 自动重复时间线
const repeatState = () => evalJs(`(() => ({
  btn: !!document.querySelector('#jy-tl-repeat-btn'),
  on: document.querySelector('#jy-tl-repeat-btn')?.classList.contains('on'),
  ghosts: document.querySelectorAll('.jy-clip[data-repeat]').length,
  marks: document.querySelectorAll('.jy-repeat-mark').length,
  realClips: document.querySelectorAll('.jy-clip').length
}))()`);
console.log('REPEAT BEFORE:', JSON.stringify(await repeatState()));
await evalJs(`document.querySelector('#jy-tl-repeat-btn').click()`);
await delay(120);
console.log('REPEAT ON:', JSON.stringify(await repeatState()));
await evalJs(`document.querySelector('#jy-tl-repeat-btn').click()`);
await delay(120);
console.log('REPEAT OFF:', JSON.stringify(await repeatState()));
ws.close();
