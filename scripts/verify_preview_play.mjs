// 验证：播放区预览图与点播放打开的视频一致；悬停不影响播放目标；只有左键点击才切换视频
let list = null;
for (let i = 0; i < 80 && !list; i++) {
  try { list = await (await fetch('http://127.0.0.1:9222/json')).json(); }
  catch (e) { await new Promise(r => setTimeout(r, 400)); }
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
async function click(x, y, button = 'left') { await mouse('mousePressed', x, y, button); await mouse('mouseReleased', x, y, button); await delay(150); }
async function key(k) {
  const code = 'Key' + k.toUpperCase(), vk = k.toUpperCase().charCodeAt(0);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: 0 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: 0 });
  await delay(150);
}
const center = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const waitHome = async () => {
  for (let i = 0; i < 80; i++) {
    await delay(250);
    const ok = await evalJs(`document.querySelectorAll('.jy-card').length >= 5 && !!document.querySelector('#jy-preview img.jy-preview-img')`);
    if (ok) return;
  }
  throw new Error('home not ready');
};
const waitVideo = async () => {
  for (let i = 0; i < 120; i++) {
    await delay(300);
    const ok = await evalJs(`document.documentElement.classList.contains('jy-player-mounted') && !!document.querySelector('.jy-frame:not(.jy-frame-loading)')`);
    if (ok) return;
  }
  throw new Error('video not ready');
};
const bvid = (href) => (href.match(/\/video\/(BV[0-9A-Za-z]+)/i) || [])[1] || '';

await call('Page.navigate', { url: 'https://www.bilibili.com/' });
await delay(600);
await waitHome();
const init = await evalJs(`(() => {
  const cards = Array.from(document.querySelectorAll('.jy-card'));
  return {
    previewSrc: document.querySelector('#jy-preview img.jy-preview-img')?.getAttribute('src'),
    selected: Number(cards.find(x => x.classList.contains('selected'))?.dataset.index),
    first: { title: cards[0]?.querySelector('.jy-card-title')?.textContent, cover: cards[0]?.querySelector('img')?.getAttribute('src') },
    hoverTarget: (() => { const c = cards[4]; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, title: c.querySelector('.jy-card-title')?.textContent }; })()
  };
})()`);
console.log('INIT:', JSON.stringify(init));

// 悬停到第 5 张卡片：只改高亮，不改播放区预览图
await mouse('mouseMoved', init.hoverTarget.x, init.hoverTarget.y);
await delay(250);
const afterHover = await evalJs(`(() => {
  const cards = Array.from(document.querySelectorAll('.jy-card'));
  return {
    previewSrc: document.querySelector('#jy-preview img.jy-preview-img')?.getAttribute('src'),
    selected: Number(cards.find(x => x.classList.contains('selected'))?.dataset.index)
  };
})()`);
console.log('HOVER:', JSON.stringify(afterHover));

// 按空格播放：应播放播放区封面对应的第一个视频，而不是悬停的第 5 个
await key(' ');
await waitVideo();
const afterPlay = await evalJs(`(() => {
  const f = document.querySelector('.jy-frame');
  let title = '';
  try { title = f.contentWindow.__jyFrame?.data()?.title || ''; } catch (e) {}
  return { href: location.href, frameSrc: f?.getAttribute('src'), cur: document.querySelector('#jy-cur')?.textContent, title };
})()`);
console.log('PLAY BY SPACE:', JSON.stringify({ ...afterPlay, bvid: bvid(afterPlay.frameSrc || afterPlay.href), expectTitle: init.first.title, titleMatches: afterPlay.title.includes(init.first.title) }));

// 回到首页，左键点击第 5 张卡片：应播放点击的视频
await call('Page.navigate', { url: 'https://www.bilibili.com/' });
await delay(600);
await waitHome();
const target = await evalJs(`(() => { const c = document.querySelectorAll('.jy-card')[4]; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, title: c.querySelector('.jy-card-title')?.textContent }; })()`);
await click(target.x, target.y);
await waitVideo();
const afterClick = await evalJs(`(() => {
  const f = document.querySelector('.jy-frame');
  let title = '';
  try { title = f.contentWindow.__jyFrame?.data()?.title || ''; } catch (e) {}
  return { href: location.href, frameSrc: f?.getAttribute('src'), title };
})()`);
console.log('CLICK CARD:', JSON.stringify({ ...afterClick, bvid: bvid(afterClick.frameSrc || afterClick.href), expectTitle: target.title, titleMatches: afterClick.title.includes(target.title) }));
console.log('JS ERRORS:', JSON.stringify(errors));
ws.close();
