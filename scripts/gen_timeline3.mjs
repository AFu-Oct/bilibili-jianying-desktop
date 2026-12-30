// 用已有素材程序化生成「时间线3」（参考密集剪辑时间线），写入 localStorage 并重载验证
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = 'D:/Python/伪B站';
const SRC = ROOT + '/src/jianying.user.js';
const SAVE_KEY = 'jy_timeline_docs_v1';
const src = fs.readFileSync(SRC, 'utf8');
const i0 = src.indexOf('  const HOT_CATS = [');
const i1 = src.indexOf('  function audioItemsOf(', i0);
if (i0 < 0 || i1 < 0) throw new Error('未找到数据常量区间');
const makeRng = 'function makeRng(seed){let s=(seed>>>0)||1;return()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};}';
const data = vm.runInNewContext('(function(){\n' + makeRng + '\n' + src.slice(i0, i1) + '\nreturn {MATERIAL_DATA,SOLID_COLORS,TEXT_DATA,TFX_DATA,AUDIO_ITEMS,MUSIC_CAT_KEYS,TEXT_IDS,TFX_IDS,STICKER_IDS};})()');

// 固定种子，保证每次生成结果一致
let seed = 20261230;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const round = (x) => Math.round(x * 1000) / 1000;
const uid = (p) => p + '_gen3_' + Math.random().toString(36).slice(2, 9);

const matIds = Object.keys(data.MATERIAL_DATA);
const videoIds = matIds.filter((id) => !id.startsWith('mat-solid-'));
const solidIds = Object.keys(data.SOLID_COLORS);
const flashIds = ['mat-solid-104', 'mat-solid-103', 'mat-solid-088', 'mat-solid-097', 'mat-solid-096'];
const sfx = data.AUDIO_ITEMS.sfx || [];
const musicCats = data.MUSIC_CAT_KEYS.slice(1);
const musicItems = musicCats.flatMap((k) => (data.AUDIO_ITEMS[k] || []).slice(0, 8));
const audioPool = sfx.concat(musicItems);

const TOTAL = 180; // 与参考图 00:00 → 03:00 一致
function vidClip(id, start, dur, label) {
  const solid = data.SOLID_COLORS[id];
  return {
    id: uid('clip'), kind: 'video', start: round(start), dur: round(dur),
    label: label || id, color: '#0d5a63', disabled: false,
    waveSeed: 0, waveKind: '', stickerId: '', stickerSrc: '', textLike: false,
    tfxSrc: '', materialSrc: solid ? '' : (data.MATERIAL_DATA[id] || ''),
    solidColor: solid || '', href: '', item: null
  };
}
function audClip(item, start, dur) {
  return {
    id: uid('clip'), kind: 'audio', start: round(start), dur: round(dur),
    label: item.name, color: '#123a5e', disabled: false,
    waveSeed: item.seed, waveKind: item.wave, waveDur: item.dur,
    stickerId: '', stickerSrc: '', textLike: false, tfxSrc: '', materialSrc: '', solidColor: '',
    href: '', item: null, audioId: item.id, author: item.author || '', cover: item.cover || ''
  };
}
function txtClip(id, start, dur) {
  return {
    id: uid('clip'), kind: 'text', start: round(start), dur: round(dur),
    label: id, color: '#8f4330', disabled: false, waveSeed: 0, waveKind: '',
    stickerId: '', stickerSrc: data.TEXT_DATA[id] || '', textLike: true,
    tfxSrc: '', materialSrc: '', solidColor: '', href: '', item: null
  };
}
function stkClip(id, start, dur) {
  return {
    id: uid('clip'), kind: 'sticker', start: round(start), dur: round(dur),
    label: id, color: '#6d2a5c', disabled: false, waveSeed: 0, waveKind: '',
    stickerId: id, stickerSrc: '', textLike: false,
    tfxSrc: '', materialSrc: '', solidColor: '', href: '', item: null
  };
}
function tfxClip(id, start, dur) {
  return {
    id: uid('clip'), kind: 'effect', start: round(start), dur: round(dur),
    label: id, color: '#6f5512', disabled: false, waveSeed: 0, waveKind: '',
    stickerId: '', stickerSrc: '', textLike: false,
    tfxSrc: data.TFX_DATA[id] || '', materialSrc: '', solidColor: '', href: '', item: null
  };
}
const track = (kind, name, height, clips, isMain) => ({
  id: uid('tr'), kind, name, height, locked: false, hidden: false,
  clips: clips.sort((a, b) => a.start - b.start), ...(isMain ? { isMain: true } : {})
});

// 主轨：连续密集剪辑，约 42 段铺满 180s，夹杂少量白/粉/黑纯色闪切
const main = [];
let t = 0, mi = 0;
while (t < TOTAL - 0.5) {
  const dur = Math.min(TOTAL - t, round(1.8 + rnd() * 6.4));
  let id;
  if (mi > 0 && rnd() < 0.07) id = pick(flashIds);
  else id = videoIds[(mi * 7 + Math.floor(rnd() * 11)) % videoIds.length];
  main.push(vidClip(id, t, dur));
  t = round(t + dur);
  mi++;
}

