// 验证旧存档中混放在贴纸轨的文本片段会自动拆到文本轨，并在结束后恢复原存档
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
const KEY = 'jy_timeline_docs_v1';
const backup = await evalJs(`localStorage.getItem(${JSON.stringify(KEY)})`);
await evalJs(`(() => {
  const data = { activeId: 'doc_test', docs: [{
    id: 'doc_test', name: '测试迁移',
    tracks: [
      { id: 'tr_main', kind: 'video', name: '主轨', height: 44, isMain: true, locked: false, hidden: false, clips: [] },
      { id: 'tr_stk', kind: 'sticker', name: '贴纸轨', height: 24, locked: false, hidden: false, clips: [
        { id: 'c_text', kind: 'sticker', start: 0, dur: 5, label: '文本旧片段', textLike: true, stickerSrc: 'data:image/webp;base64,UklGRg==', color: '#9c4937' },
        { id: 'c_stk', kind: 'sticker', start: 6, dur: 5, label: '贴纸旧片段', textLike: false, stickerId: 'icon-001', color: '#d69329' }
      ] }
    ], transitions: []
  }] };
  localStorage.setItem(${JSON.stringify(KEY)}, JSON.stringify(data));
})()`);
await call('Page.reload', { ignoreCache: true });
await delay(3500);
const result = await evalJs(`(() => Array.from(document.querySelectorAll('.jy-track')).map(t => ({
  kind: t.className.replace('jy-track ',''),
  clips: Array.from(t.querySelectorAll('.jy-clip')).map(c => ({ cls: c.className.replace('jy-clip ',''), label: c.title.split('\\n')[0] }))
})))()`);
console.log('MIGRATION', JSON.stringify(result));
await evalJs(`(() => { const k=${JSON.stringify(KEY)}; const v=${JSON.stringify(backup)}; if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); })()`);
console.log('BACKUP RESTORED', backup === null ? 'null' : (backup.length + ' chars'));
ws.close();
