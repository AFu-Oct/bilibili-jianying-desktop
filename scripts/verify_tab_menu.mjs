// 验证：Ctrl+A 全选、右键时间线标签菜单（复制/重命名/删除）、重复片段外观与正常片段一致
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
const tabs = () => evalJs(`(() => ({
  list: Array.from(document.querySelectorAll('.jy-tl-tab')).map(x => x.querySelector('span')?.textContent),
  active: document.querySelector('.jy-tl-tab.active span')?.textContent,
  clips: document.querySelectorAll('.jy-clip').length
}))()`);
const menuClick = (act) => evalJs(`(() => {
  const b = document.querySelector('.jy-tl-menu button[data-m="${act}"]');
  if (!b) return null;
  b.click();
  return true;
})()`);

const clip = (label, start, dur, kind) => ({
  id: label + '_' + start, kind, start, dur, label, color: '#0d5a63', disabled: false,
  waveSeed: 1, waveKind: 'sfx', stickerId: '', stickerSrc: '', textLike: false,
  tfxSrc: '', materialSrc: '', solidColor: '', href: '', item: null
});
const doc = {
  id: 'doc_verify_tab_menu', name: '菜单测试',
  tracks: [
    { id: 'tr_v', kind: 'video', name: '主轨', height: 62, locked: false, hidden: false, isMain: true, clips: [clip('A', 0, 4, 'video'), clip('B', 4, 4, 'video')] },
    { id: 'tr_a', kind: 'audio', name: '音频', height: 38, locked: false, hidden: false, clips: [clip('F', 0, 6, 'audio')] }
  ],
  transitions: []
};
await evalJs(`(() => {
  const key = 'jy_timeline_docs_v1';
  const data = JSON.parse(localStorage.getItem(key) || 'null') || { activeId: '', docs: [] };
  data.docs = data.docs.filter(d => d.id !== 'doc_verify_tab_menu');
  data.docs.push(${JSON.stringify(doc)});
  data.activeId = '时间线01';
  localStorage.setItem(key, JSON.stringify(data));
})()`);
await call('Page.reload', { ignoreCache: true });
for (let i = 0; i < 80; i++) {
  await delay(250);
  if (await evalJs(`!!document.querySelector('.jy-tl-tab') && document.querySelectorAll('.jy-tl-tab').length >= 4`)) break;
}
console.log('TABS INITIAL:', JSON.stringify(await tabs()));

// 1) Ctrl+A 全选
await key('a', CTRL);
console.log('CTRL+A SELECTED:', await evalJs(`document.querySelectorAll('.jy-clip-selected').length + '/' + document.querySelectorAll('.jy-clip').length`));

// 2) 右键非当前标签（菜单测试）应显示 复制/重命名/删除，并切到该标签
await evalJs(`(() => {
  const tab = Array.from(document.querySelectorAll('.jy-tl-tab')).find(x => x.querySelector('span')?.textContent === '菜单测试');
  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 290, button: 2 }));
})()`);
await delay(120);
console.log('TAB MENU:', JSON.stringify(await evalJs(`Array.from(document.querySelectorAll('.jy-tl-menu button')).map(b => b.textContent)`)));
console.log('AFTER RIGHT-CLICK:', JSON.stringify(await tabs()));
await menuClick('clone');
await delay(150);
console.log('AFTER CLONE:', JSON.stringify(await tabs()));

// 3) 重命名：自定义弹窗输入
await evalJs(`(() => {
  const tab = document.querySelector('.jy-tl-tab.active');
  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 290, button: 2 }));
})()`);
await delay(100);
await menuClick('rename');
await delay(100);
console.log('RENAME DIALOG:', JSON.stringify(await evalJs(`({ open: !!document.querySelector('#jy-tl-rename-input'), val: document.querySelector('#jy-tl-rename-input')?.value })`)));
await evalJs(`(() => { const i = document.querySelector('#jy-tl-rename-input'); i.value = '改过名字'; document.querySelector('#jy-tl-rename-ok').click(); })()`);
await delay(120);
console.log('AFTER RENAME:', JSON.stringify(await tabs()));

// 4) 删除右键标签
await evalJs(`(() => {
  const tab = document.querySelector('.jy-tl-tab.active');
  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 290, button: 2 }));
})()`);
await delay(100);
await menuClick('delete');
await delay(120);
console.log('AFTER DELETE:', JSON.stringify(await tabs()));

// 5) 重复填充外观与正常片段一致（opacity/filter/背景相同，无斜线伪元素）
await key('a', CTRL);
await key('c', CTRL);
await evalJs(`(() => { const c = document.querySelector('.jy-clip'); const r = c.getBoundingClientRect(); const x = r.left + r.width/2; const y = document.querySelector('.jy-ruler').getBoundingClientRect().top + 10; document.querySelector('.jy-ruler').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,clientX:x,clientY:y,button:0})); document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,clientX:x,clientY:y,button:0})); })()`);
await delay(80);
await key('v', CTRL);
await delay(120);
await evalJs(`document.querySelector('#jy-tl-repeat-btn').click()`);
await delay(120);
console.log('GHOST STYLE:', JSON.stringify(await evalJs(`(() => {
  const a = document.querySelector('.jy-clip'), b = document.querySelector('.jy-ghost-clip');
  const sa = getComputedStyle(a), sb = getComputedStyle(b);
  return {
    ghosts: document.querySelectorAll('.jy-ghost-clip').length,
    realOpacity: sa.opacity, ghostOpacity: sb.opacity,
    realFilter: sa.filter, ghostFilter: sb.filter,
    ghostAfter: getComputedStyle(b, '::after').content,
    realBg: sa.backgroundColor, ghostBg: sb.backgroundColor
  };
})()`)));
ws.close();