// 上层画中画/复合片段轨：较长的素材叠放，稀疏分布
const overlay1 = [];
[0.6, 8.2, 24, 47, 66, 89, 112, 136, 156, 170].forEach((s, i) => {
  overlay1.push(vidClip(videoIds[(i * 17 + 33) % videoIds.length], s, Math.min(TOTAL - s, 3 + rnd() * 9)));
});

// 上层小图标/装饰片段轨：大量 1~2.5s 短片段
const overlay2 = [];
for (let i = 0; i < 26; i++) {
  const s = round(1.2 + i * 6.7 + rnd() * 2.4);
  if (s < TOTAL - 1) overlay2.push(vidClip(videoIds[(i * 13 + 5) % videoIds.length], s, round(0.8 + rnd() * 1.7)));
}

// 音频轨 1：与剪辑点密集对应的短音效/音乐切片
const audio1 = [];
for (let i = 0; i < 34; i++) {
  const s = round(0.3 + i * 5.2 + rnd() * 1.6);
  if (s >= TOTAL - 1) break;
  audio1.push(audClip(audioPool[(i * 11 + 3) % audioPool.length], s, Math.min(TOTAL - s, round(1.4 + rnd() * 4.2))));
}
// 音频轨 2：中长段铺底，间隔分布
const audio2 = [];
for (let i = 0; i < 12; i++) {
  const s = round(4 + i * 14.5 + rnd() * 2);
  if (s >= TOTAL - 2) break;
  audio2.push(audClip(audioPool[(i * 19 + 12) % audioPool.length], s, Math.min(TOTAL - s, round(3 + rnd() * 8))));
}
// 音频轨 3：极稀疏的短音效点缀
const audio3 = [];
for (let i = 0; i < 7; i++) {
  const s = round(10 + i * 24 + rnd() * 5);
  if (s >= TOTAL - 2) break;
  audio3.push(audClip(sfx[(i * 7 + 5) % sfx.length], s, round(1.2 + rnd() * 2.5)));
}

// 文本轨、贴纸轨、特效轨
const texts = [0.5, 41, 83, 119, 152, 169].map((s, i) => txtClip(data.TEXT_IDS[(i * 19 + 4) % data.TEXT_IDS.length], s, round(2.5 + rnd() * 4)));
const stickers = [3, 22, 58, 95, 130, 161].map((s, i) => stkClip(data.STICKER_IDS[(i * 23 + 7) % data.STICKER_IDS.length], s, round(1.5 + rnd() * 2.5)));
const effects = [12, 52, 104, 146].map((s, i) => tfxClip(data.TFX_IDS.effect[(i * 5 + 2) % data.TFX_IDS.effect.length], s, round(2 + rnd() * 3)));

const doc = {
  id: uid('doc'), name: '时间线3',
  tracks: [
    track('video', '画中画', 62, overlay1, false),
    track('video', '叠加素材', 62, overlay2, false),
    track('video', '主轨', 62, main, true),
    track('audio', '音频', 38, audio1, false),
    track('audio', '音频2', 38, audio2, false),
    track('audio', '音频3', 38, audio3, false),
    track('text', '文本', 22, texts, false),
    track('sticker', '贴纸', 24, stickers, false),
    track('effect', '特效', 22, effects, false)
  ],
  transitions: []
};
console.log('GENERATED:', doc.name, 'tracks=' + doc.tracks.length,
  'clips=' + doc.tracks.map((tr) => tr.name + ':' + tr.clips.length).join(' '),
  'mainEnd=' + main[main.length - 1].start + main[main.length - 1].dur);

// CDP 写入 localStorage
let list = null;
for (let i = 0; i < 60 && !list; i++) {
  try { list = await (await fetch('http://127.0.0.1:9222/json')).json(); }
  catch (e) { await new Promise(r => setTimeout(r, 500)); }
}
if (!list) throw new Error('debug port 9222 not ready');
const page = list.find(x => x.type === 'page');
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
const json = JSON.stringify(doc);
await evalJs(`(() => {
  const key = ${JSON.stringify(SAVE_KEY)};
  const data = JSON.parse(localStorage.getItem(key) || 'null') || { activeId: '', docs: [] };
  data.docs = data.docs.filter(d => d.name !== '时间线3');
  data.docs.push(${json});
  data.activeId = data.docs[data.docs.length - 1].id;
  localStorage.setItem(key, JSON.stringify(data));
  return data.docs.map(d => d.name);
})()`);
console.log('SAVED DOCS:', JSON.stringify(await evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)})).docs.map(d=>d.name)`)));
await call('Page.reload', { ignoreCache: true });
await delay(2200);
console.log('AFTER RELOAD:', JSON.stringify(await evalJs(`(() => ({
  tabs: Array.from(document.querySelectorAll('.jy-tl-tab')).map(x => x.textContent),
  active: document.querySelector('.jy-tl-tab.active')?.textContent,
  tracks: Array.from(document.querySelectorAll('.jy-track')).map(x => ({ name: x.querySelector('.jy-th-name')?.textContent, clips: x.querySelectorAll('.jy-clip').length })),
  info: document.querySelector('#jy-tl-info')?.textContent
}))()`)));
ws.close();
