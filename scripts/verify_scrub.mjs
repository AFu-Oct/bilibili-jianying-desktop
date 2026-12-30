// 验证：时间线空白区单击移动预览轴，长按拖框多选不移动预览轴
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

console.log('INIT:', JSON.stringify(await evalJs(`(() => ({ playhead: document.getElementById('jy-tl-body')?.style.getPropertyValue('--jy-progress'), clips: document.querySelectorAll('.jy-clip').length }))()`)));

// 1) 先加两个片段，便于验证框选不改预览轴
await evalJs(`(() => {
  const b = document.getElementById('jy-tl-body'), br = b.getBoundingClientRect();
  const mk=(t,x,y)=>new MouseEvent(t,{bubbles:true,cancelable:true,button:0,clientX:x,clientY:y,view:window});
  const card=document.querySelector('.jy-card');
  if(card){ const cr=card.getBoundingClientRect(); const x=cr.left+cr.width/2,y=cr.top+cr.height/2;
    card.dispatchEvent(mk('mousedown',x,y)); window.dispatchEvent(mk('mousemove',br.left+120,br.top+br.height/2)); window.dispatchEvent(mk('mouseup',br.left+120,br.top+br.height/2)); }
})()`);
await new Promise(r => setTimeout(r, 200));

// 2) 空白区单击 → 预览轴应移动
const clickRes = await evalJs(`(() => {
  const r = document.getElementById('jy-tracks').getBoundingClientRect();
  const before = document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress');
  const x = r.left + 420, y = r.bottom - 8;
  const mk=(t,cx,cy)=>new MouseEvent(t,{bubbles:true,cancelable:true,button:0,clientX:cx,clientY:cy,view:window});
  const target = document.elementFromPoint(x,y) || document.getElementById('jy-tracks');
  target.dispatchEvent(mk('mousedown',x,y));
  window.dispatchEvent(mk('mouseup',x,y));
  return { before, target: target.className, after: document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress') };
})()`);
await new Promise(r => setTimeout(r, 200));
console.log('BLANK CLICK:', JSON.stringify(clickRes), 'settled=', await evalJs(`document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress')`));

// 3) 空白区长按拖框 → 预览轴不动，框选框出现并可多选
const dragRes = await evalJs(`(() => {
  const r = document.getElementById('jy-tracks').getBoundingClientRect();
  const before = document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress');
  const x = r.left + 60, y = r.top + 10;
  const tx = r.left + 500, ty = r.bottom - 10;
  const mk=(t,cx,cy)=>new MouseEvent(t,{bubbles:true,cancelable:true,button:0,clientX:cx,clientY:cy,view:window});
  const target = document.elementFromPoint(x,y) || document.getElementById('jy-tracks');
  target.dispatchEvent(mk('mousedown',x,y));
  window.dispatchEvent(mk('mousemove',x+30,y+5));
  window.dispatchEvent(mk('mousemove',tx,ty));
  const rect = !!document.querySelector('.jy-select-rect');
  window.dispatchEvent(mk('mouseup',tx,ty));
  return { before, target: target.className, after: document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress'), rect, selected: document.querySelectorAll('.jy-clip-selected').length };
})()`);
await new Promise(r => setTimeout(r, 200));
console.log('BLANK DRAG:', JSON.stringify(dragRes), 'settled=', await evalJs(`document.getElementById('jy-tl-body').style.getPropertyValue('--jy-progress')`));
ws.close();
