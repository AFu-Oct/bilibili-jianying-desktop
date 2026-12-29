// 剪映专业版皮肤（B站桌面版）
// 由桌面程序（WebView2）在 document-start 注入到 B 站页面及其同源子框架：
// - 顶层页面：构建并常驻剪映外壳，切换分区/视频时不刷新页面
// - 同源子框架（视频页）：只保留播放器画面，并把播放控制暴露给外壳

(function () {
  'use strict';

  // 用 document 级标记：iframe 首次导航会复用同一个 window，window 级标记会让真实页面被误判为已执行
  if (document.__JY_SKIN_ACTIVE__) return;
  document.__JY_SKIN_ACTIVE__ = true;

  const VERSION = '1.0.0';
  const STORE_ORIGINAL = 'jy_original_v1';
  const APP_TITLE = '剪映专业版';
  const LOG = '[剪映皮肤]';
  const DESKTOP = !!(window.chrome && window.chrome.webview);
  function desktopPost(payload) {
    if (!DESKTOP) return;
    try { window.chrome.webview.postMessage(JSON.stringify(payload)); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 页面模式识别
  // ---------------------------------------------------------------------------
  const host = location.hostname;
  const path = location.pathname;
  let mode = null;
  if (host === 'search.bilibili.com') mode = 'search';
  else if (host === 'passport.bilibili.com') mode = 'login';
  else if (host === 'www.bilibili.com' || host === 'bilibili.com') {
    if (/^\/video\/(BV|av)/i.test(path)) mode = 'video';
    else if (/^\/v\/popular(\/|$)/.test(path)) mode = 'list';
    else if (path === '/' || path === '/index.html' || path === '') mode = 'home';
    else if (/^\/login(\/|$)/i.test(path)) mode = 'login';
  }
  if (!mode) return;
  const IS_FRAME = (() => { try { return window.top !== window; } catch (e) { return true; } })();
  // 热门页只在隐藏列表子框架里提取数据，不作为顶层界面
  if (mode === 'list' && !IS_FRAME) return;
  const TOP_IS_HOME = !IS_FRAME && mode === 'home';

  // ---------------------------------------------------------------------------
  // 启动遮罩：脚本第一时间盖住原版页面，避免原版 B 站画面闪现
  // ---------------------------------------------------------------------------
  const BOOT_CSS = `
  html.jy-booting { background: #141414 !important; }
  html.jy-booting body { overflow: hidden !important; }
  #jy-boot { position: fixed; inset: 0; z-index: 2147483647; background: #141414; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; color: #8a8a8a; font: 13px "Microsoft YaHei", "PingFang SC", sans-serif; letter-spacing: 1px; }
  #jy-boot .jy-boot-logo { display: flex; align-items: center; gap: 8px; color: #ededed; font-size: 19px; font-weight: 700; }
  #jy-boot .jy-boot-logo svg { width: 28px; height: 28px; }
  #jy-boot .jy-boot-bar { width: 132px; height: 2px; background: #2a2a2a; border-radius: 2px; overflow: hidden; }
  #jy-boot .jy-boot-bar::after { content: ''; display: block; width: 42%; height: 100%; background: #00c1cd; border-radius: 2px; animation: jy-boot-move 1.1s ease-in-out infinite; }
  @keyframes jy-boot-move { 0% { transform: translateX(-110%); } 100% { transform: translateX(280%); } }
  `;
  let bootEl = null;
  let bootStyle = null;
  let bootRetry = 0;
  function showBoot() {
    try {
      const rootEl = document.documentElement;
      if (!rootEl) {
        if (bootRetry++ < 300) setTimeout(showBoot, 1);
        return;
      }
      if (!bootStyle) {
        bootStyle = document.createElement('style');
        bootStyle.id = 'jy-boot-style';
        bootStyle.textContent = BOOT_CSS;
        (document.head || rootEl).appendChild(bootStyle);
      }
      rootEl.classList.add('jy-booting');
      if (!bootEl) {
        bootEl = document.createElement('div');
        bootEl.id = 'jy-boot';
        bootEl.innerHTML = '<div class="jy-boot-logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="6" cy="6.5" r="2.6"/><circle cx="6" cy="17.5" r="2.6"/><path d="M8.3 8L20 17M8.3 16L20 7"/></svg><span>剪映专业版</span></div><div class="jy-boot-bar"></div>';
        (document.body || rootEl).appendChild(bootEl);
      }
    } catch (e) {
      if (bootRetry++ < 300) setTimeout(showBoot, 1);
    }
  }
  function hideBoot() {
    try {
      if (bootEl) { bootEl.remove(); bootEl = null; }
      if (bootStyle) { bootStyle.remove(); bootStyle = null; }
      if (document.documentElement) document.documentElement.classList.remove('jy-booting');
    } catch (e) { /* ignore */ }
  }
  if (!IS_FRAME && mode !== 'login') showBoot();

  const state = {
    mode,
    root: null,
    frame: null,
    frameDoc: null,
    frameWin: null,
    frameToken: 0,
    pendingHref: '',
    currentVideo: null,
    homeCards: [],
    searchPage: 1,
    searchToken: 0,
    searchHasMore: false,
    keyword: '',
    listFrame: null,
    layout: null,
    layoutDrag: null,
    cards: [],
    gridItems: [],
    selected: 0,
    videoData: null,
    videoEl: null,
    playerMounted: false,
    timelineItems: [],
    timelineRanges: [],
    timelineTotal: 0,
    timelineZoom: 1,
    timelinePps: 1,
    tlClips: [],
    imported: false,
    draftTimeline: null,
    demoTl: null,
    demoTracksHtml: '',
    playT: 0,
    lastThumbTs: 0,
    draftPrevLoop: false,
    comments: { list: [], total: 0 },
    commentParams: null,
    loadingMore: false,
    activeTab: 'media',
    activeRtab: 'text',
    folderKey: 'home',
    hotCat: 'popular',
    stickerCat: 0,
    stickerOrder: [],
    stickerClips: [],
    hotToken: 0,
    thumbW: 60,
    previewPct: 100,
    allGridItems: [],
    browseMode: 'home',
    videoLoading: false,
    videoZoom: 1,
    videoZoomOrigin: '50% 50%',
    cinema: false,
    cinemaPrevZoom: 1,
    commentsPage: 1,
    commentsLoadingMore: false,
    commentsNoMore: false,
    suppressFolderClick: false,
    partitionCache: Object.create(null),
    partitionPage: Object.create(null),
    partitionPending: Object.create(null),
    selectToken: 0,
    refreshing: false,
    previewRatio: 'landscape',
    videoRelated: [],
    login: null,
    tickCount: 0,
    diagOpen: false,
    diagHover: false,
    diagTick: 0,
    errors: [],
    logs: []
  };
  let refs = {};

  // ---------------------------------------------------------------------------
  // 工具函数
  // ---------------------------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout = 10000, interval = 300) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const v = fn();
        if (v) return v;
      } catch (e) { /* ignore */ }
      await sleep(interval);
    }
    return null;
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  function parseDur(str) {
    const parts = String(str || '').trim().split(':').map(Number);
    if (!parts.length || parts.some((n) => !isFinite(n))) return 0;
    return parts.reduce((a, b) => a * 60 + b, 0);
  }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  function fmtTC(sec) {
    sec = Math.max(0, sec || 0);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const f = Math.floor((sec % 1) * 30);
    return [h, m, s, f].map((n) => String(n).padStart(2, '0')).join(':');
  }
  function niceStep(x) {
    const list = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
    for (const n of list) if (n >= x) return n;
    return 1800;
  }
  function normalizeVideoHref(href) {
    if (!href) return '';
    const m = String(href).match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
    if (m) {
      const pm = String(href).match(/[?&]p=(\d+)/);
      return 'https://www.bilibili.com/video/' + m[1] + '/' + (pm ? '?p=' + pm[1] : '');
    }
    if (href.startsWith('//')) return 'https:' + href;
    if (href.startsWith('/')) return location.origin + href;
    return href;
  }
  function absUrl(u) {
    if (!u) return '';
    return u.startsWith('//') ? 'https:' + u : u;
  }
  function addLog(msg, level) {
    const line = String(msg == null ? '' : msg);
    state.logs.push(line);
    if (state.logs.length > 40) state.logs.shift();
    try {
      if (level === 'error') console.warn(LOG, line);
      else console.log(LOG, line);
    } catch (_) { /* ignore */ }
    if (IS_FRAME) {
      // 子框架的 chrome.webview.postMessage 不触发宿主 WebMessageReceived，统一经父页面转发
      try { if (window.parent && window.parent !== window) window.parent.postMessage({ jy: 'frame-log', level: level || 'info', msg: line }, '*'); } catch (_) { /* ignore */ }
    } else {
      desktopPost({ jy: 'log', level: level || 'info', msg: line });
    }
  }
  if (!IS_FRAME) {
    window.addEventListener('message', (ev) => {
      const d = ev.data;
      if (!d || d.jy !== 'frame-log' || typeof d.msg !== 'string') return;
      let own = false;
      try {
        const frames = document.querySelectorAll('iframe');
        for (let i = 0; i < frames.length; i++) {
          if (frames[i].contentWindow === ev.source) { own = true; break; }
        }
      } catch (_) { /* ignore */ }
      if (!own) return;
      desktopPost({ jy: 'log', level: d.level || 'info', msg: '[frame] ' + d.msg });
    });
  }
  function logErr(e) {
    const text = String(e && e.message ? e.message : e);
    state.errors.push(text);
    if (state.errors.length > 6) state.errors.shift();
    addLog('错误: ' + text, 'error');
  }

  // ---------------------------------------------------------------------------
  // 图标
  // ---------------------------------------------------------------------------
  const svg = (d, vb = '0 0 24 24') => `<svg class="jy-ic" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC = {
    media: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none"/>'),
    audio: svg('<path d="M9 17V6l10-2v11"/><circle cx="6.5" cy="17" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>'),
    text: svg('<path d="M5 6h14M12 6v13M9 19h6"/>'),
    sticker: svg('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 14c1.8 1.6 4.2 1.6 6 0"/><circle cx="9" cy="9.5" r=".9" fill="currentColor" stroke="none"/><circle cx="15" cy="9.5" r=".9" fill="currentColor" stroke="none"/>'),
    effect: svg('<path d="M11 3l2 4.8 4.8 2-4.8 2-2 4.8-2-4.8-4.8-2 4.8-2z"/><path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>'),
    transition: svg('<path d="M4 7l7 5-7 5zM20 7l-7 5 7 5z"/>'),
    caption: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 11h4M13 11h4M7 15h7"/>'),
    smart: svg('<path d="M5 19L14 10M12 4l1 2.4 2.4 1-2.4 1L12 11l-1-2.6-2.4-1 2.4-1z"/><path d="M18 14l.8 1.7 1.7.8-1.7.8L18 19l-.8-1.7-1.7-.8 1.7-.8z"/>'),
    filter: svg('<circle cx="9" cy="10" r="5"/><circle cx="15" cy="10" r="5"/><circle cx="12" cy="15" r="5"/>'),
    adjust: svg('<path d="M4 7h9M18 7h2M4 12h3M11 12h9M4 17h11M20 17h0"/><circle cx="15.5" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>'),
    template: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/>'),
    avatar: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M7 18c1.2-2.4 3-3.5 5-3.5s3.8 1.1 5 3.5"/>'),
    plugin: svg('<path d="M9 4h3a2 2 0 1 1 4 0h2v4a2 2 0 1 0 0 4v4h-4a2 2 0 1 0-4 0H6v-4a2 2 0 1 0 0-4V4z"/>'),
    diamond: svg('<path d="M12 3l4 5-4 13-4-13z"/><path d="M8 8h8"/>'),
    star: svg('<path d="M12 3l2.6 5.6 6.1.8-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.4l6.1-.8z"/>'),
    share: svg('<path d="M4 12v7h16v-7M12 15V4M8 8l4-4 4 4"/>'),
    export: svg('<path d="M12 16V4M7.5 8.5L12 4l4.5 4.5M5 16v3h14v-3"/>'),
    play: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>'),
    pause: svg('<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/>'),
    fs: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    search: svg('<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>'),
    grid: svg('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>'),
    filter2: svg('<path d="M4 6h16M7 12h10M10 18h4"/>'),
    chevron: svg('<path d="M7 10l5 5 5-5"/>'),
    undo: svg('<path d="M9 7L4 12l5 5"/><path d="M4 12h10a5 5 0 0 1 5 5v1"/>'),
    redo: svg('<path d="M15 7l5 5-5 5"/><path d="M20 12H10a5 5 0 0 0-5 5v1"/>'),
    split: svg('<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8 8.5L19 16M8 15.5L19 8"/>'),
    trash: svg('<path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13"/>'),
    freeze: svg('<path d="M12 3v18M4 7l16 10M20 7L4 17"/>'),
    reverse: svg('<path d="M10 7L5 12l5 5M14 7l5 5-5 5"/>'),
    mirror: svg('<path d="M12 4v16M8 7L4 12l4 5M16 7l4 5-4 5"/>'),
    rotate: svg('<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4"/>'),
    crop: svg('<path d="M7 3v14a2 2 0 0 0 2 2h12M3 7h14a2 2 0 0 1 2 2v12"/>'),
    magnet: svg('<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z"/>'),
    importTl: svg('<path d="M12 4v11M7.5 11.5L12 16l4.5-4.5M5 19h14"/>'),
    link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
    eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
    zoom: svg('<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4M8.5 11h5M11 8.5v5"/>'),
    zoomOut: svg('<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4M8.5 11h5"/>'),
    zoomIn: svg('<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4M8.5 11h5M11 8.5v5"/>'),
    lock: svg('<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/>'),
    volume: svg('<path d="M4 9v6h4l5 4V5L9 9z"/><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5"/>'),
    sfx: svg('<path d="M4 9v6h4l5 4V5L9 9z"/><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5"/><path d="M19 7a7 7 0 0 1 0 10"/>'),
    user: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.2-3.4 3.8-5 7-5s5.8 1.6 7 5"/>'),
    danmaku: svg('<path d="M4 6h16v10.5H9l-4 3.2V16.5H4z"/><path d="M8 10h8M8 13h5"/>'),
    alignLeft: svg('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'),
    alignCenter: svg('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'),
    alignRight: svg('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'),
    alignJustify: svg('<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>'),
    alignTop: svg('<path d="M4 5h16M8 8v10M12 8v7M16 8v11"/>'),
    alignMiddle: svg('<path d="M4 12h16M8 7v10M12 9v6M16 7v10"/>'),
    alignBottom: svg('<path d="M4 19h16M8 6v10M12 9v7M16 5v11"/>')
  };

  // ---------------------------------------------------------------------------
  // 样式
  // ---------------------------------------------------------------------------
  const CSS = `
  html.jy-skin { scrollbar-width: none !important; }
  html.jy-skin::-webkit-scrollbar, html.jy-skin body::-webkit-scrollbar { width: 0 !important; height: 0 !important; }
  html.jy-skin .bili-mini-mask, html.jy-skin .bili-mini-style-dialog { display: none !important; }
  #jy-root, #jy-root * { box-sizing: border-box; }
  #jy-root {
    --jy-head-w: 86px;
    --jy-gap: 6px;
    --jy-left-w: 320px;
    --jy-right-w: 360px;
    --jy-tl-h: 340px;
    --jy-thumb-w: 60px;
    position: fixed; inset: 0; z-index: 2147483000;
    display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: 44px minmax(0, 1fr) var(--jy-gap) var(--jy-tl-h);
    row-gap: 0; padding: 0 6px 6px;
    background: #141414; color: #e4e4e4; overflow: hidden;
    font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", "Hiragino Sans GB", sans-serif;
    font-size: 12px; line-height: 1.4; text-align: left; letter-spacing: 0;
    user-select: none; -webkit-font-smoothing: antialiased;
  }
  #jy-root > * { min-width: 0; }
  #jy-root button, #jy-root input, #jy-root textarea, #jy-root select { font-family: inherit; font-size: inherit; color: inherit; }
  #jy-root button { cursor: pointer; }
  #jy-root img { display: block; }
  #jy-root .jy-ic { width: 18px; height: 18px; flex: none; }
  #jy-root ::-webkit-scrollbar { width: 6px; height: 6px; }
  #jy-root ::-webkit-scrollbar-thumb { background: #4a4a4a; border-radius: 3px; }
  #jy-root ::-webkit-scrollbar-track { background: transparent; }

  /* ---------- 顶栏 ---------- */
  .jy-top { display: flex; align-items: center; justify-content: space-between; background: transparent; padding: 0 2px 0 6px; min-width: 0; }
  .jy-top-left { display: flex; align-items: center; gap: 14px; min-width: 0; }
  .jy-logo { display: flex; align-items: center; gap: 6px; color: #fff; font-size: 15px; font-weight: 700; letter-spacing: 1px; }
  .jy-logo svg { width: 19px; height: 19px; }
  .jy-menu-btn { display: flex; align-items: center; gap: 4px; height: 26px; padding: 0 9px; background: #2b2b2b; border: 1px solid #383838; border-radius: 4px; color: #d6d6d6; font-size: 12px; }
  .jy-menu-btn:hover { background: #353535; }
  .jy-menu-btn .jy-ic { width: 13px; height: 13px; }
  .jy-top-right { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .jy-vip { display: flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 12px; background: #222; color: #e6e6e6; font-size: 11px; white-space: nowrap; }
  .jy-vip .jy-ic { width: 14px; height: 14px; color: #7fd9ff; }
  .jy-credit { display: flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 12px; background: #222; color: #e6e6e6; font-size: 11px; }
  .jy-credit .jy-ic { width: 13px; height: 13px; color: #00c1cd; }
  .jy-top-btn { height: 26px; padding: 0 10px; border-radius: 4px; border: none; background: transparent; color: #cfcfcf; font-size: 12px; display: flex; align-items: center; gap: 4px; white-space: nowrap; }
  .jy-top-btn:hover { background: #2b2b2b; color: #fff; }
  .jy-top-btn .jy-ic { width: 14px; height: 14px; }
  .jy-export { display: flex; align-items: center; gap: 5px; height: 28px; padding: 0 14px; border-radius: 4px; border: none; background: #00c1cd; color: #04292c; font-size: 12px; font-weight: 700; white-space: nowrap; }
  .jy-export:hover { background: #1ad3de; }
  .jy-export .jy-ic { width: 14px; height: 14px; }
  .jy-login-btn { display: flex; align-items: center; gap: 5px; height: 28px; max-width: 150px; padding: 0 11px; border-radius: 4px; border: 1px solid #3d3d3d; background: #2a2a2a; color: #e8e8e8; font-size: 12px; white-space: nowrap; }
  .jy-login-btn:hover { background: #363636; border-color: #4a4a4a; }
  .jy-login-btn .jy-ic { width: 14px; height: 14px; color: #b9b9b9; }
  .jy-login-btn span { overflow: hidden; text-overflow: ellipsis; }
  .jy-login-face { width: 18px; height: 18px; border-radius: 50%; object-fit: cover; flex: none; }
  .jy-login-btn.logged { border-color: #00c1cd; color: #dffbff; background: #123336; }
  .jy-login-wrap { position: relative; flex: none; }
  .jy-login-pop { display: none; position: absolute; right: 0; top: 34px; min-width: 168px; background: #2b2b2b; border: 1px solid #3d3d3d; border-radius: 6px; padding: 6px; box-shadow: 0 10px 28px rgba(0,0,0,.5); z-index: 36; }
  .jy-login-pop.open { display: block; }
  .jy-login-name { padding: 6px 8px 8px; color: #cfcfcf; font-size: 12px; border-bottom: 1px solid #3d3d3d; margin-bottom: 4px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .jy-logout-btn { display: flex; width: 100%; align-items: center; justify-content: center; height: 30px; border: none; border-radius: 4px; background: transparent; color: #ff8a8a; font-size: 12px; }
  .jy-logout-btn:hover { background: #3b3b3b; color: #ffb0b0; }
  .jy-logout-btn:disabled { opacity: .6; cursor: default; }
  .jy-win { display: flex; align-items: center; gap: 2px; margin-left: 4px; }
  .jy-win button { width: 28px; height: 26px; border: none; background: transparent; color: #b9b9b9; font-size: 14px; line-height: 1; border-radius: 3px; }
  .jy-win button:hover { background: #2b2b2b; color: #fff; }
  .jy-win #jy-close-btn:hover { background: #c42b1c; color: #fff; }

  /* ---------- 菜单 ---------- */
  .jy-menu-pop { position: absolute; top: 42px; left: 74px; min-width: 190px; background: #2b2b2b; border: 1px solid #3d3d3d; border-radius: 6px; padding: 6px; box-shadow: 0 10px 28px rgba(0,0,0,.5); z-index: 30; display: none; }
  .jy-menu-pop.open { display: block; }
  .jy-menu-pop button { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 18px; height: 30px; padding: 0 10px; border: none; background: transparent; border-radius: 4px; color: #ddd; font-size: 12px; text-align: left; }
  .jy-menu-pop button:hover { background: #3b3b3b; color: #fff; }
  .jy-menu-pop button small { color: #8d8d8d; font-size: 11px; }
  .jy-menu-pop .jy-sep { height: 1px; background: #3d3d3d; margin: 4px 6px; }

  /* ---------- 左侧模块标签栏（位于左侧预览/素材区内，随左侧宽度横向滚动） ---------- */
  .jy-bar { display: flex; align-items: center; height: 50px; flex: none; background: #303030; border-bottom: 1px solid #1f1f1f; min-width: 0; overflow: hidden; }
  .jy-tabs { display: flex; align-items: stretch; height: 100%; flex: 1; min-width: 0; padding-left: 2px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
  .jy-tabs::-webkit-scrollbar { display: none; }
  .jy-tab { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; width: 48px; flex: none; height: 100%; border: none; background: transparent; color: #b9b9b9; font-size: 10px; padding: 0; white-space: nowrap; }
  .jy-tab:hover { color: #fff; background: #373737; }
  .jy-tab .jy-ic { width: 18px; height: 18px; }
  .jy-tab.active { color: #00c1cd; }
  .jy-tab.active::after { content: ''; position: absolute; left: 12px; right: 12px; bottom: 0; height: 2px; background: #00c1cd; border-radius: 2px; }
  .jy-bar-right { flex: none; display: flex; align-items: center; padding: 0 5px 0 3px; border-left: 1px solid #282828; color: #9a9a9a; }
  .jy-bar-right .jy-ic { width: 16px; height: 16px; }

  /* ---------- 主区域（左 / 中 / 右，间隙即拖拽分隔条） ---------- */
  .jy-main { display: grid; grid-template-columns: var(--jy-left-w) var(--jy-gap) minmax(0, 1fr) var(--jy-gap) var(--jy-right-w); column-gap: 0; min-height: 0; min-width: 0; margin-top: var(--jy-gap); background: transparent; }

  /* ---------- 模块分隔条（拖动调整大小，双击复位） ---------- */
  .jy-split { position: relative; z-index: 8; background: transparent; flex: none; }
  .jy-split::after { content: ''; position: absolute; border-radius: 3px; background: transparent; transition: background .12s; }
  .jy-split-v { cursor: col-resize; width: var(--jy-gap); height: 100%; }
  .jy-split-v::after { left: 2px; right: 2px; top: 0; bottom: 0; }
  .jy-split-v::before { content: ''; position: absolute; left: -4px; right: -4px; top: 0; bottom: 0; }
  .jy-split-h { cursor: row-resize; height: var(--jy-gap); width: 100%; }
  .jy-split-h::after { top: 2px; bottom: 2px; left: 0; right: 0; }
  .jy-split-h::before { content: ''; position: absolute; left: 0; right: 0; top: -4px; bottom: -4px; }
  .jy-split:hover::after, .jy-split.dragging::after { background: rgba(0, 193, 205, .6); }
  .jy-drag-mask { position: fixed; inset: 0; z-index: 2147483600; }
  html.jy-layout-dragging iframe { pointer-events: none !important; }

  /* ---------- 左侧素材库 ---------- */
  .jy-left { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #262626; border-radius: 4px; overflow: hidden; }
  .jy-left-toolbar { display: flex; align-items: center; gap: 8px; height: 44px; flex: none; padding: 0 10px; border-bottom: 1px solid #1c1c1c; min-width: 0; }
  .jy-import-btn { display: flex; align-items: center; gap: 4px; height: 28px; padding: 0 9px; border-radius: 4px; border: 1px solid #3b3b3b; background: #2f2f2f; color: #dedede; font-size: 12px; white-space: nowrap; }
  .jy-import-btn:hover { background: #3a3a3a; }
  .jy-import-btn .jy-ic { width: 12px; height: 12px; color: #8f8f8f; }
  .jy-import-btn .jy-dot { width: 7px; height: 7px; border-radius: 50%; background: #2f8fff; }
  .jy-icon-btn { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 4px; border: none; background: transparent; color: #a9a9a9; flex: none; }
  .jy-icon-btn:hover { background: #333; color: #fff; }
  .jy-icon-btn .jy-ic { width: 16px; height: 16px; }
  .jy-search { flex: 1; min-width: 40px; display: flex; align-items: center; gap: 5px; height: 28px; padding: 0 8px; border-radius: 4px; background: #1e1e1e; border: 1px solid #333; color: #8f8f8f; }
  .jy-search:focus-within { border-color: #00c1cd; }
  .jy-search .jy-ic { width: 13px; height: 13px; }
  .jy-search input { flex: 1; min-width: 0; background: transparent; border: none; outline: none; color: #ddd; font-size: 12px; padding: 0; }
  .jy-search input::placeholder { color: #777; }
  .jy-left-body { flex: 1; min-height: 0; display: flex; }
  .jy-folders { width: 92px; flex: none; padding: 8px 6px; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; }
  .jy-folder { position: relative; height: 30px; flex: none; display: flex; align-items: center; padding: 0 10px; border: none; border-radius: 5px; background: transparent; color: #b4b4b4; font-size: 12px; text-align: left; white-space: nowrap; }
  .jy-folder:hover { background: #2f2f2f; color: #e8e8e8; }
  .jy-folder.active { background: #333; color: #00c1cd; }
  .jy-folder.active::after, .jy-sticker-cat.active::after { content: ''; position: absolute; left: 6px; right: 6px; bottom: 0; height: 2px; border-radius: 2px; background: #00c1cd; }
  .jy-folder.dragging { background: #3a3a3a; color: #fff; opacity: .85; box-shadow: 0 2px 8px rgba(0,0,0,.45); }
  .jy-folders.jy-folders--drag { cursor: grabbing; }
  .jy-folder-tip { position: fixed; z-index: 2147483100; padding: 4px 8px; border-radius: 4px; background: #111; border: 1px solid #3a3a3a; color: #d8d8d8; font-size: 11px; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .22s ease; box-shadow: 0 4px 12px rgba(0,0,0,.4); }
  .jy-folder-tip.show { opacity: 1; }
  .jy-media { flex: 1; min-width: 0; display: flex; flex-direction: column; padding-left: 2px; }
  .jy-media-head { height: 34px; flex: none; display: flex; align-items: center; gap: 5px; color: #d6d6d6; font-size: 12px; padding-right: 6px; white-space: nowrap; overflow: hidden; }
  #jy-media-title { flex: none; max-width: 46%; overflow: hidden; text-overflow: ellipsis; }
  .jy-media-count { color: #7f7f7f; font-size: 10px; flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .jy-thumb-ctls { margin-left: auto; display: flex; align-items: center; gap: 5px; flex: none; }
  .jy-thumb-ctl { display: flex; align-items: center; gap: 3px; flex: none; color: #8f8f8f; }
  .jy-thumb-ctl svg { width: 12px; height: 12px; flex: none; }
  .jy-thumb-btn { display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; flex: none; padding: 0; border: none; border-radius: 4px; background: transparent; color: #9a9a9a; cursor: pointer; }
  .jy-thumb-btn:hover { background: #3a3a3a; color: #fff; }
  .jy-thumb-btn.on { color: #00c1cd; background: #183336; }
  .jy-thumb-btn.loading svg { animation: jy-spin .8s linear infinite; }
  .jy-thumb-btn:disabled { opacity: .6; cursor: default; }
  @keyframes jy-spin { to { transform: rotate(360deg); } }
  .jy-thumb-range { flex: none; width: 38px; margin: 0; }
  .jy-count-range { width: 52px; }
  /* 素材网格列数随左侧模块宽度自动增减；缩略图大小由 --jy-thumb-w 控制 */
  .jy-grid { flex: 1; min-height: 0; overflow-y: auto; padding: 0 10px 12px 2px; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--jy-thumb-w, 60px), 1fr)); gap: 12px 8px; align-content: start; }
  .jy-card { min-width: 0; cursor: pointer; }
  .jy-card-thumb { position: relative; aspect-ratio: 3 / 2; border-radius: 6px; overflow: hidden; background: #3d3d3d; border: 1px solid transparent; display: flex; align-items: center; justify-content: center; }
  .jy-card:hover .jy-card-thumb { border-color: #5a5a5a; }
  .jy-card.selected .jy-card-thumb { border-color: #00c1cd; }
  /* 封面按高度顶满容器，左右多余部分居中裁掉；竖屏模式则只在 3:2 容器正中留一个 9:16 显示区 */
  .jy-card-media { width: 100%; height: 100%; overflow: hidden; display: flex; align-items: center; justify-content: center; }
  .jy-card-media img { height: 100%; width: auto; max-width: none; flex: none; display: block; }
  .jy-ratio-portrait .jy-card-media { width: auto; height: 100%; aspect-ratio: 9 / 16; }
  .jy-card-dur { position: absolute; right: 4px; bottom: 4px; padding: 0 4px; height: 16px; line-height: 16px; border-radius: 3px; background: rgba(0,0,0,.72); color: #f0f0f0; font-size: 10px; font-family: Consolas, monospace; }
  .jy-card-add { position: absolute; left: 4px; top: 4px; width: 18px; height: 18px; border-radius: 4px; background: rgba(0,0,0,.62); color: #00c1cd; font-size: 13px; line-height: 17px; text-align: center; opacity: 0; transition: opacity .12s; }
  .jy-card:hover .jy-card-add { opacity: 1; }
  .jy-card-title { margin-top: 5px; color: #cfcfcf; font-size: 11px; line-height: 15px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; word-break: break-all; }
  .jy-card:hover .jy-card-title { color: #fff; }
  .jy-empty { grid-column: 1 / -1; color: #7c7c7c; font-size: 12px; padding: 28px 8px; text-align: center; line-height: 20px; }
  /* 贴纸栏：左侧 emoji+文字小分区，右侧固定尺寸图标网格 */
  .jy-folders.jy-sticker-cats { width: 128px; padding: 8px 6px; gap: 2px; }
  .jy-sticker-cat { position: relative; height: 30px; flex: none; display: flex; align-items: center; gap: 7px; padding: 0 8px; border: none; border-radius: 5px; background: transparent; color: #b4b4b4; font-size: 12px; text-align: left; white-space: nowrap; cursor: pointer; }
  .jy-sticker-cat:hover { background: #2f2f2f; color: #e8e8e8; }
  .jy-sticker-cat.active { background: #333; color: #00c1cd; }
  .jy-sticker-cat .jy-cat-emoji { font-size: 15px; line-height: 1; flex: none; }
  .jy-media--sticker .jy-thumb-ctls { display: none; }
  .jy-media--sticker .jy-grid { display: none; }
  .jy-sticker-grid { display: none; flex: 1; min-height: 0; overflow-y: auto; padding: 4px 8px 12px 2px; grid-auto-rows: var(--jy-sticker-size, 56px); gap: 6px; align-content: start; }
  .jy-media--sticker .jy-sticker-grid { display: grid; }
  .jy-sticker { width: var(--jy-sticker-size, 56px); height: var(--jy-sticker-size, 56px); border-radius: 6px; background: #242424; display: flex; align-items: center; justify-content: center; cursor: grab; user-select: none; }
  .jy-sticker:hover { background: #303030; box-shadow: inset 0 0 0 1px #555; }
  .jy-sticker svg { width: 100%; height: 100%; pointer-events: none; }
  .jy-sticker-drag { position: fixed; z-index: 2147483200; width: var(--jy-sticker-size, 56px); height: var(--jy-sticker-size, 56px); pointer-events: none; opacity: .88; filter: drop-shadow(0 5px 10px #000); }
  .jy-tl-body.jy-sticker-drop { outline: 1px dashed #b28a20; outline-offset: -2px; }
  .jy-track-sticker { height: 24px; }
  .jy-clip-sticker-add { background: #6f5512; border: 1px solid #b28a20; color: #ffefc2; font-size: 10px; padding: 0 5px; display: flex; align-items: center; gap: 4px; cursor: pointer; }
  .jy-clip-sticker-add svg { width: 15px; height: 15px; flex: none; pointer-events: none; }
  .jy-clip-sticker-add span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }

  /* ---------- 中间监视器 ---------- */
  .jy-center { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #1b1b1b; border-radius: 4px; overflow: hidden; }
  .jy-center-head { height: 34px; flex: none; display: flex; align-items: center; justify-content: flex-end; padding: 0 10px 0 8px; background: #2b2b2b; border-bottom: 1px solid #232323; }
  .jy-center-tools { display: flex; align-items: center; gap: 8px; color: #9a9a9a; }
  .jy-center-tools .jy-ic { width: 15px; height: 15px; }
  .jy-monitor-wrap { flex: 1; min-height: 0; display: flex; position: relative; padding: 12px 16px 8px; }
  .jy-monitor { position: relative; flex: 1; min-width: 0; min-height: 0; background: #1b1b1b; border-radius: 2px; overflow: hidden; }
  .jy-monitor:fullscreen { width: 100vw; height: 100vh; background: #1b1b1b; border-radius: 0; }
  .jy-monitor-stage { position: absolute; inset: 0; transform-origin: 50% 50%; will-change: transform; }
  #jy-preview { position: absolute; inset: 0; z-index: 5; display: flex; align-items: center; justify-content: center; background: #1b1b1b; }
  .jy-preview-img { width: 100%; height: 100%; object-fit: contain; }
  .jy-preview-empty { color: #4d4d4d; font-size: 13px; letter-spacing: 2px; }
  .jy-monitor-loading { position: absolute; left: 0; right: 0; bottom: 12px; text-align: center; color: #a9a9a9; font-size: 11px; letter-spacing: 1px; text-shadow: 0 1px 2px rgba(0, 0, 0, .8); pointer-events: none; }
  /* 播放画面由同源 iframe 提供（视频页只保留播放器画面），预览层在其上，播放时隐藏预览层 */
  .jy-frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #1b1b1b; z-index: 1; }
  .jy-frame.jy-frame-loading { opacity: 0; pointer-events: none; }
  html.jy-player-mounted #jy-preview { display: none !important; }
  /* 播放区右下角缩放按钮与弹出滑块 */
  .jy-zoom-wrap { position: relative; flex: none; z-index: 40; }
  .jy-zoom-btn { display: flex; align-items: center; gap: 4px; height: 26px; padding: 0 7px; border: none; border-radius: 4px; background: transparent; color: #b9b9b9; font-size: 11px; white-space: nowrap; }
  .jy-zoom-btn:hover { color: #fff; background: #2b2b2b; }
  .jy-zoom-btn.on { color: #00c1cd; background: #183336; }
  .jy-zoom-btn .jy-ic { width: 14px; height: 14px; }
  .jy-zoom-pop { display: none; position: absolute; right: 0; bottom: calc(100% + 8px); top: auto; width: 168px; padding: 8px 10px; background: #2b2b2b; border: 1px solid #3d3d3d; border-radius: 6px; box-shadow: 0 8px 24px rgba(0, 0, 0, .55); z-index: 60; }
  .jy-zoom-pop.open { display: block; }
  .jy-zoom-pop-label { display: flex; align-items: center; justify-content: space-between; color: #9a9a9a; font-size: 11px; margin-bottom: 6px; }
  .jy-zoom-pop .jy-range { width: 100%; }
  /* 100% 刻度线：min=50 max=300，对应 20% 位置，加上滑块半径补偿 */
  .jy-video-zoom-track { position: relative; }
  .jy-video-zoom-track::after { content: ''; position: absolute; left: calc(20% + 3px); top: 50%; transform: translate(-50%, -50%); width: 2px; height: 14px; border-radius: 1px; background: #00c1cd; pointer-events: none; }
  .jy-transport { height: 42px; flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 10px 0 12px; background: #1b1b1b; border-top: 1px solid #242424; position: relative; }
  .jy-time { display: flex; align-items: center; gap: 8px; flex: none; font-family: Consolas, "JetBrains Mono", monospace; font-size: 12px; white-space: nowrap; }
  .jy-cur { color: #00c1cd; }
  .jy-total { color: #b9b9b9; }
  .jy-transport-loading { display: none; color: #00c1cd; font-size: 11px; white-space: nowrap; letter-spacing: 1px; }
  .jy-transport-loading.show { display: inline; }
  .jy-transport-center { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: flex; align-items: center; justify-content: center; flex: none; z-index: 2; }
  .jy-play-btn { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border: none; background: transparent; color: #e8e8e8; border-radius: 4px; }
  .jy-play-btn:hover { background: #333; }
  .jy-play-btn .jy-ic { width: 17px; height: 17px; }
  .jy-transport-right { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; justify-content: flex-end; color: #a9a9a9; }
  .jy-watch { display: flex; align-items: center; gap: 4px; color: #a9a9a9; font-size: 11px; white-space: nowrap; flex: none; }
  .jy-watch .jy-ic { width: 13px; height: 13px; }
  .jy-dm-toggle { width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; border: none; border-radius: 4px; background: transparent; color: #6f6f6f; flex: none; }
  .jy-dm-toggle:hover { background: #2b2b2b; color: #d8d8d8; }
  .jy-dm-toggle.on { color: #00c1cd; }
  .jy-dm-toggle .jy-ic { width: 16px; height: 16px; }
  .jy-dm-box { display: flex; align-items: center; gap: 4px; flex: 0 1 168px; min-width: 64px; height: 26px; padding: 0 3px 0 8px; background: #131313; border: 1px solid #333; border-radius: 4px; }
  .jy-dm-box:focus-within { border-color: #00c1cd; }
  .jy-dm-box input { flex: 1; min-width: 0; background: transparent; border: none; outline: none; color: #ddd; font-size: 11px; padding: 0; }
  .jy-dm-box input::placeholder { color: #6a6a6a; }
  .jy-dm-send { flex: none; height: 20px; padding: 0 8px; border: none; border-radius: 3px; background: #00c1cd; color: #04292c; font-size: 11px; font-weight: 700; }
  .jy-dm-send:hover { background: #1ad3de; }
  .jy-transport--home .jy-watch, .jy-transport--home .jy-dm-toggle, .jy-transport--home .jy-dm-box { display: none; }
  .jy-chip { height: 22px; padding: 0 7px; border-radius: 3px; background: #2b2b2b; color: #bcbcbc; font-size: 11px; display: flex; align-items: center; white-space: nowrap; flex: none; }
  .jy-quality-wrap { position: relative; flex: none; }
  .jy-chip--quality { border: none; cursor: pointer; max-width: 140px; overflow: hidden; text-overflow: ellipsis; display: block; line-height: 22px; }
  .jy-chip--quality:hover { background: #3a3a3a; color: #fff; }
  .jy-quality-pop { display: none; position: absolute; right: 0; bottom: 28px; min-width: 136px; max-height: 260px; overflow-y: auto; background: #2b2b2b; border: 1px solid #3d3d3d; border-radius: 6px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,.5); z-index: 26; }
  .jy-quality-pop.open { display: block; }
  .jy-quality-pop button { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; height: 28px; padding: 0 8px; border: none; background: transparent; border-radius: 4px; color: #ddd; font-size: 12px; text-align: left; white-space: nowrap; }
  .jy-quality-pop button:hover { background: #3b3b3b; color: #fff; }
  .jy-quality-pop button.on { color: #00c1cd; }
  .jy-fs-btn { width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; border: none; background: transparent; color: #b9b9b9; border-radius: 4px; flex: none; }
  .jy-fs-btn:hover { background: #2b2b2b; color: #fff; }
  .jy-fs-btn .jy-ic { width: 15px; height: 15px; }
  /* ---------- 真实全屏（影院模式）：只保留播放画面，铺满整个屏幕 ---------- */
  html.jy-cinema #jy-root { display: block !important; padding: 0 !important; background: #000 !important; }
  html.jy-cinema #jy-root > .jy-top,
  html.jy-cinema #jy-root > .jy-main > .jy-left,
  html.jy-cinema #jy-root > .jy-main > .jy-split,
  html.jy-cinema #jy-root > .jy-main > .jy-right,
  html.jy-cinema #jy-root > .jy-split-h,
  html.jy-cinema #jy-root > .jy-timeline { display: none !important; }
  html.jy-cinema #jy-root > .jy-main { display: block !important; margin: 0 !important; }
  html.jy-cinema #jy-root > .jy-main > .jy-center { position: fixed !important; inset: 0 !important; display: block !important; background: #000 !important; border-radius: 0 !important; overflow: hidden !important; }
  html.jy-cinema .jy-center-head, html.jy-cinema .jy-transport { display: none !important; }
  html.jy-cinema .jy-monitor-wrap { position: absolute !important; inset: 0 !important; padding: 0 !important; display: block !important; background: #000 !important; }
  html.jy-cinema .jy-monitor { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; border-radius: 0 !important; background: #000 !important; overflow: hidden !important; }
  .jy-cinema-exit { display: none; position: fixed; right: 18px; top: 16px; z-index: 2147483647; height: 30px; padding: 0 14px; border: 1px solid rgba(255, 255, 255, .3); border-radius: 15px; background: rgba(0, 0, 0, .55); color: #eee; font-size: 12px; opacity: .35; transition: opacity .15s; }
  .jy-cinema-exit:hover { opacity: 1; border-color: #00c1cd; color: #00c1cd; }
  html.jy-cinema .jy-cinema-exit { display: block; }
  @media (max-width: 1360px) { .jy-chip--ar { display: none; } }
  @media (max-width: 1180px) { .jy-watch { display: none; } .jy-dm-box { flex-basis: 170px; } .jy-time { gap: 5px; font-size: 11px; } }

  /* ---------- 右侧属性面板 ---------- */
  .jy-right { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #262626; border-radius: 4px; overflow: hidden; }
  .jy-right-tabs { height: 40px; flex: none; display: flex; align-items: stretch; gap: 2px; padding: 0 8px; background: #303030; border-bottom: 1px solid #1f1f1f; overflow: hidden; }
  .jy-rtab { position: relative; display: flex; align-items: center; gap: 3px; padding: 0 10px; border: none; background: transparent; color: #b4b4b4; font-size: 12px; white-space: nowrap; }
  .jy-rtab:hover { color: #fff; }
  .jy-rtab.active { color: #00c1cd; }
  .jy-rtab.active::after { content: ''; position: absolute; left: 9px; right: 9px; bottom: 0; height: 2px; background: #00c1cd; border-radius: 2px; }
  .jy-rtab .jy-ic { width: 12px; height: 12px; color: #7fd9ff; }
  .jy-right-sub { height: 34px; flex: none; display: flex; align-items: center; gap: 4px; padding: 0 10px; border-bottom: 1px solid #1f1f1f; }
  .jy-subtab { flex: 1; height: 24px; border: none; border-radius: 4px; background: transparent; color: #a9a9a9; font-size: 12px; }
  .jy-subtab.active { background: #3b3b3b; color: #f0f0f0; }
  .jy-right-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 12px; }
  .jy-right-body.jy-right-body--subs { overflow: hidden; padding: 10px 12px 10px; }

  /* 属性控件（文本面板，参考剪映专业版） */
  .jy-prop { display: flex; flex-direction: column; gap: 11px; }
  .jy-textbox { position: relative; background: #1b1b1b; border: 1px solid #2c2c2c; border-radius: 4px; padding: 10px 10px 8px; min-height: 96px; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; }
  .jy-textbox-input { color: #ececec; font-size: 16px; line-height: 22px; outline: none; user-select: text; min-height: 24px; word-break: break-word; transform-origin: left top; transition: transform .12s, color .12s; }
  .jy-textbox-input:empty::before { content: attr(data-placeholder); color: #5e5e5e; pointer-events: none; }
  .jy-textbox-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .jy-tbox-chip { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; color: #b9b9b9; white-space: nowrap; }
  .jy-tbox-chip i { font-style: normal; font-size: 9px; padding: 0 4px; border-radius: 3px; background: #15393c; color: #7fe4ec; line-height: 14px; }
  .jy-tbox-chip.blue i { background: #26367f; color: #b9c9ff; }
  .jy-tbox-expand { margin-left: auto; border: none; background: transparent; color: #8f8f8f; font-size: 13px; line-height: 1; padding: 0 2px; }
  .jy-tbox-expand:hover { color: #fff; }
  .jy-row { display: flex; align-items: center; gap: 8px; min-height: 26px; }
  .jy-label { width: 56px; flex: none; color: #9a9a9a; font-size: 12px; white-space: nowrap; }
  .jy-field { flex: 1; min-width: 0; height: 26px; background: #1c1c1c; border: 1px solid #333; border-radius: 4px; color: #dcdcdc; font-size: 12px; display: flex; align-items: center; padding: 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .jy-select { flex: 1; min-width: 0; height: 26px; background: #1c1c1c; border: 1px solid #333; border-radius: 4px; color: #dcdcdc; font-size: 12px; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 5px 0 8px; white-space: nowrap; overflow: hidden; }
  .jy-select > span:first-child { overflow: hidden; text-overflow: ellipsis; }
  .jy-steppers { display: flex; flex-direction: column; line-height: 8px; font-size: 6px; color: #8a8a8a; flex: none; }
  .jy-num { width: 50px; flex: none; height: 26px; background: #1c1c1c; border: 1px solid #333; border-radius: 4px; color: #dcdcdc; font-size: 12px; display: flex; align-items: center; justify-content: center; }
  .jy-num-input { width: 44px; flex: none; height: 26px; background: #1c1c1c; border: 1px solid #333; border-radius: 4px; color: #dcdcdc; font-size: 12px; text-align: center; outline: none; padding: 0 2px; -moz-appearance: textfield; }
  .jy-num-input::-webkit-outer-spin-button, .jy-num-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  .jy-num-input:focus { border-color: #00c1cd; }
  .jy-range { flex: 1; min-width: 0; -webkit-appearance: none; appearance: none; height: 3px; background: #454545; border-radius: 2px; outline: none; }
  .jy-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 11px; height: 11px; border-radius: 50%; background: #e8e8e8; cursor: pointer; border: none; }
  .jy-seg { display: flex; gap: 4px; }
  .jy-seg button { width: 26px; height: 24px; background: #1c1c1c; border: 1px solid #333; border-radius: 4px; color: #bcbcbc; font-size: 12px; display: flex; align-items: center; justify-content: center; padding: 0; }
  .jy-seg button.on { background: #3d3d3d; color: #fff; border-color: #565656; }
  .jy-seg button .jy-ic { width: 14px; height: 14px; }
  .jy-seg--align { flex: 1; gap: 3px; }
  .jy-seg--align button { flex: 1; width: auto; height: 24px; }
  .jy-color-pick { display: flex; align-items: center; gap: 5px; }
  .jy-color-swatch { width: 40px; height: 22px; border-radius: 3px; background: #fff; border: 1px solid #555; }
  .jy-color-arrow { color: #9a9a9a; font-size: 10px; }
  .jy-kf { margin-left: auto; display: flex; gap: 7px; color: #6f6f6f; font-size: 11px; }
  .jy-divider { height: 1px; background: #1f1f1f; margin: 2px 0; }
  .jy-swatches { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 5px; }
  .jy-swatch { aspect-ratio: 1; border-radius: 5px; background: #1b1b1b; border: 1px solid #333; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13px; padding: 0; color: #fff; overflow: hidden; }
  .jy-swatch:hover { border-color: #666; }
  .jy-swatch.on { border-color: #00c1cd; box-shadow: 0 0 0 1px rgba(0, 193, 205, .35); }
  .jy-swatch--none { color: #b9b9b9; font-weight: 400; font-size: 14px; }
  .jy-section-title { display: flex; align-items: center; justify-content: space-between; color: #d2d2d2; font-size: 12px; margin-top: 2px; }
  .jy-section-title span { color: #777; font-size: 11px; }
  .jy-toggle { width: 28px; height: 16px; border-radius: 9px; background: #00c1cd; position: relative; flex: none; cursor: pointer; }
  .jy-toggle::after { content: ''; position: absolute; right: 2px; top: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: right .12s; }
  .jy-toggle.off { background: #4a4a4a; }
  .jy-toggle.off::after { right: 14px; }
  .jy-align-row { display: flex; gap: 4px; padding-top: 2px; }
  .jy-align-row button { flex: 1; height: 24px; border: none; border-radius: 3px; background: #1c1c1c; color: #9a9a9a; display: flex; align-items: center; justify-content: center; padding: 0; }
  .jy-align-row button:hover { background: #333; color: #fff; }
  .jy-align-row .jy-ic { width: 13px; height: 13px; }
  .jy-right-foot { flex: none; display: flex; gap: 8px; padding: 10px 14px; border-top: 1px solid #1f1f1f; }
  .jy-right-foot button { flex: 1; height: 28px; border-radius: 4px; border: none; background: #353535; color: #ddd; font-size: 12px; }
  .jy-right-foot button:hover { background: #424242; color: #fff; }

  /* 字幕列表 */
  .jy-subs { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .jy-subs-head { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 2px 8px; border-bottom: 1px solid #1f1f1f; color: #d6d6d6; font-size: 12px; }
  .jy-subs-count { color: #8a8a8a; font-size: 11px; }
  .jy-subs-pager { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 2px 2px; color: #9a9a9a; font-size: 11px; }
  .jy-subs-pager button { flex: none; height: 22px; padding: 0 10px; border: 1px solid #3a3a3a; border-radius: 4px; background: #262626; color: #cfcfcf; font-size: 11px; }
  .jy-subs-pager button:hover:not(:disabled) { border-color: #00c1cd; color: #00c1cd; }
  .jy-subs-pager button:disabled { opacity: .4; cursor: default; }
  .jy-sub-list { flex: 1; min-height: 0; overflow-y: auto; margin: 0 -6px; padding: 4px 6px; display: flex; flex-direction: column; gap: 2px; }
  .jy-sub { display: flex; gap: 8px; padding: 7px 6px; border-radius: 5px; cursor: pointer; align-items: flex-start; }
  .jy-sub:hover { background: #303030; }
  .jy-sub-idx { width: 18px; flex: none; color: #6f6f6f; font-size: 11px; font-family: Consolas, monospace; padding-top: 1px; }
  .jy-sub-main { flex: 1; min-width: 0; }
  .jy-sub-name { color: #9a9a9a; font-size: 11px; margin-bottom: 1px; }
  .jy-sub-text { color: #dcdcdc; font-size: 12px; line-height: 17px; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .jy-sub-meta { display: flex; gap: 8px; align-items: center; margin-top: 2px; color: #777; font-size: 11px; }
  .jy-sub-tc { color: #00c1cd; font-family: Consolas, monospace; }
  .jy-reply { flex: none; border-top: 1px solid #1f1f1f; padding-top: 9px; display: flex; flex-direction: column; gap: 6px; }
  .jy-reply textarea { width: 100%; height: 52px; resize: none; background: #1c1c1c; border: 1px solid #333; border-radius: 5px; color: #ddd; font-size: 12px; padding: 7px 8px; outline: none; user-select: text; }
  .jy-reply textarea:focus { border-color: #00c1cd; }
  .jy-reply textarea::placeholder { color: #6f6f6f; }
  .jy-reply-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .jy-reply-hint { color: #777; font-size: 11px; }
  .jy-send { flex: none; height: 26px; padding: 0 14px; border: none; border-radius: 4px; background: #00c1cd; color: #04292c; font-size: 12px; font-weight: 700; }
  .jy-send:hover { background: #1ad3de; }
  .jy-send:disabled { opacity: .55; cursor: default; }

  /* ---------- 时间线 ---------- */
  .jy-timeline { display: flex; flex-direction: column; min-height: 0; background: #1e1e1e; border-radius: 4px; overflow: hidden; }
  .jy-tl-toolbar { height: 38px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 10px; background: #262626; border-bottom: 1px solid #1a1a1a; }
  .jy-tl-tools { display: flex; align-items: center; gap: 2px; min-width: 0; overflow: hidden; }
  .jy-tool { width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; border: none; background: transparent; color: #a9a9a9; border-radius: 4px; flex: none; }
  .jy-tool:hover { background: #353535; color: #fff; }
  .jy-tool .jy-ic { width: 15px; height: 15px; }
  .jy-tool-sep { width: 1px; height: 16px; background: #3b3b3b; margin: 0 5px; flex: none; }
  .jy-tl-right { display: flex; align-items: center; gap: 4px; color: #9a9a9a; flex: none; }
  .jy-tl-right .jy-tool { width: 26px; }
  .jy-zoom-range { width: 96px; margin: 0 4px; }
  .jy-tl-body { position: relative; flex: 1; min-height: 0; overflow: hidden; background: #1a1a1a; }
  .jy-tl-scroll { position: absolute; inset: 0; overflow: auto; }
  .jy-tl-content { position: relative; min-width: 100%; }
  .jy-ruler-row { display: flex; height: 24px; width: 100%; background: #2b2b2b; border-bottom: 1px solid #1a1a1a; }
  .jy-ruler-head { position: sticky; left: 0; z-index: 6; width: var(--jy-head-w); flex: none; background: #262626; border-right: 1px solid #171717; }
  .jy-ruler { position: relative; flex: 1; min-width: 0; cursor: pointer; overflow: hidden; }
  .jy-tick { position: absolute; top: 0; bottom: 0; width: 1px; background: #4c4c4c; pointer-events: none; }
  .jy-tick.minor { bottom: auto; height: 5px; background: #3d3d3d; }
  .jy-tick b { position: absolute; top: 4px; left: 5px; color: #8f8f8f; font-size: 10px; font-weight: 400; white-space: nowrap; font-family: Consolas, monospace; }
  .jy-tick.first b { left: 4px; }
  .jy-tracks { position: relative; }
  .jy-track { display: flex; width: 100%; border-bottom: 1px solid #151515; }
  .jy-track-text { height: 22px; }
  .jy-track-filter { height: 20px; }
  .jy-track-video { height: 44px; }
  .jy-track-audio { height: 38px; }
  .jy-track-head { position: sticky; left: 0; z-index: 6; width: var(--jy-head-w); flex: none; background: #262626; border-right: 1px solid #171717; display: flex; flex-direction: row; align-items: center; justify-content: flex-start; gap: 4px; padding: 0 0 0 5px; color: #8f8f8f; font-size: 10px; white-space: nowrap; overflow: hidden; }
  .jy-track-head > .jy-ic { width: 13px; height: 13px; color: #a0a0a0; flex: none; }
  .jy-th-ic { display: flex; align-items: center; color: #6f6f6f; flex: none; }
  .jy-th-ic .jy-ic { width: 10px; height: 10px; }
  .jy-th-s { font-size: 9px; color: #6f6f6f; font-family: Consolas, monospace; flex: none; }
  .jy-cover-btn { margin-left: auto; height: 100%; width: 24px; flex: none; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; border: none; border-left: 1px solid #3a3a3a; background: #333; color: #cfcfcf; font-size: 8px; line-height: 10px; padding: 0; }
  .jy-cover-btn:hover { background: #3f3f3f; color: #fff; }
  .jy-cover-btn .jy-ic { width: 11px; height: 11px; }
  .jy-track-lane { position: relative; flex: 1; min-width: 0; overflow: hidden; background: #1a1a1a; }
  .jy-track-video .jy-track-lane { cursor: pointer; }
  .jy-clip { position: absolute; top: 3px; bottom: 3px; border-radius: 4px; overflow: hidden; }
  .jy-clip-text { background: #8f4330; border: 1px solid #b25a42; color: #f3ddd4; font-size: 10px; line-height: 14px; padding: 0 5px; display: flex; align-items: center; cursor: pointer; }
  .jy-clip-text:hover { background: #a04e39; }
  .jy-clip-text span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-filter { background: #4b3a8f; border: 1px solid #6f5cc0; color: #e6ddff; font-size: 10px; padding: 0 6px; display: flex; align-items: center; gap: 4px; cursor: default; }
  .jy-clip-filter .jy-ic { width: 11px; height: 11px; flex: none; }
  .jy-clip-filter span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-video { background-color: #0d5a63; background-size: auto 100%; background-repeat: repeat-x; border: 1px solid #1f8e98; cursor: pointer; }
  .jy-clip-video:hover { filter: brightness(1.12); }
  .jy-clip-video-label { position: absolute; left: 0; top: 0; max-width: 100%; padding: 1px 6px 1px 5px; font-size: 10px; line-height: 14px; color: #e6fbfd; background: linear-gradient(90deg, rgba(6, 36, 40, .86), rgba(6, 36, 40, .2)); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-current { border-color: #00c1cd; box-shadow: inset 0 0 0 1px rgba(0, 193, 205, .5); }
  .jy-clip-audio { background: #123a5e; border: 1px solid #1f5a8c; cursor: default; }
  .jy-clip-audio .jy-wave { position: absolute; left: 0; right: 0; top: 11px; bottom: 1px; width: 100%; height: calc(100% - 12px); }
  .jy-clip-audio .jy-wave path { fill: #2ea8e0; }
  .jy-clip-audio-label { position: absolute; left: 5px; top: 1px; right: 4px; height: 13px; line-height: 13px; color: #cfe9ff; font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; text-shadow: 0 1px 1px rgba(0, 0, 0, .55); }
  .jy-playhead { position: absolute; top: 0; bottom: 0; left: calc(var(--jy-head-w) + (100% - var(--jy-head-w)) * var(--jy-progress, 0)); width: 1px; background: #f2f2f2; z-index: 5; pointer-events: none; }
  .jy-playhead::before { content: ''; position: absolute; top: 0; left: -4px; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 6px solid #f2f2f2; }
  .jy-tl-foot { height: 26px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 12px; background: #262626; border-top: 1px solid #171717; color: #7f7f7f; font-size: 11px; }
  .jy-tl-right .jy-tool.jy-tool-text { width: auto; padding: 0 8px; gap: 4px; font-size: 11px; white-space: nowrap; }
  .jy-tl-right .jy-tool.jy-tool-text .jy-ic { width: 14px; height: 14px; }
  .jy-track-head .jy-th-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: #b5b5b5; font-size: 10px; }
  .jy-track-head .jy-track-resize { position: absolute; left: 0; right: 0; bottom: 0; height: 6px; cursor: ns-resize; z-index: 4; }
  .jy-track-head .jy-track-resize::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: transparent; }
  .jy-track-head:hover .jy-track-resize::after { background: rgba(0, 193, 205, .6); }
  body.jy-track-resizing, body.jy-track-resizing * { cursor: ns-resize !important; user-select: none !important; }
  .jy-clip-draft { cursor: pointer; }
  .jy-clip-effect { background: #6f5512; border: 1px solid #b28a20; color: #ffefc2; font-size: 10px; padding: 0 6px; display: flex; align-items: center; gap: 4px; cursor: pointer; }
  .jy-clip-effect .jy-ic { width: 11px; height: 11px; flex: none; }
  .jy-clip-effect span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-sticker { background: #6d2a5c; border: 1px solid #a94b91; color: #fbe0f5; font-size: 10px; padding: 0 6px; display: flex; align-items: center; gap: 4px; cursor: pointer; }
  .jy-clip-sticker .jy-ic { width: 11px; height: 11px; flex: none; }
  .jy-clip-sticker span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-adjust { background: #1f4d57; border: 1px solid #3d8a9c; color: #d9f6fb; font-size: 10px; padding: 0 6px; display: flex; align-items: center; gap: 4px; cursor: pointer; }
  .jy-clip-adjust .jy-ic { width: 11px; height: 11px; flex: none; }
  .jy-clip-adjust span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-other { background: #3d3d3d; border: 1px solid #5a5a5a; color: #dedede; font-size: 10px; padding: 0 6px; display: flex; align-items: center; cursor: pointer; }
  .jy-clip-other span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .jy-clip-video .jy-clip-thumb { position: absolute; inset: 0; width: 100%; height: 100%; display: block; pointer-events: none; }
  .jy-clip-video .jy-clip-video-label { z-index: 1; }
  .jy-dialog--wide { width: 680px; }
  .jy-dlg-hint { color: #9a9a9a; font-size: 12px; line-height: 18px; }
  .jy-draft-list { display: flex; flex-direction: column; gap: 6px; max-height: 46vh; min-height: 120px; overflow-y: auto; padding-right: 4px; }
  .jy-draft-item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 8px; border-radius: 6px; border: 1px solid transparent; background: #2d2d2d; text-align: left; }
  .jy-draft-item:hover { background: #383838; border-color: #4a4a4a; }
  .jy-draft-thumb { width: 68px; height: 42px; border-radius: 4px; background: #1b1b1b; flex: none; display: flex; align-items: center; justify-content: center; color: #5c5c5c; font-size: 10px; overflow: hidden; }
  .jy-draft-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .jy-draft-info { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
  .jy-draft-name { color: #f0f0f0; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .jy-draft-meta { color: #8f8f8f; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .jy-draft-empty { color: #8f8f8f; font-size: 12px; padding: 26px 8px; text-align: center; }
  .jy-draft-actions { display: flex; align-items: center; justify-content: space-between; gap: 10px; border-top: 1px solid #383838; padding-top: 10px; }
  .jy-draft-actions-btns { display: flex; align-items: center; gap: 8px; flex: none; }
  .jy-btn-ghost { height: 30px; padding: 0 12px; border-radius: 4px; border: 1px solid #444; background: #2f2f2f; color: #e0e0e0; font-size: 12px; }
  .jy-btn-ghost:hover { background: #3a3a3a; color: #fff; }

  /* ---------- 弹窗 / 提示 ---------- */
  .jy-mask { position: absolute; inset: 0; z-index: 40; background: rgba(0,0,0,.56); display: flex; align-items: center; justify-content: center; }
  .jy-dialog { width: 420px; max-width: calc(100vw - 40px); max-height: calc(100vh - 60px); overflow-y: auto; background: #262626; border: 1px solid #3d3d3d; border-radius: 8px; box-shadow: 0 18px 50px rgba(0,0,0,.6); padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; }
  .jy-dlg-head { display: flex; align-items: center; justify-content: space-between; color: #f0f0f0; font-size: 14px; font-weight: 600; }
  .jy-dlg-x { width: 26px; height: 26px; border: none; background: transparent; color: #a9a9a9; font-size: 16px; border-radius: 4px; }
  .jy-dlg-x:hover { background: #3a3a3a; color: #fff; }
  .jy-dlg-row { display: flex; align-items: center; gap: 10px; }
  .jy-dlg-label { width: 62px; flex: none; color: #9a9a9a; font-size: 12px; }
  .jy-dlg-progress { height: 6px; border-radius: 3px; background: #1a1a1a; overflow: hidden; }
  .jy-dlg-bar { width: 0%; height: 100%; background: #00c1cd; transition: width .15s linear; }
  .jy-dlg-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .jy-dlg-status { color: #9a9a9a; font-size: 12px; }
  .jy-btn-main { height: 30px; padding: 0 18px; border: none; border-radius: 4px; background: #00c1cd; color: #04292c; font-size: 12px; font-weight: 700; }
  .jy-btn-main:hover { background: #1ad3de; }
  .jy-btn-main:disabled { opacity: .55; cursor: default; }
  .jy-help { color: #c9c9c9; font-size: 12px; line-height: 20px; display: flex; flex-direction: column; gap: 8px; }
  .jy-help b { color: #f0f0f0; font-weight: 600; }
  .jy-help code { font-family: Consolas, monospace; background: #1a1a1a; border: 1px solid #383838; border-radius: 3px; padding: 0 4px; color: #8fe6ee; font-size: 11px; }
  .jy-help .jy-note { color: #8f8f8f; border-top: 1px solid #383838; padding-top: 8px; }
  .jy-toast { position: absolute; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 60; max-width: 70vw; padding: 8px 16px; border-radius: 6px; background: rgba(20,20,20,.95); border: 1px solid #3d3d3d; color: #e8e8e8; font-size: 12px; box-shadow: 0 8px 24px rgba(0,0,0,.5); opacity: 0; pointer-events: none; transition: opacity .16s; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .jy-toast.show { opacity: 1; }
  .jy-diag { position: absolute; right: 16px; bottom: 46px; z-index: 55; width: 400px; max-width: 86vw; background: #181818; border: 1px solid #3d3d3d; border-radius: 6px; padding: 10px 12px; color: #b9b9b9; font-size: 11px; line-height: 17px; font-family: Consolas, monospace; display: none; box-shadow: 0 10px 30px rgba(0,0,0,.5); user-select: text; }
  .jy-diag.open { display: block; }
  .jy-diag-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-bottom: 7px; margin-bottom: 7px; border-bottom: 1px solid #333; color: #e2e2e2; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; font-size: 12px; }
  .jy-diag-btns { display: flex; gap: 6px; }
  .jy-diag-btns button { height: 22px; padding: 0 9px; border-radius: 4px; border: 1px solid #444; background: #2c2c2c; color: #ddd; font-size: 11px; font-family: inherit; cursor: pointer; }
  .jy-diag-btns button:hover { background: #3a3a3a; color: #fff; }
  .jy-diag-pre { margin: 0; max-height: 240px; overflow-y: auto; white-space: pre-wrap; word-break: break-all; font: inherit; color: inherit; }
  @media (max-width: 1440px) { .jy-vip { display: none; } }
  @media (max-width: 1240px) { .jy-credit, #jy-publish-btn { display: none; } }
  `;

  // ---------------------------------------------------------------------------
  // 数据提取
  // ---------------------------------------------------------------------------
  function collectCards() {
    const out = [];
    const seen = new Set();
    const nodes = document.querySelectorAll('.bili-video-card');
    nodes.forEach((card) => {
      const a = card.querySelector('a[href*="/video/BV"], a[href*="/video/av"]');
      if (!a) return;
      const href = normalizeVideoHref(a.getAttribute('href'));
      if (!href || seen.has(href)) return;
      const titleEl = card.querySelector('.bili-video-card__info--tit, h3');
      const img = card.querySelector('img');
      const title = (titleEl ? titleEl.innerText : (img && img.alt) || '').trim();
      if (!title) return;
      const cover = absUrl(img ? (img.currentSrc || img.src || img.getAttribute('data-src') || '') : '');
      const durEl = card.querySelector('.bili-video-card__stats__duration, .duration');
      const dur = durEl ? durEl.innerText.trim() : '';
      const ownerEl = card.querySelector('.bili-video-card__info--owner');
      const owner = ownerEl ? ownerEl.innerText.trim().split('\n')[0].trim() : '';
      seen.add(href);
      out.push({ href, title, cover, dur, seconds: parseDur(dur), owner });
    });
    return out;
  }

  function collectVideo() {
    const titleEl = document.querySelector('h1.video-title, .video-title, h1');
    const title = titleEl ? titleEl.innerText.trim() : document.title.replace(/_哔哩哔哩.*$/, '');
    const og = document.querySelector('meta[property="og:image"]');
    const cover = og ? absUrl(og.content) : '';
    const upEl = document.querySelector('.up-info-container .up-name, .up-name');
    const owner = upEl ? upEl.innerText.trim().split('\n')[0].trim() : '';
    const avEl = document.querySelector('.up-avatar img, .up-info-container img');
    const upAvatar = absUrl(avEl ? (avEl.currentSrc || avEl.src || avEl.getAttribute('data-src') || '') : '');
    const related = [];
    const seen = new Set();
    document.querySelectorAll('.video-page-card-small').forEach((el) => {
      const a = el.querySelector('a[href*="/video/BV"], a[href*="/video/av"]');
      if (!a) return;
      const href = normalizeVideoHref(a.getAttribute('href'));
      if (!href || seen.has(href)) return;
      const t = el.querySelector('.title');
      const title2 = t ? t.innerText.trim() : '';
      if (!title2) return;
      const img = el.querySelector('img');
      const cover2 = absUrl(img ? (img.currentSrc || img.src || img.getAttribute('data-src') || '') : '');
      const d = el.querySelector('.duration');
      const dur = d ? d.innerText.trim() : '';
      const up = el.querySelector('.upname');
      seen.add(href);
      related.push({ href, title: title2, cover: cover2, dur, seconds: parseDur(dur), owner: up ? up.innerText.trim().split('\n')[0] : '' });
    });
    const cEl = document.querySelector('bili-comments');
    let commentParams = null;
    if (cEl) {
      const p = (cEl.getAttribute('data-params') || '').split(',');
      if (p.length >= 2 && p[1]) commentParams = { type: p[0], oid: p[1] };
    }
    return { title, cover, owner, upAvatar, related, commentParams, currentHref: normalizeVideoHref(location.href) };
  }

  // ---------------------------------------------------------------------------
  // 外壳构建
  // ---------------------------------------------------------------------------
  const TABS = [
    ['media', '分区', 'media'], ['audio', '热门', 'audio'], ['text', '文本', 'text'],
    ['sticker', '贴纸', 'sticker'], ['effect', '特效', 'effect'], ['transition', '转场', 'transition'],
    ['caption', '字幕', 'caption'], ['smart', '智能包装', 'smart'], ['filter', '滤镜', 'filter'],
    ['adjust', '调节', 'adjust'], ['template', '模板', 'template'], ['avatar', '数字人', 'avatar'],
    ['plugin', '插件', 'plugin']
  ];
  // B 站全部分区（推荐置顶，其余按 B 站分区顺序；用户可拖动排序并记住）
  const PARTITION_DEFAULT = [
    'home', '番剧', '电影', '国创', '电视剧', '综艺', '纪录片', '动画', '游戏', '鬼畜', '舞蹈',
    '娱乐', '科技', '美食', '汽车', '体育运动', '音乐', '影视', '知识', '资讯', '小剧场',
    '时尚美妆', '动物圈', 'VLOG', '绘画', '人工智能', '家装房产', '户外潮流', '健身', '三农',
    '旅游', '亲子', '情感', '健康', '生活'
  ];
  const PARTITION_LABEL = { home: '推荐' };
  const HOT_CATS = [
    ['popular', '综合热门'], ['weekly', '每周必看'], ['precious', '入站必刷'], ['ranking', '排行榜']
  ];
  // 贴纸小分区（第一个固定 192 个顺序排列，其余每次随机数量≥25 且随机排列）
  const STICKER_CATS = [
    ['🎨', '水墨国风'], ['🎄', '圣诞'], ['🐶', '可爱鸭子'], ['👍', '互动'],
    ['🎉', '新年'], ['😜', '遮挡'], ['🐝', '蜜蜂日常'], ['❄️', '冬日'],
    ['🐰', '软萌小兔'], ['🛍️', '电商'], ['📹', 'vlog'], ['😜', '粉红小猪'],
    ['😊', '情绪'], ['🎊', '节日'], ['🖼️', '边框'], ['✍️', '手写字'],
    ['😎', '搞怪表情'], ['🍁', '秋日'], ['🏃', '运动'], ['✈️', '旅行'], ['❤️', '浪漫']
  ];
  const STICKER_SIZE = 56, STICKER_GAP = 6, STICKER_PAD_X = 10, STICKER_PAD_Y = 4;
  const STICKER_IDS = Array.from({ length: 192 }, (_, i) => 'icon-' + String(i + 1).padStart(3, '0'));
  // 由 scripts/inject_stickers.py 注入完整 192 symbol sprite
  // __STICKER_SPRITE_BEGIN__
  const STICKER_SPRITE = "<svg aria-hidden=\"true\" width=\"0\" height=\"0\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 100 100\"><symbol id=\"icon-001\" viewBox=\"0 0 100 100\"><path d=\"M43,10l10,0l5,4l3,3l5,10l3,2l-5,1l18,1l7,3l3,1l1,2l0,6l-2,4l-5,2L76,59l2,1l3,12l0,12l-9,4L60,83l-7-4l-5,1l-6,4l0,2l-5,1l-8,3l-6-3l-3-2l0-14l2-8l2-1l-6-4l-4-2l-2-4L8,49L6,48l0-6l2-3l15-5l7-2l2-1l1-5l7-13ZM54,22l1,2ZM42,23l1,2l1-2Zm14,3l1,2ZM40,28l1,2Zm19,4l1,2ZM38,33l1,2Zm-1,2l1,2Zm25,1l0,1l10,0l0-1Zm29,1l0,5l1,0l0-5ZM7,42l0,5l1,0l0-5Zm76,0l-1,2l2,0Zm-2,2l-1,2l2,0Zm-2,2l-1,2l2,0ZM18,49l2,2l0-2Zm8,6l3,3l-1-3Zm51,9l1,2ZM29,66l1,4Zm49,1l1,3Zm-7,1l1,2ZM21,72l0,12l1,0l0-12Zm34,1l4,2l-1-2Z\" fill=\"#EBCC54\"/><path d=\"M43,10l10,0l5,4l3,3l5,10l3,2l-5,1l18,1l7,3l3,1l1,2l0,6l-2,4l-5,2L76,59l2,1l3,12l0,12l-9,4L60,83l-7-4l-5,1l-6,4l0,2l-5,1l-8,3l-6-3l-3-2l0-14l2-8l2-1l-6-4l-4-2l-2-4L8,49L6,48l0-6l2-3l15-5l7-2l2-1l1-5l7-13Zm5,5l-3,3l-3,5L38,33l-1,5l-7,0L15,42l-2,3l7,7l9,6l1,3L28,73l-1,9l4,2L47,74l2-2l5,1l15,8l5,1L73,72l-2-5L70,56l10-8l0-2l2,0l0-2l2,0l1-6l-6-2L61,35L53,19l-4-4ZM91,37l0,5l1,0l0-5ZM7,42l0,5l1,0l0-5ZM77,64l1,2Zm1,3l1,3ZM21,72l0,12l1,0l0-12Z\" fill=\"#F8F7F7\"/><path d=\"M86,49l0,3l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M69,29l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M45,8l8,0l0,1L45,9Z\" fill=\"#FFFFFF\"/><path d=\"M81,75l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,32l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M49,79l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,34l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,90l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M69,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,82l2,0l-1,2Z\" fill=\"#D4BFBF\"/><path d=\"M54,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,52l2,2l-2,0Z\" fill=\"#E2E2E2\"/><path d=\"M9,50l2,2L9,52Z\" fill=\"#FFFFFF\"/><path d=\"M13,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,30l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M33,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,85l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M60,84l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M43,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,55l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M87,48l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M10,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,32l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-002\" viewBox=\"0 0 100 100\"><path d=\"M67,13l9,1l6,3l3,3l5,3l3,7l0,11l-4,6l1,2l-5,9l-2,1l-1,3l-2,1l-1,3l-2,1l-6,7l-4,2l-2,2l-8,6l-3,2l-8-1l-9-5l-4-2l-1-3L22,67l-6-4l-6-9L7,47L8,29l4-6l7-4l6-3l11,0l8,4l5,1l5-4l9-3Zm-2,6l-2,2l13,0l-2-2Zm-9,5l-3,4l4-2l1-2Zm25,1l1,2ZM19,26l-1,2l3-1Zm22,0l3,4l2-1l-3-3Zm41,3l2,2l0-2ZM16,30l1,2Zm75,1l0,9l1,0l0-9ZM47,32l2,4l0-3Zm37,2l1,2ZM8,45l1,2Zm8,3l2,2l0-2Zm64,0l1,2Zm-1,2l1,2ZM19,52l1,2Zm3,5l1,2l1-2Zm52,0l-1,2l2,0ZM25,59l0,3l2-2Zm5,5l2,4l3,0Zm9,8l1,2l2-1Zm19,1l-1,2l2,0ZM42,74l2,2l0-2Z\" fill=\"#F08EA5\"/><path d=\"M67,13l9,1l6,3l3,3l5,3l3,7l0,11l-4,6l1,2l-5,9l-2,1l-1,3l-2,1l-1,3l-2,1l-6,7l-4,2l-2,2l-8,6l-3,2l-8-1l-9-5l-4-2l-1-3L22,67l-6-4l-6-9L7,47L8,29l4-6l7-4l6-3l11,0l8,4l5,1l5-4l9-3Zm-2,6L55,25l-6,8l-6-7l-8-4L25,22l-8,6l-2,5l-1,7l2,9l5,8L31,67l8,6l5,4l8,4l7-6l0-2l4-2l9-9l4-5l0-2l2-1l3-4l3-9l1-7l-3-9l-8-6ZM91,31l0,9l1,0l0-9ZM8,45l1,2Z\" fill=\"#FBFAFA\"/><path d=\"M25,14l11,0l0,1L25,15Z\" fill=\"#FFFFFF\"/><path d=\"M83,17l4,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M67,11l5,0l0,1l-5,0Z\" fill=\"#DDDDDD\"/><path d=\"M49,87l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,12l4,1Z\" fill=\"#D8CCCC\"/><path d=\"M63,12l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,83l2,1Z\" fill=\"#FF7F7F\"/><path d=\"M59,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,81l2,1Z\" fill=\"#6A6A6A\"/><path d=\"M30,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-003\" viewBox=\"0 0 100 100\"><path d=\"M48,10l8,1l6,4l4,2l1,4l11,0l0,2l4,2l3,0l6,7l0,3l2,3l0,6l-3,3l-1,5l-4,2l2,6l1,2l0,10l-3,5l-4,2l-5,4l-4,2L61,85l-9-5l-8,7L33,88l-9-2l-1-3l-4-2l-2-5l0-10l-1-4l-5-3L8,56L6,52l0-9l4-7l4-2l8-5l0-1l6,0l1-4l0-3l3-3l7-5Zm1,6l4,1Zm11,9l0,7l1,0l0-7ZM35,27l0,6l1,0l0-6Zm1,7l1,2ZM24,35l0,1l7,0l0-1Zm59,1l1,2ZM37,37l-1,2l2,0ZM17,39l-1,2l2,0Zm74,0l1,4ZM7,44l0,7l1,0l0-7Zm76,0l1,2Zm-1,2l1,2ZM14,50l0,2l2-1Zm53,3l4,2l2-2ZM9,54l1,2Zm7,0l2,3l2-1Zm57,2l1,2l2-1ZM31,57l-8,1l0,1l8,1l3-3Zm45,1l1,2Zm10,5l0,8l1,0l0-8ZM25,64l1,2Zm-1,4l0,5l1,0l0-5Zm30,3l1,2Zm31,1l1,2ZM57,75l2,2l0-2ZM46,76l-2,3l3-1Zm27,0l-2,2l4-1ZM27,77l0,2l2-1Zm35,1l4,1ZM29,79l0,2l3-1Z\" fill=\"#FAFAFA\"/><path d=\"M48,44l5,0l4,5l-1,5l-2,0l0,2l-6,1l-2-1l0-2l-2,0l0-7Z\" fill=\"#CAA948\"/><path d=\"M16,66l1,0l0,10l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,89l6,0l0,1l-6,0Z\" fill=\"#A5A5A5\"/><path d=\"M39,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M50,82l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M29,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,80l2,2l-3-1Z\" fill=\"#DFDFDF\"/><path d=\"M44,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,83l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M80,80l1,2l-2-1Z\" fill=\"#8D8D8D\"/><path d=\"M57,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-004\" viewBox=\"0 0 100 100\"><path d=\"M55,22l7,1l7,4l2,1l5,5l4,1l2,4l8,7l1,1l0,7l-5,6l-2,3l-4,1l-5,5l-2,3l-4,1l-4,4l-4,2l-6,0l-5-2l0-2l-1,0l0-7L37,67l-2-1L19,68L9,67L6,62L6,45l2-4l5-2l12-2l13-1l0-2l11,0l-1-5l5-5ZM67,34l1,2l2-1ZM27,42l0,1l6,0l0-1Zm52,1l0,2l2-1ZM7,46L7,61l1,0L8,46ZM35,59l0,1l13,0l0-1Zm-9,1l0,1l6,0l0-1Zm46,0l0,3l2-3ZM18,61l0,1l7,0l0-1Zm38,6l1,3Zm6,1l-1,2l3-1Z\" fill=\"#E5C34F\"/><path d=\"M55,22l7,1l7,4l2,1l5,5l4,1l2,4l8,7l1,1l0,7l-5,6l-2,3l-4,1l-5,5l-2,3l-4,1l-4,4l-4,2l-6,0l-5-2l0-2l-1,0l0-7L37,67l-2-1L19,68L9,67L6,62L6,45l2-4l5-2l12-2l13-1l0-2l11,0l-1-5l5-5Zm1,6l1,13L44,41L26,42L15,44l-1,1l0,17l11,0l32-3L56,72l5-1l12-9l10-9l2-1l-1-5L74,38L60,28ZM7,46L7,61l1,0L8,46Z\" fill=\"#F8F7F7\"/><path d=\"M25,35l13,0l0,1L25,36Z\" fill=\"#F5F5F5\"/><path d=\"M13,37l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,79l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,68l6,0l0,1l-6,0Z\" fill=\"#C6C6C6\"/><path d=\"M29,67l6,0l0,1l-6,0Z\" fill=\"#D4D4D4\"/><path d=\"M92,46l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M14,69l5,0l0,1l-5,0Z\" fill=\"#E0E0E0\"/><path d=\"M20,36l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,20l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M89,55l1,2l-2-1Z\" fill=\"#E2D4E2\"/><path d=\"M50,24l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,68l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,66l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M10,39l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M82,37l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M73,30l2,1Z\" fill=\"#ACACAC\"/><path d=\"M65,24l2,1Z\" fill=\"#8C8CA5\"/><path d=\"M60,21l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-005\" viewBox=\"0 0 100 100\"><path d=\"M77,15l4,1l6,2l0,2l4,2l2,3l0,7l-5,7l-3,1l-1,4l-4,2l-1,3l-3,1l-1,4l-4,2l-1,4l-6,5l-2,2l-1,3l-4,2l-1,4l-6,5l-4,2L36,83l-8-7l-2,0l0-2l-2-1l-6-7l-4-2l-1-4l-3-1L9,56L6,53l0-5l5-7l10-4l7,1l6,6l4,1l1,4l2,0l1-3l4-2l2-3l1-3l4-2L72,17ZM91,26l0,5l1,0l0-5ZM77,38l-1,2l2,0ZM7,49l1,3Zm58,3l0,3Z\" fill=\"#76BA61\"/><path d=\"M77,15l4,1l6,2l0,2l4,2l2,3l0,7l-5,7l-3,1l-1,4l-4,2l-1,3l-3,1l-1,4l-4,2l-1,4l-6,5l-2,2l-1,3l-4,2l-1,4l-6,5l-4,2L36,83l-8-7l-2,0l0-2l-2-1l-6-7l-4-2l-1-4l-3-1L9,56L6,53l0-5l5-7l10-4l7,1l6,6l4,1l1,4l2,0l1-3l4-2l2-3l1-3l4-2L72,17Zm-1,6l-8,7l0,2l-4,2l-7,7l-5,7l-8,7l-3,4l-4-2L28,45l-3-2l-6,0l-6,7l3,5l9,9l2,4l5,5l6,5l6,0l9-9l7-9l5-5L76,42l9-11l1-3l-3-5l-4-2Zm15,5l0,5l1,0l0-5ZM7,49l1,3Z\" fill=\"#F5F5F5\"/><path d=\"M36,84l10,0l0,1L36,85Z\" fill=\"#F2F2F2\"/><path d=\"M30,39l4,2l2,3l-4-2Z\" fill=\"#F6F6F6\"/><path d=\"M62,24l2,1l-5,4l2-4Z\" fill=\"#F7F7F7\"/><path d=\"M21,35l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,78l2,2l-2,0Z\" fill=\"#AAAAAA\"/><path d=\"M27,76l2,2l-2,0Z\" fill=\"#635252\"/><path d=\"M25,36l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,36l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,29l2,1l-2,1Z\" fill=\"#AAAAAA\"/><path d=\"M64,22l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,20l2,1l-2,1Z\" fill=\"#E2E2E2\"/><path d=\"M81,15l3,1Z\" fill=\"#949494\"/><path d=\"M74,14l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M77,13l3,1Z\" fill=\"#636363\"/><path d=\"M46,83l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M13,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,37l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-006\" viewBox=\"0 0 100 100\"><path d=\"M24,10l6,0l6,4l4,2l1,3l4,2l0,2l6,2l5-6l4-2l8-7l9,0l4,4l4,1l2,3l5,5l0,6l-4,4l-7,6l-5,6l-2,2l-2,1l2,4l8,7l5,4l2,1l0,2l2,0l1,2l0,9l-4,3l-5,5l-1,2l-4,1l-2,1l-6,0l-4-1l0-3l-4,1l0-2l-3-1l0-2l-4-2l-2-4l-3-3l-4,2l-7,7l-1,3l-4,2l-6,4l-8-1l-2-2l1-1l-7-5L9,80L8,76L7,76l0-7l3-3l7-6l2-5l4-2l3-3l-2-4L12,34L9,34L7,29l1-7l2-3l4-1l5-4l-1-2ZM9,22l1,2Zm81,2l0,5l1,0l0-5ZM8,25l1,4Zm1,5l0,2l2-1ZM89,68l1,8l1,0l0-8Z\" fill=\"#EA7264\"/><path d=\"M24,10l6,0l6,4l4,2l1,3l4,2l0,2l6,2l5-6l4-2l8-7l9,0l4,4l4,1l2,3l5,5l0,6l-4,4l-7,6l-5,6l-2,2l-2,1l2,4l8,7l5,4l2,1l0,2l2,0l1,2l0,9l-4,3l-5,5l-1,2l-4,1l-2,1l-6,0l-4-1l0-3l-4,1l0-2l-3-1l0-2l-4-2l-2-4l-3-3l-4,2l-7,7l-1,3l-4,2l-6,4l-8-1l-2-2l1-1l-7-5L9,80L8,76L7,76l0-7l3-3l7-6l2-5l4-2l3-3l-2-4L12,34L9,34L7,29l1-7l2-3l4-1l5-4l-1-2Zm46,4l-8,8l-8,7l-4,5l-2,1l-2-4L34,20l-5-5l-6,1l-9,9l1,5L26,42l6,6l2,0l-7,8L16,68l-2,2l0,5l8,8l6,1l8-7L48,65l4,2L63,78l8,6l5-1l8-7l1-6l-7-8L68,52l-3-2l2-4L80,33l0-2l2,0l3-4l-2-5L73,14ZM9,22l1,2Zm81,2l0,5l1,0l0-5ZM8,25l1,4Zm1,5l0,2l2-1ZM89,68l1,8l1,0l0-8Z\" fill=\"#FBF9F9\"/><path d=\"M68,8l8,0l0,1L68,9Z\" fill=\"#FFFFFF\"/><path d=\"M70,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,46l3,2l-1,2Z\" fill=\"#D4D4D4\"/><path d=\"M24,8l6,0l0,1L24,9Z\" fill=\"#FFFFFF\"/><path d=\"M18,41l3,3l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M24,91l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M14,83l2,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M15,14l0,3Z\" fill=\"#FFFFFF\"/><path d=\"M14,37l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M28,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,51l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M30,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-007\" viewBox=\"0 0 100 100\"><path d=\"M48,12l13,1l13,6l3,1l1,1l5,4l1,4l3,1l1,4l2,1l0,3l2,2l1,7l0,16l-2,4l-2,2l-1,5l-5,7l-5,0l-3-3l5-3l1-6l4-2l-1-5l1-7L84,40l-2-1l-4-9l-4-4l-3-2l-2-2l-7-1l0-2l-7-2l-9-1l0-3ZM83,36l1,2Zm7,4l1,2Zm-4,7l1,2Zm0,8l1,2Zm5,4l1,3Zm-6,4l1,2Z\" fill=\"#F1F1F1\"/><path d=\"M6,55l2,3l0-3l6,0l1,7l1,4l0,3l2,0l3,5l2,4l4,2l1,3l8,4l7,2l14,0l4-2l4-1l9-5l4,0l3,2l-8,4l1,2l-6,1l0,2L35,92l-7-4l-4-1L11,74l-1-4L8,68L6,62Zm7,4l1,2ZM9,65l1,2Zm4,8l1,2Z\" fill=\"#ECECEC\"/><path d=\"M41,13l4,0l0,4L30,22l-4,4l-2,1l-2,4l-4,7l-2,2l-1,5l0,4l-1,5L8,54L8,39l5-8l4-6l3-1l0-2l7-3l8-4ZM9,40l1,2Zm3,9l1,4Z\" fill=\"#FDFDFD\"/><path d=\"M41,13l4,0l0,4L30,22l-4,4l-2,1l-2,4l-2,0l-2,2l-1-2l-3-2l6-6l4-2l8-5Z\" fill=\"#F1F0F0\"/><path d=\"M6,55l2,3l0-3l6,0l1,7l1,4l0,4l-4,5l-1-5L9,70L6,62Zm7,4l1,2ZM9,65l1,2Z\" fill=\"#FCFCFC\"/><path d=\"M41,93l14,0l0,1L41,94Z\" fill=\"#FFFFFF\"/><path d=\"M93,51l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,47l1,0l0,7L6,54Z\" fill=\"#FFFFFF\"/><path d=\"M53,11l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,93l6,0l0,1l-6,0Z\" fill=\"#E2E2E2\"/><path d=\"M49,88l6,0l0,1l-6,0Z\" fill=\"#CCCCCC\"/><path d=\"M46,17l6,0l0,1l-6,0Z\" fill=\"#DFDFDF\"/><path d=\"M43,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M40,11l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M36,93l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,88l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M57,87l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,18l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,10l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M36,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,84l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M19,82l2,2l-2,0Z\" fill=\"#DDDDDD\"/><path d=\"M30,22l3,1Z\" fill=\"#999999\"/><path d=\"M42,18l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,84l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M28,82l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M71,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,19l2,1Z\" fill=\"#666666\"/><path d=\"M39,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-008\" viewBox=\"0 0 100 100\"><path d=\"M42,9L61,9l10,5l0,8l-2,3l0,1L67,36L61,56L57,67l-2,2l1,4l1,1l0,9l-4,4l-6,4l-5,1l-6-2l-5-3l-2-1l1-9l0-4l3-5l-2-3l0-9l2-23l2-16l3-6Zm9,5l0,1l5,0l0-1Zm6,1l0,1l5,0l0-1ZM36,18l0,7l1,0l0-7Zm33,1l1,2ZM42,21l1,4Zm25,6l1,2ZM35,28l0,5l1,0l0-5Zm25,0l-1,2l2,0ZM34,33l0,10l1,0l0-10Zm6,5l0,9l1,0l0-9Zm16,2l1,2Zm-1,2l1,3Zm7,0l1,2ZM33,46l0,10l1,0l0-10Zm28,1l1,2ZM39,53l1,3Zm13,0l-1,3l2,0ZM32,57l0,7l1,0l0-7Zm18,3l1,2Zm7,0l1,2Zm-8,2l1,2Zm-5,3l4,1ZM34,69l1,2Zm7,3l4,1Zm4,1l1,2l2-1Zm-8,1l0,3l2-3Zm18,1l0,7l1,0l0-7ZM40,85l4,1Z\" fill=\"#F5F5F5\"/><path d=\"M46,14l2,0l0,2l9-1l6,1l0,9l-2,0l-2,9L54,50l1,2l-3,3l-3,9l-5,1l-5-2l0-12l1-4l0-12l2-7l1-11l3-1Z\" fill=\"#5DA2D2\"/><path d=\"M40,73l5,0l4,4l-1,6l-4,2l-7-1l-1-7Z\" fill=\"#5A9CC9\"/><path d=\"M43,7L58,7l0,1L43,8Z\" fill=\"#F3F3F3\"/><path d=\"M28,77l1,0l0,6l-1,0Z\" fill=\"#E9E9E9\"/><path d=\"M38,92l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,90l3,1l-3,0Z\" fill=\"#D4D4D4\"/><path d=\"M61,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,93l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,92l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,9l2,1Z\" fill=\"#7F7F7F\"/></symbol><symbol id=\"icon-009\" viewBox=\"0 0 100 100\"><path d=\"M44,8L56,8l8,3l7,4l2,1l1,4l2,0l4,9l0,8l-3,8l-9,9l-2,3l-4,1L60,69l-1,2l3,5l0,8l-5,5l-5,2l-8,0l-7-3l-3-5l0-7l4-4l0-2l-3-1l0-15l3-6l2-1l-1-2L29,45l-5-3l-4-2l1-9l-1-6l4-6l4-2l8-6Zm4,5l0,1l5,0l0-1Zm-5,1l4,1Zm10,0l4,1ZM33,19l-3,3l1,2l4-5Zm34,2l1,2Zm9,3l1,2ZM45,26l0,1l8,1l-2-2ZM27,28l1,3Zm12,2l1,2Zm32,0l0,5l1,0l0-5Zm7,0l0,6l1,0l0-6ZM46,32l4,1Zm10,0l0,6l1,0l0-6ZM46,34l-3,8l2,1l4-4l0-5Zm-2,2l1,2Zm-8,1l-1,2l3-1Zm-5,2l4,1Zm23,1l1,2ZM41,42l-2,2l3,0Zm6,5l-1,2l2,0Zm15,1l1,2l1-2ZM44,51l1,2Zm12,2l0,3l2-3ZM36,54l1,2Zm6,2l1,2Zm11,3l1,4Zm6,4l1,2ZM43,67l0,1l8,0l0-1Zm17,9l0,7l1,0l0-7ZM35,77l0,5l1,0l0-5Zm18,1l1,3ZM37,85l1,2Zm8,0l0,1l5,0l0-1Z\" fill=\"#FAFAFB\"/><path d=\"M42,15l15,0l8,4l5,8l2,1L70,42l-6,6l-2,0l-2,4l-4,2l-2,5l-2,6l-8,2l-1-2l1-2l-2-1l2,0l-1-6l2-5l3,0l0-4l6-5l2-4l-1-9l-4-2l-6,0l-5,3l0,3l-2,0l0,4l-3,2l-5,0l-2-2l1-9l6-7l2-3Z\" fill=\"#B08AD3\"/><path d=\"M46,75l6,0l1,6l-1,3l-7,1l-3-3l0-3Z\" fill=\"#A983CB\"/><path d=\"M44,6L57,6l2,2L44,7Z\" fill=\"#E9E9E9\"/><path d=\"M34,57l1,0l0,9l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,92l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,46l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,31l1,0l0,5l-1,0Z\" fill=\"#C1C1C1\"/><path d=\"M59,8l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M41,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,90l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M36,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-010\" viewBox=\"0 0 100 100\"><path d=\"M43,9L69,9l5,2l1,5l-3,8L67,34l4,1l-6,0l-1,1l7,0l5,3l2,6l-3,6l-3,2l-2,4l-4,3l-1,3l-2,1l0,2l-6,5l-2,2l-1,3l-4,2l-1,4l-2,0l0,2l-2,0l0,2l-2,0l-1,3l-5,1l0,2l-6,0l-5-2l0-9l7-19l1-2l-9,0l-1-2l-4-3l0-6l5-10l5-13l7-14Zm29,3l1,2ZM44,14l0,1l23,0l0-1Zm-9,3l1,2Zm4,6l1,2Zm21,5l1,2Zm-2,4l1,2ZM27,36l1,2Zm28,5l0,1l14,0l0-1ZM31,42l1,2Zm36,5l0,3ZM21,50l1,4Zm6,1l0,2l18,1l-3-2Zm37,0l-1,2l2,0Zm-4,4l1,2Zm-3,4l-1,2l2,0Zm-5,6l1,2Zm-3,3l-2,4l3-2ZM38,69l1,2Zm6,5l0,3Zm-9,3l1,2Zm4,3l0,3ZM27,82l0,7l1,0l0-7Zm6,0l1,3Zm3,1l0,3l2-3Z\" fill=\"#FEFEFD\"/><path d=\"M43,15l23,0l-1,6l-3,5L56,39l-1,3l15,0l-1,4l-6,8l-5,5l-1,3l-8,7L40,80l-2,3l-4,0l3-11l4-9l3-9l-2-1L28,52l2-6L41,21l3-4Z\" fill=\"#E8CE5E\"/><path d=\"M57,7L68,7l0,1L57,8Z\" fill=\"#FFFFFF\"/><path d=\"M31,93l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,40l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-011\" viewBox=\"0 0 100 100\"><path d=\"M44,8l7,0l7,3l0,7l-6,4l-1,6l0,12l2,7l5,5l7,3l10,0l7-3l9,1l2,4L91,67l-5,8l-4,2l-8,7l-7,4L56,90L45,90l-9-2L26,83l-6-5l-3-1l-1-4l-4-2L9,66L7,59L7,41l3-9l4-5l2-4l4-2l8-7l0-2l6-1Zm12,4l0,5l1,0l0-5ZM21,28l-1,2l2,0Zm27,1l0,9l1,0l0-9ZM18,33l1,2Zm-8,1l1,2ZM8,42l1,3Zm6,7l1,3Zm32,0l1,2ZM15,53l1,4ZM8,55l1,3Zm2,7l1,3Zm56,0l0,1l7,0l0-1ZM19,65l1,2Zm1,2l1,2Zm53,8l-2,3l4-2ZM31,78l1,2l2-1Zm19,5l0,1l9,0l0-1Z\" fill=\"#FAF2D7\"/><path d=\"M45,91l11,0l0,1L45,92Z\" fill=\"#FFFFFF\"/><path d=\"M66,54l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,46l1,0l0,8L6,54Z\" fill=\"#FFFFFF\"/><path d=\"M56,90l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,6l7,0l0,1L44,7Z\" fill=\"#FFFFFF\"/><path d=\"M39,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,50l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,53l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M40,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,73l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,53l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,47l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M34,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-012\" viewBox=\"0 0 100 100\"><path d=\"M49,10l7,2l-1,5l2,0l1,5l3-3l4-3l7,0l2,2l-1,5l-3,7l7-4l7,0l1,2l2,1l-2,5l-2,1l-5,5l10,1l0,2l4,1l1,6L83,54l0,2l-3,2l5,5l4,2l0,5l-4,2l-7,0l-5-3l-3,0l1,2l3,4l1,2l0,6l-5,2l-5-1l-6-5l-4,1l1,7l-3,3l-7,1l-4-2l0-2l-2-3l-1-5l-4,1l-5,5l-4-1l-5-3l4-10l1-2l-4,1l-7,1L9,68l1-5l5-3l4-3l-6-2l-3-3L6,50l1-5l6-2l0-2l8,0l-1-4l-6-4l-1-1l0-5l4-1l6,0l4,2l0-3l-1-6l3-3l6,0l4,1l2,4l3-9Zm-6,8l0,6l1,0l0-6Zm29,1l1,2ZM28,22l1,2Zm42,2l1,2ZM14,28l1,3ZM91,46l1,3ZM7,47l1,3Zm19,4l1,2ZM16,54l0,1l5,0l0-1ZM10,65l1,2Zm77,1l1,3ZM28,68l1,2ZM73,78l1,4ZM41,79l1,4Zm13,4l1,3Z\" fill=\"#F3E3D4\"/><path d=\"M47,28l9,1l7,3l0,2l3,1l5,7l2,10l-2,8l-5,7l-8,5l-4,1L44,73l-9-4l-5-5l-3-6L26,47l4-9l8-7Z\" fill=\"#F19036\"/><path d=\"M66,37l5,5l2,10l-2,8l-5,7l-8,5l-4,1L44,73l-9-4l-5-5l1-2l7,6l6,2l10,0l10-5l4-5l2-7l-1-9l-3-5Z\" fill=\"#672F18\"/><path d=\"M78,73l7,0l0,1l-7,0Z\" fill=\"#DADADA\"/><path d=\"M46,92l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,86l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,24l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,71l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,69l3,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,24l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,14l4,1Z\" fill=\"#E5E5E5\"/><path d=\"M27,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,81l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,81l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M36,79l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M15,72l3,1Z\" fill=\"#947F7F\"/><path d=\"M23,69l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,54l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,35l2,2l-2,0Z\" fill=\"#DDCCCC\"/><path d=\"M61,17l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,71l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M13,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-013\" viewBox=\"0 0 100 100\"><path d=\"M83,19l6,0l4,2l0,7L82,54L75,69L69,81l-3,1l-7-1l-8-5l-4,1l-8,7l-7-1l-3-5l1-5l-2,0L26,61l-5-4l-6-3l-4-1L6,47l1-5l8-3L47,29l31-9Zm1,5l2,2l1-2Zm-2,1l0,2l2-1Zm0,7l1,2Zm-2,4l1,2ZM75,48l1,2Zm-2,4l1,2Zm-2,4l1,2ZM32,57l1,2Zm10,4l-1,2l2,0Zm27,0l1,2ZM33,63l1,2Zm42,0l1,2ZM28,66l1,3Zm12,0l1,2Zm15,5l1,2l2-1Zm16,0l1,2ZM35,72l1,2Zm29,0l1,2ZM38,75l2,2l1-2Zm-8,1l1,2Zm1,3l1,2Z\" fill=\"#F6F6F6\"/><path d=\"M83,17l6,0l0,1l-6,0Z\" fill=\"#CCCCCC\"/><path d=\"M61,83l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M78,18l5,0l0,1l-5,0Z\" fill=\"#CCCCCC\"/><path d=\"M35,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,36l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,27l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M54,25l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,23l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,21l4,1Z\" fill=\"#EFEFEF\"/><path d=\"M42,81l2,1l-2,1Z\" fill=\"#D4D4D4\"/><path d=\"M48,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,34l3,1Z\" fill=\"#E2E2E2\"/><path d=\"M27,33l3,1Z\" fill=\"#888888\"/><path d=\"M34,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,29l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,26l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,22l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M71,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,53l2,1Z\" fill=\"#666666\"/><path d=\"M9,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,19l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-014\" viewBox=\"0 0 100 100\"><path d=\"M73,16l9,0l7,3l3,5l0,31l-5,5l-3,2l4,6l0,5l-6,4l0,2l-9,1l-3,3l-8,1l-5-2L52,72l-2-3L45,81l-3,3l-4,2l-5-1l-5-2l0-3l-9-1l-4-3l-2-1l1-6l3-6l-7-3L7,53L6,43L6,31l4-9l4-3l6-1l7,0l18,9l4,1l6,0l7-6ZM17,24l1,2l1-2Zm73,1l1,2ZM15,27l1,2ZM7,32L7,42l1,0L8,32Zm6,3l0,5l1,0l0-5Zm31,0l1,2l1-2Zm40,6l1,2ZM43,42l1,2ZM8,45l0,8l1,0l0-8Zm6,1l1,2Zm30,0l0,2l2-1Zm46,5l1,3Zm-7,2l-1,2l2,0ZM16,54l1,2Zm30,0l1,2ZM30,55l4,1Zm42,0l0,1l6,0l0-1ZM19,57l0,1l8,0l0-1Zm36,1l1,2ZM44,59l1,2Zm13,4l1,2Zm-8,1l-1,2l2,0Zm2,0l1,2Zm-9,1l1,2Zm17,3l1,2Zm27,0l1,4ZM40,70l1,2Zm20,0l1,2ZM46,71l1,3ZM14,72l1,2Zm25,0l1,2ZM22,73l0,1l6,0l0-1Zm39,0l1,2ZM37,77l1,2Z\" fill=\"#F4D5D9\"/><path d=\"M20,24l8,1l10,5l6,4l1,2l2-2l7,0l4,2l1,3l9-1l0,4L58,42l-1,7l-4,0l-1,2l0-3l-7,2l-8,3l-9,4l-9,0l-4-4L14,43l0-11l3-6l3-1ZM43,42l1,2Zm1,4l0,2l2-1Z\" fill=\"#EEA6B1\"/><path d=\"M47,34l7,0l4,2l1,3l9-1l0,4L58,42l-1,7l-4,0l-1,2l0-3l-7,2l-8,3l-9,4l-9,0l2-4l8-4l13-4l0-2l-7-1l-3,1l0-4l9,1l2,1l0-4ZM44,46l0,2l2-1Z\" fill=\"#BD7580\"/><path d=\"M42,45l3,1l-1,2l2,1L34,55l-6,2l-9,0l2-4l8-4Z\" fill=\"#CC6C7A\"/><path d=\"M92,29l1,0l0,11l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,80l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M74,14l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M92,43l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,85l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,87l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,27l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,26l1,2l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M20,16l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,26l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,21l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M36,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-015\" viewBox=\"0 0 100 100\"><path d=\"M39,39l7,1l4,2l4-3l8,0l6,2l3,5l3,2l5,4l3,3l-1,2l0,6l1,2l-7,7L73,84l-6,4l-4,2L49,90L39,91l-6-3l-4-3l-3-3l0-9l-5-3l-3-3l1-7l-1-4l3-4l5-1l0-2l8-8Zm30,7l1,3Zm3,28l0,7l1,0l0-7ZM27,75l0,6l1,0l0-6Z\" fill=\"#FDFBFA\"/><path d=\"M47,60l7,0l8,6l5,7l1,5l-3,6l-3,2L38,86l-5-5l0-7l4-6l8-7Z\" fill=\"#F8B89D\"/><path d=\"M38,44l6,0l3,3l1,6l-3,5l-4,1l-5-3l-1-8Z\" fill=\"#F3B599\"/><path d=\"M56,43l6,1l3,5l-2,6l-3,3l-6-1l-2-2l0-8Z\" fill=\"#F3B399\"/><path d=\"M28,55l6,2l2,7l-2,4l-6,1l-4-3l-1-6Z\" fill=\"#F2B296\"/><path d=\"M68,54l6,0l2,2l0,8l-5,4l-5-2l-2-4l1-5Z\" fill=\"#F1AE92\"/><path d=\"M41,6l8,0l6,1l0,2L43,9L41,8Z\" fill=\"#FFFFFF\"/><path d=\"M51,91l12,0l0,1L51,92Z\" fill=\"#FFFFFF\"/><path d=\"M55,37l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M49,10l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,6l3,0l0,2L56,8Z\" fill=\"#FFFFFF\"/><path d=\"M39,92l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,91l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l3,3l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M44,38l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,37l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,10l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,60l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M36,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-016\" viewBox=\"0 0 100 100\"><path d=\"M33,16l7,0l3,4l2,8l2,6l12,5l2,2l-1,4l-5,2l-6,3l-2,5l-3,7l-2,7l-3,1l-6,0l-3-4L27,54l-4-4L12,47l-1-5l4-2l8-3l4-4l1-5l2-9Zm7,2l1,2Zm-9,2l1,3l0-3Zm10,1l1,3ZM29,48l2,2l0-2Zm11,3l1,2Zm-7,2l1,2ZM31,63l1,3Zm10,1l1,3Z\" fill=\"#FAFAFA\"/><path d=\"M66,51l6,2l3,8l7,3l0,2l4,1l-1,5l-9,4l-1,4l-3,3l1,5l-3,3l-7,0l-1-3l0-4l-3-3l-2-5l-5-3l-4-1l1-4l6-1l1-2l3-2l2-5l1-5Zm-4,4l1,2Zm9,1l1,2ZM84,68l1,3Zm-9,1l1,2l2-2ZM71,85l1,2Z\" fill=\"#FDFDFD\"/><path d=\"M70,9l7,0l3,5l2,5l5,1l1,5l-7,3l-2,9l-9,0l0-4l-4-4l0-2l-6-2l0-4l7-2l1-4l2-2ZM80,22l1,2Z\" fill=\"#F4F4F4\"/><path d=\"M17,62l5,0l3,5l2,0l-1,3l-2,1l-2,5l-6,0l-1-4l-4-2l1-2l5-1Z\" fill=\"#F5F5F5\"/><path d=\"M15,62l1,4l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M55,47l2,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,71l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,48l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,40l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,36l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,18l3,1Z\" fill=\"#E9E9E9\"/><path d=\"M35,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,60l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M24,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,50l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M51,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-017\" viewBox=\"0 0 100 100\"><path d=\"M29,38l9,0l6,3l5,3l2,1l0,3l12-2l5-3l9,0l5,3l8,1l3,3l0,7l-8,4l-7-1l-3-2l-5,1l-9,7l-9,1l-9-4l-6-5l-2-1l-4-1l-3,3l-5,7l-4,1l-7,0L7,65L6,64l0-6l7-10l5-3l9-6ZM53,49l0,1l6,0l0-1ZM7,59l1,4Z\" fill=\"#E5F1F7\"/><path d=\"M68,41l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,68l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,45l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M52,68l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M81,62l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,36l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M57,67l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,67l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,58l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,41l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,61l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,56l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,37l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,66l2,1Z\" fill=\"#666666\"/><path d=\"M43,64l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M66,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,57l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M51,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,37l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-018\" viewBox=\"0 0 100 100\"><path d=\"M78,49l15,0l1,4l-5,2l-8,0l-3-4Z\" fill=\"#FFFFFF\"/><path d=\"M42,49l15,0l1,4l-5,2l-7,0l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M63,49l12,0l1,4l-5,2l-7,0l-5-2l1-3Z\" fill=\"#FFFFFF\"/><path d=\"M27,49l12,0l-2,5l-1,1l-8,0l-4-1l-1-3Z\" fill=\"#FFFFFF\"/><path d=\"M10,49l11,0l1,5l-4,1l-8,0L8,53l0-3Z\" fill=\"#FFFFFF\"/><path d=\"M80,47l11,0l0,1L80,48Z\" fill=\"#FFFFFF\"/><path d=\"M44,47l11,0l0,1L44,48Z\" fill=\"#FFFFFF\"/><path d=\"M63,47l10,0l0,1L63,48Z\" fill=\"#FFFFFF\"/><path d=\"M27,47l10,0l0,1L27,48Z\" fill=\"#FFFFFF\"/><path d=\"M10,47l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M8,48l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-019\" viewBox=\"0 0 100 100\"><path d=\"M39,18l20,0l2,2l0,11l-1,1l-2,9l-1,3l8,4l-1,4L54,66l-4,2l0,3l-9,0l-1-1l1-8l1-4l-3-1l-4-2l1-9l-1-5l1-4l1-17Zm-1,3l0,15l1,0l0-15ZM57,35l1,2ZM37,37l1,2Zm19,1l1,2ZM36,42l1,2Zm27,6l1,2ZM43,58l1,2Zm-1,5l1,2Zm-1,3l1,3Z\" fill=\"#FCFAF9\"/><path d=\"M44,20l14,1l-1,7L50,47l8,1l0,4L47,67l-1,0l1-8l2-6l-8,0l-2-1l3-27Z\" fill=\"#EFAD6F\"/><path d=\"M71,62l11,0l4,3l2,0l0,10l-3,6l-7,1l-5-1l0-2l-2-1L58,78l-3-2l3-5l7-6Z\" fill=\"#FCFAFB\"/><path d=\"M21,57l6,0l4,2l6,10l-1,5l-4,2l-1,1l-8-1l-2-1l-9-1L7,72L6,67l2-2l5-2l4-4ZM7,67l1,3Zm28,2l1,3Z\" fill=\"#FCFCFB\"/><path d=\"M75,25l9,0l4,5l3,3l2,1l-1,5l-5,2l-1,3l-5,1l-4,3l-7,0l-2-3l-2-1l0-5l8-13ZM91,35l1,2Z\" fill=\"#FCFCFB\"/><path d=\"M16,32l3,0l5,5l4,11l-3,3l-3,2l-4-1l-4-3l-3-2l0-3L6,41l1-4ZM7,38l1,2Z\" fill=\"#FCFBFB\"/><path d=\"M72,65l9,0l3,3L81,78l-4-1l-5-2L60,75l2-4l5-4Z\" fill=\"#DB709B\"/><path d=\"M23,60l4,2l4,7l-1,5L20,72l-8-2l2-4Z\" fill=\"#D4B24C\"/><path d=\"M78,29l5,2l3,3l0,4l-9,6l-5-1l1-5Z\" fill=\"#73B96A\"/><path d=\"M15,36l3,0l4,10l0,3l-4-1l-6-7l1-4Z\" fill=\"#D4759B\"/><path d=\"M41,16l18,0l0,1L41,17Z\" fill=\"#FFFFFF\"/><path d=\"M71,60l11,0l0,1L71,61Z\" fill=\"#FFFFFF\"/><path d=\"M12,75l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,54l8,1l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,20l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M88,67l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,47l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,78l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M83,62l3,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M68,61l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,49l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,23l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,70l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,68l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,43l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,18l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M79,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M8,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,31l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-020\" viewBox=\"0 0 100 100\"><path d=\"M46,9l14,1l9,2l2,0l0,2l2,1l5,4l5,3l1,3l4,4l3,6l-1,4l2,0l1,4l0,12l-2,4l0,2l-3,9l-5,3l-5,6l-9,6L58,89L48,90L33,87L23,81l-7-7l-3-1L9,66L7,61L7,39l6-12l5-6l4-2l12-7Zm-2,6l0,1l12,0l0-1Zm27,7l0,2l2-1Zm3,3l2,2l0-2ZM22,27l1,2l1-2Zm58,5l1,2ZM15,40l1,2Zm45,0l1,2l2-1Zm23,1l1,2ZM35,43l1,2Zm56,1l0,10l1,0l0-10ZM14,45l0,10l1,0l0-10Zm70,1l0,9l1,0l0-9ZM83,56l1,2ZM8,58l1,2Zm72,6l1,2ZM18,65l1,2Zm1,2l1,2Zm59,0l1,2ZM22,71l0,2l2-1Zm53,0l0,3ZM40,82l0,1l6,0l0-1Zm14,0l4,1Z\" fill=\"#F0CD5C\"/><path d=\"M46,9l14,1l9,2l2,0l0,2l2,1l5,4l5,3l1,3l4,4l3,6l-1,4l2,0l1,4l0,12l-2,4l0,2l-3,9l-5,3l-5,6l-9,6L58,89L48,90L33,87L23,81l-7-7l-3-1L9,66L7,61L7,39l6-12l5-6l4-2l12-7Zm-2,6L33,19l-9,6l-5,6L14,43l0,14l5,12l5,5l8,6l8,3l18,0l12-5l5-3l8-13l2-7l0-11l-3-9l-4-7l-5-5L63,17l-7-2ZM91,44l0,10l1,0l0-10ZM8,58l1,2Z\" fill=\"#F6F6F5\"/><path d=\"M6,44l1,0L7,57L6,57Z\" fill=\"#FFFFFF\"/><path d=\"M46,7l7,0l5,1l0,1L46,8Z\" fill=\"#D2D2D2\"/><path d=\"M51,90l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M41,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M76,80l2,1l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M85,71l0,3l-2,1Z\" fill=\"#F0F0F0\"/><path d=\"M33,88l5,0l0,1l-5,0Z\" fill=\"#A1A1A1\"/><path d=\"M61,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,8l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M69,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-021\" viewBox=\"0 0 100 100\"><path d=\"M73,28l8,0l5,1l1,2l4,3l-1,4l2,0l1,5l0,19l-4,4l-1,2L74,70L29,74L18,74l-7-4L9,69L8,66L7,64L6,53L6,43l2-4l10-5l17-2ZM26,38l4,1ZM7,44l0,8l1,0l0-8Zm84,0l0,17l1,0l0-17ZM13,50l1,2ZM8,55l0,9l1,0l0-9Zm78,0l1,2ZM74,63l0,1l6,0l0-1Z\" fill=\"#F2C5CF\"/><path d=\"M38,73l14,0l0,1L38,74Z\" fill=\"#FAF5F5\"/><path d=\"M60,71l14,0l0,1L60,72Z\" fill=\"#F8F8F8\"/><path d=\"M34,30l13,0l0,1L34,31Z\" fill=\"#E4E4E4\"/><path d=\"M54,28l12,0l0,1L54,29Z\" fill=\"#FFFFFF\"/><path d=\"M29,74l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M52,72l8,0l0,1l-8,0Z\" fill=\"#E9E3E3\"/><path d=\"M73,26l8,0l0,1l-8,0Z\" fill=\"#DFDFDF\"/><path d=\"M47,29l7,0l0,1l-7,0Z\" fill=\"#E6E6E6\"/><path d=\"M66,27l7,0l0,1l-7,0Z\" fill=\"#D3D3D3\"/><path d=\"M74,70l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M28,31l6,0l0,1l-6,0Z\" fill=\"#C3C3C3\"/><path d=\"M14,73l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,69l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,32l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M15,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,27l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-022\" viewBox=\"0 0 100 100\"><path d=\"M79,8l8,3l1,2l0,60l-3,1l-1,3L74,82L64,82l-6-3l-6-4l-2-5l1-10l8-8l6-2l1-8l-6,0L50,45L49,78l-2,4l-2,1l-2,4l-6,2l-5,2L22,91l-5-2l-4-2L9,82L8,79l0-8l8-8l5-4l6-2L26,25l3-3l6-3l26-7L72,9Zm7,5l0,8l1,0l0-8ZM75,14l-4,2l5,0l1-2ZM61,18l-3,2l7-1ZM46,22l0,1l5,0l0-1ZM35,25l4,1Zm-8,1l1,2Zm7,2l1,3Zm46,0l0,29l1,8l1,0l0-22L81,28ZM28,31l0,24l1,0l0-24Zm43,0l4,1Zm-8,2l0,1l5,0l0-1Zm11,0l0,23l-4,1l5,1l0-25ZM52,36l-3,2l8-1l0-1Zm-7,2l4,1Zm19,2l3,1l0,7l1,0l0-8ZM40,42l0,8l1,0l0-8Zm7,5l0,31l1,0l0-31Zm21,8l-3,2l5-1ZM41,57l1,3Zm19,3l-1,2l2,0ZM27,63l0,1l6,0l0-1Zm24,1l0,5l1,0l0-5ZM21,65l1,2l1-2Zm20,1l1,3Zm17,0l1,3Zm21,3l1,2ZM9,72l0,7l1,0l0-7Zm30,5l1,2Zm-2,2l-3,4l5-2ZM18,80l1,2l1-2Zm6,4l0,1l7,0l0-1Z\" fill=\"#FDFDFE\"/><path d=\"M71,16l6,0l3,2l1,49l-4,6l-7,3l-6-1l-4-3l-1-6l3-7l7-3l5,1l0-25L63,34L42,40l-1,2l0,30l-2,8l-8,4l-7,0l-6-4l-1-2l0-9l4-2l5-3l7,0l2,1l0-34l2-5l7,0l0-2l10-3l4-1Z\" fill=\"#B289D0\"/><path d=\"M89,53l1,0l0,13l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M88,22l1,0l0,13l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,83l10,0l0,1L64,84Z\" fill=\"#FFFFFF\"/><path d=\"M23,92l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M60,42l4,1l-6,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,7l7,0l0,1L72,8Z\" fill=\"#FFFFFF\"/><path d=\"M16,60l2,1l-3,2Z\" fill=\"#FFFFFF\"/><path d=\"M35,17l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,13l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,78l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,64l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,57l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,56l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,44l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,18l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,45l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-023\" viewBox=\"0 0 100 100\"><path d=\"M47,15l7,0l4,2l2,0l3,6l-2,8l4,7l0,2l7-1l-2-1l0-5l3-4l4-1l8,0l6,3l2,3l-1,8l-4,7L84,76l-2,4l-4,1l-6,2L62,84L40,84L25,82l-6-2l-1-2l-2-1L12,51l0-5L8,44L6,40l1-5l4-4l3-2l8,0l5,3l3,3l0,5l4,3l1-5l4-6l0-12Zm-7,6l0,7l1,0l0-7ZM28,35l1,3Zm63,0l1,4ZM55,36l1,2ZM43,38l1,2ZM21,40l-1,2l2,0Zm36,0l1,2ZM22,42l1,2l2-1Zm58,1l1,3ZM59,44l1,2Zm11,1l-2,3l4-2ZM13,48l1,2Zm66,1l1,2ZM62,50l0,2l3-1ZM36,51l-1,2l2,0Zm49,0l0,7l1,0l0-7ZM14,53l0,6l1,0l0-6Zm64,1l1,2Zm6,5l1,3ZM16,64l0,6l1,0l0-6Zm60,0l1,3Zm7,1l0,5l1,0l0-5Zm-8,5l1,3ZM17,71l0,5l1,0l0-5Zm32,0l0,1l6,0l0-1Zm33,0l1,4ZM27,76l0,1l6,0l0-1Zm43,0l4,1ZM35,77l4,1Zm8,1l0,1l5,0l0-1Zm6,0l0,1l9,0l0-1Z\" fill=\"#F9F6EF\"/><path d=\"M49,30l4,2l8,16l1,4l5-3l10-8l4,1L78,61L75,75l-5,2l-8,1L39,78L26,76l-2-1l0-5l-2-7L20,52l-1-9l4,0L37,53l1-6l5-7l5-9Zm0,41l0,1l6,0l0-1Z\" fill=\"#EBCB5A\"/><path d=\"M26,69l11,1l30,0l9-1l-2,7L62,78L39,78L26,76l-2-1l1-5Zm23,2l0,1l6,0l0-1Z\" fill=\"#BF9C3D\"/><path d=\"M40,85l22,0l0,1L40,86Z\" fill=\"#FFFFFF\"/><path d=\"M29,84l11,0l0,1L29,85Z\" fill=\"#FFFFFF\"/><path d=\"M62,84l10,0l0,1L62,85Z\" fill=\"#FFFFFF\"/><path d=\"M14,27l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,26l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,13l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-024\" viewBox=\"0 0 100 100\"><path d=\"M41,10l17,0l12,6l10,9l3,1l3,4l1,3l2,1l3,6l1,8l-2,6l-4,5l-4,1l-8,3l0,2l-5,1l0,15l-9,6l-9,2L42,88l-7-3l-5-3l-1-2l0-9l1-5l-2-1l0-1l-9-2l-8-4L7,54L6,52l0-9l6-10l2-1l0-2l3,0l0-3l4-2l8-8l10-6Zm3,5l0,1l10,0l0-1Zm23,7l5,6l2,0l-2-4Zm8,7l1,3l2-1ZM23,30l1,2Zm-2,3l0,3Zm56,0l1,2l2-1Zm5,6l1,2Zm8,1l1,4Zm-7,1l1,2ZM15,42l1,2ZM7,44l0,7l1,0l0-7Zm7,0l1,2Zm26,4l0,1l10,0l0-1Zm12,0l0,1l10,0l0-1ZM14,50l1,2Zm76,0l1,2Zm-9,2l-3,3l5-2ZM16,53l3,3l2-2Zm24,0l1,4Zm18,2l1,2Zm14,1l4,1ZM30,58l0,1l10,0l0-1Zm29,0l1,2Zm2,7l-1,2l2,2ZM31,66l1,3l0-3Zm37,1l0,13l1,0l0-13ZM37,69l1,2Zm-7,3l0,7l1,0l0-7Zm6,2l1,2Zm7,8l0,1l8,1l5-1l0-1Z\" fill=\"#F9F8F6\"/><path d=\"M43,16l14,0l9,5l9,8l3,4l5,8l1,2l0,8l-3,2l-5,0l-2-1l-3,1l-1-2l-8-2L40,49l-9,2l-1,3l5,1l-3,1l-5-2l-1-1l-8,1l-4-4l1-6l3-6l9-11l8-7Z\" fill=\"#D34E45\"/><path d=\"M31,23l5,1l2,2l-1,6l-5,4l-2,1l-6,0l-2-1l1-4l7-8Z\" fill=\"#FBF7F5\"/><path d=\"M47,36l7,1l3,4l-1,5L43,46l-1-1l0-5Z\" fill=\"#FDF9F8\"/><path d=\"M60,23l7,1l4,4l0,5l-1,1l-7,0l-5-4l0-5Z\" fill=\"#FDF8F7\"/><path d=\"M42,8L58,8l0,1L42,9Z\" fill=\"#FFFFFF\"/><path d=\"M52,89l5,0l-4,2l-6,0l0-1Z\" fill=\"#DCDCDC\"/><path d=\"M22,64l6,0l0,1l-6,0Z\" fill=\"#F4F4F4\"/><path d=\"M42,89l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,14l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,63l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,63l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,9l2,1Z\" fill=\"#BFBF7F\"/><path d=\"M39,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-025\" viewBox=\"0 0 100 100\"><path d=\"M46,22l10,1l10,5l0,2l11,3l5,4l3,3l2,6l5,3l1,5l0,9l-4,6l-5,2l-6,3L64,74l-6,3L42,77l-4-1L23,75l-6-2l-3,0l-2-4L8,67L7,63l1-1L8,50l3-3l6-3l0-5l-1-4l2-2l5,1l2,0l4-2l7-6l5-3Zm-1,5l0,1l8,0l0-1ZM20,38l-1,2l2,0Zm57,3l1,2Zm6,0l1,3Zm7,22l1,2ZM22,69l0,1l6,0l0-1Zm25,3l0,1l7,0l0-1Z\" fill=\"#FCFCFC\"/><path d=\"M74,28l4,0l0,3l-3,1l-4-2Z\" fill=\"#FFFFFF\"/><path d=\"M67,75l11,0l0,1L67,76Z\" fill=\"#FFFFFF\"/><path d=\"M23,76l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,54l1,0l0,8L6,62Z\" fill=\"#E9E9E9\"/><path d=\"M86,35l2,0l0,3l-3-1Z\" fill=\"#D8D8D8\"/><path d=\"M46,20l6,0l0,1l-6,0Z\" fill=\"#E2E2E2\"/><path d=\"M79,34l3,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M42,78l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,75l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,31l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,74l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,74l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,46l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M15,38l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M68,29l3,1Z\" fill=\"#545454\"/><path d=\"M32,27l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,39l2,1Z\" fill=\"#FFBFBF\"/><path d=\"M86,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,21l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-026\" viewBox=\"0 0 100 100\"><path d=\"M61,10l7,0l8,4l1,2l3,3l0,6l5,0l0,2l5,3l2,1l1,3L92,50l-5,3l0,26l-2,5l-4,2l-6,2l-7,1L25,89L15,85l-3-9L11,54L7,53L7,33l4-3l3-2l0-1l5,0l0-6l3-5l4-2l5-3l10,0l8,6l5-5ZM32,16l0,1l6,0l0-1Zm29,0l0,1l7,0l0-1ZM42,20l1,3l0-3Zm36,0l0,5l1,0l0-5ZM20,21l0,6l1,0l0-6Zm7,0l1,2Zm27,1l1,2Zm17,0l0,2l2-1ZM45,24l1,3l0-3ZM27,26l1,2Zm41,1l-1,2l3-1ZM36,32L16,34l0,1l24,0l37-1l0-1L57,32Zm43,1l0,1l6,0l0-1ZM42,35L41,50l1,12l2-4l-1-8l5,0l0-1l-5,0l0-14Zm14,0l0,12l1,0l0-12Zm27,0l0,11l1,0l0-11Zm8,0l1,4ZM14,37l0,6l1,0l0-6Zm76,5l0,7l1,0l0-7Zm-8,5L57,48l0,1l26,0l1-2ZM49,49l0,1l8,0l0-1ZM8,50l1,2Zm49,0L56,66l1,15l1,0l0-31Zm22,1L78,64l2,0l0-13ZM18,55l1,8l1,0l0-8Zm-6,2l1,2Zm1,5l0,14l1,0l0-14Zm7,3l0,6l1,0l0-6Zm23,0l0,13l1,0l0-13Zm35,0L77,79l2-1l0-13Zm7,6l0,8l1,0l0-8ZM21,74l0,5l1,0l0-5Zm-7,3l1,3Zm59,3l0,1l5,0l0-1Zm11,0l1,2ZM67,81l0,1l6,0l0-1ZM27,82l0,1l7,0l0-1Zm30,0l0,1l10,0l0-1ZM35,83l0,1l22,0l0-1Z\" fill=\"#F0F6E6\"/><path d=\"M77,33l6,1l1,13l-6,2l1,2l0,14L78,80L57,83L34,83l-9-1l0-2l-3-1l1-9l-2,0l1-7l-2,0l0-14l17,0l5,1l1,7l0-23ZM56,35l0,12l1,0l0-12ZM49,49l0,1l8,0l0-1Zm8,1L56,66l1,15l1,0l0-31ZM43,65l0,13l1,0l0-13Z\" fill=\"#ECBD67\"/><path d=\"M20,49l17,0l5,1l1,8l1,0L43,81l-1,2L25,82l0-2l-3-1l1-9l-2,0l1-7l-2,0l0-11Z\" fill=\"#9DC86E\"/><path d=\"M57,49l21,0l1,2l0,14L78,80L57,83l-8,0l3-2l4,0l0-15l1,0Z\" fill=\"#86B75B\"/><path d=\"M32,17l6,0l7,6l3,6l0,2l3-1l2-5l6-7l2-1l7,0l4,5l-2,5l-8,4l0,2L39,33l-9-4l-3-3l1-5Z\" fill=\"#C27B49\"/><path d=\"M77,33l6,1l1,13l-2,1L55,49l0-8l1,0l1-6L43,35l0-1Z\" fill=\"#86B556\"/><path d=\"M61,17l7,0l4,5l-2,5l-8,4l0,2l-5-1l2-5l-7,4l0-5l7-8Z\" fill=\"#D38A52\"/><path d=\"M26,90l42,0l0,1L26,91Z\" fill=\"#FFFFFF\"/><path d=\"M89,51l0,3L88,70l-1,0l0-17Z\" fill=\"#FFFFFF\"/><path d=\"M31,9L41,9l0,1L31,10Z\" fill=\"#FFFFFF\"/><path d=\"M68,89l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,8l7,0l0,1L61,9Z\" fill=\"#FFFFFF\"/><path d=\"M21,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,84l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M36,33l3,1Z\" fill=\"#943F15\"/><path d=\"M18,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-027\" viewBox=\"0 0 100 100\"><path d=\"M59,18l9,0l5,3l1-1l11,0l3,3l4,1L91,34l1,3l-2,4l-4,2l-2,4l-5,2l-8,5l-5-2l-2-1l0,6L57,69l-7,9l-4,2l-5,1L31,77L19,70l-7-7l-2,0L8,58L7,55L7,45l2-4l3-3l10-4l10,1l7-3l4-2l8-1l0-6l7-4ZM85,30l1,3ZM45,35l0,1l5,0l0-1Zm37,2l0,3ZM20,40l4,1Zm58,1l-2,3l4-2ZM15,44l1,2Zm42,0l0,5l1,0l0-5ZM34,45l2,2l0-2Zm28,9l1,3ZM17,59l1,2Zm33,5l1,2Zm2,7l1,2Z\" fill=\"#FEFEFE\"/><path d=\"M44,36l7,0l6,6l0,12l-5,9L43,75l-9-3L20,63l-6-9l0-6l4-6l8-2l6,3l3,3l4-6Z\" fill=\"#EC7B93\"/><path d=\"M61,23l7,1l5,5l1-3l6-2l5,4l0,6l-5,7l-7,6l-4,1L60,38l-3-6l1-6Z\" fill=\"#E37C90\"/><path d=\"M74,18l11,0l0,1L74,19Z\" fill=\"#FFFFFF\"/><path d=\"M50,26l1,3l-8,0l0-1l7,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,47l1,0l0,8L6,55Z\" fill=\"#FFFFFF\"/><path d=\"M92,28l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,81l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,66l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,64l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,51l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,16l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-028\" viewBox=\"0 0 100 100\"><path d=\"M45,8l9,0l7,2l5,6l0,2l10,2l7,4l4,4l1,3l0,9l-3,5l-4,2l1,2l2,1L83,60l-2,5l-3,4l1,8l-6,4l-7,4l-6,1l0,2l-7,3l-8-1l-4-3L31,85l-6-3l-5-5l-2-3l0-5l5-3l0-8l-7-4l-4-4l-1-6l1,0l0-8l3-5l4-2l7-4l0-2l4,0l1-5l3-5l6-3ZM65,19l4,1ZM31,20l1,3Zm28,2l1,3ZM37,25l1,2Zm-6,6l4,1Zm55,1l0,7l1,0l0-7ZM19,38l1,2Zm59,2l1,2ZM67,45l4,1ZM49,48l4,1ZM31,52l3,2l0-2Zm0,6l1,4Zm22,0l-1,2l2,0Zm22,0l1,2ZM24,60l1,3Zm27,1l0,2l2-1Zm10,5l0,1l7,0l0-1Zm-8,2l-1,4l2,0ZM19,70l1,4Zm7,0l4,1Zm42,0l0,1l5,0l0-1ZM54,79l-1,2l2,0ZM38,81l0,1l7,0l0-1Z\" fill=\"#FAFAF9\"/><path d=\"M28,71l7,0l10,5l2,3l-2,3L34,80l-6-4l-1-3Z\" fill=\"#6A9344\"/><path d=\"M49,37l6,1l2,3l-1,6l-2,1l-8,0l-1-1l0-7Z\" fill=\"#CBA541\"/><path d=\"M67,71l6,0l-2,5l-7,4l-7,1l0-5Z\" fill=\"#6C9046\"/><path d=\"M45,6L55,6l2,2L45,7Z\" fill=\"#FFFFFF\"/><path d=\"M60,86l6,0l0,1l-6,0Z\" fill=\"#F4F4F4\"/><path d=\"M79,69l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,7l3,1L40,9Z\" fill=\"#FFFFFF\"/><path d=\"M35,87l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M49,92l4,1Z\" fill=\"#CFCFCF\"/><path d=\"M20,57l3,2l-3,0Z\" fill=\"#A5A5A5\"/><path d=\"M11,38l1,4Z\" fill=\"#DFDFDF\"/><path d=\"M72,18l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,88l3,1Z\" fill=\"#000000\"/><path d=\"M32,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,17l3,1Z\" fill=\"#8D8D8D\"/><path d=\"M53,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,19l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-029\" viewBox=\"0 0 100 100\"><path d=\"M49,8l6,2l6,4l3,6l5,5l2,5l3,1l4,7l2,1l1,8l-6,6L64,53l1,5l0,28l-5,5L39,91l-4-2l-3,0l-2-4l1-32l-6,0l-4-4l-2,0l-1-7l6-9l4-4l8-11l4-3l1-3Zm-3,9l-1,2l2,0Zm7,0l0,2l2-1Zm4,5l1,2Zm2,3l0,2l2-1ZM37,28l1,2l1-2Zm26,2l1,2ZM35,31l-1,2l2,0Zm30,2l1,2Zm2,3l0,2l2-1ZM27,41l1,2Zm-8,2l1,4Zm53,0l1,2Zm7,0l1,3ZM26,45l0,1l11,0l0-1Zm14,0l1,2Zm22,0l0,1l10,0l0-1ZM39,48l0,11l1,0l0-11Zm19,0l0,19l1,0l0-19ZM32,53l0,22l1,0l0-22Zm6,17l0,10l1,0l0-10Zm-7,8l0,6l1,0l0-6Zm28,0l1,4ZM39,84l0,1l20,0l0-1Z\" fill=\"#6BA9D7\"/><path d=\"M49,8l6,2l6,4l3,6l5,5l2,5l3,1l4,7l2,1l1,8l-6,6L64,53l1,5l0,28l-5,5L39,91l-4-2l-3,0l-2-4l1-32l-6,0l-4-4l-2,0l-1-7l6-9l4-4l8-11l4-3l1-3Zm0,6l-7,8l-1,3l-2,1l0,2l-2,0l1,3l-5,1l-1,4l2,0l0,2l-3-1l-4,4l-1,5l11,0l3-1l2,5l-2,0l-1-2l0,13l2,0l0,4l-2,0l-1,2l0,13l-1,4l2,1l20,0l1-3l0-15L59,48l-1-2l14,0l-2-1l2-4L62,28l-5-7l-2,0l-1-4l-3-3ZM19,43l1,4Zm53,0l1,2Zm7,0l1,3ZM32,53l0,22l1,0l0-22ZM31,78l0,6l1,0l0-6Z\" fill=\"#F7F7F7\"/><path d=\"M66,58l1,0l0,28l-1,0Z\" fill=\"#F4F2F2\"/><path d=\"M39,92l21,0l0,1L39,93Z\" fill=\"#FFFFFF\"/><path d=\"M36,91l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M61,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,90l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M22,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,6l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-030\" viewBox=\"0 0 100 100\"><path d=\"M79,23l9,0l4,2l1,2l0,19l-5,2l-8,2l-6,9l-4,2l-6,5L54,71L42,72l-9,3l-2,1L16,76L6,71l1-8l6-4l5,1l4-2l-3-6l0-8l1-2l3,0l-2-1l1-3l4-2l3-3l6-2l7,1l6,3l4,4l1,6l0,7l5-2l2-5l2-1l2-5l3-2l-4-1l-1-7l2-3l9-2Zm12,4l0,18l1,0l0-18ZM63,29l1,4ZM34,36l4,1Zm16,3l1,3ZM20,45l0,6l1,0l0-6Zm26,1l1,4ZM7,66l1,4Z\" fill=\"#FEFEFE\"/><path d=\"M77,28l9,0l0,14l-4,0l-2-3L73,49l-6,8l-7,6l-8,3l-8,0l-5-1l-3,1l0,2L26,72L16,71l-4-4l2-3l4,1l8,0l7-4l-6-7l-1-7l2-6l4-4l7-1l7,6l0,12l-2,4l4,1l9-3l8-7l9-14l-4-1l-1-4Z\" fill=\"#CFB54F\"/><path d=\"M77,28l9,0l0,14l-4,0l-2-3L73,49l-6,8l-7,6l-8,3l-8,0l-5-2l1-2l15-5l6-4l7-8l6-10l-4-1l-1-4Z\" fill=\"#D1B54C\"/><path d=\"M34,42l5,1l2,3l-1,7l-2,3l-4-2l-2-3l0-6Z\" fill=\"#FCFDFD\"/><path d=\"M16,77l14,0l0,1L16,78Z\" fill=\"#FFFFFF\"/><path d=\"M44,72l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,49l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,29l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,22l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,21l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,70l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,35l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,24l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,21l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-031\" viewBox=\"0 0 100 100\"><path d=\"M47,10l6,0l6,4l2,5l2,2l3,9l5,0l0,1l16,3l6,4l-1,7l-5,3L75,59l2,1l2,6l0,7l2,4l0,6l-5,5l-9,1l-1-3l-7-2l0-2l-8-4l-5,2l-7,5l-5,3l-7,1l-3,0l-4-4l-1-6l2-4l0-2l1-8l2-3l0-3l-3-1l-3-3l-4-5L9,48L8,45L7,39l6-3l14-3l5,0l2-6l8-14Zm2,6l3,3l-1-3Zm3,3l1,2Zm-7,3l1,2Zm4,4l1,2ZM35,27l1,2Zm7,1l1,2Zm6,1l-2,8l-2,5l-3,1L26,45l4,3l5,6l5,2L38,69l4,0l6-4l5,0l7,4l2-1l0-11l-2-2l4-2l8-7l1-2L56,42l-5-9l2-1Zm-7,1l-1,2l2,0Zm16,1l2,2l0-2Zm2,2l1,2Zm1,4l0,1l7,1l11,0l0-1l-6-1ZM32,38l0,1l6,0l0-1Zm46,1l0,1l5,0l0-1Zm13,0l1,4ZM20,40l4,1Zm-4,1l4,1Zm0,3l4,4l-2-4Zm5,3l-1,2l5,4l2-1Zm50,5l-1,2l3-1Zm-2,2l-1,2l2,0ZM31,61l1,2Zm31,0l1,4ZM37,63l1,3Zm26,3l1,2ZM36,67l1,2Zm41,0l1,2Zm-7,1l1,2ZM22,69l1,3Zm21,4l-3,3l5-2Zm28,0l1,2ZM28,75l-1,7l3,1l2-2l-3,0l0-6Zm44,2l1,3Zm7,0l0,5l1,0l0-5ZM35,78l-3,3l5-2Zm29,0l4,2l-1-2ZM20,80l1,2Zm51,0l-1,2l3-1Z\" fill=\"#FEFEFE\"/><path d=\"M30,45l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,48l4,2l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M58,44l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M14,51l3,2l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M66,45l5,0l-2,2Z\" fill=\"#FFFFFF\"/><path d=\"M13,34l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,31l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,8l6,0l0,1L47,9Z\" fill=\"#FFFFFF\"/><path d=\"M48,62l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M70,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,46l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,33l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,31l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,85l2,1Z\" fill=\"#3F3F3F\"/><path d=\"M40,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,68l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,36l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-032\" viewBox=\"0 0 100 100\"><path d=\"M46,12l14,1l13,4l11,7l4,4l4,8l1,5l0,9l-3,9l-4,7l-4,2l-2,4l-3,1l2,4l1,4l-2,4l-7,2l-8-3l-5-3L40,80l-8-1l-3,1L16,80l-3-4l1-6l2-4l-5-3L7,54L6,50l0-7l2-4l1-3l1-4l4-6l4-2l10-7l13-4Zm-3,6l0,1l15,0l0-1Zm-4,1l4,1Zm0,16l0,1l6,0l0-1Zm51,1l1,3ZM64,41l1,3ZM34,42l1,2Zm50,0l1,2Zm7,0l0,7l1,0l0-7ZM7,44l0,5l1,0l0-5Zm7,0l0,6l1,0l0-6Zm47,5l1,2l1-2Zm29,3l1,3ZM16,55l1,2Zm1,3l2,2l0-2Zm63,1l1,2ZM68,72l0,2l2-1ZM14,73l1,2Zm11,0l4,1Zm14,0l4,1Zm15,0l0,1l5,0l0-1ZM21,74l4,1Zm22,0l0,1l10,0l0-1Zm28,5l-2,2l3,0Z\" fill=\"#FCF6F8\"/><path d=\"M56,35l5,1l3,2l0,8l-1,3l-2,0l-2,4l-7,6l-4,1L38,51l-3-4l0-8l2,0l0-2l2-1l6,0l6,3Z\" fill=\"#E36277\"/><path d=\"M51,81l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M40,81l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M53,11l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M68,87l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,79l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M63,13l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M41,11l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M25,81l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,13l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,12l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,80l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,80l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,15l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M60,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,84l2,1Z\" fill=\"#A5A5A5\"/><path d=\"M59,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-033\" viewBox=\"0 0 100 100\"><path d=\"M77,15l13,1l3,4L92,32l-4,9l-2,2l-2,4l-4,2l-9,6l-6,2l0,2l-7,0l0,12l4,1l3,2l5,1l1,1l0,6l-3,2L45,84L33,83l-1-1l0-5l9-4l0-2l2,0L42,61L27,58L17,52l-2-1l-1-4l-2,0L8,40L6,33l0-5l12-6l15,0l9,4l3,3l4,1l12-9l7-4Zm-4,6l0,1l5,0l0-1Zm7,0l0,1l5,0l0-1Zm11,0l1,4ZM18,27l4,1Zm10,0l4,1Zm56,0l1,2Zm6,1l1,3ZM7,29l1,3Zm82,3l1,2Zm-8,4l1,2ZM16,38l1,2Zm37,0l1,2Zm25,3l1,2Zm-2,2l1,2l1-2ZM21,46l0,2l2-1Zm37,5l0,1l6,0l0-1ZM32,53l4,1Zm10,0l4,1Zm2,8l0,10l1,0l0-10ZM69,77l1,4ZM33,78l1,3Z\" fill=\"#F6F6F6\"/><path d=\"M72,21l8,0l5,1l-1,8l1,2l-2,0l-2,6l-3,5l-2,0l-1,3l-8,4l-9,2l-5,1L52,76l12,1l1,3l-6,1L46,81l-8-1l0-2l2-1l9,0l0-22l-2-2L36,54l-9-3l-8-7l-4-8l-1-6l4-2l10-1l7,1l0,2l5,2l7,6l3,10l1-3l4-10l8-9l6-3l3,0Z\" fill=\"#8FB551\"/><path d=\"M72,21l8,0l5,1l-1,8l1,2l-2,0l-2,6l-3,5l-2,0l-1,3l-8,4l-3,1l-9,0l0-3l-1,2l-3-1l1-6l4-9l7-8l6-3l3,0Z\" fill=\"#94B951\"/><path d=\"M54,48l2,1l-1,2l3,1l-5,1L52,76l12,1l1,3l-6,1L46,81l-8-1l0-2l2-1l9,0l0-24l1-3l4,0Z\" fill=\"#55772B\"/><path d=\"M45,85l13,0l0,1L45,86Z\" fill=\"#E3E3E3\"/><path d=\"M58,84l10,0l0,1L58,85Z\" fill=\"#FFFFFF\"/><path d=\"M35,84l10,0l0,1L35,85Z\" fill=\"#FFFFFF\"/><path d=\"M35,61l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,20l6,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,15l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,13l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,60l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M18,20l4,1Z\" fill=\"#E9E9E9\"/><path d=\"M73,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,73l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,73l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,72l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,57l3,1Z\" fill=\"#C6AAAA\"/><path d=\"M68,56l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,26l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M36,22l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,21l3,1Z\" fill=\"#F0F0F0\"/><path d=\"M39,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,55l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M73,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,28l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M11,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,16l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-034\" viewBox=\"0 0 100 100\"><path d=\"M44,10l12,0l10,3l6,1l1,3l5,4l4,1l1,3l4,4l2,5l1,1l0,6l2,0l1,5l0,7L90,63L85,73l-4,1l1,2l-6,3l-6,5L60,88L48,89L35,87L23,80l-6-5l-5-5l-1-4L9,63L8,58L8,39l2-5l1-1l2-4l5-5l2-4l5-2l9-5Zm4,6l0,1l6,0l0-1Zm-9,1l-2,2l6-1Zm17,0l3,2l4-1Zm11,4l1,2l2-1Zm8,6l1,2ZM14,29l1,2Zm63,2l1,2l2-1ZM18,35l1,2l1-2Zm63,2l2,4l-1-4Zm2,7l0,10l1,0l0-10Zm8,2l0,6l1,0l0-6ZM15,47l0,8l1,0l0-8Zm75,8l1,2ZM17,59l1,2Zm0,3l1,2l2-1Zm60,5l1,2l1-2ZM14,69l1,2Zm61,1l-1,2l2,0Zm-2,2l-2,3l3-1ZM29,76l1,2l5,1l-1-2Zm11,5l4,2l11,0l0-1Zm15,0l4,1Z\" fill=\"#5FAEE2\"/><path d=\"M44,10l12,0l10,3l6,1l1,3l5,4l4,1l1,3l4,4l2,5l1,1l0,6l2,0l1,5l0,7L90,63L85,73l-4,1l1,2l-6,3l-6,5L60,88L48,89L35,87L23,80l-6-5l-5-5l-1-4L9,63L8,58L8,39l2-5l1-1l2-4l5-5l2-4l5-2l9-5Zm2,6l-9,2L27,24l-6,5l-4,9l-2,9l0,8l3,10l1,2l2,0l2,4l7,7l14,5l11,0l11-4l8-5l0-2l2,0l6-9l2-9l0-10l-2-7l-3-6l-5-6l-9-6l-5-2l-4,0l0,2l-2,0l0-3ZM14,29l1,2ZM91,46l0,6l1,0l0-6Zm-1,9l1,2ZM14,69l1,2Z\" fill=\"#F7F7F8\"/><path d=\"M34,27l3,1l-2,4L27,43l-3,0l3-9l4-5Z\" fill=\"#EDF4FA\"/><path d=\"M7,42l1,0L8,58L7,58Z\" fill=\"#DFDFDF\"/><path d=\"M44,8L56,8l0,1L44,9Z\" fill=\"#FFFFFF\"/><path d=\"M41,89l7,0l0,1l-7,0Z\" fill=\"#D1C8D1\"/><path d=\"M52,89l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,78l2,1l-4,2Z\" fill=\"#DFDFDF\"/><path d=\"M65,86l2,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,90l4,1Z\" fill=\"#2A2A2A\"/><path d=\"M35,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,12l3,1Z\" fill=\"#999999\"/><path d=\"M60,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,14l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M66,12l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-035\" viewBox=\"0 0 100 100\"><path d=\"M45,13l12,0l8,5l5,3l4,9l0,7L69,49l-3,6l14,7l12,3l1,6l-7,4l2,8l-3,3l-7,1L66,82L54,75l-4-4l-4,1l-8,6L22,87l-5-1l-4-2l0-7l3-2l-6-2L6,71l1-5l6-2l16-8l3-3L26,41l0-11l5-9l2-1l4-3ZM71,28l1,2ZM27,31l0,9l1,0l1-8Zm14,0l1,2Zm31,0l0,5l1,0l0-5ZM47,32l4,2l3-2Zm19,0l1,2ZM33,33l0,5l1,0l0-5Zm16,1l1,2Zm22,3l1,2ZM28,41l1,2Zm10,9l2,2l0-2Zm26,2l1,2Zm-7,1l-1,2l2,0ZM54,67l0,2l2-1Zm37,0l1,3ZM7,68l1,2Zm76,0l0,2l2-1ZM14,78l0,5l1,0l0-5Z\" fill=\"#CF3E3A\"/><path d=\"M45,13l12,0l8,5l5,3l4,9l0,7L69,49l-3,6l14,7l12,3l1,6l-7,4l2,8l-3,3l-7,1L66,82L54,75l-4-4l-4,1l-8,6L22,87l-5-1l-4-2l0-7l3-2l-6-2L6,71l1-5l6-2l16-8l3-3L26,41l0-11l5-9l2-1l4-3Zm0,5l-7,4l-1,4l-2,0l-2,7l0,7l6,12l2,0l0,2l-4,2L24,64L13,69l3,2l6,1l-2,5l0,5l14-7L47,65l3-2l2,4l2,0l0,2l11,7l11,5l4-1l-2-7l7-3l-1-2L74,65L61,57l-2-4l6-11l2-10l-2-7l-2,0l-2-4l-5-3ZM71,28l1,2ZM27,31l0,9l1,0l1-8Zm45,0l0,5l1,0l0-5Zm-1,6l1,2ZM28,41l1,2ZM64,52l1,2ZM91,67l1,3ZM7,68l1,2Zm7,10l0,5l1,0l0-5Z\" fill=\"#F9F8F8\"/><path d=\"M47,18l7,0l5,1l4,5l2,2l-3,0l-3,8l-2-4l-5-2l-6,1l-5,2l4,10l3,3l0,2l2,1l-7,5l-3,0l0-2l-2,0l-4-8l0-12l4-7l6-4Z\" fill=\"#A22021\"/><path d=\"M56,55l4,1l0,2l16,8l7,2l-1,3l-5,1l2,5l0,4l-9-3L58,72l-7-9l2-6Z\" fill=\"#C63635\"/><path d=\"M39,24l1,0l1,8l7,14l2,1l-7,5l-3,0l0-2l-2,0l-4-8l0-12l3-5Z\" fill=\"#C53435\"/><path d=\"M46,28l8,0l4,3l-1,5l-6,8l-4,0l-5-8l0-5Zm1,4l4,2l3-2Zm2,2l1,2Z\" fill=\"#FAFAFA\"/><path d=\"M45,11l12,0l0,1L45,12Z\" fill=\"#F7F7F7\"/><path d=\"M66,83l5,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,81l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M18,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,86l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,61l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,75l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,72l2,2l-2,0Z\" fill=\"#777777\"/><path d=\"M8,72l2,2L8,74Z\" fill=\"#FFFFFF\"/><path d=\"M47,71l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,62l3,1Z\" fill=\"#D4BFBF\"/><path d=\"M17,60l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,59l3,1Z\" fill=\"#E2E2E2\"/><path d=\"M71,57l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M42,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,79l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M57,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,54l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M30,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,12l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-036\" viewBox=\"0 0 100 100\"><path d=\"M53,15l5,0l4,2l0,11l3-4l7,0l-1,4l8-5l7,2l1,1l0,6L76,39l-5,4L60,50l-4-2l-2-2L41,46l0,4l-7,0l-3,5L12,54L6,51l0-6l4-2l12,0l2-2l-8-4l-2-4l-3-1l1-5l6-3l5,2L34,37l0-3l-4-8l2-6l-2-1l4-2l7,0l3,5l2,6l1,0l1-10Zm-4,3l0,8l1,0l0-8Zm11,0l0,5l1,0l0-5Zm-1,6l0,6l1,0l0-6Zm26,3l0,5l1,0l0-5ZM48,29L47,41l2,3l0-15Zm10,2l1,2Zm3,0l-2,3l0,5l3,0l5-6l-2-1l-3,1ZM46,35l1,2Zm11,1l1,3Zm1,5l1,3ZM22,44l0,1l5,0l0-1Zm6,0l-1,2l3-1ZM7,46l1,4Z\" fill=\"#F6F2E7\"/><path d=\"M31,55l6,0l1,3l6,1l1,10l-3,7l-1,4l-3,3l-9,0l-1-3l0-7l3-6l-8,6l-3,3l-7-2l-2-2l0-6l4-2l14-8ZM12,67l1,4Zm17,7l1,2Z\" fill=\"#F3EBD2\"/><path d=\"M47,56l8,0l2,4l2,3l2,11l0,8l-4,2l-6,0l-4-2Zm10,8l1,4Zm1,7l1,2Zm1,3l0,7l1,0l0-7ZM48,79l1,2Z\" fill=\"#FEFDF9\"/><path d=\"M63,54l11,4l5,2l2,1l4,3l2,1l-1,7l-8,1L67,65l-7-5l-2-1l2-4ZM85,66l1,3Z\" fill=\"#F6EED2\"/><path d=\"M78,45l14,0l1,1l0,7l-4,2L67,55l-3-2l2,0l1-5Zm13,2l0,5l1,0l0-5ZM67,50l1,2Z\" fill=\"#F9F1D7\"/><path d=\"M60,67l5,0l5,4l2,1l1,3l2,1l0,3l-6,2l-2-4l-5-5Z\" fill=\"#FDFDFD\"/><path d=\"M47,56l6,0l2,13l0,11l-3-1L50,59l-2,1Z\" fill=\"#EACE7A\"/><path d=\"M79,27l2,0l0,4L67,42l-3,3l-3,0l2-4L74,31Z\" fill=\"#F2D164\"/><path d=\"M18,28l4,2L34,41l4,5l-5-2L20,33l-3-2Z\" fill=\"#EFC963\"/><path d=\"M54,19l2,0L55,34L53,44l-2,0l1-18Z\" fill=\"#F3D371\"/><path d=\"M12,55l8,0l0,3l-7,1l-2-1Z\" fill=\"#EAEAEA\"/><path d=\"M80,39l8,0l0,3l-9,0Z\" fill=\"#F9F9F9\"/><path d=\"M86,42l4,2L74,45l1-2Z\" fill=\"#F7F7F7\"/><path d=\"M72,56l17,0l0,1L74,58Z\" fill=\"#FFFFFF\"/><path d=\"M64,64l3,1l-2,2l-3-2Z\" fill=\"#D9D9D9\"/><path d=\"M45,59l1,0l0,7l-1,0Z\" fill=\"#DADADA\"/><path d=\"M10,41l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M51,85l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,34l3,1l-3,2Z\" fill=\"#FFFFFF\"/><path d=\"M67,66l2,2l-3,0Z\" fill=\"#B2B2B2\"/><path d=\"M49,54l5,0l0,1l-5,0Z\" fill=\"#EEEEEE\"/><path d=\"M34,50l4,2l-4,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,44l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M53,13l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,74l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,52l2,2l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M43,47l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,42l4,1Z\" fill=\"#E5E5E5\"/><path d=\"M82,37l4,1Z\" fill=\"#E9E9E9\"/><path d=\"M66,22l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,72l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M14,60l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M60,37l2,1l-2,1Z\" fill=\"#BFBFBF\"/><path d=\"M31,84l2,1Z\" fill=\"#BF7FBF\"/><path d=\"M18,77l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M16,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,68l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,60l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M17,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,57l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M40,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,48l2,1Z\" fill=\"#CCCCB2\"/><path d=\"M65,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,43l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M76,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-037\" viewBox=\"0 0 100 100\"><path d=\"M70,14l9,1l8,7l3,1l1,5l0,17l-2,5l-4,2l0,4l-8,8l-2,4l-5,3l-1,3l-4,1l-9,7l-1,3l-8,0l-9-6l-3-1l0-2l-7-3l-2-4l-7-7l-4-2l-1-3l1-2l-4,0L9,49l0-2L7,44L6,36l2-7l4-7l12-6l16,0l1,3l4,1l3,3l5-1l6-5l3-2Zm-5,7l-8,5l-3,8l-4,4l-4,1l-2-6l1-2l-5-3l0-2l-5-3l-6-1l-4,2l-3,7l-1,3l-5,1l0,9l3,0l4,12l4,1l0,3l4,2l1,3l3-1l0,2l2,1l-1,2l12,8l3,0l10-8l7-7l1-3l4-4l2-5l1-4l3-1l0-3l2-7L80,25l-6-4Zm24,4l1,2ZM22,27l1,2ZM8,32l1,2Zm73,3l0,5l1,0l0-5ZM46,36l1,2ZM8,40l1,3Zm81,3l1,2Z\" fill=\"#F1F1F1\"/><path d=\"M24,14l11,0l0,1L24,15Z\" fill=\"#F3F3F3\"/><path d=\"M91,30l1,0l0,10l-1,0Z\" fill=\"#E5E5E5\"/><path d=\"M29,23l6,1l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,35l2,1l-2,3Z\" fill=\"#CCCCCC\"/><path d=\"M21,15l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,13l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M67,22l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,12l4,1Z\" fill=\"#2A2A2A\"/><path d=\"M35,15l3,1Z\" fill=\"#999999\"/><path d=\"M74,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,80l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M62,77l2,1Z\" fill=\"#5B5B5B\"/><path d=\"M51,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,73l2,1Z\" fill=\"#555555\"/><path d=\"M56,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,41l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M59,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,24l2,1Z\" fill=\"#6D6D6D\"/><path d=\"M61,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,15l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M59,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-038\" viewBox=\"0 0 100 100\"><path d=\"M40,12l19,0l0,2l6,0l8,4l3,1l0,2l4,1l0,5l4,1l3,6l0,8l-1,2l2,0l0-7l1,0l1,7l0,8l-1,7l-1,0l0-7l-2,0l1,6l-1,8l-4,6l-3,0l-3,3l-1,4l-6,0l0,2l-6,2l-4,0l0,2L47,86l-9-1l0-2l-7-1l-3-1l-1-2l-3-1l-4-5l-5-2l-2-3l0-5l-1-1l-1,3l-1-9L8,56L8,43l2,0l1-9l1,3l2,0l-1-6l2-4l5,0l2-4l5-5l8-4l5,0ZM15,29l0,2l2,0l0-2Zm67,0l1,2ZM14,32l1,2Zm69,0l0,2l2,0l0-2Zm2,3l1,2ZM11,38l1,2Zm-1,5l0,12l1,0l0-12Zm78,2l1,2Zm0,4l1,2ZM11,56l1,2Zm0,3l1,2Zm74,0l1,2Zm-2,4l0,2l2,0l0-2Zm-1,3l1,2ZM73,76l1,2Z\" fill=\"#8CC459\"/><path d=\"M40,12l19,0l0,2l6,0l8,4l3,1l0,2l4,1l0,5l4,1l3,6l0,8l-1,2l2,0l0-7l1,0l1,7l0,8l-1,7l-1,0l0-7l-2,0l1,6l-1,8l-4,6l-3,0l-3,3l-1,4l-6,0l0,2l-6,2l-4,0l0,2L47,86l-9-1l0-2l-7-1l-3-1l-1-2l-3-1l-4-5l-5-2l-2-3l0-5l-1-1l-1,3l-1-9L8,56L8,43l2,0l1-9l1,3l2,0l-1-6l2-4l5,0l2-4l5-5l8-4l5,0Zm3,7L33,23l-8,7l-5,7l-1,3l0,18l5,9l5,6l11,5l18,0l10-5l6-6l5-10l1-3l0-12L74,30l-7-7L57,19ZM15,29l0,2l2,0l0-2Zm67,0l1,2ZM14,32l1,2Zm69,0l0,2l2,0l0-2Zm2,3l1,2ZM11,38l1,2Zm-1,5l0,12l1,0l0-12Zm78,2l1,2Zm0,4l1,2ZM11,56l1,2Zm0,3l1,2Zm74,0l1,2Zm-2,4l0,2l2,0l0-2Zm-1,3l1,2ZM73,76l1,2Z\" fill=\"#F7F8F6\"/><path d=\"M39,10l20,0l0,1L35,12Z\" fill=\"#FFFFFF\"/><path d=\"M38,86l9,0l0,1l-9,0Z\" fill=\"#CECACE\"/><path d=\"M52,86l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,20l2,1l-4,3Z\" fill=\"#FFFFFF\"/><path d=\"M65,13l5,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,13l3,1l-5,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,11l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,88l5,0l0,1l-5,0Z\" fill=\"#9D9090\"/><path d=\"M63,83l3,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,83l3,0l0,2l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M28,15l2,0l0,2l-3-1Z\" fill=\"#B2B2B2\"/><path d=\"M59,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,85l4,1Z\" fill=\"#9F9F9F\"/><path d=\"M18,73l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M80,25l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,76l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,73l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M70,15l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M76,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,20l2,1Z\" fill=\"#241212\"/><path d=\"M25,17l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-039\" viewBox=\"0 0 100 100\"><path d=\"M41,11l17,0l13,5l7,3l2,4l4,1l1,3l2,1l1,4l2,4l1,1l2,6l0,14l-2,5l-2,1l0,4l-2,2l-1,4l-5,5l-3,2l-2-1l0,4l-6,1l-6,3l-8,2L43,89L31,85L21,79l-5-4l-5-5L7,61L7,40l3-5l2-5l4-4l7-6l8-5Zm2,6l0,1l7,0l0-1Zm9,0l0,1l5,0l0-1Zm21,8l0,2l2-1Zm7,9l1,2ZM8,41l1,2Zm75,1l1,2ZM15,43l1,2Zm22,1l1,2Zm54,0l0,12l1,0l0-12Zm-7,3l0,5l1,0l0-5ZM60,56l1,2ZM15,57l1,2ZM8,58l1,2Zm51,0l-5,5l5-2ZM9,61l1,2Zm31,0l1,2l2-1Zm40,3l-1,2l2,0ZM19,66l1,2Zm2,3l2,4l4,2l-5-6Zm48,7l-2,2l3,0ZM36,80l4,1Zm24,0l4,1ZM44,82l0,1l7,0l0-1Z\" fill=\"#F5C5D1\"/><path d=\"M45,9L55,9l0,1L45,10Z\" fill=\"#F2F2F2\"/><path d=\"M56,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,24l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,21l2,0l-1,2Z\" fill=\"#DADADA\"/><path d=\"M19,21l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,87l2,1Z\" fill=\"#666666\"/><path d=\"M67,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-040\" viewBox=\"0 0 100 100\"><path d=\"M44,21l12,0l6,3l5,5l9,2l6,4l3,3l3,9l4,2l1,4l0,11l-4,4l-9,6l-9,1l-7-1l-5,3l-6,2l-8,0l-9-4l-3-1L21,74l-4-2l-5-1L7,65l1-3L8,49l4-2l3-3l3,0l-3-2l2-5l4-2l4-3l6-1l1-4l5-2l5-3ZM17,39l1,2Zm67,1l1,3ZM40,48l1,2ZM91,61l1,2ZM69,69l0,1l6,0l0-1Z\" fill=\"#C7E1F3\"/><path d=\"M21,75l12,0l0,1L21,76Z\" fill=\"#E2E2E2\"/><path d=\"M44,19l12,0l0,1L44,20Z\" fill=\"#FFFFFF\"/><path d=\"M6,53l1,0l0,9L6,62Z\" fill=\"#FFFFFF\"/><path d=\"M45,80l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,75l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M59,77l3,1l-5,1Z\" fill=\"#D4D4D4\"/><path d=\"M65,75l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,37l3,0l0,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M25,30l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,74l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M53,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,74l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,72l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M10,46l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,44l2,1l-2,1Z\" fill=\"#7F7F7F\"/><path d=\"M63,24l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M58,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,76l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M80,74l2,1Z\" fill=\"#666666\"/><path d=\"M83,72l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M12,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,29l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M35,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,20l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-041\" viewBox=\"0 0 100 100\"><path d=\"M46,8l9,0l10,2l3,4l0,8l-1,5l-2,1l1,1l-1,9L61,59l-2,3l0,2l-1,3l-2,1l3,3l-1,3l1,11l-8,5l-8,1l-5-2l-6-4l0-13l3-2l-3-6l0-51l4-3Zm-3,6l0,1l5,0l0-1Zm7,0l0,1l8,0l0-1Zm16,1l0,7l1,0l0-7Zm-7,5l1,2Zm5,10l1,3ZM62,40l0,5l1,0l0-5Zm-1,6l1,2ZM39,48l0,12l1,0l0-12Zm21,3l1,4Zm-1,5l1,2ZM33,58l0,6l1,0l0-6Zm17,5l1,2Zm-5,2l4,1Zm-9,3l1,2Zm7,3l0,1l5,0l0-1Zm9,6l1,3ZM39,81l1,2Zm11,1l-1,2l2,0Z\" fill=\"#F9F9F9\"/><path d=\"M48,14l11,1l1,5l-1,8l-1,5L54,52l-1,6l-3,7l-8,1l-2-3L39,46l0-30l1-1Z\" fill=\"#DF6F33\"/><path d=\"M43,72l7,1l2,2l0,6l-4,4l-7-1l-3-7Z\" fill=\"#CF632F\"/><path d=\"M31,15l1,0l0,42l-1,0Z\" fill=\"#EBEBEB\"/><path d=\"M59,74l1,0l0,9l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,74l1,0l0,9l-1,0Z\" fill=\"#F7F7F7\"/><path d=\"M46,6l9,0l0,1L46,7Z\" fill=\"#CBCBCB\"/><path d=\"M43,92l5,0l0,1l-5,0Z\" fill=\"#EAE0E0\"/><path d=\"M55,7l5,0l0,1L55,8Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l5,0l0,1L41,8Z\" fill=\"#FFFFFF\"/><path d=\"M48,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,8l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,8l3,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-042\" viewBox=\"0 0 100 100\"><path d=\"M46,8l8,0l6,1l0,2l4,2l2,6l9,1l6,3l5,3l3,6l-1,9l1,2l-3,5l-2,0l0,2l-2,0l2,7l-1,8l-3,5l-4,2l-4,4l-1,7L55,91l-5-1L38,87l-4-3l-5-5l-1-3L18,70l-2-5l1-8l1-3l-5-4l-2-1l0-3L9,43l1-6l1-1l2-5l3-3l7-4l0-2l7,0l2-5l3-3l8-5Zm-6,9l0,3Zm18,2l1,2ZM38,20l1,2Zm20,8l-1,6l4-4l-2,0Zm21,2l1,2ZM19,35l1,2ZM66,48l3,2l0-2ZM31,50l1,2l1-2Zm-3,3l1,2Zm45,0l0,2l2-1ZM26,55l1,2l1-2Zm55,0l1,2Zm1,3l1,4ZM49,60l-1,3l4-2ZM17,61l1,3Zm64,2l1,2Zm-1,2l1,2ZM26,67l0,2l2-1Zm45,0l-1,2l3-1ZM50,68l0,7l1,0l0-7Zm10,2l0,1l7,0l0-1ZM37,71l4,1Zm33,6l1,4ZM51,78l-1,7l2,1l0-8Z\" fill=\"#D9C6E6\"/><path d=\"M46,40l7,0l3,4l0,2l-2,0l0,2l-6,2l-4-4l1-5Z\" fill=\"#CAA25D\"/><path d=\"M45,6l9,0l0,1L43,8Z\" fill=\"#FFFFFF\"/><path d=\"M68,18l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,89l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M56,90l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,92l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M47,90l3,1Z\" fill=\"#9B9B9B\"/><path d=\"M25,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,23l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M77,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-043\" viewBox=\"0 0 100 100\"><path d=\"M84,17l7,1l1,2l0,8L85,45L78,60l-3,5l-2,6l-5,8l-7,1l-9-5l-7,2l-5,4l-8,1l-4-6L25,62l-1-5L12,50L8,47L6,46l0-5l11-5L55,25l21-6Zm1,5l-4,2l5,0Zm-5,4l-2,2l3,0l1-2Zm1,6l1,2ZM7,42l1,3Zm6,1l2,2l0-2Zm62,2l1,2Zm6,2l1,2Zm-8,2l1,2Zm-1,3l1,2ZM32,57l1,2Zm9,3l0,2l2-1ZM27,64l1,3l0-3Zm21,1l1,2Zm16,4l1,2ZM29,72l1,3Zm11,0l-1,2l3-1Zm-5,2l1,2l3-1Z\" fill=\"#F7F7F7\"/><path d=\"M33,82l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,21l4,1l-6,1Z\" fill=\"#ECECEC\"/><path d=\"M92,20l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,30l5,0l0,1l-5,0Z\" fill=\"#EEEEEE\"/><path d=\"M76,17l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,79l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,34l4,1Z\" fill=\"#C9C9C9\"/><path d=\"M37,28l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,26l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,81l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M12,36l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,31l3,1Z\" fill=\"#999999\"/><path d=\"M41,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,25l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M52,24l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,18l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,55l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M14,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,16l2,1Z\" fill=\"#9F9F9F\"/></symbol><symbol id=\"icon-044\" viewBox=\"0 0 100 100\"><path d=\"M41,11l19,0l15,6l4,2l2,3l4,3l1,4l3,3l2,4l0,28l-4,6l-2,1l-1,2l-7,6l-9,5L56,86l-8,0l-6-1l-8,0l-1,2l-6,1l-3,1l-8,0l-5-2L9,85l0-8l3-6L9,66L7,59L7,44l3-10l2-2l2-4l9-9l15-7Zm1,6l0,1l6,0l0-1Zm10,0l0,1l5,0l0-1ZM39,18l-2,2l5-1Zm18,0l3,2l3-1ZM88,34l1,2ZM10,36l1,2Zm79,1l1,3ZM9,41l1,3Zm7,2l1,2ZM8,44L8,58l1,0L9,44Zm29,0l1,2ZM15,49l0,6l1,0l0-6Zm68,1l1,2Zm6,10l1,3Zm-9,3l-1,2l2,0ZM10,64l1,2Zm8,0l1,2Zm60,2l1,2ZM21,67l1,2Zm50,6l-2,2l4-1ZM20,74l1,2ZM10,77l0,7l1,0l0-7Zm39,1l0,2l5,0l-4-2Zm5,0l4,1ZM27,79l-2,2l4-1Zm-9,3l4,1Z\" fill=\"#F6CAD3\"/><path d=\"M41,9L60,9l0,1L41,10Z\" fill=\"#FFFFFF\"/><path d=\"M91,42l1,0l0,16l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,87l8,0l0,1l-8,0Z\" fill=\"#E9E9E9\"/><path d=\"M16,90l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,86l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,86l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M63,11l5,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-045\" viewBox=\"0 0 100 100\"><path d=\"M46,11l10,0l7,10l4,8l9,1l0,2l13,3l2,1l0,2l2,0l0,6l-3,3l-1,3l-4,2l-7,6l3,13l0,13l-7,4l-7-1L50,79L35,88l-9,1l-4-1l-1-3l-2-1l0-11l2-13l-2-2l-2-1l-6-7L7,48l0-8l4-2l0-2l8-1l13-3l2-7l6-10l4-2Zm7,9l1,2Zm1,2l1,2Zm3,6l1,2Zm4,9l0,1l8,0l0-1Zm12,1l0,1l5,0l0-1ZM26,39l4,1Zm65,0l0,5l1,0l0-5ZM14,43l1,2Zm7,8l5,5l2-1l-5-4Zm52,1l-3,4l4-2l1-2ZM31,59l1,2Zm45,2l1,2ZM22,64l1,4Zm55,0l1,2ZM28,68l1,2Zm43,0l1,3ZM21,70l1,3Zm27,1l-1,2l5-1Zm31,1l1,4Zm-7,1l1,3ZM20,74l0,9l1,0l0-9Zm7,0l0,6l1,0l0-6Zm16,0l-1,2l3-1Zm12,0l4,2l-1-2Zm17,6l-2,2l3,0Z\" fill=\"#E9CA53\"/><path d=\"M46,11l10,0l7,10l4,8l9,1l0,2l13,3l2,1l0,2l2,0l0,6l-3,3l-1,3l-4,2l-7,6l3,13l0,13l-7,4l-7-1L50,79L35,88l-9,1l-4-1l-1-3l-2-1l0-11l2-13l-2-2l-2-1l-6-7L7,48l0-8l4-2l0-2l8-1l13-3l2-7l6-10l4-2Zm3,5l-5,6L37,37L23,40l-9,3l1,4l8,7l6,4l2,0l-2,5L27,74l0,8l4,1L49,73l5,1l16,8l3,0l0-11L70,61l0-4l8-7l7-6l0-4l-7-2L61,36l-2-5L54,20l-2,0l-2-4ZM91,39l0,5l1,0l0-5ZM76,61l1,2ZM22,64l1,4Zm55,0l1,2ZM21,70l1,3Zm58,2l1,4ZM20,74l0,9l1,0l0-9Z\" fill=\"#F7F7F6\"/><path d=\"M46,9l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,89l5,0l0,1l-5,0Z\" fill=\"#BFBFBF\"/><path d=\"M81,76l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M76,31l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M27,31l5,0l0,1l-5,0Z\" fill=\"#C1C1C1\"/><path d=\"M86,33l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,33l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,12l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,10l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,89l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M74,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,88l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M36,87l2,1Z\" fill=\"#666666\"/><path d=\"M62,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,84l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M56,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,80l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-046\" viewBox=\"0 0 100 100\"><path d=\"M75,16l6,1l8,5l3,3l1,6l-4,6l-2,1l-1,3l-3,1l0,3l-5,4l-2,2l-1,3l-2,1l-1,3l-2,1l-5,5l-2,4l-3,1l-1,4l-4,2l-7,7l-3,1l-8,0L27,78L17,68l-1-4l-5-4L8,57L6,51l4-7l4-3l4-2l10,0l10,9l1,1l5-5l4-2l5-6l2-4l4-2L70,19Zm0,6l4,1Zm6,2l0,2l2-1Zm10,4l1,2Zm-9,4l0,3ZM20,44l0,1l5,0l0-1Zm51,1l1,2Zm-4,5l-1,2l2,0ZM8,53l1,2ZM56,63l1,2Zm-2,2l-5,6l4-2l3-4ZM27,66l0,2l2-1Zm5,5l0,2l2-1Zm16,0l1,2Zm-5,5l-4,2l5,0l1-2Z\" fill=\"#F4F5F4\"/><path d=\"M75,23l6,1l0,2l3,1l-1,5L74,43l-2,3l-5,5l0,3l-5,3l-6,8l-7,6l-4,5l-6,1L29,69L15,53l1-5l3-3l7,0L40,59l2-2l6-7L67,31l2-4Z\" fill=\"#7CBD5F\"/><path d=\"M18,37l10,0l0,1L18,38Z\" fill=\"#FFFFFF\"/><path d=\"M37,84l8,0l0,1l-8,0Z\" fill=\"#EBEBEB\"/><path d=\"M29,39l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,14l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M67,61l1,2l-2-1Z\" fill=\"#EEEEEE\"/><path d=\"M48,39l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,83l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M33,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,17l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M81,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-047\" viewBox=\"0 0 100 100\"><path d=\"M66,14l9,0l6,2l2,1l5,5l2,1l3,7l0,11l-3,6l-1,5l-2,1l-2,5l-6,7l-1,2l-4,1l-5,6l-3,3l-2-1l-1,3l-9,6l-6,0L38,79l-2,0l-4-5l-8-6l-7-6l-4-4l0-3l-3-1L8,49L7,43L7,31l4-7l2-1l3-4l4-1l6-2l9,0l8,1l5,5l8-4Zm0,6l0,1l7,0l0-1Zm7,1l3,2l3,1l0-2ZM26,22l0,1l10,0l0-1Zm12,2l5,5l4,2l-5-6Zm41,0l1,2l2-1ZM10,27l1,2Zm80,1l1,2Zm-7,2l0,11l2-1L84,30Zm8,0l0,10l1,0l0-10ZM8,32l1,2Zm40,1l1,2ZM15,34l1,2Zm35,0l-1,2l2,0ZM8,43l1,3Zm8,4l2,2l0-2Zm61,5l1,2ZM20,54l2,2l0-2Zm55,1l1,2Zm-4,5l0,3ZM30,64l5,5l1-2l-4-3Zm37,0l-1,2l3-1ZM37,70l4,4l5,2l0-2l-7-4Zm18,4l-2,3l4-2Zm-4,3l-1,2l3-1Z\" fill=\"#EC6856\"/><path d=\"M66,14l9,0l6,2l2,1l5,5l2,1l3,7l0,11l-3,6l-1,5l-2,1l-2,5l-6,7l-1,2l-4,1l-5,6l-3,3l-2-1l-1,3l-9,6l-6,0L38,79l-2,0l-4-5l-8-6l-7-6l-4-4l0-3l-3-1L8,49L7,43L7,31l4-7l2-1l3-4l4-1l6-2l9,0l8,1l5,5l8-4Zm0,6l-8,4l-7,8l-1,2l-8-9l-6-3L26,22l-8,4l-3,8l0,10l3,8l9,10l8,8l13,8l4,1L65,68l7-6l6-8l0-2l2-1l5-11L84,28l-3-4l-2,0l0-2l-6-2ZM10,27l1,2Zm80,1l1,2Zm1,2l0,10l1,0l0-10ZM8,32l1,2ZM8,43l1,3Z\" fill=\"#F7F6F6\"/><path d=\"M26,14l9,0l0,1l-9,0Z\" fill=\"#CDCDCD\"/><path d=\"M48,86l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,74l3,1l-3,0Z\" fill=\"#E3E3E3\"/><path d=\"M71,71l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M74,68l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M35,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,16l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M20,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,14l2,1Z\" fill=\"#898989\"/></symbol><symbol id=\"icon-048\" viewBox=\"0 0 100 100\"><path d=\"M27,37l8,1l6,4l4,4l0,2l7-1l1-4l4-2l5-2l7,0l8,6l4,0l3-3l5,1l4,2l1,5l-4,4l-1,2l-4,1l-2,1l-7,0l-9-5l-7,3l-6,5l-7,1l-7-2l-7-6l-5-5l0,2l-5,1l-2,5l-2,2l-7,0L8,55l0-7l3-2l2-2l9-6Zm1,5l0,2l4-1Zm-7,2l-2,3l4-2Zm37,3l1,2Zm34,0l1,2Zm-7,1l1,2ZM55,51l1,2l1-2Zm26,0l1,2l1-2ZM45,55l0,1l7,0l0-1Z\" fill=\"#F2F1F1\"/><path d=\"M76,59l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,37l7,0l0,1l-7,0Z\" fill=\"#ECECEC\"/><path d=\"M29,36l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,60l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,36l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M50,62l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M43,62l4,1Z\" fill=\"#D2D2D2\"/><path d=\"M6,51l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M47,63l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M35,56l2,2l-2,0Z\" fill=\"#C6C6C6\"/><path d=\"M33,54l2,2l-2,0Z\" fill=\"#AAAAAA\"/><path d=\"M13,42l2,1l-2,1Z\" fill=\"#7F7F7F\"/><path d=\"M54,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,61l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M83,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,39l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M17,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,35l2,1Z\" fill=\"#3F3F3F\"/></symbol><symbol id=\"icon-049\" viewBox=\"0 0 100 100\"><path d=\"M74,9L84,9l4,2l2,9l0,50l-5,8l-3,1l-1,3l-7,1l-9,0l-9-3l-3-3l-2-5l0-8l3-6l5-3l0-2l5-1l2-2l0-8L50,46l0,25l-2,8l-3,6L33,91L23,91l-7-4l-5-3L9,80l0-9l4-7l12-6l0-2l2,0l0-30l2-4l6-2l17-5Zm13,4l0,6l1,0l0-6ZM77,14l4,1Zm3,2l0,12l1,0l0-12ZM66,17l0,1l5,0l0-1ZM55,20l4,1Zm33,0l0,49l1,0l0-49ZM44,23l-3,2l7-1ZM28,26l0,30l1,0l0-30Zm7,2l0,6l1,0l0-6Zm30,5l4,1ZM35,36l1,2Zm20,0l-4,2l6,0l2-2Zm20,0l0,21l1,0l0-21ZM35,39l1,2Zm9,0l-3,2l8-1l0-1Zm37,0l0,5l1,0l0-5ZM68,42l0,7l1,0l0-7ZM35,43l1,2Zm5,0l1,3Zm-5,4l0,5l1,0l0-5Zm12,1l0,19l1,0l0-19Zm-6,1l1,3Zm40,1l0,17l1,0l0-17ZM35,53l0,6l1,0l0-6Zm6,2l0,15l1,0l0-15Zm26,2l0,1l6,0l0-1Zm-4,2l-1,2l3-1ZM35,61l1,2Zm26,0l0,3Zm-9,4l0,6l1,0l0-6Zm7,1l1,4ZM48,68l1,2Zm31,2l1,2ZM10,72l0,7l1,0l0-7Zm7,0l-1,5l2,1l0-6Zm23,1l1,2Zm7,0l1,3Zm16,2l1,2l10,0l2-2ZM38,78l1,2ZM24,84l0,1l8,0l0-1Z\" fill=\"#F6F6F7\"/><path d=\"M77,15l1,2l2,0l1,11l1,4l0,18L81,69l-5,6l-4,1l-7,0l-5-3l0-9l5-5l9-2l2,0L75,34l-2-2L55,37L44,40l0,2l-2,0l-1,6l0,22l-1,7l-4,5l-4,2l-9,0l-5-4L17,70l7-4l2,0l0-2l6,0l2,1l1-2l0-29l1-6l2,0l0-2l10-2l7-3l16-4Z\" fill=\"#66A1CF\"/><path d=\"M62,83l12,1l0,1L64,85Z\" fill=\"#FFFFFF\"/><path d=\"M23,92l10,0l0,1L23,93Z\" fill=\"#FFFFFF\"/><path d=\"M22,57l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,13l5,0l0,1l-5,0Z\" fill=\"#DDDDDD\"/><path d=\"M60,43l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,15l4,1Z\" fill=\"#AA9F9F\"/><path d=\"M63,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,86l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M53,45l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,17l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M49,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-050\" viewBox=\"0 0 100 100\"><path d=\"M40,9L54,9l5,3l-1,4l-4,5l-2,5L51,39l3,9l5,5l7,2l7,0l9-4l5,0l4,3l2,2l-1,7L86,75l-4,1l-7,8l-6,2L59,89L49,90L34,87L22,81l-9-9L7,60l1-4L8,44L7,44l1-7l6-12l6-4l7-6l10-5Zm3,15l1,2Zm6,4l1,4ZM20,29l1,2Zm-9,3l1,3Zm37,1l0,5l1,0l0-5Zm-7,3l1,2Zm8,3l1,2ZM15,42l1,3Zm-1,4l1,4Zm1,7l1,2Zm76,3l1,4ZM16,59l1,2Zm67,2l1,2Zm5,4l1,3ZM20,67l1,3l0-3Zm59,1l0,3ZM27,75l1,2l2-1Zm45,0l-1,2l3-1ZM41,82l0,1l5,0l0-1Zm14,0l0,1l5,0l0-1Zm-9,1l0,1l9,0l0-1Z\" fill=\"#EBD98D\"/><path d=\"M40,9L54,9l5,3l-1,4l-4,5l-2,5L51,39l3,9l5,5l7,2l7,0l9-4l5,0l4,3l2,2l-1,7L86,75l-4,1l-7,8l-6,2L59,89L49,90L34,87L22,81l-9-9L7,60l1-4L8,44L7,44l1-7l6-12l6-4l7-6l10-5Zm8,4L36,16l-9,6l-7,7l-4,9l-2,8l1,11l3,7l3,6l7,7l10,5l8,2l9,0l13-4l8-6l5-6l3-5l0-3l-5-1l-5,2l-9,0L55,57l-6-5l-3,0l1-3l-2,0l-2-9l0-10l4-10l2-3Zm1,15l1,4ZM11,32l1,3Zm37,1l0,5l1,0l0-5Zm1,6l1,2ZM91,56l1,4Zm-3,9l1,3Z\" fill=\"#FBFBFA\"/><path d=\"M42,90l7,0l3,2L42,91Z\" fill=\"#C2C2C2\"/><path d=\"M52,90l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,54l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M59,89l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,89l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,49l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M64,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,86l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M79,79l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M82,76l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M73,53l3,1Z\" fill=\"#D4AAAA\"/><path d=\"M63,53l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M32,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,87l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M32,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,84l2,1Z\" fill=\"#6A6A6A\"/><path d=\"M23,82l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M59,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,51l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M24,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-051\" viewBox=\"0 0 100 100\"><path d=\"M75,14l6,0l8,6l3,4l1,5L92,52l-3,3l-7,5l3,2l2,4l0,5l-7,4l0,2l-7,1l-6,4l-9-1l-5-8l-3-6L46,79l-3,3l-4,2l-5-1l-5-5L19,76l-4-2l2-1l-1-8l3-1l1-2l-5-1l-5-3L8,55L7,43L6,40L6,30l4-9l7-3l9,0l10,2l3,1l3,3l2,1l1,2l9,0l6-5l0-2l4-1Zm-1,6l0,1l6,0l0-1Zm16,4l1,3ZM15,26l1,2Zm69,2l1,2Zm7,2l0,5l1,0l0-5ZM7,31l0,9l1,0l0-9Zm49,7l1,2Zm34,0l0,13l1,0l0-13Zm-6,2l0,8l1,0l0-8ZM9,43l1,2ZM8,46l1,3Zm1,4l1,4Zm54,0l3,3l1-2ZM16,52l1,2Zm19,0l-4,3l3,1l3-4Zm40,2l4,1ZM24,56l4,1Zm46,0l2,4l0-3ZM56,60l1,2ZM43,62l1,2Zm-1,2l1,2Zm6,1l1,2Zm4,0l1,3Zm33,2l1,3ZM41,68l1,2Zm6,0l1,3ZM22,69l1,2Zm18,1l1,2ZM26,71l4,1Zm35,0l1,2ZM33,74l2,2l0-2Z\" fill=\"#EFC5CE\"/><path d=\"M42,32l3,2l1-1l8,0l5,4l2-1l7,0l0,4l-5,0l3-1l0-2l-6,1l0,2l-3,2l0,2l-2,1l2,2l-5,2l0-2l-4,0l-1,4l-2-3L35,57l-5,5l-2-1l9-9l1-7l3-1l1-5l1-1Zm14,6l1,2Z\" fill=\"#C27484\"/><path d=\"M44,38l1,4l0,6L35,57l-5,5l-2-1l9-9l1-7l3-1l1-5Z\" fill=\"#A05B66\"/><path d=\"M17,16l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M21,78l8,0l0,1l-8,0Z\" fill=\"#A9A9A9\"/><path d=\"M62,83l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,25l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,74l1,2l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M26,17l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,13l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,81l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,79l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M84,72l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M17,63l2,1l-2,1Z\" fill=\"#F1F1F1\"/><path d=\"M45,26l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M33,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,18l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,17l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M68,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-052\" viewBox=\"0 0 100 100\"><path d=\"M44,8l8,0l7,4l4,3l2,1l14,1l2,4l6,3l4,7l0,10l-3,3l-1,3l-6,2l4,3l0,6l2,0l-1,8l-1,1l-2,4l-9,5l-9,3l1,2l0,6l-5,3l-1,1l-7,0l-5-3l0-6L35,83l-7-3l-5-4l-4-4L18,60l-6-4L9,53L9,37l5-5l9-5l4,0l1-8l3-3l6-5Zm0,6l4,1Zm10,2l4,4l-2-4Zm4,5l1,2ZM28,22l0,5l1,0l0-5Zm7,0l1,2Zm33,2l0,1l7,0l0-1ZM34,26l1,2Zm25,3l1,2l1-2Zm30,2l0,9l1,0l0-9Zm-7,3l1,4ZM18,37l-1,2l2,0Zm63,3l1,2Zm-2,2l-1,2l3-1ZM68,47l3,2l0-2Zm7,5l1,3l2-1ZM20,53l0,2l3-1Zm10,3l1,2l1-2Zm48,3l1,2ZM52,61l0,2l2-1ZM20,63l0,8l1,0l0-8Zm56,2l1,2ZM56,67l2,2l0-2Zm4,3l4,1Zm4,1l0,1l5,0l0-1ZM54,73l-1,3l2,4l0-7ZM34,76l0,1l9,0l0-1Zm27,1l4,1Zm-6,3l1,2Zm9,2l1,4Zm-8,1l0,2l2-1Z\" fill=\"#F9F9F9\"/><path d=\"M49,40l4,1l3,3l0,5l-4,4l-4-1l-4-3l1-7Z\" fill=\"#CFAA4B\"/><path d=\"M8,41l1,0l0,9L8,50Z\" fill=\"#FFFFFF\"/><path d=\"M68,78l4,1l-7,1Z\" fill=\"#BFBFBF\"/><path d=\"M44,6l8,0l0,1L44,7Z\" fill=\"#FFFFFF\"/><path d=\"M35,84l7,0l0,1l-7,0Z\" fill=\"#ECECEC\"/><path d=\"M53,92l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,83l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M32,83l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M45,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,26l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,92l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,28l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M81,20l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M56,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-053\" viewBox=\"0 0 100 100\"><path d=\"M43,10l14,0l15,5l4,2l2,4l8,6l2,4l3,5l-1,6l0,16l1,5l-3,5l-2,1l-1,4l-4,3l-2,4l-4,1l-1,3l-5,1L55,89L45,89L34,86l-8-4l-8-7l-4-1l0-4l-3-1L9,65l0-5L7,57L7,43l2-5l1-5l3-3l1-3l1-2l4-1l5-6l2-2Zm3,6l0,1l9,0l0-1Zm-6,1l0,1l5,0l0-1Zm15,0l3,2l6,1l-2-2ZM37,18l-2,2l5-1Zm-7,4l-1,2l2,0Zm40,1l0,2l2-1ZM26,25l-1,2l2,0Zm-2,2l-2,3l3-1Zm51,1l0,2l2-1Zm3,3l1,2ZM19,34l1,2Zm-9,1l1,2Zm79,2l1,2ZM8,44L8,56l1,0L9,44Zm29,0l1,2Zm46,1l0,10l1,0l0-10ZM15,46l0,8l1,0l0-8Zm1,9l1,4Zm66,1l0,2l2-1ZM46,59l0,1l5,0l0-1Zm43,1l1,2ZM10,63l1,2Zm9,1l1,2Zm1,2l1,2Zm58,0l0,3ZM24,70l0,3l2-2Zm49,2l-1,2l3-1Zm-4,3l-3,3l4-1l1-2ZM31,76l-1,2l3,1l1-2Zm7,4l3,2l9,1l9-1l2-2Z\" fill=\"#A5C966\"/><path d=\"M43,10l14,0l15,5l4,2l2,4l8,6l2,4l3,5l-1,6l0,16l1,5l-3,5l-2,1l-1,4l-4,3l-2,4l-4,1l-1,3l-5,1L55,89L45,89L34,86l-8-4l-8-7l-4-1l0-4l-3-1L9,65l0-5L7,57L7,43l2-5l1-5l3-3l1-3l1-2l4-1l5-6l2-2Zm3,6l-9,2L27,24l-6,5l0,3l-4,5l-1,8l-1,1l0,8l2,9l2-1l0,2l2,5l3,5l10,5l11,4l10,0l14-5l6-5l4-5l0-3l2,0l3-8l0-16L79,31l-7-7l-1-2L59,17l-4-1ZM10,35l1,2Zm79,2l1,2ZM8,44L8,56l1,0L9,44ZM89,60l1,2ZM10,63l1,2Z\" fill=\"#FAFAF9\"/><path d=\"M91,42l1,0l0,15l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M45,90l10,0l0,1L45,91Z\" fill=\"#FFFFFF\"/><path d=\"M55,89l5,0l0,1l-5,0Z\" fill=\"#E5E5D8\"/><path d=\"M40,89l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,77l3,3l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M78,20l3,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M20,20l2,1l-3,2Z\" fill=\"#FFFFFF\"/><path d=\"M36,88l4,1Z\" fill=\"#AAAAAA\"/><path d=\"M57,9l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M60,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-054\" viewBox=\"0 0 100 100\"><path d=\"M48,10l6,0l3,5l1,6l5-5l10,0l1,1l0,5l-2,4l-2,1l1,2l6-2l9,0l1,4l-1,2l-7,5l-1,4l9,1l5,2l1,5l-3,3l-1,2L79,55l2,4l2,1l3,4l0,5l-2,2l-7-1l-6-3l-3,4l4,1l3,5l-1,5l-4,2l-5-1l-6-4l0-3l-2,1L55,87L45,89l-3-5l0-7l-2,1l-1,3l-5,2l-5,1l-5-3l2-7l5-3l-2-3l-5,1l-5,3l-7-2l1-7l8-4l0-3L11,56l-1-2L6,52l1-5l9-3l0-2l5,0l1-2l-1-1l-4,0l0-2l-2-1l-2-6l1-3l8,0l7,4l2-3l-3-1l-2-6l1-5l4-1l4,1l4,2l3,3l1-2l1,0l0-7Zm7,5l0,6l1,0l0-6Zm17,3l1,3ZM48,27l0,1l5,0l0-1ZM77,43l4,1ZM27,44l1,2Zm64,3l1,2ZM7,48l1,3Zm19,0l1,3Zm1,5l1,2Zm50,2l1,3ZM13,65l1,4Zm40,5l4,1Zm-7,1l0,1l7,0l0-1Zm-3,7l0,5l1,0l0-5Zm30,0l1,2ZM54,82l1,3Z\" fill=\"#F4E8DB\"/><path d=\"M47,27l12,2l8,6l4,7l1,3l0,10l-4,8l-8,6l-7,2l-8,0l-9-4l-7-8l-2-6l0-7l2-6l3-5l6-5Z\" fill=\"#ED8638\"/><path d=\"M77,25l7,0l0,1l-7,0Z\" fill=\"#A7A7A0\"/><path d=\"M46,89l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M81,41l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M43,13l1,0l0,6l-1,0Z\" fill=\"#E9E9E9\"/><path d=\"M26,68l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,64l1,0l0,5l-1,0Z\" fill=\"#EEEEEE\"/><path d=\"M11,43l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M65,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,82l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M80,37l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,30l1,4Z\" fill=\"#BFBFBF\"/><path d=\"M17,25l4,1Z\" fill=\"#D2D2D2\"/><path d=\"M80,72l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,70l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M22,26l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M31,13l3,1Z\" fill=\"#AAAA99\"/><path d=\"M48,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,73l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M19,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,68l2,1Z\" fill=\"#666666\"/><path d=\"M18,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M8,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,27l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-055\" viewBox=\"0 0 100 100\"><path d=\"M39,9L50,9l4,4l1,4l5,3l1,2l3,2l1,4l6,5l3,2l1,4l5,4l3,2l1,4l4,3l5,5l-1,6l-5,3L76,76l-8,7l-3,5l-5,2l-5,1l-5-3l-4-3l-3-1l-5-6l-1-4l-4-3l-2-1l-1-4l-4-2l-1-4l-5-3l-3-3l-1-4l-5-4L7,42l1-5l0-3l5-3l7-6l2-4l6-5l6-3Zm9,9l1,3l0-3ZM34,20l-1,2l3-1Zm-5,4l-1,2l3-1Zm25,1l1,3l2-1ZM73,46l1,3l0-3Zm2,3l3,3l-1-3ZM25,50l1,2Zm56,5l1,3l2-1ZM31,57l2,4l2-1Zm60,1l1,3ZM69,72l-4,5l4-2l2-3ZM46,75l3,3l-1-3Zm3,3l3,3l-1-3Zm13,0l0,3l2-3Z\" fill=\"#BF99DE\"/><path d=\"M39,9L50,9l4,4l1,4l5,3l1,2l3,2l1,4l6,5l3,2l1,4l5,4l3,2l1,4l4,3l5,5l-1,6l-5,3L76,76l-8,7l-3,5l-5,2l-5,1l-5-3l-4-3l-3-1l-5-6l-1-4l-4-3l-2-1l-1-4l-4-2l-1-4l-5-3l-3-3l-1-4l-5-4L7,42l1-5l0-3l5-3l7-6l2-4l6-5l6-3Zm5,5l-5,2L25,28l-9,8l2,1l0,7l4,3l3,0l-1,3l9,11l7,7l1,3l5,3l2-1l0,2l-2,1l8,8l1-2l7-1L75,69l3-2l0-2l4-2l2-6l-7-8l-2,0l-2-4l-7-7l-4-5l-4-3l-2-4L45,14ZM91,58l1,3Z\" fill=\"#FAF9FA\"/><path d=\"M74,77l2,1l-4,4l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M46,85l4,4l-4-2Z\" fill=\"#FFFFFF\"/><path d=\"M54,15l3,1l-1,2Z\" fill=\"#D7D7D7\"/><path d=\"M57,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,60l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M84,48l2,0l-1,2Z\" fill=\"#E9E9E9\"/><path d=\"M17,25l2,1l-2,1Z\" fill=\"#E2D9D9\"/><path d=\"M55,92l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-056\" viewBox=\"0 0 100 100\"><path d=\"M78,47l14,0l1,5L78,52Z\" fill=\"#EAE9E9\"/><path d=\"M61,47l14,0l1,4l-3,1L62,52l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M7,47l12,0l3,2l-1,3L8,52L6,48Z\" fill=\"#F7F7F7\"/><path d=\"M43,47l12,0l4,2l-1,2l-3,1L45,52l-3-2Z\" fill=\"#EDEDED\"/><path d=\"M25,47l13,0l-1,5L25,52l-1-4Z\" fill=\"#F9F9F9\"/><path d=\"M80,53l11,0l0,1L80,54Z\" fill=\"#FFFFFF\"/><path d=\"M9,53l11,0l0,1L9,54Z\" fill=\"#FFFFFF\"/><path d=\"M27,45l11,0l0,1L27,46Z\" fill=\"#EFEFEF\"/><path d=\"M63,53l10,0l0,1L63,54Z\" fill=\"#FFFFFF\"/><path d=\"M45,53l10,0l0,1L45,54Z\" fill=\"#FFFFFF\"/><path d=\"M27,53l10,0l0,1L27,54Z\" fill=\"#FFFFFF\"/><path d=\"M80,45l10,0l0,1L80,46Z\" fill=\"#E0E0E0\"/><path d=\"M63,45l10,0l0,1L63,46Z\" fill=\"#FFFFFF\"/><path d=\"M45,45l10,0l0,1L45,46Z\" fill=\"#FFFFFF\"/><path d=\"M9,45l10,0l0,1L9,46Z\" fill=\"#FFFFFF\"/><path d=\"M39,47l1,4Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-057\" viewBox=\"0 0 100 100\"><path d=\"M44,8l7,0l5,1l0,2l4,2l2,5l4,1l7,0l7,2l2,4l5,3l2,4l0,9l-4,6l-4,1l1,2l2,1l1,9l-4,6l-4,2l0,2l-6,1l0,2l-8,0l-1,9l-4,8l-8,1l-5-2l-1-1l0-6l2-4l-4,1l-3,1l-8,0l-6-4l-4-2l-3-4l-4-2l-1-2l-2-1L9,60l0-7l4-7l4-1l3-3l-5-8l0-10l4-6l5-2l10-3Zm1,5l4,1ZM29,19l0,1l6,0l0-1Zm-4,2l1,2l1-2Zm30,0l0,6l1,0l0-6Zm11,3l0,1l7,0l0-1ZM16,25l0,9l1,0l0-9Zm7,7l1,2Zm57,0l0,2l2-1Zm7,0l1,2ZM53,34l1,2l1-2Zm28,1l1,2ZM52,36l1,2Zm28,3l1,2ZM21,40l0,2l2-1Zm64,2l1,2ZM35,43l0,2l5,0l-3-2Zm35,2l4,1Zm-4,1l4,1ZM19,49l-1,2l3-1Zm-8,2l1,2Zm65,1l1,2ZM10,54l0,5l1,0l0-5Zm73,0l0,5l1,0l0-5ZM48,55l0,2l2,0l0-2Zm28,3l1,2ZM20,63l1,2l4-1Zm44,2l0,1l6,0l0-1ZM44,67l1,2Zm16,2l0,2l2-1Zm1,3l0,5l1,0l0-5ZM33,74l0,1l5,0l0-1Zm14,1l1,2Zm13,5l1,2ZM45,82l0,5l1,0l0-5Zm14,1l1,2Z\" fill=\"#7EB953\"/><path d=\"M44,8l7,0l5,1l0,2l4,2l2,5l4,1l7,0l7,2l2,4l5,3l2,4l0,9l-4,6l-4,1l1,2l2,1l1,9l-4,6l-4,2l0,2l-6,1l0,2l-8,0l-1,9l-4,8l-8,1l-5-2l-1-1l0-6l2-4l-4,1l-3,1l-8,0l-6-4l-4-2l-3-4l-4-2l-1-2l-2-1L9,60l0-7l4-7l4-1l3-3l-5-8l0-10l4-6l5-2l10-3Zm1,5l-6,4l-1,4l-3-2l-6,0l-4,2l-3,7l1,6l4,5l7,4l-4,2l-6,1l-6,4l-2,6l1,6l4,3l6,0l1,7l5,3l7-1l5-5l3-7l0-5l2,0l0-3l6,8l8,4l6,0l7-6l0-8l-4-4l-2-1l8-4l3-5l0-5l-9-9l-7,0l-8,6l-2,4l-2,0l2-7l0-8l-5-5ZM16,25l0,9l1,0l0-9Zm71,7l1,2ZM21,40l0,2l2-1Zm64,2l1,2ZM11,51l1,2Zm-1,3l0,5l1,0l0-5Zm73,0l0,5l1,0l0-5ZM60,69l0,2l2-1Zm1,3l0,5l1,0l0-5ZM47,75l1,2Zm13,5l1,2ZM45,82l0,5l1,0l0-5Zm14,1l1,2Z\" fill=\"#F6F7F6\"/><path d=\"M31,81l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,17l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,6l7,0l0,1L44,7Z\" fill=\"#FFFFFF\"/><path d=\"M29,12l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l3,1L40,9Z\" fill=\"#FFFFFF\"/><path d=\"M50,92l4,1Z\" fill=\"#959595\"/><path d=\"M39,80l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,48l2,1l-2,1Z\" fill=\"#E2E2E2\"/><path d=\"M26,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-058\" viewBox=\"0 0 100 100\"><path d=\"M63,15l14,0l7,4l3,1l3,4l2,5l0,14l-3,3l0,4l-4,7l-2,1l-2,4l-2,1l-1,3l-4,2l-8,8L54,85l-7-1l-8-4l-3-3l-6-4L18,62l-4-2l-4-6L8,50L7,33l3-4l1-3l2-1l1-2l9-5l16,0l9,6l4-2l5-4Zm3,5l0,1l7,0l0-1Zm9,2l3,2l0-2ZM27,23l0,1l8,0l0-1Zm8,1l4,2l-1-2Zm43,0l3,3l-1-3ZM41,27l1,2l2-1Zm3,2l0,2l2-1Zm46,1l1,4ZM46,31l1,2Zm5,0l1,2l1-2Zm31,0l1,9l1,0l0-9ZM16,32l1,2Zm31,1l0,2l2-1ZM8,34l1,2Zm7,1l0,8l1,0l0-8Zm75,3l1,4ZM16,44l1,3Zm64,3l0,3ZM16,48l2,2l0-2Zm3,4l1,3l0-3Zm58,0l-2,3l3-1ZM22,57l2,2l0-2Zm51,0l-1,2l3-1ZM24,59l4,4l-2-4Zm6,4l-1,2l2,0Zm38,0l-1,2l2,0ZM32,66l1,2l2-1Zm33,0l-1,2l2,0ZM35,68l1,2l2-1Zm5,3l0,2l2-1Zm17,2l-3,4l4-2l1-2ZM47,76l4,2l-1-2Z\" fill=\"#F093AB\"/><path d=\"M63,15l14,0l7,4l3,1l3,4l2,5l0,14l-3,3l0,4l-4,7l-2,1l-2,4l-2,1l-1,3l-4,2l-8,8L54,85l-7-1l-8-4l-3-3l-6-4L18,62l-4-2l-4-6L8,50L7,33l3-4l1-3l2-1l1-2l9-5l16,0l9,6l4-2l5-4Zm3,5l-8,4l-5,5l0,2l-2,0l-2,3l-6-7l-8-4l-8,0l-6,3l-5,6l-1,3l0,8l2,7l6,9l10,9l5,3l2,0l0,2l11,6l5-2l8-8l5-4l3-4l6-7l5-10l1-4l0-11l-4-5l-2,0l0-2l-5-2ZM90,30l1,4ZM8,34l1,2Zm82,4l1,4Z\" fill=\"#FDFBFC\"/><path d=\"M23,16l16,0l0,1L23,17Z\" fill=\"#FFFFFF\"/><path d=\"M63,13l14,0l0,1L63,14Z\" fill=\"#FFFFFF\"/><path d=\"M26,71l4,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M49,86l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M36,78l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M7,43l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M60,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,76l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M48,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-059\" viewBox=\"0 0 100 100\"><path d=\"M47,14l7,1l5,2l1,3l-1,1l0,6l7,13l4-2l1-8l5-3l2-1l7,0l5,3l3,3l-1,9l-3,3l-2,4l0,3L86,62l-2,1l1,7l-3,9l-4,1l-6,2L54,84L42,84L29,83l-8-3l-4-2l-2-6l1-7l-2,0l-1-9l0-3l-1,0l-1-8L8,44L6,41l0-6l2-4l8-3l5,0l5,3l3,2l0,7l3,1l2-1l4-8l2-2l-3-3l1-7l5-3Zm-9,8l1,4Zm7,3l1,2Zm3,3l3,2l0-2Zm-3,5l1,2Zm46,0l0,5l1,0l0-5ZM71,34l1,2Zm6,0l1,2ZM7,35l0,5l1,0l0-5Zm47,0l1,2ZM43,37l1,2Zm41,0l-5,1l0,1l6,0Zm6,1l1,2ZM18,43l1,2Zm40,0l2,2l0-2ZM36,51l-1,2l2,0Zm49,1l1,4ZM20,53l1,2Zm-6,4l1,3Zm63,4l1,2ZM22,66l1,2Zm54,0l1,3ZM60,70l0,1l5,0l0-1Zm22,2l1,2ZM17,74l1,2Zm64,0l1,3ZM70,75l4,1Zm-8,1l0,1l6,0l0-1ZM33,77l0,1l5,0l0-1Zm7,0l0,1l22,0l0-1Z\" fill=\"#EACC5E\"/><path d=\"M47,14l7,1l5,2l1,3l-1,1l0,6l7,13l4-2l1-8l5-3l2-1l7,0l5,3l3,3l-1,9l-3,3l-2,4l0,3L86,62l-2,1l1,7l-3,9l-4,1l-6,2L54,84L42,84L29,83l-8-3l-4-2l-2-6l1-7l-2,0l-1-9l0-3l-1,0l-1-8L8,44L6,41l0-6l2-4l8-3l5,0l5,3l3,2l0,7l3,1l2-1l4-8l2-2l-3-3l1-7l5-3Zm-9,8l1,4Zm7,3l1,2Zm3,3L40,42l-4,9l-8-6l-6-4l-1-7l-4-1l-4,4l2,5l3,0l1,8l3,18l3,8l7,1l1,1l29,0l12-2l2-2l3-17l2-13l0-5l4,0l-1-2l-7,2L63,50l-2-4l-1-3l-2,0l-1-5L51,28Zm43,5l0,5l1,0l0-5ZM71,34l1,2Zm6,0l1,2ZM7,35l0,5l1,0l0-5Zm83,3l1,2ZM85,52l1,4ZM14,57l1,3ZM82,72l1,2ZM17,74l1,2Zm64,0l1,3Z\" fill=\"#F6F5EF\"/><path d=\"M76,59l2,2L75,74l-5,2l-8,1L38,78L25,76l-2-6l-1-5l2,0l1,5l39,0l3-1l8-1Z\" fill=\"#BC9636\"/><path d=\"M42,85l11,0l0,1L42,86Z\" fill=\"#CCC7C7\"/><path d=\"M60,21l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,84l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,84l5,0l0,1l-5,0Z\" fill=\"#EEEEEE\"/><path d=\"M67,83l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,82l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M16,26l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,82l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,83l3,1Z\" fill=\"#F0F0F0\"/><path d=\"M40,17l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,15l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,25l2,1Z\" fill=\"#E9E9E9\"/><path d=\"M83,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,15l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M52,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-060\" viewBox=\"0 0 100 100\"><path d=\"M44,8L68,8l6,3l1,1l-1,7L66,34l11,3l1,3l0,6l-5,5l-2,4l-2,0l-1,3l-3,1l-1,4l-3,1l-1,3l-4,2l-2,5l-6,4l-4,5l-1,3l-4,2l-5,3l-5-1l-5-3l1-7l3-3l-1-4l5-12l-3-2l6,0l1-1L26,58l-2-2l-4-1l0-7L34,20l2-6l3-3Zm1,5l0,1l13,0l0-1Zm28,0l1,3ZM58,14l0,1l7,0l0-1Zm6,5l1,2Zm-2,4l1,2Zm-2,4l1,2Zm-2,4l1,2ZM35,34l1,2Zm20,3l1,2Zm-1,3l0,1l7,0l0-1Zm10,1l0,1l7,1l0-2ZM21,49l0,5l1,0l0-5Zm41,1l1,2ZM30,52l0,1l13,0l0-1Zm31,0l-2,4l3-2Zm-4,5l-2,4l3-2ZM41,58l1,2Zm10,6l-1,2l2,0Zm-4,4l-2,3l3-1ZM37,69l-1,2l2,0Zm7,2l0,3Zm-3,4l-4,4l1,2l4-4Zm-7,1l1,2l1-2Zm-8,4l1,2Zm-1,3l1,4Z\" fill=\"#F4F4F5\"/><path d=\"M49,14l9,0l7,1l0,4L57,36l-1,4l6,0l6,2l1,3l-3,1l0,4l-4,0l-2,4L52,64l-5,5L38,79l-1,2l-3-1l0-4l3-3l2-6l1-5l2-4l0-5L30,52l2-6l8-15l5-15Z\" fill=\"#79B7E1\"/><path d=\"M44,6L68,6l0,1L44,7Z\" fill=\"#FBFBFB\"/><path d=\"M31,92l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M34,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,69l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M58,67l1,2l-2-1Z\" fill=\"#EEEEEE\"/><path d=\"M71,34l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M29,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-061\" viewBox=\"0 0 100 100\"><path d=\"M44,10l12,0l12,4l3,0l0,2l2,1l6,7l4,1l1,3l3,3l6,12l0,8l-4,7l-7,4l-4,1L66,63l1,1l11,0l0,1l-9,0l1,5l0,8l-6,8l-5,1l-3,1L43,88l-6-1l-2-4l-5-3l0-12l1-2l-9,0l-3-2l-5-4l-4-1L9,56L8,54l0-8L7,42l7-12l3-2l2-4l7-6l4-2l7-4Zm1,6l4,1Zm5,0l0,1l6,0l0-1Zm-9,1l4,1Zm15,0l4,1ZM31,23l-1,2l2,0Zm37,0l6,7l3,0l-7-7ZM28,25l-5,6l2,1l5-7Zm-7,8l1,2Zm57,0l1,2Zm1,2l1,2ZM17,39l1,2l1-2Zm74,5l0,7l1,0l0-7ZM15,45l1,2Zm67,7l-2,3l3-1ZM17,53l1,2Zm24,1l4,1Zm11,0l0,1l8,0l0-1ZM18,55l1,2l3-1Zm42,0l4,1ZM37,55l-6,1l0,1l7,0l3-2Zm4,1l1,2Zm17,0l1,4Zm6,0l0,1l14,0l0-1ZM23,57l0,1l8,0l0-1Zm0,7l0,1l11,1l0-2Zm37,2l1,2Zm7,0l1,2ZM31,69l1,3Zm37,2l0,7l1,0l0-7Zm-7,1l1,2ZM31,77l1,2Zm8,1l1,2l2-1Zm5,3l0,1l11,0l0-1Z\" fill=\"#FBFBFB\"/><path d=\"M43,89l13,0l0,1L43,90Z\" fill=\"#FFFFFF\"/><path d=\"M44,8L56,8l0,1L44,9Z\" fill=\"#EFEFEF\"/><path d=\"M33,83l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,63l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,9l4,1Z\" fill=\"#C9C9C9\"/><path d=\"M56,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,63l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,9l3,1Z\" fill=\"#BBBBBB\"/><path d=\"M59,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,14l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M65,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,12l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-062\" viewBox=\"0 0 100 100\"><path d=\"M36,16l8,1l5,3l4-1l0-2l2-1l12,0l5,2l5,7l0,3l5,0l0,2l6,3l3,3l2,5l0,6l-3,6l-5,3l0,2l-5,1l1,9l-2,7l-5,3l-5,4l-3,1L55,83l-8-1L37,84l-9-3l-5-3l-3-3l-2-6l1-8l-5-3l-4-1L9,54L6,51l0-9l2-4l3,1l2-4l2-2l5-2l2-1l1-3l0-3l5-6l6-1Zm7,9l1,2Zm32,0l1,3Zm-8,1l0,2l2-1ZM30,31l1,2Zm15,0l1,2Zm8,3l1,2Zm5,5l4,1Zm12,2l1,2ZM7,42l0,8l1,0l0-8Zm84,0l1,4ZM69,44l1,2ZM28,45l1,2Zm42,3l0,2l2-1ZM27,50l1,2Zm39,5l1,3l2-1l-1-2ZM31,56l1,2Zm-3,5l1,2Zm-1,3l1,2Zm44,0l0,5l1,0l0-5ZM19,65l1,4Zm60,0l1,2ZM20,70l1,2Zm50,0l1,2l1-2Zm8,0l1,3ZM39,76l0,1l5,0l0-1Zm22,0l4,1Z\" fill=\"#E4D6EC\"/><path d=\"M35,25l6,0l3,2l-1,4l2,0l-1,5l-2,3l-7,1l-2-2l0-10Z\" fill=\"#B78ECC\"/><path d=\"M19,40l6,2l3,6l-1,3l-3,2l-5-1l-2-2l0-6Z\" fill=\"#B285CB\"/><path d=\"M55,84l11,0l0,1L55,85Z\" fill=\"#FFFFFF\"/><path d=\"M57,14l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M32,84l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M51,83l4,1Z\" fill=\"#C9C9C9\"/><path d=\"M47,82l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,31l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,59l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,15l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M30,83l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M28,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,58l2,1Z\" fill=\"#9D9D9D\"/><path d=\"M84,30l2,1Z\" fill=\"#555555\"/><path d=\"M82,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,17l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M67,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-063\" viewBox=\"0 0 100 100\"><path d=\"M68,8l3,1l4,4l3,2l0,9l10,3l4,2l1,2l0,13l-1,5l-3,3L88,66l-2,1l1,7l0,8l-4,4L73,89L28,89l-9-2l-5-3l-1-7l1-5l-1-8l-2,0L10,50L7,49L7,31l6-4l5-1l0-2l2,0l0-5l2-4l4-1l2-4L38,9l7,2l7,5l4-5l3-1Zm-6,7l0,1l5,0l0-1Zm5,1l1,2l2-1Zm3,3l1,3l0-3ZM21,20l1,4Zm22,0l1,3l0-3ZM28,21l0,3l2-1l0-2Zm27,0l1,2ZM31,25l0,2l2-1ZM21,31l-6,1l0,1l26,0l0-1l-5-1Zm29-1l-8,1l1,2l12,0l0,12l-3,1L15,46l3,3l4-1l34,0l0,34l1,0l0-34l13,0l13-1l0-1L57,46l0-13l25,0l2-2Zm41,2l0,11l1,0l0-11Zm-8,1l0,11l1,0l0-11ZM41,34l0,8l1,0l0-8ZM14,35l1,4ZM90,46l1,2ZM80,48l-1,2l0,13l1,0l1-9l0-6ZM42,50l0,11l1,0l0-11ZM19,52l0,12l2-4l-1-8ZM78,65l0,9l1,0l0-9ZM20,67l0,5l1,0l0-5Zm23,6l0,8l1,0l0-8Zm42,2l0,6l1,0l0-6Zm-8,1l1,3ZM21,77l1,2Zm-7,1l1,4Zm9,3l0,1l5,0l0-1Zm46,0l-1,2l8-1l0-1ZM32,82l0,1l10,0l0-1Zm26,0l0,1l9,0l0-1ZM48,83l0,1l10,0l0-1Z\" fill=\"#FAFAFA\"/><path d=\"M70,47l11,0l-1,3L79,65l0,11l-2,0l0,3l2,1L69,82L58,83L42,83L25,81l0-2l-3,0l-1-4l0-9l-1-1l0-11l2,0l-1-5l1-1l35,0ZM42,50l0,11l1,0l0-11Zm1,23l0,8l1,0l0-8Z\" fill=\"#7CB3D9\"/><path d=\"M70,47l11,0l-1,3L79,65l0,11l-2,0l0,3l2,1L69,82L58,83L45,83l-1-2l11,0l0-33Z\" fill=\"#5D9AC4\"/><path d=\"M44,48l11,0l0,33L44,81L43,62l0-13Z\" fill=\"#F7D263\"/><path d=\"M72,32l12,0L83,44l-1,2L57,46l0-13Z\" fill=\"#65A7D7\"/><path d=\"M17,33l23,0l1,10l1,3L18,46l-1-1Z\" fill=\"#7EBEE9\"/><path d=\"M41,32l14,0l1,1l0,12l-4,2l-7,0l-4-2l-1-2l0-10Zm0,2l0,8l1,0l0-8Z\" fill=\"#CDAD55\"/><path d=\"M33,16l7,1l4,5l3,3l1,5l2,1l-8,0l-9-4l-4-2l0-6Z\" fill=\"#C19A45\"/><path d=\"M62,16l5,0l3,2l1,5l-7,5l-7,3l-6,0l1-5l7-8Z\" fill=\"#C29B47\"/><path d=\"M39,90l25,0l0,1L39,91Z\" fill=\"#EEEEEE\"/><path d=\"M19,88l9,1l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,17l1,0l0,6l3,1l-4,0Z\" fill=\"#E1E1DB\"/><path d=\"M78,88l2,1l-1,1l-6,0l0-1Z\" fill=\"#FFFFFF\"/><path d=\"M12,64l1,0l0,8l-1,0Z\" fill=\"#D8D8D8\"/><path d=\"M61,7l7,0l0,1L61,8Z\" fill=\"#FFFFFF\"/><path d=\"M82,24l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,31l3,1Z\" fill=\"#7F6A6A\"/><path d=\"M10,27l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,12l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-064\" viewBox=\"0 0 100 100\"><path d=\"M44,17l16,1l5,2L63,30l-3,9l-2,5l7,2l-1,7l-4,4l-2,4l-4,3l-2,4l-4,2l-6,0l-2-2l1-6l2-5l-2-1l4,0l-8-3L36,43l2-3l0-11l2-10Zm-4,6l1,4Zm-1,7l0,5l1,0l0-5ZM37,43l1,2ZM55,60l1,2ZM41,65l1,3Z\" fill=\"#F6F4F3\"/><path d=\"M45,20l14,1l1,4L53,43l0,3l7,2l-2,4L50,63l-4,4l1-8l3-7l-8,0l-2-1l1-9l2-9l1-11Z\" fill=\"#EEA66C\"/><path d=\"M76,60l8,0l5,3l2,4l0,6l-5,8l-6,0l-8-4l-6-1l-7,1l-4-2l1-4l2-3l4-1l7-5Zm13,7l0,5l1,0l0-5Z\" fill=\"#F4F3F3\"/><path d=\"M22,56l5,0l4,3l3,2l1,4l2,2l-1,7l-4,2L21,76l0-2L11,72L6,69l1-4l6-3l0-2l4-1ZM7,66l1,2Zm28,1l1,4Z\" fill=\"#F1EFEE\"/><path d=\"M79,25l5,2l7,6l2,1l-1,5l-5,2l-1,3l-5,1l-3,2l-7,0l-4-4l0-5l5-6l2-4ZM91,35l1,2ZM68,39l1,3Z\" fill=\"#F1F1F1\"/><path d=\"M18,31l7,2l-1,4l2,0l2,6l0,2l2,1l-2,4l-4,2l-4-1l-7-7L9,42l2-6Z\" fill=\"#F1F2F2\"/><path d=\"M73,64l11,0l2,4l-1,5l-3,4l-5-2l-2-1L61,73l5-5Z\" fill=\"#DA6E9D\"/><path d=\"M23,59l3,0l5,8l-1,5l-6-1L13,69l0-3Z\" fill=\"#D4B148\"/><path d=\"M78,30l5,1l4,4l-2,4l-6,4l-5,0l-1-5Z\" fill=\"#7CBC6F\"/><path d=\"M17,35l4,1l3,8l-1,4l-3,0l-7-9Z\" fill=\"#66A2C9\"/><path d=\"M43,15l9,0l0,1l-9,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,58l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M52,16l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M21,53l6,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,77l6,0l0,1l-6,0Z\" fill=\"#C6C6C6\"/><path d=\"M11,73l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M59,78l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,74l4,1Z\" fill=\"#9F9F9F\"/><path d=\"M44,71l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,59l4,1Z\" fill=\"#B4B4B4\"/><path d=\"M35,46l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M58,43l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,82l3,1Z\" fill=\"#999999\"/><path d=\"M72,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,77l3,1Z\" fill=\"#999999\"/><path d=\"M63,77l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M66,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,57l2,0l-1,2Z\" fill=\"#F0F0F0\"/><path d=\"M74,48l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,24l2,2l-2,0Z\" fill=\"#D4D4D4\"/><path d=\"M41,17l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,17l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-065\" viewBox=\"0 0 100 100\"><path d=\"M48,9l9,2l5,7l4,8l0,2l10,0l0,2l11,2l6,4l0,7l-2,2l-2,4l-4,2l-7,7l1,6l-2,3l3,0l1,6l-1,2l0,10l-5,2l-8,0L50,79l0,2l-5,1l-7,5l-4,2l-7,0l-6-3l-2-3l0-8l2-4l0-3l1-8L11,51L8,50L6,46l0-5l4-5l17-4l0-2l5,0l3-9l5-8l4-2ZM60,34l1,2Zm18,3l4,1Zm13,0l0,6l1,0l0-6ZM7,42l1,3Zm7,1l1,2ZM76,59l1,2ZM29,64l1,2Zm41,0l1,2Zm9,6l1,3ZM20,75l0,7l1,0l0-7Zm7,2l1,2Z\" fill=\"#EAC84E\"/><path d=\"M48,9l9,2l5,7l4,8l0,2l10,0l0,2l11,2l6,4l0,7l-2,2l-2,4l-4,2l-7,7l1,6l-2,3l3,0l1,6l-1,2l0,10l-5,2l-8,0L50,79l0,2l-5,1l-7,5l-4,2l-7,0l-6-3l-2-3l0-8l2-4l0-3l1-8L11,51L8,50L6,46l0-5l4-5l17-4l0-2l5,0l3-9l5-8l4-2Zm0,7l-4,4L39,31l-1,6L28,38L16,41l-2,4L25,55l5,3L28,71L27,81l4,2l8-4l10-7l6,2l14,7l4,0l1-3L71,62l-2-6l4-2L84,43l1-4l-3-2L72,36L61,36l-2-6L52,17ZM91,37l0,6l1,0l0-6ZM7,42l1,3ZM76,59l1,2Zm3,11l1,3ZM20,75l0,7l1,0l0-7Z\" fill=\"#FAFAFA\"/><path d=\"M67,88l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M27,90l7,0l0,1l-7,0Z\" fill=\"#D1D1D1\"/><path d=\"M76,29l7,0l0,1l-7,0Z\" fill=\"#CCCCCC\"/><path d=\"M81,75l1,0l0,6l-1,0Z\" fill=\"#E1CCCC\"/><path d=\"M18,32l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,58l3,1l-3,0Z\" fill=\"#D4D4D4\"/><path d=\"M23,31l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,30l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M35,88l3,1Z\" fill=\"#FFE9FF\"/><path d=\"M62,86l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M58,84l3,1Z\" fill=\"#FFFFE2\"/><path d=\"M54,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,33l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M50,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,54l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M44,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,7l2,1Z\" fill=\"#000000\"/></symbol><symbol id=\"icon-066\" viewBox=\"0 0 100 100\"><path d=\"M66,12l7,0l9,4l5,4l4,3l1,23L85,59l-5,4l-2,4l-4,2L62,81l-3,4L48,86L36,78l-8-5l-2-2l-6-7l-6-4L8,50L6,44L6,33l5-10l5-3l6-4l7-2l8,1l7,3l5,4l8-7ZM79,23l2,2l0-2ZM46,29l1,2ZM15,32l1,2Zm33,0l1,3l0-3Zm36,1l-1,7l2,1l0-8ZM7,34l0,9l1,0l0-9Z\" fill=\"#EC839F\"/><path d=\"M66,12l7,0l9,4l5,4l4,3l1,23L85,59l-5,4l-2,4l-4,2L62,81l-3,4L48,86L36,78l-8-5l-2-2l-6-7l-6-4L8,50L6,44L6,33l5-10l5-3l6-4l7-2l8,1l7,3l5,4l8-7Zm-1,7l-7,3l-5,5l-4,5l-7-8l-5-2l-2-1l-8,0l-4,2l0,2l-4,1l-4,6l0,13l4,8l5,6l2,0l1,3l3,3l2,0l1,3l8,6l2,0l0,2l5,1l0,2l4,1l10-8l3-2l0-2l4-2l6-7l0-3l2,0l0-2l2,0l3-6l3-7l0-10l-4-8l-8-4ZM7,34l0,9l1,0l0-9Z\" fill=\"#FCFCFC\"/><path d=\"M92,30l1,0l0,11l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,11l6,1l-3,1Z\" fill=\"#CCCCCC\"/><path d=\"M66,10l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,87l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,12l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M91,26l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M54,15l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,13l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,11l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M21,66l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,64l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M46,19l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M22,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,78l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M33,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-067\" viewBox=\"0 0 100 100\"><path d=\"M44,25l9,0l7,3l6,3l6,1l0,2l6,3l5,3l3,6l7,7l1,10l-4,8L77,77L64,77l-6,3l-5,1l-9,0l-8-3l-4-1L21,77l-8-4L8,70L7,66l0-8L6,55l3-5l4-2l2-2l1-4l4-2l4-4l0-1l5,0l2-4l4-2ZM92,58l1,4Z\" fill=\"#FBFBFB\"/><path d=\"M53,81l5,0l-4,2L44,83l0-1Z\" fill=\"#F6F6F6\"/><path d=\"M21,78l11,0l0,1L21,79Z\" fill=\"#FFFFFF\"/><path d=\"M67,78l10,0l0,1L67,79Z\" fill=\"#F8F8F8\"/><path d=\"M44,23l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M40,81l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,24l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,80l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,26l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,24l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,77l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M32,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,75l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M85,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,25l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-068\" viewBox=\"0 0 100 100\"><path d=\"M48,10l8,1l4,8l3-2l2,0l1-1l9,1l2,5l-1,3l9,3l4,2l-1,5l-3,3l-4,3l8,2l4,2l0,7l-4,3l-3,0l-4,2l6,4l2,1l0,7l-4,2l-5,1l-6,0l0,3l2,2l0,6l-6,3l-6-1l-3-3l-2,0l-3,8l-7,2l-7-3l-3-5l-4,2l-5,1l-6-3l1-5l0-3l-8,0l-5-3l1-6l3,0l-5-3L8,62l2-5l5-2l-5-4L8,49L7,43l4-1l3-2l-1-5l2-6l2-2l6-1l0-5l2,0l4-5l6,1l5,4l4-10Zm9,6l1,4ZM42,17l1,2ZM87,31l1,2ZM40,46l0,2l2,0l0-2Zm17,0l1,2ZM75,78l1,4Z\" fill=\"#F4ECDD\"/><path d=\"M44,27l13,0l9,5l5,6l3,6l1,7L73,61l-4,6l-5,4l-5,3L49,75L39,73l-6-4l-5-6l-3-6l0-12l4-8l8-7ZM40,46l0,2l2,0l0-2Zm17,0l1,2Z\" fill=\"#ECC84B\"/><path d=\"M72,56l2,2l-4,8l-6,5l-5,3L49,75L39,73l-6-4l-5-6l-2-5l2-1l4,8l9,6l3,1l12,0l8-4l6-6Z\" fill=\"#694620\"/><path d=\"M83,39l4,2l-5,0Z\" fill=\"#E9E9E9\"/><path d=\"M17,25l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,87l4,2l-4-1Z\" fill=\"#CCCCCC\"/><path d=\"M82,56l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,30l1,0l0,5l-1,0Z\" fill=\"#C1C1C1\"/><path d=\"M66,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M93,46l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M6,45l1,4Z\" fill=\"#929292\"/><path d=\"M29,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,8l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,73l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,72l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M8,50l2,2L8,52Z\" fill=\"#8D8D8D\"/><path d=\"M11,40l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,28l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,92l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,92l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M60,82l2,1Z\" fill=\"#DADADA\"/><path d=\"M18,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,72l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M86,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,54l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M11,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,15l2,1Z\" fill=\"#555555\"/><path d=\"M33,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-069\" viewBox=\"0 0 100 100\"><path d=\"M48,8L58,9l11,4l9,7l4,2l7,11l-1,4l3,3l1,4l0,10l-2,8L84,74l-5,3l-7,7L59,90L44,91L33,89l-6-3l-4,0l-3-5l-7-6L9,71l0-6L7,65l0-8l7-4l5,1l6,3l11,0l4-3l4-5l2-6l0-9l-2-7l-9-6l-2,0l1-3l-1-5l3-2Zm2,15l1,2ZM48,36l0,5l1,0l0-5Zm32,1l1,2Zm9,4l1,3Zm1,4l0,9l1,0l0-9ZM89,55l1,4Z\" fill=\"#D0BEE5\"/><path d=\"M25,56l11,0l0,1L25,57Z\" fill=\"#DCDCDC\"/><path d=\"M42,7l6,0l0,1L39,9Z\" fill=\"#F2F2F2\"/><path d=\"M51,91l8,0l0,1l-8,0Z\" fill=\"#E7E7E7\"/><path d=\"M36,91l8,0l0,1l-8,0Z\" fill=\"#DFDFDF\"/><path d=\"M44,92l7,0l0,1l-7,0Z\" fill=\"#C8C8C8\"/><path d=\"M62,9l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,7l5,0l0,1L53,8Z\" fill=\"#E5E5D8\"/><path d=\"M48,6l5,0l0,1L48,7Z\" fill=\"#CBCBCB\"/><path d=\"M27,87l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M8,65l1,4Z\" fill=\"#BFBFBF\"/><path d=\"M58,8l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,80l1,2l-2-1Z\" fill=\"#D4D4D4\"/><path d=\"M16,78l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,78l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M9,54l2,1L9,56Z\" fill=\"#FFFFFF\"/><path d=\"M14,51l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,89l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M68,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,54l2,1Z\" fill=\"#6A6A6A\"/><path d=\"M17,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,10l2,1Z\" fill=\"#8A8A8A\"/></symbol><symbol id=\"icon-070\" viewBox=\"0 0 100 100\"><path d=\"M47,8L62,9l6,3l2,2l-1,1l0,9l1,4l-2,4L66,42L61,58l-3,8l-3,1l1,3l2,0l2,9l-3,7l-4,2l-5,3l-9,0l-7-4l-4-4l0-10l4-4l0-3l1-27L32,21l1-7l2-3l5-2Zm0,6l0,1l8,0l0-1ZM34,15l1,4l1-4Zm6,6l1,2Zm-7,1l0,6l1,0l0-6Zm28,1l1,2Zm7,2l1,2Zm-8,3l1,2Zm4,11l1,2ZM61,50l1,2ZM38,53l1,4Zm12,8l1,2Zm-9,9l0,1l6,0l0-1Zm8,2l1,3l0-3Zm8,0l1,2ZM29,74l0,8l1,0l0-8Zm7,0l1,2Zm15,2l1,2ZM36,80l1,2Zm13,1l1,2Zm8,0l1,2Z\" fill=\"#FBFBFB\"/><path d=\"M45,14l14,1l4,2L59,36l0,3l-2,0l-2,9l-3,9l0,4l-2,0l-1,3l-8,0l-2-2L38,52l1-1l0-12l1-16l2-8Z\" fill=\"#E3BF43\"/><path d=\"M40,71l7,0l4,4l0,5l-4,4l-5,1l-5-3l-1-6l1-3Z\" fill=\"#CEAD42\"/><path d=\"M31,40l1,0l0,24l-1,0Z\" fill=\"#F9F9F9\"/><path d=\"M51,7L62,7l0,1L51,8Z\" fill=\"#FFFFFF\"/><path d=\"M38,92l10,0l0,1L38,93Z\" fill=\"#DDDDDD\"/><path d=\"M70,15l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M40,7l7,0l0,1L40,8Z\" fill=\"#FFFFFF\"/><path d=\"M47,6l4,1Z\" fill=\"#363636\"/><path d=\"M48,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,90l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M64,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-071\" viewBox=\"0 0 100 100\"><path d=\"M74,15l8,0l6,2l3,5l0,3l2,3l0,25l-2,3l-2,4l-5,2l2,6l-1,5l-1,2l-4,1l-7,1l-2,1l-1,3l-5,2l-8,1l-4-5l-2-5l0-3l-2,0l-1,6l-4,6l-3,1l-7,0l-5-4l-5,0l-6-4l-4-2l1-6l1-3l-3-2l-2,0L7,56L7,45L6,40l0-9l3-8l10-5l7,0l13,5l4,2l10,0l7-3l8-5ZM8,27l1,2Zm37,0l0,1l9,0l0-1Zm46,2l0,9l1,0l0-9Zm-7,1l0,7l1,0l0-7ZM7,32l0,7l1,0l0-7Zm35,8l1,2ZM8,42l1,2Zm48,2l1,2Zm35,0l0,9l1,0l0-9ZM43,45l1,2Zm41,0l0,5l1,0l0-5ZM55,46l-1,2l2,0ZM8,47l0,8l1,0l0-8Zm39,2l1,2Zm5,2l1,2Zm12,2l1,2l1-2ZM33,56l-2,2l3,0l1-2Zm12,0l1,2Zm28,0l0,1l8,0l0-1ZM54,57l1,2ZM43,62l1,2Zm13,1l1,2ZM42,66l1,2Zm15,0l1,2Zm27,2l1,3ZM15,70l1,3Zm56,0l4,1ZM28,71l4,1Zm31,0l1,2Zm-7,1l1,2Zm-6,3l1,2Zm7,0l1,2ZM24,78l4,1Z\" fill=\"#D37188\"/><path d=\"M74,15l8,0l6,2l3,5l0,3l2,3l0,25l-2,3l-2,4l-5,2l2,6l-1,5l-1,2l-4,1l-7,1l-2,1l-1,3l-5,2l-8,1l-4-5l-2-5l0-3l-2,0l-1,6l-4,6l-3,1l-7,0l-5-4l-5,0l-6-4l-4-2l1-6l1-3l-3-2l-2,0L7,56L7,45L6,40l0-9l3-8l10-5l7,0l13,5l4,2l10,0l7-3l8-5Zm2,5l0,3l-8,4L58,34l-8-1l-6,1l-5-4L27,24l-9,0l-3,3l-1,4l0,10l1,6l0,8l4,5l11,0l-7,9l-1,3l4,1l6,0l5,5l2,0l6-17l3-12l4,0l1,6l6,18l2,4l3,0l3-6l8,0l3-2L69,58l-2-3l6,2l8,0l4-6l0-23l-3-6l-3-2ZM8,27l1,2Zm37,0l0,1l9,0l0-1Zm46,2l0,9l1,0l0-9ZM7,32l0,7l1,0l0-7ZM8,42l1,2Zm83,2l0,9l1,0l0-9ZM8,47l0,8l1,0l0-8ZM84,68l1,3ZM15,70l1,3Zm37,2l1,2Zm-6,3l1,2Zm7,0l1,2ZM24,78l4,1Z\" fill=\"#FBFBFB\"/><path d=\"M20,24l9,1l12,7l2,5l-1,2L32,40l-1,3l8,0l1-2l2,0l1,5L31,51l-9,5l-2,2l-4-2l-1-4l0-7l-1-8l1-9l2-3Z\" fill=\"#EA8DA4\"/><path d=\"M76,21l6,1l2,4l0,27l-2,2l-3-1l1-2l-9-3L58,46l0-4l9-1l-1-3l-9,0l-1-3l11-7l7-4l2-2Z\" fill=\"#EE88A1\"/><path d=\"M52,47l5,2l3,2l0,2l4,0l0,2l2,0l7,8l0,2l2,0l2,5L67,71l-4,6l-3-2L52,51Z\" fill=\"#D5738C\"/><path d=\"M44,50l2,0L45,60L39,77l-4-1l-3-4l-9,0l4-7l10-9l5-5Z\" fill=\"#DF8298\"/><path d=\"M61,37l5,0l1,4l-2,1l-7,0l0,4l10,1l10,4l2,1l1,4L71,56l-9-3l-2,0l-1-3l-3-2l0-10Z\" fill=\"#CA5A73\"/><path d=\"M42,46l10,2l0,1l-5,0l0,5l-1-4l-6,3l-4,5l-7,6l2-4l2-3l-8,3l-6-1l-1-2L38,47Z\" fill=\"#A64359\"/><path d=\"M61,37l5,0l1,4l-2,1l-7,0l0,4l10,1l10,4l1,2L69,50L59,48l-3,0l0-10Z\" fill=\"#943649\"/><path d=\"M18,16l8,0l0,1l-8,0Z\" fill=\"#EFEFEF\"/><path d=\"M74,13l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,85l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M59,84l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,78l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M70,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,75l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M36,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,14l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-072\" viewBox=\"0 0 100 100\"><path d=\"M80,16l8,0l5,3l0,8l-3,6l-3,1l2,1l-3,9L81,56l-1,1l-3,9L72,77l-3,3l-4,2l-6-1l-8-5l-5,2l-7,6L29,83l-2-3L24,61l0-3l-9-5l-2-1l-1-2L8,49L6,46l0-6l5-3l0-2l6-1l11-3L61,21l17-4Zm11,3l0,7l1,0l0-7Zm-9,3l-2,2l2,1l3-3ZM58,28l4,1ZM7,41l1,4Zm69,2l1,2Zm-1,3l1,2Zm-2,5l1,2Zm7,1l1,2Zm-9,3l1,2ZM32,59l1,2Zm-6,4l0,6l1,0l0-6Zm42,0l1,2ZM40,64l1,2Zm27,1l1,2ZM33,67l1,2Zm6,1l1,2Zm27,0l1,2ZM27,72l1,2Zm7,1l1,2Zm1,3l0,2l3-1Zm-7,1l1,2Z\" fill=\"#DEEDF5\"/><path d=\"M77,26l3,1l-2,4l-4,2l-5,5L58,47L46,58l-4,4l6,4l-2,4l-3,4l-4,0l-5-1l-1-2l0-12l-2-1l1-2l2,0l1-3l12-7l6-5l5-1l1-3l8-4l5-5ZM40,64l1,2Zm-1,4l1,2Z\" fill=\"#5F97BB\"/><path d=\"M41,63l6,2l0,4l-4,5l-4,0l-2-1l1-5l1-2l2,0Zm-2,5l1,2Z\" fill=\"#5A88AA\"/><path d=\"M80,14l8,0l0,1l-8,0Z\" fill=\"#EFEFEF\"/><path d=\"M33,85l6,0l0,1l-6,0Z\" fill=\"#E2E2E2\"/><path d=\"M40,25l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M65,18l5,0l0,1l-5,0Z\" fill=\"#DDDDDD\"/><path d=\"M73,16l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,23l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,21l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M62,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,28l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M35,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,22l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M58,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,84l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M40,83l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M65,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,50l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M17,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-073\" viewBox=\"0 0 100 100\"><path d=\"M75,16l6,1l8,7l4,2l0,7l-8,8l-1,3l-4,2l-2,5l-7,6l-2,4l-4,2l-2,5l-2,0l-2,4l-4,2l-8,8l-2,1l-7,0l-7-4L16,64l-4-2L7,56L6,49l3-6l2-1l2-2l8-4l7,1L40,49l2-4L54,35l1-4l4-2L72,17ZM91,27l0,5l1,0l0-5ZM7,50l1,2Z\" fill=\"#E54241\"/><path d=\"M75,16l6,1l8,7l4,2l0,7l-8,8l-1,3l-4,2l-2,5l-7,6l-2,4l-4,2l-2,5l-2,0l-2,4l-4,2l-8,8l-2,1l-7,0l-7-4L16,64l-4-2L7,56L6,49l3-6l2-1l2-2l8-4l7,1L40,49l2-4L54,35l1-4l4-2L72,17Zm-1,6l-9,8l0,2l-3,1L53,44L43,55l-1,2l-4-2L25,42l-5,0l-6,6l0,5L25,65l5,6l8,6l5,1l7-6l9-11L71,48L85,32l-1-6l-5-4Zm17,5l0,5l1,0l0-5ZM7,50l1,2Z\" fill=\"#FAF9F9\"/><path d=\"M74,22l7,1l4,5l-1,5L75,43L65,54l-7,8L46,76l-3,2l-5-1L28,69l-7-8l-4-4l0-2l4,2L38,74l4,1l6-5l9-11L71,44l7-8l5-6l-5-5l-3,0l-6,5l-7,8l-8,8l-2,3l-2,0l-2,4l-6,7l-4-1L26,46l-4-1l-6,4l0,5l-2-1l0-5l6-6l5,0L40,57l2,0l9-11L61,35l2-3l2,0l2-4Z\" fill=\"#882528\"/><path d=\"M20,42l5,0L40,57l3,0l-1,3l-4-1L26,46l-4-1l-6,4l0,5l-2-1l0-5Z\" fill=\"#7B1C1E\"/><path d=\"M31,39l4,2l0,3Z\" fill=\"#FFFFFF\"/><path d=\"M38,84l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M21,34l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M35,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,46l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M36,44l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M25,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,23l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M87,21l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M85,19l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M45,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,21l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M81,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-074\" viewBox=\"0 0 100 100\"><path d=\"M70,9l7,1l5,3l4,2l4,4l2,4l-1,7l-5,5l-1,3l-2,1l-2,2l-4,5l-2,4L91,66l2,4l-1,5l-2,2l-2,4l-4,2l-9,6l-6,0L58,80l-9-8l-4,4l-1,3l-2,1l-5,5l-7,4l-8,0L12,81L7,78L7,68l5-6l2-1l8-8l1-4l-1-2l-8-8l-4-3L9,33L7,32l0-8l3-3l7-6l1-3l10-2l7,2l2,4l8,8l8-1l5-6l5-5ZM90,24l1,4ZM8,29l1,2Z\" fill=\"#F67E2D\"/><path d=\"M70,9l7,1l5,3l4,2l4,4l2,4l-1,7l-5,5l-1,3l-2,1l-2,2l-4,5l-2,4L91,66l2,4l-1,5l-2,2l-2,4l-4,2l-9,6l-6,0L58,80l-9-8l-4,4l-1,3l-2,1l-5,5l-7,4l-8,0L12,81L7,78L7,68l5-6l2-1l8-8l1-4l-1-2l-8-8l-4-3L9,33L7,32l0-8l3-3l7-6l1-3l10-2l7,2l2,4l8,8l8-1l5-6l5-5Zm1,6l-8,7L51,34l-5-1l-8-9L28,16l-6,2l-7,7l1,7L29,45l4,3l-1,4L22,62l0,2l-4,2l-4,5l1,5l8,7l5,1l5-4l7-8l8-8l5,3l4,5l8,7l5,4l6-1l2-4l4-2l2-2l0-5L71,57l-7-7l2-4L76,36l0-2l2,0l6-7l-2-5l-8-7Zm19,9l1,4ZM8,29l1,2Z\" fill=\"#FCFBFB\"/><path d=\"M71,15l5,1l7,7l1,4l-7,7l-7,8l-6,6l2,4L79,65l5,4l0,5l-4,4l-2,0l-2,4l-6,1L60,74l-5-5l-6-5l-7,6L29,83l-4,1l-9-7l-2-3l1-4l5-6l2,0l2-4l9-9l-1-4L22,38l-7-8l0-5l8-8l5-1l11,9l8,9l5-1l7-8l8-7Zm0,2L55,33l-5,4l-5-2L30,20l-2,0l0-2l-5,2l-6,6l1,4L37,49l-6,7l-7,8l-7,7l1,4l7,6l5-2L48,61l8,6L71,81l4-2l7-7l-6-7L61,50l2-4L74,35l7-8l-2-4l-6-6Z\" fill=\"#8E3D1E\"/><path d=\"M81,27l2,1L67,45l-3,3l2,4L79,65l5,4l0,5l-4,4l-2,0l-2,4l-6,1L60,74l-5-5l-6-5l-7,6L29,83l-2,0l2-4L48,60l8,6L71,80l4-2l6-7L60,50l2-4Z\" fill=\"#853417\"/><path d=\"M81,27l2,1L67,45l-3,3l2,4L80,66l0,2l-4-2L60,50l2-4Z\" fill=\"#7D2A0D\"/><path d=\"M26,16l5,2L43,29l4,5l6-1l-2,4l-4,0l-8-7l-9-9l-2-1l0-2l-3-1Z\" fill=\"#80321A\"/><path d=\"M36,14l4,2l3,3l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M15,14l0,3l-5,4l2-4Z\" fill=\"#FFFFFF\"/><path d=\"M69,7l6,0l2,2L68,9Z\" fill=\"#FFFFFF\"/><path d=\"M22,90l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,84l4,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,21l4,2l-3,0Z\" fill=\"#E2E2E2\"/><path d=\"M53,20l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M15,85l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,88l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M28,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-075\" viewBox=\"0 0 100 100\"><path d=\"M42,10l18,0l12,5l9,6l5,5l5,8l2,7l0,16L89,67l-6,9l-5,4l-5,2L61,88l-6,1L44,89L32,86l-5-2l-2-1l-5-5l-3,0l-1-3l-2-1l-1-3L9,66l0-5L7,61L7,40l4-9l4-6l3-1l0-2l5-3l3-3l3-1l10-4Zm4,16l-9,3l-7,6l-1,6l-2,1l0,12l2,5l1,5l6,6l8,3l10,0l6-2l2-2l3-1l2-2l0-2l3-1l1-6l2,0l1-3l-1-2l0-10l-3-3l-1-4l-8-7l-7-2ZM90,37l1,3ZM8,41l1,2Zm83,0l0,15l1,0l0-15ZM26,43l1,2Zm47,3l0,5l1,0l0-5ZM25,48l1,4ZM90,59l1,2ZM28,60l1,2Z\" fill=\"#5098D3\"/><path d=\"M42,10l18,0l12,5l9,6l5,5l5,8l2,7l0,16L89,67l-6,9l-5,4l-5,2L61,88l-6,1L44,89L32,86l-5-2l-2-1l-5-5l-3,0l-1-3l-2-1l-1-3L9,66l0-5L7,61L7,40l4-9l4-6l3-1l0-2l5-3l3-3l3-1l10-4Zm2,5L33,19l-9,6l-5,6L14,43l0,15l4,9l7,8l7,5l8,3l17,0l11-4l8-6l4-5l0-2l2,0l3-9l1-5L85,39L80,29l-8-7l-7-4l-8-3ZM90,37l1,3ZM8,41l1,2Zm83,0l0,15l1,0l0-15ZM90,59l1,2Z\" fill=\"#FBFBFC\"/><path d=\"M44,15l13,0l12,5l7,5l3,4l-1,3l-7-8L61,19l-4-1L43,18L32,22l-6,5l-2,0L17,41l-1,4l0,9l3,10l8,10l12,6l6,1l9,0l10-3l10-6l6-8l2-5l1-7l0-8L81,34l3,3l2,8l0,7L83,63l-1,3l-2,0l-2,5l-7,6L61,82l-4,1L40,83l-9-4l-6-4l-7-8l-4-9l0-15l5-12l6-7l10-6Z\" fill=\"#2E537E\"/><path d=\"M81,34l3,3l2,8l0,7L83,63l-1,3l-2,0l-2,5l-6,5l0-3l5-5l3-4l2-5l1-7l0-8Z\" fill=\"#31567F\"/><path d=\"M42,8L59,8l0,1L42,9Z\" fill=\"#FFFFFF\"/><path d=\"M44,90l11,0l0,1L44,91Z\" fill=\"#FFFFFF\"/><path d=\"M44,71l10,0l0,1L44,72Z\" fill=\"#457EA3\"/><path d=\"M6,46l1,0l0,9L6,55Z\" fill=\"#FFFFFF\"/><path d=\"M46,27l8,0l0,1l-8,0Z\" fill=\"#678FC7\"/><path d=\"M55,89l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M54,70l5,0l0,1l-5,0Z\" fill=\"#5465AA\"/><path d=\"M40,70l4,1Z\" fill=\"#5F74AA\"/><path d=\"M76,17l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,68l3,1Z\" fill=\"#3F6AAA\"/><path d=\"M58,29l3,1Z\" fill=\"#54A9D4\"/><path d=\"M38,29l3,1Z\" fill=\"#719BC6\"/><path d=\"M31,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,31l2,1Z\" fill=\"#1F3F5F\"/><path d=\"M35,31l2,1Z\" fill=\"#24B6C8\"/><path d=\"M56,28l2,1Z\" fill=\"#19728C\"/><path d=\"M41,28l2,1Z\" fill=\"#528CA5\"/><path d=\"M24,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-076\" viewBox=\"0 0 100 100\"><path d=\"M53,20l7,0l6,3l5,5l12,9l4,1l6,7l0,7l-5,3L76,67l-4,2l-9,7l-6,3l-8-1l-4-6l0-5L29,67L13,66L7,63L7,39l5-3l3-1l13-1l0-2l18,0l0-6l2-4Zm0,8l1,2ZM73,38l1,2l2-1ZM8,40l1,3Zm22,0l4,1Zm61,6l0,5l1,0l0-5ZM81,51l1,2l1-2Zm-2,2l-1,2l3-1ZM14,54l1,4Zm36,3l0,1l7,0l0-1ZM33,58l0,1l11,0l0-1Zm13,0l4,1ZM24,59l4,1Zm31,0l1,2ZM8,60l1,2Zm63,0l-1,2l3-1Zm-5,4l-1,2l2,0ZM29,65l0,1l19,1l0-2Zm33,2l-1,2l3-1ZM46,68l1,4Z\" fill=\"#78BA5B\"/><path d=\"M53,20l7,0l6,3l5,5l12,9l4,1l6,7l0,7l-5,3L76,67l-4,2l-9,7l-6,3l-8-1l-4-6l0-5L29,67L13,66L7,63L7,39l5-3l3-1l13-1l0-2l18,0l0-6l2-4Zm3,7l-3,1l2,10l0,4l-3,0l0-2L36,39L15,41l-2,3l1,4l0,10l1,2l7,1l24-2l9-1L53,71l4,2l10-7l0-2l5-2L85,50l-1-4l-3-3l-2,0l0-2L67,32l-3-2l-3,0l-1-3ZM8,40l1,3Zm83,6l0,5l1,0l0-5ZM8,60l1,2Zm21,5l0,1l19,1l0-2Zm17,3l1,4Z\" fill=\"#F8F8F7\"/><path d=\"M6,44l1,0L7,59L6,59Z\" fill=\"#EEEEEE\"/><path d=\"M90,53l0,3l-4,4l-2-1Z\" fill=\"#F1F1F1\"/><path d=\"M15,33l13,0l0,1L15,34Z\" fill=\"#EBEBEB\"/><path d=\"M21,67l8,0l0,1l-8,0Z\" fill=\"#D7D7D7\"/><path d=\"M53,18l7,0l0,1l-7,0Z\" fill=\"#D3D3D3\"/><path d=\"M57,79l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,66l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,33l3,1l-3,0Z\" fill=\"#A5A5A5\"/><path d=\"M71,27l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M54,80l3,1Z\" fill=\"#B8B8B8\"/><path d=\"M51,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,76l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M68,72l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M78,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,19l2,1Z\" fill=\"#555555\"/></symbol><symbol id=\"icon-077\" viewBox=\"0 0 100 100\"><path d=\"M49,8l13,2l10,5l6,5l3,6l1,5l0,8L78,49l-5,3l-9,7l-2,2l-2,8l-3,2l3,1l2,5l-1,8l-3,3l-6,3L41,91l-5-3l-4-4l-1-6l3-8l1-18l1-3L24,46l-5-3l-1-4l1-14l6-8l3-3l4-1l9-4ZM20,25l1,2Zm59,1l1,3ZM45,28l0,1l6,0l0-1Zm10,4l1,2Zm25,0l0,6l1,0l0-6ZM47,35l1,3l0-2l2-1Zm-3,4l1,2ZM31,41l0,1l5,0l0-1Zm48,0l-1,2l2,0ZM43,42l-4,5l4-2l2-3Zm27,1l1,2ZM36,47l4,2l-1-2Zm5,12l0,5l1,0l0-5Zm11,2l1,2Zm7,2l1,3ZM44,67l0,1l7,0l0-1Zm-8,3l1,2l1-2Zm-3,6l1,2Zm-1,2l1,2Zm28,0l1,2ZM33,81l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M51,14l1,2l4-1l10,5l6,7l1,11l-3,9L55,57L51,67l-8,0l-1-1l-1-8l3-6L54,42l1-2l0-8l-4-3l-6,0l-5,2l-1,6l-1,3l-2,1l-6,0l-5-5l2-9l5-6l11-6Z\" fill=\"#E3C04F\"/><path d=\"M45,72l6,2l2,3l0,5l-4,3l-7-1l0-2l-2,0l0-6l2,0l1-3Z\" fill=\"#C8A23A\"/><path d=\"M33,56l1,0l0,12l-1,0Z\" fill=\"#D6D6D6\"/><path d=\"M42,92l10,0l0,1L42,93Z\" fill=\"#FFFFFF\"/><path d=\"M17,30l1,0l0,9l-1,0Z\" fill=\"#DDDDDD\"/><path d=\"M41,7l8,0l0,1L41,8Z\" fill=\"#E9E9E9\"/><path d=\"M52,7l7,0l0,1L52,8Z\" fill=\"#FFFFFF\"/><path d=\"M30,49l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,48l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,6l3,1Z\" fill=\"#717171\"/><path d=\"M52,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,90l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M64,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,47l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M68,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,11l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M62,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-078\" viewBox=\"0 0 100 100\"><path d=\"M64,8l6,0l6,2l1,1l0,8L69,33l8,4l1,3l0,7l-5,5l-2,4l-4,3l-2,2l-1,3l-4,2l-2,5l-6,5l-5,5l-1,3l-4,2l-5,5l-7,0l-5-3l0-8l5-13l2-5l-6-1l-1-3l-5-2l-1-5l6-13l5-13l3-1l-1-3l4-9l7-3Zm11,4l0,6l1,0l0-6ZM36,14l1,2Zm7,1l0,1l5,0l0-1ZM31,26l1,2Zm7,0l1,2Zm23,2l1,2ZM27,35l1,2ZM22,47l1,2Zm9,5l0,1l15,0l0-1Zm9,11l1,2Zm-2,5l1,2Z\" fill=\"#F8EFCD\"/><path d=\"M67,42l4,1l-2,4L55,63L46,74l-5,4l0-5L51,60l5-5l3-5l5-2l2-4Z\" fill=\"#818591\"/><path d=\"M48,15l8,0l-3,2l-5,2l-3,2l-4,9l-1,6L34,47l-3,1l-1,3l-1-2l5-10l6-16l3-6Z\" fill=\"#9BBED1\"/><path d=\"M43,7L64,7l0,1L43,8Z\" fill=\"#FAFAFA\"/><path d=\"M30,92l7,0l0,1l-7,0Z\" fill=\"#DADADA\"/><path d=\"M78,40l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,6l6,0l0,1L64,7Z\" fill=\"#D4D4D4\"/><path d=\"M70,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-079\" viewBox=\"0 0 100 100\"><path d=\"M44,8l8,1L62,9l5,3l4,4l1,5l8,0l1,3l5,2l3,4l2,18l-3,5l-5,2l3,7l-1,7l-2,2l-5,4l-5,3l-5,4l-2,1L56,83l1,6l-4,2l-8,0l-4-2l1-6L31,82l-5-3l-7-5l-4-1l-3-6l1-8l4-4L9,51L7,48l0-8l2-5l3-7l4-2l5-4l0-1l8,0l2-6l3-3l1-2Zm-1,6l4,1Zm20,6l0,5l1,0l0-5Zm8,8l0,1l5,0l0-1Zm16,3l1,4ZM11,32l1,2Zm7,0l1,2ZM8,41l0,6l2-2Zm75,1l1,2ZM16,46l1,2Zm73,0l1,2ZM23,51l4,1Zm1,4l1,2l1-2Zm51,3l1,2ZM13,63l1,3Zm71,0l1,2ZM14,67l1,3Zm34,2l0,2l2-1Zm4,0l1,2Zm17,0l0,1l5,0l0-1ZM48,72l2,2l0-2Z\" fill=\"#E489A2\"/><path d=\"M44,8l8,1L62,9l5,3l4,4l1,5l8,0l1,3l5,2l3,4l2,18l-3,5l-5,2l3,7l-1,7l-2,2l-5,4l-5,3l-5,4l-2,1L56,83l1,6l-4,2l-8,0l-4-2l1-6L31,82l-5-3l-7-5l-4-1l-3-6l1-8l4-4L9,51L7,48l0-8l2-5l3-7l4-2l5-4l0-1l8,0l2-6l3-3l1-2Zm-1,6l-5,4l-1,2l0,13l-6-4l-5-1l-7,3l-1,5l-2,4l0,8l7,4l4,1l-5,5l-2,7l3,5l5,1l4,5l7,0l5-3l3-5l0-2l4,1l2,5l5,4l6,1l2-1l0-2l3-1l0-3l5,0l4-5l-2-7l-4-4l-2,0l0-2l9-2l4-4l1-4l-3-4l-1-7l-4-3l-8,1l-6,3l2-7l-1-7l-3-3l-4-1l-6,2l-3-2ZM87,31l1,4ZM11,32l1,2ZM8,41l0,6l2-2Zm81,5l1,2ZM13,63l1,3Zm71,0l1,2ZM14,67l1,3Zm34,2l0,2l2-1Zm0,3l2,2l0-2Z\" fill=\"#FBFBFB\"/><path d=\"M45,41l8,0l3,3l0,5l-3,3l-7,0l-2-1l-1-6Z\" fill=\"#F3D168\"/><path d=\"M52,7L62,7l0,1L52,8Z\" fill=\"#BBBBBB\"/><path d=\"M45,92l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,83l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M60,84l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M91,41l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M40,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,7l3,1Z\" fill=\"#E9E9E9\"/><path d=\"M44,6l3,1Z\" fill=\"#999999\"/><path d=\"M66,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-080\" viewBox=\"0 0 100 100\"><path d=\"M77,8l7,1l5,3L88,22l2,0l1,24l0,24l-4,8L75,84l-9,1l-7-3l-6-3l-3-4l-2,7l-2,3l-4,1l-5,4l-5,1l-9,0l-6-3l-6-5L8,80L8,69l4-6l12-6l3-2L26,25l3-6l4-1l34-8ZM28,22l1,2Zm-1,3l1,4Zm1,7l0,22l1,0l0-22ZM59,42L47,45l2,2l1,17l3-4l3-3l10-5l3-2l-2-1l0-6l-2-1Zm9,0l0,7l1,0l0-7ZM47,47l0,6l1,0l0-6Zm42,0l0,22l1,0l0-22ZM75,51l1,2ZM35,55l0,5l1,0l0-5Zm6,0l1,2Zm7,1l0,18l1,0l0-18Zm3,9l0,8l1,0l0-8Zm30,4l1,2ZM9,70L9,80l1,0l0-10Zm71,1l1,2ZM47,77l1,3Zm7,0l1,2Z\" fill=\"#FCFCFC\"/><path d=\"M77,15l4,1l1,17l0,36l-4,6l-7,4l-7-1l-6-6l0-6l4-6l6-3l7,1l0-26l-5,2l-2-1l-1,2l-9,1l-2,1l-7,0l0,2l-8,1l1,17l0,15l-3,8l-8,5l-6,0l-6-4l-2-3l0-7l2-5l6-3l9,0l1,1l0-39l11-3l15-3Z\" fill=\"#DAB646\"/><path d=\"M23,92l9,0l0,1l-9,0Z\" fill=\"#DDDDDD\"/><path d=\"M66,86l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M36,15l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M45,13l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M67,8l6,0l0,1L67,9Z\" fill=\"#FFFFFF\"/><path d=\"M32,91l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,81l3,1l-1,2Z\" fill=\"#A5A5A5\"/><path d=\"M77,6l5,0l0,1L77,7Z\" fill=\"#FFFFFF\"/><path d=\"M61,43l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M60,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,87l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M13,85l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,85l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M75,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,83l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M24,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,50l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,45l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,44l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,12l3,1Z\" fill=\"#CCBDBD\"/><path d=\"M54,11l3,1Z\" fill=\"#E2E2E2\"/><path d=\"M64,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-081\" viewBox=\"0 0 100 100\"><path d=\"M31,17l5,1l5,3l7,16l4,7l0,8L40,58l-7-1l-4-2l-1-4l-4-2L14,39l-2-3l0-7l5-3l0-2l2,0l0-2l5-1ZM44,46l1,2Z\" fill=\"#FBFBFB\"/><path d=\"M69,11l7,1l8,6l7,5l2,1l0,5l-5,5l-8,6l-8,8l-7-1l-6-4l-4-3l-2-1l1-5l6-12l4-9l4-1ZM91,25l1,3Z\" fill=\"#FCFBFB\"/><path d=\"M76,54l7,0l5,2l3,9l-1,7l0,3l-9,3l-6,4l-5,5l-6,0l-4-3l-2,0l-2-5l-3,0l-3-6l4-6l4-2l11-8Zm11,4l1,2Zm1,5l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M16,57l8,0l11,4l3,1l1,3l3,1l0,6L37,82l-4,2l-7,0l-6-3l0-2l-8-3L9,74L7,74l0-7l5-9ZM40,67l1,4Z\" fill=\"#F7F6F6\"/><path d=\"M29,25l5,0l8,17l2,6l-3,1l0,2l-3,1l-6-5l-4-5l-2-1l-3-5l-2-3l2-4l3,0l0-2Z\" fill=\"#61A2D3\"/><path d=\"M70,19l6,1l5,4l4,3L70,42l-8-4l4-10l2-7l2,0Z\" fill=\"#9DBA59\"/><path d=\"M77,60l4,1l2,9l-3,2l-9,5l-3,3l-4-1l-4-4l1-5l2,0l0-2l9-6Z\" fill=\"#D37285\"/><path d=\"M19,62l10,3l5,3l-1,4l-2,5l-4,0l-8-5l-4-1l1-5Z\" fill=\"#CB9148\"/><path d=\"M16,55l8,0l0,1l-8,0Z\" fill=\"#F4F4F4\"/><path d=\"M24,56l5,1l-3,1Z\" fill=\"#CCCCCC\"/><path d=\"M66,49l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M83,37l2,1l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M77,12l4,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,59l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M73,53l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,40l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M69,9l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,58l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,52l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,85l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,76l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M9,74l2,2L9,76Z\" fill=\"#FFFFFF\"/><path d=\"M60,61l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M29,58l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M69,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,45l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M77,43l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M56,41l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M89,21l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M31,15l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M31,85l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M26,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,84l2,1Z\" fill=\"#555555\"/><path d=\"M77,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-082\" viewBox=\"0 0 100 100\"><path d=\"M41,10l19,0l12,5l9,7l4,2l5,8l2,5l0,24L87,71l-5,6l-4,2l-9,6l-7,3l-7,1l-9,0L36,87l-9-4l-9-6l-5-5L8,63L6,52l1-9l2-8l5-9l4-3l0-2l5-2l9-6ZM72,24l2,2l0-2Zm2,2l1,2l2-1Zm3,2l1,2Zm5,9l1,2Zm8,0l1,4ZM9,38l1,3ZM8,43l1,3Zm76,3l0,6l1,0l0-6ZM7,49l1,2Zm76,4l1,2l1-2ZM8,54l1,4Zm35,2l0,2l2-1Zm47,1l1,4ZM46,59l0,1l8,0l0-1ZM9,60l1,2Zm9,2l1,2ZM48,82l0,1l5,0l0-1Z\" fill=\"#F7CCD4\"/><path d=\"M41,8L60,8l0,1L41,9Z\" fill=\"#FFFFFF\"/><path d=\"M92,43l1,0l0,12l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M46,90l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,89l7,0l0,1l-7,0Z\" fill=\"#F2F2F2\"/><path d=\"M34,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-083\" viewBox=\"0 0 100 100\"><path d=\"M31,35l8,1l8,6l5,4l5-4l2-1l9,0l8,6l5-4l7,1l5,3l1,6l-5,8l-3,2L74,67l-8-3l-3-1l-6,3l-3,2l-7,1l-8-3l-5-3l-4-6l-2,2l-3,6l-5,2l-8,0L9,62L6,61l0-6l5-8l2-1l2-2l8-6ZM92,50l1,2ZM7,56l1,4Z\" fill=\"#FDFDFC\"/><path d=\"M29,41l6,0l6,3l5,8l0,2l5,0l5-5l10-3l4,4l2,3l5,0l5-4l4,0l1,3l-3,5l-6,4l-7,0l-8-7l-7,6l-5,3l-8-1l-4-4l-3-6l-2-2l-6,1l-5,4l-3,5l-4,1l-3-2l2-5l7-9l5-2Z\" fill=\"#97C97B\"/><path d=\"M58,39l10,0l0,1L57,41Z\" fill=\"#FFFFFF\"/><path d=\"M31,33l8,1l-4,1Z\" fill=\"#B8B8B8\"/><path d=\"M42,37l4,2l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M49,69l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,69l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,68l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,67l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,67l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,65l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M81,41l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,34l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,66l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,68l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M39,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,35l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-084\" viewBox=\"0 0 100 100\"><path d=\"M42,33l18,0l13,4l11,8l5,4l4,4l1,6l-5,3l-9,0l-2-5l-8-7L57,45L44,45L32,50l0,2l-5,2l-2,3l-2,5l-5,5l-6,1L6,65l0-6l6-9l4-2l6-7l3-1l12-6Zm7,5l0,1l9,1l0-2Zm-8,0l-7,3l3,1l5-2Zm24,2l0,2l7,3l-1-3ZM24,47l0,3Zm54,0l0,3l3,3l2,0l-2-4ZM17,55l1,2Zm68,0l0,2l2-1Zm7,0l1,3ZM7,59l0,5l1,0l0-5Z\" fill=\"#F9F9F9\"/><path d=\"M42,31l18,0l0,1L42,32Z\" fill=\"#F7F7F7\"/><path d=\"M44,45l11,0l0,1L44,46Z\" fill=\"#FFFFFF\"/><path d=\"M82,63l7,0l0,1l-7,0Z\" fill=\"#F5F5F5\"/><path d=\"M60,32l5,0l0,1l-5,0Z\" fill=\"#DBDBDB\"/><path d=\"M37,32l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,69l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,46l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,48l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M38,47l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,68l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M71,52l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M68,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,49l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,47l2,1Z\" fill=\"#A5A5A5\"/><path d=\"M42,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,39l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M25,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,33l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-085\" viewBox=\"0 0 100 100\"><path d=\"M47,23l5,0l1,5l2,0l3,9l2,4l3,2l12,3l1,3l-9,2l-6,3l-2,4L55,69l-2,1l-1,4l-5-1l-1-1l0-5l1-2l-3-3l-2-6l-3-2l-3-1l-2-2l-8-2l1-3l7-2l0-2l5,0l1-4l2-1l3-6l2-1Zm7,40l1,2Z\" fill=\"#F7F7F7\"/><path d=\"M76,9l4,0l1,6l2,1l1,4l7,2l0,3l-7,3l-1,4l-2,1l1,4l-7,1l-2-9l-3-1l-2-2l-4-2l0-1l9-3l0-3l2-1l-1-5Zm-1,3l1,3Z\" fill=\"#F2F2F2\"/><path d=\"M20,61l5,1l1,8l7,2l2,1l-1,3l-4,2l-3,3l-3,9l-4,0l-1-6l-4-4l0-2L9,76l0-3l8-3l2-4l-1-4Zm4,5l1,3Z\" fill=\"#F0F0F0\"/><path d=\"M72,65l5,0l2,4l4,2l3,3l-7,3l0,5l-7,1l-1-5l0-1l-4-2l0-3l4-2Z\" fill=\"#F8F7F7\"/><path d=\"M26,21l5,1l1,3l2,0l0,2l-4,4l-4-1l-4-3l0-3l2-1Z\" fill=\"#E9E9E9\"/><path d=\"M49,15l3,0l0,3l-3,0Z\" fill=\"#D3D3D3\"/><path d=\"M49,79l3,0l0,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M63,42l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M46,24l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,65l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M30,51l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,50l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,50l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,44l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,43l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,26l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,71l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,53l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M67,51l3,1Z\" fill=\"#F2F2F2\"/><path d=\"M72,44l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,43l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,20l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M49,19l3,1Z\" fill=\"#8D8D8D\"/><path d=\"M49,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,63l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M40,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,26l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M69,20l2,1Z\" fill=\"#999999\"/><path d=\"M84,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,19l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-086\" viewBox=\"0 0 100 100\"><path d=\"M45,16l9,0l6,3l2,3l0,7l-2,2l6,9l3-3l1-7l7-4l8,0l5,3l3,3l-1,9l-2,1l-3,3l0,10L85,66l0,7l-1,4l-5,2l-9,3l-9,1L36,83L23,81l-7-3l-1-6L11,49l-1-5L7,43l1-2L7,32l3-3l5-2l6,0l6,2l3,5l0,6l4,0l2-5l1-5l0-7l1-3l4-3Zm-6,5l1,2Zm-1,2l0,6l1,0l0-6Zm22,0l0,5l1,0l0-5ZM27,32l1,2Zm43,0l1,3ZM28,34l1,3Zm57,1l1,2Zm0,11l0,8l1,0l0-8ZM13,50l1,3Zm65,4l1,2ZM14,56l0,5l1,0l0-5Zm70,1l-1,3l2,2l0-5Zm-7,2l1,2ZM15,62l0,5l1,0l0-5Zm68,1l1,3Zm-1,3l1,3Zm-7,3l1,2ZM22,71l1,2Zm25,6l0,1l5,0l0-1Z\" fill=\"#E9A23B\"/><path d=\"M45,16l9,0l6,3l2,3l0,7l-2,2l6,9l3-3l1-7l7-4l8,0l5,3l3,3l-1,9l-2,1l-3,3l0,10L85,66l0,7l-1,4l-5,2l-9,3l-9,1L36,83L23,81l-7-3l-1-6L11,49l-1-5L7,43l1-2L7,32l3-3l5-2l6,0l6,2l3,5l0,6l4,0l2-5l1-5l0-7l1-3l4-3Zm-6,5l1,2Zm9,0l-3,2l-1,4l2,5L36,49l0,2L22,41l1-5l-3-3l-6,1l-1,5l3,3l2,0l2,16l3,12l0,4l4,2l18,2l10,0l20-3l1-1l5-33l5-4l-2-5l-4-1l-4,3l0,6L65,49l-2,0L52,31l2-3l0-5l-3-2ZM38,23l0,6l1,0l0-6Zm22,0l0,5l1,0l0-5ZM27,32l1,2Zm43,0l1,3ZM28,34l1,3ZM85,46l0,8l1,0l0-8ZM13,50l1,3Zm1,6l0,5l1,0l0-5Zm70,1l-1,3l2,2l0-5ZM15,62l0,5l1,0l0-5Zm68,1l1,3Zm-1,3l1,3Z\" fill=\"#FDFDFD\"/><path d=\"M24,69l51,0l1,5l-5,2l-7,1L45,78L27,76l-4-2Z\" fill=\"#BD6F29\"/><path d=\"M78,32l6,0l1,6l-5,2l0,6l-1,0l-1-5l-3,0l2-3l-1-4Z\" fill=\"#A76026\"/><path d=\"M16,33l5,1l1,5l0,2l1,2l-4-1l-1,2l0-3l-4,0l-1-3l1-4Z\" fill=\"#AC652C\"/><path d=\"M36,84l25,0l0,1L36,85Z\" fill=\"#FFFFFF\"/><path d=\"M61,83l9,0l0,1l-9,0Z\" fill=\"#F5F5F5\"/><path d=\"M45,14l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M28,83l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,24l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,34l1,0l0,7L6,41Z\" fill=\"#FFFFFF\"/><path d=\"M15,25l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M70,82l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,82l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-087\" viewBox=\"0 0 100 100\"><path d=\"M42,9L58,9l12,6l10,9l3,1l7,10l2,5l-1,5l0,11l-1,3l-4,1l-3,3L73,66l0,2l-4,0l-1,5l0,11l-4,2l-5,3l-7,2L42,90l-9-4l-4-4l0-11l2-4L19,65l-6-4L8,58L6,53l0-7l2-3l0-3l6-11l7-7l8-6l8-5ZM7,47l0,5l1,0l0-5Zm77,0l1,2ZM35,52l4,1Zm25,0l4,1ZM24,59l4,1ZM67,69l1,2ZM30,71l1,2Zm31,4l1,3Z\" fill=\"#F9F2EA\"/><path d=\"M47,14l10,1l0,2l-2,0l2,8l2,1l8,0l0-4l4,1l0,2l2,0l0,2l2,0l4,7l-8-1l-1,5l4,4l7,0l-1-5l2,1l2,4l0,11l-3,4l-9,3L61,61l-2-1l-1,2l-1-7l-1-1L46,53l-1-1l-3,1l-1,4l1,2l-6,2L19,58l-5-6l2-10l5-9l9-10l8-6ZM35,52l4,1Zm25,0l4,1Z\" fill=\"#E27528\"/><path d=\"M82,41l2,1l0,11l-3,4l-9,3L61,61l-2-1l-1,2l-1-7l-1-1L46,53l-1-1l-3,1l-2,4l-1-5l4-2l10,0l4,1l8,0l12,4l4-2l1-1ZM60,52l4,1Z\" fill=\"#703923\"/><path d=\"M49,41l8,0l5,5l-1,5l-8,0l-7-1l-1-5Z\" fill=\"#F9E1C5\"/><path d=\"M31,26l5,0l1,2l0,6l-5,6l-7,1l-2-2l1-4Z\" fill=\"#FDF8F1\"/><path d=\"M58,16l8,3l2,4l-1,4l-8,0l-4-4l0-6Z\" fill=\"#E0CFC0\"/><path d=\"M58,53l12,1l5,2l0,3L63,61l-4-1l-1,2l-1-6Z\" fill=\"#BE936C\"/><path d=\"M71,32l5,0l4,3l1,7l-7,1l-5-5l1-5Z\" fill=\"#EFCEAE\"/><path d=\"M35,53l5,1l0,4l2,1l-6,2l-8-1l-3-2l0-2Z\" fill=\"#C79B70\"/><path d=\"M44,7L56,7l0,1L44,8Z\" fill=\"#F0F0F0\"/><path d=\"M69,73l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,91l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M25,67l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M92,45l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,66l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M53,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,84l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M75,66l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,59l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M87,59l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M60,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-088\" viewBox=\"0 0 100 100\"><path d=\"M34,8l9,2l3,3l6,2l7-6l3-1L72,8l1,2l4,2l3,5l0,5l3,1l3,2l4,2L89,45l0,3l-2,1l0,12L86,79l-4,4l-7,3L62,90l-3,1L46,91L21,86l-5-2l-2-3L12,59l0-10L9,48L8,46L8,31l2-2l4-3l6-3l1-7l4-4Zm44,9l0,5l1,0l0-5ZM21,18l1,4Zm7,2l1,2Zm43,0l1,2Zm2,9l4,1ZM9,31L9,45l1,0l0-14Zm73,2l0,6l1,0l0-6ZM20,46l0,1l5,0l0-1Zm65,3l0,11l1,0l0-11ZM13,52l0,6l1,0l0-6Zm1,9l0,7l1,0l0-7Zm70,2l0,15l1,0l0-15ZM15,71l0,9l1,0l0-9Zm27,3l0,6l1,0l0-6ZM27,80l4,1Z\" fill=\"#7D3440\"/><path d=\"M34,8l9,2l3,3l6,2l7-6l3-1L72,8l1,2l4,2l3,5l0,5l3,1l3,2l4,2L89,45l0,3l-2,1l0,12L86,79l-4,4l-7,3L62,90l-3,1L46,91L21,86l-5-2l-2-3L12,59l0-10L9,48L8,46L8,31l2-2l4-3l6-3l1-7l4-4Zm0,6l-5,4l-1,7l3,3L20,31l-2,0l0,4l-1,1l0,8l1,2l2,0l1,15l1,0l0-13l11,2l7,0l1,31L25,78l0,2l13,3l14,2l7-1l18-6l2-21l0-12l3-1l1-5l0-8l-6-2l-9,0l4-7l-2-6l-3-2l-6,1l-5,5l-4,5l0,3l-3-1l-6-9l-5-4Zm44,3l0,5l1,0l0-5ZM21,18l1,4ZM9,31L9,45l1,0l0-14ZM85,49l0,11l1,0l0-11ZM13,52l0,6l1,0l0-6Zm1,9l0,7l1,0l0-7Zm70,2l0,15l1,0l0-15ZM15,71l0,9l1,0l0-9Z\" fill=\"#FAE5EA\"/><path d=\"M63,14l6,1l2,2l0,8l-3,4l14,1l0,13L64,49l-5,0l-1,1L46,49l-5-2l1-12l5-2l10,1l7,1l8-2L59,34l-4-2l9-3l-3-2l6-5l1-2l-2,0l-2,4L53,29l0-5l7-8Z\" fill=\"#E56185\"/><path d=\"M76,44l3,0l0,12L77,77L66,82l-7,0l0-14l1-17l10-3l3,0l-1-3Z\" fill=\"#D7587A\"/><path d=\"M34,14l5,1l6,5l2,9L33,22l3,3l5,3l0,1l-5,1l8,2l-4,3l0,13L22,48l0,13l-1,0L20,47l-3-3l0-8l2-2l-1-2l13-4l-3-4l2-7Z\" fill=\"#E999AC\"/><path d=\"M43,51l14,1l0,31L44,82l-1-8Z\" fill=\"#F8A5B5\"/><path d=\"M34,14l5,1l6,5l2,9L33,22l3,3l5,3l0,1l-5,1l8,2l-2,2L31,35L18,33l3-2l10-3l-3-4l2-7Z\" fill=\"#B65768\"/><path d=\"M63,14l6,1l2,2l0,8l-3,4l14,1l0,10l-1,0l0-8l-7,1L59,34l-4-2l9-3l-3-2l6-5l1-2l-2,0l-2,4L53,29l0-5l7-8Z\" fill=\"#C95E72\"/><path d=\"M47,33l10,1l1,2L57,50L46,49l-5-2l1-12Z\" fill=\"#F5ADBF\"/><path d=\"M58,37l1,0l0,12l13-3l1,2L63,51l-3,0l0,17L59,82l4,1l-6,2L46,84l-2-2l13,1l0-31l-6,0l1-2l6,0Z\" fill=\"#7D2A3C\"/><path d=\"M34,14l5,1l6,5l2,9L33,22l-1-5Z\" fill=\"#D15F73\"/><path d=\"M67,26l2,1l-1,2l14,1l0,10l-1,0l0-8l-7,1L59,34l-4-2l9-3Z\" fill=\"#B25568\"/><path d=\"M58,53l1,0l0,29l4,1l-6,2L46,84l-2-2l13,1l0-19Z\" fill=\"#6D2836\"/><path d=\"M29,30l7,0l8,2l-2,2L31,35L18,33l3-2Z\" fill=\"#C26E7E\"/><path d=\"M90,29l1,0l0,15l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M50,92l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,6l7,1L37,8Z\" fill=\"#FFFFFF\"/><path d=\"M62,6l7,0l0,1L62,7Z\" fill=\"#FFFFFF\"/><path d=\"M21,87l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,90l5,0l0,1l-5,0Z\" fill=\"#C1B7B7\"/><path d=\"M70,87l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,24l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M59,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-089\" viewBox=\"0 0 100 100\"><path d=\"M60,13l8,1l5,4l2,0l3,6l0,4l5,0l0,2l7,5l2,1l-1,3l0,14l-4,2l-4,5l-2,2l1,3l0,7l-3,6l-4,2l-5,4l-6,2l-9-1L44,85l-3,1l-7,0l-8-4l-5-3l-2-4l0-13l-2-1l-3-2l-3-3L8,54L6,49l0-8l2-2l1-4l10-5l2,0l2-9l2-3l7-3l2-1l9,0l6,4l7-4ZM23,23l1,3Zm53,2l1,3ZM45,26l1,3Zm23,0l1,2ZM53,28l1,3ZM30,29l1,3Zm14,6l1,2Zm32,1l4,1ZM7,42l0,6l1,0l0-6Zm77,1l1,2ZM46,44l0,1l8,0l0-1Zm9,1l1,2l2-1Zm8,6l1,3l0-3ZM31,57l0,3Zm37,0l1,2Zm10,3l1,2ZM20,61l1,2Zm8,1l1,2Zm-1,3l0,5l1,0l0-5Zm53,0l0,6l1,0l0-6Zm-8,1l1,4Zm-1,5l1,2l1-2Zm-2,3l1,2l1-2ZM30,75l0,2l2-1Zm16,1l0,1l8,0l0-1ZM34,78l0,1l9,0l0-1Zm23,0l0,1l8,0l0-1Z\" fill=\"#FBFCFC\"/><path d=\"M45,45l10,0l6,4L71,61l1,5l-1,8l-2,0l0,2l-4,2l-8,0l-3-1l-8,0l-3,1l-9,0l-5-4l-1-2l0-7l2-5l6-8l7-6Z\" fill=\"#357DBF\"/><path d=\"M60,20l5,1l3,3l1,8l-2,4l-5,3l-5-1l-3-3l0-10Z\" fill=\"#3875AD\"/><path d=\"M38,20l6,3l2,9l-2,5l-3,3l-7-2l-4-6l1-3l2,0l0-5l-1-2Z\" fill=\"#326FA6\"/><path d=\"M80,36l4,4l0,8l-5,5l-5,0l-4-5l1-7l4-4Z\" fill=\"#326EA6\"/><path d=\"M19,38l6,0l4,5l0,8l-4,3l-6-1l-4-5l0-6Z\" fill=\"#3972A6\"/><path d=\"M33,12l10,0l0,1L32,14Z\" fill=\"#FFFFFF\"/><path d=\"M44,85l11,0l0,1L44,86Z\" fill=\"#FFFFFF\"/><path d=\"M64,86l3,1l-2,1l-6,0l0-1Z\" fill=\"#FFFFFF\"/><path d=\"M92,39l1,0l0,9l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,64l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,87l7,0l0,1l-7,0Z\" fill=\"#CECECE\"/><path d=\"M70,84l2,1l-5,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,29l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,86l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M64,12l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,12l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,11l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,55l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M88,33l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M86,31l2,0l-1,2Z\" fill=\"#A9A9A9\"/><path d=\"M84,29l2,0l-1,2Z\" fill=\"#8D8D8D\"/><path d=\"M71,16l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M32,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,16l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M69,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-090\" viewBox=\"0 0 100 100\"><path d=\"M47,10l6,1l6,3l7,13l0,2l4,1l0,1l15,2l6,2l1,3l-1,6l1,3l-4,3l-6,5l-2,4l-1,4l2,9l0,12l-1,2l-4,1l-6,1l-7-2l-3-1l-1-2l-7-1l-1-3l-4,2L33,89l-7,0l-4-3l-2,0l-1-3l1-16l2-3l0-3l-6-4l-4-2L7,49L6,42l3-3l14-5l5-1l0-2l3-1l7-14l6-4Zm0,7l4,1Zm5,2l1,2Zm6,11l1,2ZM39,31l1,2Zm22,6l0,1l12,0l0-1Zm12,1l0,1l6,0l0-1Zm7,1l4,1Zm4,1l1,2ZM7,43l1,4Zm7,1l1,2Zm6,7l1,2l2-1Zm52,2l1,2l1-2Zm-2,2l-1,2l3-1ZM28,57l2,2l0-2Zm42,7l1,2Zm8,3l1,3ZM21,68l0,6l1,0l0-6Zm58,5l1,2ZM20,77l0,6l1,0l0-6Z\" fill=\"#CFE8F4\"/><path d=\"M70,30l11,0l0,1L70,31Z\" fill=\"#F3F3F3\"/><path d=\"M67,88l7,1l0,1l-7-1Z\" fill=\"#CFCFCF\"/><path d=\"M26,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M81,76l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M92,38l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,32l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M16,34l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,31l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M47,8l4,1Z\" fill=\"#AFAFAF\"/><path d=\"M24,88l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,86l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,86l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M56,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,52l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M11,36l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-091\" viewBox=\"0 0 100 100\"><path d=\"M64,13l11,0l7,1l3,5l4,2l3,5l1,4l0,10L90,50l-3,4l-2,4l-5,7l-3,1l-1,4l-9,9l-4,1L53,87l-8,0l0-2l-9-6l-3,0l0-2l-3-1l-2-4l-8-7l-4-2l-6-9L7,47L6,43l0-8l4-10l10-7l2,0l1-2l4-1l8,0l13,6l4-1l7-5Zm3,6l0,1l5,0l0-1ZM27,22l4,1Zm50,0l1,2l2-1Zm3,2l1,2ZM55,26l1,2l1-2Zm35,0l1,2ZM53,28l1,2l1-2Zm29,0l1,2ZM17,30l-1,2l2,0Zm74,1l0,9l1,0l0-9Zm-8,1l0,8l1,0l0-8ZM8,33l1,2Zm40,1l1,2l2-2ZM7,36l0,6l1,0l0-6Zm8,0l0,6l1,0l0-6Zm75,5l1,4ZM8,43l1,3Zm72,3l1,2Zm8,2l1,2ZM77,52l1,2ZM21,54l0,2l2-1Zm54,1l-1,2l2,0ZM23,57l2,4l0-3Zm50,0l1,2Zm-3,4l0,3ZM28,62l0,2l2-1Zm3,3l0,2l2-1ZM52,78l-2,2l4-1Z\" fill=\"#FEFEFE\"/><path d=\"M27,13l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,11l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M49,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,20l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M57,14l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,11l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,85l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M59,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,12l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-092\" viewBox=\"0 0 100 100\"><path d=\"M47,9l9,1l4,8l6-3l6,0l4,2l1,4l-2,3l3,1l6,1l4,2l0,6l-6,4l-1,1l12,4l-1,5l0,3l-6,2l1,4l3,3l0,8l-5,2L75,69l0,3l2,2l0,7l-2,2L65,83l-3-3l-2,0l-3,8l-3,2l-9,0l-4-6l0-3l-4,1l-4,3l-6-1l-4-2l0-9l-6,0l-6-3l0-7l1-2l5-2l1-1l-8-3L8,53l0-5l5-4l5-1l-6-5l-2-1l1-7l5-2l7,0l1-1l0-10l5-2l5,1l5,4l2,0l0-6l3-4Zm-5,6l1,3Zm15,1l1,3Zm17,2l1,2ZM23,29l4,1ZM11,32l1,4ZM57,44l1,2ZM80,54l1,2l3-1Zm8,7l0,6l1,0l0-6ZM25,70l-2,2l2,0l1,2l1-4Zm-1,5l0,6l1,0l0-6Zm51,0l0,5l1,0l0-5ZM42,82l1,2Z\" fill=\"#F4EDDE\"/><path d=\"M45,25l8,0l9,3l8,7l3,5l1,4l0,9l-2,6l-4,6l-6,5l-3,2L48,73l-9-2l-9-6l-5-9l0-12l5-10l9-7ZM57,44l1,2Z\" fill=\"#F6D24C\"/><path d=\"M45,25l8,0l9,3l8,7l3,5l1,4l0,9l-2,3L71,42l-4-7l-6-5l-8-2l-8,0l-8,3l-5,4l-4,7l0,14l5,8l5,4l5,2l12,0l9-4l6-7l1,2l-7,8l-5,3L48,73l-9-2l-9-6l-5-9l0-12l5-10l9-7Z\" fill=\"#704D23\"/><path d=\"M26,54l3,4l4,6l5,4l5,2l12,0l9-4l6-7l1,2l-7,8l-5,3L48,73l-9-2l-9-6l-4-6Z\" fill=\"#62401A\"/><path d=\"M23,18l1,0l0,9l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M65,84l8,0l0,1l-8,0Z\" fill=\"#DFDFDF\"/><path d=\"M78,23l5,0l1,2l-6-1Z\" fill=\"#FFFFFF\"/><path d=\"M79,71l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M83,39l6,0l0,1l-6,0Z\" fill=\"#D4D4D4\"/><path d=\"M66,13l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,48l1,0l0,5L6,53Z\" fill=\"#E5E5E5\"/><path d=\"M16,26l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,7l5,0l0,1L47,8Z\" fill=\"#FFFFFF\"/><path d=\"M48,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,86l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,80l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,73l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,65l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M14,58l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M15,41l2,2l-3-1Z\" fill=\"#D2D2D2\"/><path d=\"M86,53l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M7,46l2,1L7,48Z\" fill=\"#DDDDDD\"/><path d=\"M29,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,74l2,1Z\" fill=\"#000000\"/><path d=\"M15,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,69l2,1Z\" fill=\"#000000\"/><path d=\"M12,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,41l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M21,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,27l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M76,24l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M64,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-093\" viewBox=\"0 0 100 100\"><path d=\"M46,8L59,8l10,4l4,2l-1,7l0,3L61,26l-1,3l-5,5l-2,3l-2,0l1,7l-1,3l2,0l5,7l2,2l3,2l7,1l8-3l3-2l9,1l1,3l-1,5l1,5l-4,6l-4,4l-8,6l-7,4L58,91L47,91l-9-2l-9-3l-4-2l-2-4l-6-5l-4-4L9,63l1-7l0-12L9,38l6-12l3,1l-1-3l5-3l4-5l1-2l5-1l0-2l6-1ZM10,39l1,2Zm40,2l1,2ZM18,59l1,2Zm-8,1l1,2Zm79,5l1,2ZM23,69l1,2Zm55,1l-2,3l3-1Z\" fill=\"#D4C3E7\"/><path d=\"M46,6L60,6l0,1L46,7Z\" fill=\"#FFFFFF\"/><path d=\"M47,92l11,0l0,1L47,93Z\" fill=\"#FFFFFF\"/><path d=\"M8,45l1,0L9,56L8,56Z\" fill=\"#FFFFFF\"/><path d=\"M61,26l7,0l0,1l-7,0Z\" fill=\"#F7F7F7\"/><path d=\"M35,89l5,1l-3,1Z\" fill=\"#CDCDCD\"/><path d=\"M73,56l2,1l-5,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,91l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,16l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M81,52l4,1Z\" fill=\"#888888\"/><path d=\"M42,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,57l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,56l3,1Z\" fill=\"#949494\"/><path d=\"M75,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,53l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M68,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-094\" viewBox=\"0 0 100 100\"><path d=\"M72,16l7,0l6,4l6,6l1,9l-8,8l0,2l-6,5l-3,3l-1,3l-4,2l-1,4l-4,3l-5,5l-1,3l-4,2l-7,7l-5,2l-7-1L26,75l-4-3l-2-1l-1-4l-4-3l-3-2l-1-4L8,57L6,53l0-6l4-4l8-6l1-1l9,0l8,7l3,1l0,2l5-1l1-4l4-2l0-3l4-1l2-3l1-3l4-2l8-8ZM83,31l1,2ZM74,41l-2,4l3-2Zm-4,5l-3,3l1,2l3-3ZM7,48l0,5l1,0l0-5Zm24,0l2,4l4,3l-2-4Zm33,5l-1,2l2,0ZM17,54l2,4l2,1l-2-4Zm20,1l0,2l2-1Zm25,0l-1,2l2,0Zm-2,2l-1,2l2,0Zm-2,2l1,2ZM22,60l1,3l0-3Zm3,3l1,2Zm29,1l-3,3l1,2l3-3ZM34,73l2,2l0-2Zm12,0l-2,3l3-1Zm-8,3l0,1l6,0l0-1Z\" fill=\"#FBFCFB\"/><path d=\"M74,22l4,1l6,5l-1,5L73,43L64,54L52,67l-7,8l-1,1l-6,0l-2-1l0-2l-4-2l-6-5l-3-5l-6-7l-2,0l-1-5l8-7l4,2L37,55l0,2l5,1l8-11l2-1l1-3l2,0l2-4l2,0l2-4L71,24Z\" fill=\"#63AF52\"/><path d=\"M19,34l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M92,26l1,0l0,7l-1,0Z\" fill=\"#D3D3D3\"/><path d=\"M76,14l5,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,58l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M51,34l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,32l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M90,24l2,0l-1,2Z\" fill=\"#E9E9E9\"/><path d=\"M88,22l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M86,20l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M72,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,16l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-095\" viewBox=\"0 0 100 100\"><path d=\"M24,9l7,1l6,2L48,23l3,1L61,14l7-5l9,0l5,3l2,0l2,4l3,1l1,3l2,1l1,6l-1,3l-4,0l-2,4L72,48l4,5l8,7l6,4l2,5l0,7l-8,9l-3-1l-1,3l-6,2l-7-1l-6-4l-5-5l-4-2l-5-4L32,88l-3,2l-6,0l-8-6l-5-4L7,78l1-8l1-5l5-3L25,51l-4-6l-6-7l-4-1l-1-3L7,31l2-1L8,24L7,22l3-3l4-5l4-2ZM91,24l1,2Zm-1,3l1,2Z\" fill=\"#CE3637\"/><path d=\"M24,9l7,1l6,2L48,23l3,1L61,14l7-5l9,0l5,3l2,0l2,4l3,1l1,3l2,1l1,6l-1,3l-4,0l-2,4L72,48l4,5l8,7l6,4l2,5l0,7l-8,9l-3-1l-1,3l-6,2l-7-1l-6-4l-5-5l-4-2l-5-4L32,88l-3,2l-6,0l-8-6l-5-4L7,78l1-8l1-5l5-3L25,51l-4-6l-6-7l-4-1l-1-3L7,31l2-1L8,24L7,22l3-3l4-5l4-2Zm1,6l-8,7l-3,3l1,5L33,48l-1,4L15,69l-1,6l8,7l3,2l4-1L39,73l2-1l3-5l4-3l4,2L68,81l2,2l5-1l6-5l3-4l-1-4l-7-7l-1-3l-2,0l0-2l-5-3l-3-3l0-5L84,27l-1-5l-8-7l-7,1L51,33l-5-1L32,18l-4-3Zm66,9l1,2Zm-1,3l1,2Z\" fill=\"#FBFAFA\"/><path d=\"M25,15l4,1l10,9l7,7l5,1L68,16l2,0l-2,4l-7,8L50,38l-4-2l-8-7l0-2l-4-2l-7-7l-3-1Zm45,0l4,1Z\" fill=\"#8C292C\"/><path d=\"M23,91l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M92,69l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M24,7l5,0l0,1L24,8Z\" fill=\"#FFFFFF\"/><path d=\"M70,90l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,50l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M18,42l2,2l-2,0Z\" fill=\"#8D8D8D\"/><path d=\"M14,38l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-096\" viewBox=\"0 0 100 100\"><path d=\"M48,9l11,1l10,3l11,8l5,3l6,10l1,7l0,20L86,73l-3,2l-1,3l-5,2l-2,4l-5,1L60,89l-6,1L44,90l-8-2L24,82l-8-6l-5-5L7,62L6,58L6,44L9,34l5-8l4-2l9-8l10-5ZM43,27L33,32l0,3l-4,5l-4,8l0,6l3,3l4,7l0,3l9,5l2,1l13,0l8-4l5-6l2-7l0-13l-2-7l-3-1l1-2L57,27Zm46,7l1,3ZM8,40l1,2Zm19,1l1,2ZM7,45L7,57l1,0L8,45Zm65,0l0,9l1,0l0-9ZM27,57l1,2Zm63,1l1,2ZM8,60l1,2Zm2,5l1,2Z\" fill=\"#519BD4\"/><path d=\"M48,9l11,1l10,3l11,8l5,3l6,10l1,7l0,20L86,73l-3,2l-1,3l-5,2l-2,4l-5,1L60,89l-6,1L44,90l-8-2L24,82l-8-6l-5-5L7,62L6,58L6,44L9,34l5-8l4-2l9-8l10-5Zm-3,6l-8,2l-9,5l-8,8L15,40l-1,4l0,14l4,10l7,8l10,6l7,2l15,0l10-4l7-4l6-8l4-8l1-3l0-16l-4-9l-5-7l-9-6L56,15ZM89,34l1,3ZM8,40l1,2ZM7,45L7,57l1,0L8,45ZM90,58l1,2ZM8,60l1,2Zm2,5l1,2Z\" fill=\"#F7F8F8\"/><path d=\"M45,15l11,0l11,4l6,4l5,4l5,8l2,6l0,16l-4,9l-4,6l-5,5l-9,5l-9,1l4-2l10-4l8-7l6-12l1-4l0-10L79,33l-8-9L61,19l-3-1L44,18L34,21l-8,6l-6,7l-3,8l0,18l5,9l8,7l11,5l12,2l0,1L42,84L31,80l-9-7l-6-9l-2-6l0-14l4-11l9-10l7-5l5-2Z\" fill=\"#2C537E\"/><path d=\"M60,17l5,1l8,5l5,4l5,8l2,6l0,16l-4,9l-4,6l-5,5l-9,5l-9,1l4-2l10-4l8-7l6-12l1-4l0-10L79,33l-8-9L60,18Z\" fill=\"#214772\"/><path d=\"M92,41l1,0l0,16l-1,0Z\" fill=\"#E7E7E7\"/><path d=\"M43,28l14,0l0,1L43,29Z\" fill=\"#6491A3\"/><path d=\"M43,71l13,0l0,1L43,72Z\" fill=\"#82A0CA\"/><path d=\"M44,91l10,0l0,1L44,92Z\" fill=\"#EEEEEE\"/><path d=\"M54,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M38,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,87l5,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,11l4,1l-5,1Z\" fill=\"#E9E9E9\"/><path d=\"M37,9l6,0l0,1l-6,0Z\" fill=\"#D4D4D4\"/><path d=\"M53,8l6,0l0,1L53,9Z\" fill=\"#FFFFFF\"/><path d=\"M27,85l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M28,13l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,9l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,8l5,0l0,1L43,9Z\" fill=\"#FFFFFF\"/><path d=\"M48,7l5,0l0,1L48,8Z\" fill=\"#FFFFFF\"/><path d=\"M60,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,69l3,1Z\" fill=\"#4663A9\"/><path d=\"M38,69l3,1Z\" fill=\"#468DD4\"/><path d=\"M40,29l3,1Z\" fill=\"#337193\"/><path d=\"M15,24l2,1l-2,1Z\" fill=\"#AAAAAA\"/><path d=\"M17,22l2,1l-2,1Z\" fill=\"#BFBFBF\"/><path d=\"M19,20l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,70l2,1Z\" fill=\"#526CA5\"/><path d=\"M41,70l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M61,68l2,1Z\" fill=\"#7FAAAA\"/><path d=\"M35,67l2,1Z\" fill=\"#3F3F7F\"/><path d=\"M35,32l2,1Z\" fill=\"#2A5555\"/><path d=\"M61,31l2,1Z\" fill=\"#557FAA\"/><path d=\"M59,30l2,1Z\" fill=\"#2A5555\"/><path d=\"M38,30l2,1Z\" fill=\"#2A9494\"/><path d=\"M57,29l2,1Z\" fill=\"#338CA5\"/><path d=\"M76,17l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M24,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-097\" viewBox=\"0 0 100 100\"><path d=\"M53,21l7,1l9,5l2,1l4,4l11,7l5,3l2,2l0,8l-5,3l-9,8l0,2l-7,3l-2,4l-4,1l-7,5l-8-1l-4-2l-2-4l-1-5l-9,0L18,70l-5,0L9,67L7,67L6,63L6,46l3-6l16-4l9-1l14,0l-1-1L34,34l0-1l11,0l1-7l3-3Zm-7,8l1,3ZM91,45l0,6l1,0l0-6ZM7,47L7,63l1,0L8,47Zm77,1l1,2ZM50,57l4,1ZM8,64l1,2Zm36,0l4,1Zm2,4l1,2Z\" fill=\"#DB732E\"/><path d=\"M53,21l7,1l9,5l2,1l4,4l11,7l5,3l2,2l0,8l-5,3l-9,8l0,2l-7,3l-2,4l-4,1l-7,5l-8-1l-4-2l-2-4l-1-5l-9,0L18,70l-5,0L9,67L7,67L6,63L6,46l3-6l16-4l9-1l14,0l-1-1L34,34l0-1l11,0l1-7l3-3Zm1,6l-1,1l1,11L31,41L15,44l-1,2l0,17l5,1l13-3l22-3l0,7l-1,3l1,4l5-1l2-1l0-2l5-2l4-3l0-2l5-2l10-9l-1-4L70,35L57,27Zm-8,2l1,3ZM91,45l0,6l1,0l0-6ZM7,47L7,63l1,0L8,47ZM8,64l1,2Zm36,0l4,1Zm2,4l1,2Z\" fill=\"#FBFBFB\"/><path d=\"M26,34l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,66l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,68l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M13,71l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,70l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M15,36l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M20,35l5,0l0,1l-5,0Z\" fill=\"#CCCCCC\"/><path d=\"M53,19l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,74l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M54,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,69l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M9,67l2,2L9,69Z\" fill=\"#BFBFBF\"/><path d=\"M32,67l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,55l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M90,53l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M59,78l2,1Z\" fill=\"#555555\"/><path d=\"M51,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,68l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,36l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M78,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,31l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M71,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,20l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-098\" viewBox=\"0 0 100 100\"><path d=\"M45,8L57,8l7,2l6,3l1,2l0,8L63,54L59,66l-4,3l4,2l2,4l0,6l-6,8l-6,2L39,91l-7-5l-2-1l0-13l4-4l-3-3l0-46l3-7l4-2Zm24,7l0,7l1,0l0-7ZM33,16l1,3Zm-1,4l0,44l1,0l0-44Zm36,3l1,2ZM39,26l1,2Zm28,2l1,3Zm-1,4l1,2Zm-1,3l-1,3l2,1Zm-1,5l1,2Zm-1,3l-1,3l2,1ZM39,47l1,2Zm15,1l1,2l1-2Zm7,4l1,2ZM38,53l1,2Zm14,3l1,2Zm-2,6l1,2Zm0,11l1,2Zm1,2l1,4Zm8,0l0,5l1,0l0-5ZM41,84l0,1l7,0l0-1Z\" fill=\"#F8F9F9\"/><path d=\"M48,14l9,1l5,2L61,31l-2,1L57,42L54,53L50,64l-4,1l-6-2l-1-8l0-21l1-18l3-1Z\" fill=\"#E3BF41\"/><path d=\"M43,71l6,1l2,3l0,6l-3,3l-8,0l-3-5l1-5Z\" fill=\"#D4B13E\"/><path d=\"M45,6L57,6l0,1L45,7Z\" fill=\"#F0F0F0\"/><path d=\"M40,92l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,74l1,0l0,9l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M57,7l5,0l0,1L57,8Z\" fill=\"#DDDDDD\"/><path d=\"M40,7l5,0l0,1L40,8Z\" fill=\"#DBDBDB\"/><path d=\"M49,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-099\" viewBox=\"0 0 100 100\"><path d=\"M47,8L60,9l8,4l5,2l6,9l1,5l-1,3l0,6l1,5l-4,7l-2,1l-4,4l-4,2l-4,3l-1,7l-1,3l2,4l0,9l-4,6l-4,1l-2,1l-9,0l-5-3l-4-2l-2-4l1-9l2-4l-2-2l0-11l2-6l-5,0l0-2l-6-2l-4-2l-1-6l-2,0l0-7l6-12l5-5l4-1l9-4ZM19,29l1,2Zm20,4l1,2Zm7,2l4,1Zm-8,1l1,2Zm7,2l0,3l2-2Zm33,2l1,2ZM36,47l3,2l0-2Zm-1,7l1,2Zm-1,2l0,10l1,0l0-10Zm7,5l1,2Zm17,2l2,3l0-3ZM34,73l1,2Zm26,1l1,2Zm-7,1l1,2ZM33,76l0,5l1,0l0-5Zm27,4l1,2Z\" fill=\"#F8F7F8\"/><path d=\"M47,14l9,1l10,5l0,2l2,0l3,5l1,10L68,48l-7,4l-6,5l-3,9l-3,1l-7-1l0-11l6-8l7-8l0-6l-3-3l-6-1l-4,1l0,2l-2,1l-2,7l-7,1l-5-3l0-8l2-5l2,0l2-4l8-5Z\" fill=\"#DC7D98\"/><path d=\"M45,72l5,0l4,5l-1,4l-4,4l-5-1l-3-3l1-7Z\" fill=\"#CD6B88\"/><path d=\"M80,29l1,0l0,11l-1,0Z\" fill=\"#D4D4D4\"/><path d=\"M43,92l9,0l0,1l-9,0Z\" fill=\"#E2E2E2\"/><path d=\"M47,6l7,0l0,1L47,7Z\" fill=\"#B9B9B9\"/><path d=\"M54,7l6,0l0,1L54,8Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l6,0l0,1L41,8Z\" fill=\"#FFFFFF\"/><path d=\"M40,91l3,1Z\" fill=\"#949494\"/><path d=\"M27,48l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,11l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M62,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-100\" viewBox=\"0 0 100 100\"><path d=\"M66,8l9,1l4,4l0,5l-3,1l-1,6l-5,8l3,2l5,4l2,1l0,6l-3,3l-2,4l-2,0l-2,4l-4,2l-1,4l-4,2l-5,6l-2,4l-4,2l-5,6l-1,2l-5,5l-9,1l-5-2l0-10l2-5l1-1l3-10l-1-3l-7-2l-4-2l0-7L36,13l3-3l3-1Zm11,6l1,3ZM31,26l1,2ZM56,39l-1,2l2,0Zm22,2l1,4ZM31,53l0,1l5,0l0-1Z\" fill=\"#F8F8F8\"/><path d=\"M62,16l6,0L65,26L58,36l-2,4l2,1l0,2l10-1l0,2l4-1l-2,4L60,58l-7,8l-4,2L38,80l-3,0l3-10l0-2l2,0l1-6l2,0l1-5l1-4l-9,1l-4-2l7-15l6-16l2-4Z\" fill=\"#F1C367\"/><path d=\"M43,17l2,0l0,7L40,37l-2,4l-5,2l2-5l0-5l3,0l0-5l3-5Z\" fill=\"#B0C7DA\"/><path d=\"M71,43l0,3L60,58l-7,8l-1-3L65,48l3-4Z\" fill=\"#8C8FA3\"/><path d=\"M63,42l5,0l-1,4L58,57L47,70l-1-3l7-8l9-11l4-4Z\" fill=\"#DF8163\"/><path d=\"M42,7L66,7l0,1L42,8Z\" fill=\"#FBFBFB\"/><path d=\"M31,92l6,0l0,1l-6,0Z\" fill=\"#F0F0F0\"/><path d=\"M25,60l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M25,82l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M59,68l0,3l-2-1Z\" fill=\"#EAEAEA\"/><path d=\"M69,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,66l1,2l-2-1Z\" fill=\"#AAAAAA\"/><path d=\"M66,6l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-101\" viewBox=\"0 0 100 100\"><path d=\"M45,8L59,9l6,3l3,5l8,2l5,3l2,1l2,5l3,8l-1,7l-7,7l2,2l0,9l-3,5l-4,2l-1,9l-3,5l-3,1l-2,4l-5,1L51,91l-7-1l-8-2l-9-5l-4-2l-2-4l0-6l4-2l-5-3l-3-3l1-8l-1-4l3-2l-6-2l-3-5l0-6l3-8l3-3l8-5l0-2l7-1l2-4l5-3Zm20,7l1,2ZM59,28l1,2l1-2Zm17,1l1,2ZM14,30l1,2Zm7,1l1,2Zm64,2l1,2ZM12,36l0,5l1,0l0-5Zm74,0l1,3Zm-7,1l1,2ZM13,42l1,2Zm16,4l1,2l2-2Zm41,3l0,2l2-1Zm10,4l0,8l1,0l0-8ZM72,71l0,6l1,0l0-6ZM22,72l1,4Z\" fill=\"#F1C8D4\"/><path d=\"M31,72l5,0l5,1l0,2l2,0l2,5l5,1l5-6l3,0l0-2l7-1l1,4l-5,5l-6,3L39,83l-4-3l-6-3l1-4Z\" fill=\"#6A9548\"/><path d=\"M48,35l5,1l4,4l-1,7l-4,2l-6,0l-4-4l0-5l4-4Z\" fill=\"#C3954C\"/><path d=\"M31,72l5,0l5,1l0,2l2,0l2,5l2,1l0,2l-8,0l-4-3l-6-3l1-4Z\" fill=\"#78A652\"/><path d=\"M48,7L59,7l0,1L48,8Z\" fill=\"#E7E7E7\"/><path d=\"M38,90l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M46,92l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M53,90l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,6l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,91l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M44,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,89l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M36,89l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M61,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,17l2,1Z\" fill=\"#AAAAAA\"/></symbol><symbol id=\"icon-102\" viewBox=\"0 0 100 100\"><path d=\"M77,8l7,1l4,3l2,2l1,11l0,33L90,73l-4,6l-5,2l-6,3L64,84l-8-3l-1-2l-3-3L51,63l3-5l2-1l2-2l9-4l0-9L55,44l-3,2l-3,1l0,32l-3,5l-2,1l-2,2l-5,3l-4,1L22,91l-6-3l-5-4L9,83l1-4l0-7L9,68l4-4l12-8l4-1L28,24l0-3l2-1l3-1l23-6Zm11,6l0,9l1,0l0-9ZM77,15l4,1ZM64,18l4,1Zm25,8l0,31l1,0l0-31Zm-8,7l0,15l1,0l0-15ZM57,35l4,1ZM35,36l0,27l1,0l0-27Zm11,2l4,1Zm-6,4l0,15l1,0l0-15Zm29,0l0,7l1,0l0-7ZM47,46l0,11l1,0l0-11Zm34,4l1,2ZM69,57l0,1l5,0l0-1Zm13,3l1,2ZM52,63l1,2ZM41,68l1,2Zm18,0l1,2Zm22,0l1,2ZM47,76l1,2Zm19,1l0,1l7,0l0-1ZM25,84l0,1l5,0l0-1Z\" fill=\"#F9F9F9\"/><path d=\"M49,58l1,0l1,13l-2,4Z\" fill=\"#DCDCDC\"/><path d=\"M62,84l16,0l-2,2L63,86Z\" fill=\"#FFFFFF\"/><path d=\"M22,92l11,0l0,1L22,93Z\" fill=\"#FFFFFF\"/><path d=\"M8,72l1,0l0,7L8,79Z\" fill=\"#FFFFFF\"/><path d=\"M52,12l4,1l-6,1Z\" fill=\"#C8C8C8\"/><path d=\"M55,44l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,11l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M36,16l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,6l5,0l0,1L77,7Z\" fill=\"#FFFFFF\"/><path d=\"M73,7l4,1Z\" fill=\"#A5A5A5\"/><path d=\"M12,85l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,56l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,50l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,45l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,43l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,42l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,8l3,1Z\" fill=\"#888888\"/><path d=\"M33,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,81l2,1Z\" fill=\"#909090\"/><path d=\"M18,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,57l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M60,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-103\" viewBox=\"0 0 100 100\"><path d=\"M32,16l7,1l8,15l-1,4l3,1l3,6l0,10l-4,1l-7,4l-6,0l-6-5l-4-3l-1-4l-8-8l-3-1l-1-7l1-3l8-4l8-6Z\" fill=\"#F7F7F7\"/><path d=\"M69,11l7,1l8,6l7,5l2,1l0,5l-4,4l-8,6l-9,9l-6,0l-9-7l-3-1l0-6l6-12l4-9l4-1ZM91,25l1,3ZM55,35l1,4Z\" fill=\"#FBFBFB\"/><path d=\"M76,54l6,0l6,3l3,9l0,8l-5,3L76,81l-6,6l-6,0l-8-8l-3,0l-3-4l3-6l7-6l9-6Zm11,4l1,3Z\" fill=\"#F9F9F9\"/><path d=\"M19,56l6,1l10,5l3,0l4,4l0,6l-3,6l-4,4l-3,2l-9,0l-3-4l-2-2L8,74L6,72l1-6l6-9ZM40,67l1,4ZM7,68l1,3Zm31,6l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M30,24l5,2l8,18l1,3l-1,3l-5,1l-6-5l-7-8l-3-3l0-6l2,0l4-4Z\" fill=\"#5FA0CE\"/><path d=\"M70,18l5,1l3,2l0,2l6,2l-1,4l-3,3l-2,0l-1,3l-2,0l0,2l-2,0l-1,3l-4,2l-5-4l1-7l3-5Z\" fill=\"#B9BA4C\"/><path d=\"M77,60l4,1l2,10L73,76l-2,0l-1,3l-5,1l-2-4l-2,0l-1-5l10-8Z\" fill=\"#D76977\"/><path d=\"M19,62l8,2l7,4l-1,5l-3,5l-3,0l0-2l-5-2l-8-4l4-7Z\" fill=\"#CC813C\"/><path d=\"M84,36l2,1l-3,3l-2-1Z\" fill=\"#EFEFEF\"/><path d=\"M68,9l6,0l0,1l-6,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,88l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,49l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,12l4,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,53l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,40l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M15,55l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,85l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M58,82l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,59l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,57l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,56l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,54l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,54l3,1Z\" fill=\"#7F7F7F\"/><path d=\"M75,45l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M77,43l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M56,41l2,2l-2,0Z\" fill=\"#2A2A2A\"/><path d=\"M89,21l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M34,15l3,1Z\" fill=\"#999999\"/><path d=\"M29,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,81l2,1Z\" fill=\"#909090\"/><path d=\"M80,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,58l2,1Z\" fill=\"#D4AAAA\"/><path d=\"M29,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,56l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M45,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,17l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M26,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-104\" viewBox=\"0 0 100 100\"><path d=\"M41,10l18,0l11,4l5,1l2,4l6,5l5,4l4,9l-1,5l0,17l-1,9L82,78l-4,2l-1,3l-4,1l0,2l-7,1l-7,2L42,89L32,86l-7-3l-4-2l-2-4l-3-1l-1-2l-3-3L8,63l1-5L7,58L6,47l1-5l2-1l1-9l4-6l2-1l2-2l7-6l9-5Zm-2,7l4,1ZM77,29l1,2ZM11,33l1,2Zm8,0l1,2Zm71,5l1,2ZM60,40l3,2l0-2Zm2,3l0,3l2-2ZM15,44l1,2Zm21,1l4,1Zm48,0l1,2ZM7,48l1,3Zm77,5l1,2ZM37,56l1,2Zm46,0l1,2ZM38,58l1,3l3,1l0-2Zm20,1l-5,4l5-1l2-3ZM9,60l1,2Zm8,1l1,2Zm25,1l4,1ZM18,63l1,2Zm28,0l0,1l7,0l0-1Zm34,1l-1,2l2,0ZM19,65l1,2Zm69,0l1,2ZM21,68l0,2l2-1ZM46,82l0,1l9,0l0-1Z\" fill=\"#9BC764\"/><path d=\"M41,10l18,0l11,4l5,1l2,4l6,5l5,4l4,9l-1,5l0,17l-1,9L82,78l-4,2l-1,3l-4,1l0,2l-7,1l-7,2L42,89L32,86l-7-3l-4-2l-2-4l-3-1l-1-2l-3-3L8,63l1-5L7,58L6,47l1-5l2-1l1-9l4-6l2-1l2-2l7-6l9-5Zm4,6l-8,2l-9,5l-3,3l0,2l-2,0l0,2l-2,0l-4,9l-2,7l0,9l3,10l3,5l2,0l2,4l9,6l10,3l11,0l8-2l5-2l0-2l4-1l5-4l5-7l3-12l0-8l-3-9l-4-7L67,20L57,16ZM11,33l1,2Zm79,5l1,2ZM7,48l1,3ZM9,60l1,2Zm79,5l1,2Z\" fill=\"#F7F7F7\"/><path d=\"M42,90l17,0l0,1L42,91Z\" fill=\"#ECECEC\"/><path d=\"M92,42l1,0l0,15l-1,0Z\" fill=\"#EAE7E7\"/><path d=\"M63,88l3,1l-7,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l5,0l-4,2L38,9Z\" fill=\"#C1C1C1\"/><path d=\"M55,8l7,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,89l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,10l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M34,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,88l3,1Z\" fill=\"#999999\"/><path d=\"M66,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,18l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M21,18l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,14l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M32,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,12l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M30,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-105\" viewBox=\"0 0 100 100\"><path d=\"M40,8l8,1l3,5l-1,5l3,3l3,7l1,3l7,3l5,1l-2-5l-4-1l1-7l4-4l3-7l3-1l5,1l4,2l0,5l6,4l0,4l2,1l-4,2l0,2l-5,2l0,4l-4,2l-5-1l-2,1l0,5l1,2L62,51l-7,4l1,2L52,67l-2,1l0,7l-2,3l-7,1l-5-2l-2-2l0-7l-3-3l-3-7l-2-4l-4-1l-2-2L10,47L9,40l11-5l7-3l2-3l3-10l2,0l-1-6l1-2l4,0l0-2Zm1,7l1,3l0-3Zm8,0l1,3ZM62,41l0,2l3-1ZM19,42l-1,2l2,0ZM36,54l1,2Z\" fill=\"#F9F8F8\"/><path d=\"M70,51l6,0l4,2l-1,4l2,0l1,4l9,4l2,1l-1,7l-6,2l0,2l-3,1l-2,7l-1,1l-1,3l-4,2l-6,0l-2-3l-2-1l1-4l-4-4l0-2l-6-3l-3-3l1-5l10-4l1-7l3-3ZM91,67l1,3ZM66,84l1,2Z\" fill=\"#F1F1F1\"/><path d=\"M43,18l1,4l2,6l4,8l5,3l7,2l0,3L52,49l-5,6L44,65l-1,4l-2,0L36,54l-8-7l-6-2l-2-1l0-2l12-5l4-5l4-12Z\" fill=\"#D7BB55\"/><path d=\"M72,11l6,0l5,3l0,5l6,4l0,4l2,1l-4,2l0,2l-5,2l0,4l-4,2l-6-1l-3-3l-2-5l-4-1l1-7l4-4l3-7Z\" fill=\"#FCFCFC\"/><path d=\"M18,61l7,1l2,5l5,2l0,6l-6,5l0,4L15,84l-3-6L8,76L6,74l1-5l5-2l2-2l1-2ZM7,71l1,2Z\" fill=\"#EDE8DC\"/><path d=\"M71,59l3,0l4,6l0,2l6,1l0,2l-7,4l-3,8l-3-1l-3-7l-6-4l4-3l4-4Z\" fill=\"#BEA245\"/><path d=\"M75,18l7,6l0,3l-5,6l-2,0l-2-4l-4-4l4-3Z\" fill=\"#B09244\"/><path d=\"M18,85l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,51l5,1l-3,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,49l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M72,40l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,23l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,92l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,59l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,33l4,1Z\" fill=\"#AAAAAA\"/><path d=\"M74,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,6l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,62l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,60l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,41l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M16,35l3,1Z\" fill=\"#F0F0F0\"/><path d=\"M64,34l3,1Z\" fill=\"#999999\"/><path d=\"M89,22l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M44,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,77l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M10,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,76l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M86,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,63l2,1Z\" fill=\"#664C66\"/><path d=\"M87,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,61l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M62,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,49l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M68,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-106\" viewBox=\"0 0 100 100\"><path d=\"M49,15l7,2l5,3l2,4l-1,5l-1,1l4,8l3,0l2-8l10-5l6,1l6,3l1,4l-1,0l0,8l-3,4L86,62l-2,1l1,6l0,6l-3,4l-9,3l-7,1L32,83l-9-2l-6-2l-2-4l0-8l1-2l-3-3L11,52l0-7L8,42L7,32l7-4l8,0l7,3l0,3l1,0l0,5l2,1l1,1l5-9l-1-8l5-5l4-3Zm11,7l1,2ZM38,24l1,4Zm32,8l1,4ZM13,37l1,2Zm46,6l1,2Zm27,3l1,3ZM12,48l1,4Zm73,4l0,5l1,0l0-5ZM14,57l1,4Zm63,5l1,2Zm5,7l1,2ZM16,72l1,2Zm67,0l1,2Z\" fill=\"#EAAC40\"/><path d=\"M49,15l7,2l5,3l2,4l-1,5l-1,1l4,8l3,0l2-8l10-5l6,1l6,3l1,4l-1,0l0,8l-3,4L86,62l-2,1l1,6l0,6l-3,4l-9,3l-7,1L32,83l-9-2l-6-2l-2-4l0-8l1-2l-3-3L11,52l0-7L8,42L7,32l7-4l8,0l7,3l0,3l1,0l0,5l2,1l1,1l5-9l-1-8l5-5l4-3Zm-1,6l-3,3l1,8L36,50l-3,1l0-2l-8-6l-3,0l0-8l-2-2l-5,1l-2,5l3,3l2,0l0,7l3,13l2,9l1,4l16,3l19,0l16-3l1-4l-1-2l2,0l4-26l0-3l3,0l0-2l2,0l0-5l-3-2l-5,1l-1,1l1,7l-5,2l-8,7l-2,0l-1-3l-2,0l-1-4L53,32l2-7l-4-4Zm12,1l1,2ZM38,24l1,4Zm32,8l1,4ZM86,46l1,3ZM12,48l1,4Zm73,4l0,5l1,0l0-5ZM14,57l1,4ZM82,69l1,2ZM16,72l1,2Zm67,0l1,2Z\" fill=\"#FAFAFA\"/><path d=\"M38,68l36,0l2,3l0,3l-5,2L56,78L40,78L24,75l-1-4l2-2Z\" fill=\"#D38D33\"/><path d=\"M79,31l6,1l1,5l-5,5L78,62l-1,7l-2,0l2-16l2-12l-5,2l0,2l-2-1l4-4l2,0l-1-7Z\" fill=\"#884C1E\"/><path d=\"M38,68l36,0l1,2L25,71l1,2l9,2l0,2L24,75l-1-4l2-2Z\" fill=\"#71350F\"/><path d=\"M48,21l5,1l1,1l0,6l-3,4l-5-4l-1-5Z\" fill=\"#A56428\"/><path d=\"M14,26l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,23l5,0l-4,2l-3-1Z\" fill=\"#EFEFEF\"/><path d=\"M59,84l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M32,84l7,0l0,1l-7,0Z\" fill=\"#ECDAEC\"/><path d=\"M66,83l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,83l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,35l1,0l0,6L6,41Z\" fill=\"#FFFFFF\"/><path d=\"M73,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,13l2,1Z\" fill=\"#7F7F7F\"/></symbol><symbol id=\"icon-107\" viewBox=\"0 0 100 100\"><path d=\"M44,8L56,8l11,4l5,3l4,2l4,6l3,1l8,13l1,6l0,13l-4,4L78,65l-3,1l-9,0l1,1l8,0l0,1l-6,0l1,3l0,11l-3,3l-7,5l-5,1L45,91l-9-3l-6-4l-1-3l0-7l2-6l-7,0l0-1l9,0l1-1L24,66L14,62l-4-3L7,56L6,54L6,44l6-12l7-7l2-4l4-2l6-5l1-3l6-1ZM68,21l0,2l2-1Zm5,5l1,2Zm5,6l1,2Zm1,2l1,2Zm2,5l2,2l0-2Zm9,0l1,2ZM7,45l0,8l1,0l0-8Zm77,1l-1,6l2,0l0-6ZM15,52l0,2l2-1Zm4,4l0,2l3-1Zm3,2l4,1Zm4,1l0,1l8,0l0-1Zm33,0l0,1l12,0l0-1ZM40,63l1,2Zm19,0l1,2ZM31,70l1,2Zm37,2l0,9l1,0l0-9ZM30,75l0,5l1,0l0-5Zm30,5l-1,2l2,0ZM40,81l0,2l2-1Z\" fill=\"#F3D0D4\"/><path d=\"M37,51l28,0l11,3l4,1l0,2l-4,1l-1-2l-9-2l-7,0l-2,2l0-3L42,53l0,7L26,59l-4-2l2,0l0-2l5-2l5,0Z\" fill=\"#B78D76\"/><path d=\"M50,40l7,0l5,5l0,5l-6,2l-7,0l-3-2l0-6Z\" fill=\"#FCF8F9\"/><path d=\"M37,51l28,0l11,3l4,1l0,2l-4,1l-1-2l-9-2l-7,0l-2,2l0-3L42,53l0,7l-2-1l-2-6Z\" fill=\"#6B413A\"/><path d=\"M59,53l7,0l9,2l1,3l-2,1L59,59l-1,3l0-7Z\" fill=\"#C8A688\"/><path d=\"M44,6L57,6l2,2L44,7Z\" fill=\"#FFFFFF\"/><path d=\"M45,92l10,0l0,1L45,93Z\" fill=\"#CECECE\"/><path d=\"M92,43l1,0l0,10l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M39,91l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,91l5,0l0,1l-5,0Z\" fill=\"#CCCCCC\"/><path d=\"M59,8l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M75,66l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,66l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,65l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,65l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,89l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M36,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,10l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M63,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#9F9F9F\"/></symbol><symbol id=\"icon-108\" viewBox=\"0 0 100 100\"><path d=\"M47,21l9,1l9,5l9,4l7,3l4,4l1,6l4,2l3,4l0,13l-5,6l-5,2l-4,2L64,73l-4,3l-7,2l-8,0l-9-4l-3-1L20,73l-7-3L9,68L6,62l0-9l3-6l3-3l3-1l1-5l10-5l0-2l7-2l6-5ZM91,51l1,2ZM7,53l0,8l1,0l0-8Z\" fill=\"#F9F9F9\"/><path d=\"M66,74l13,0l0,1L66,75Z\" fill=\"#FFFFFF\"/><path d=\"M20,74l13,0l0,1L20,75Z\" fill=\"#FAFAFA\"/><path d=\"M93,54l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,26l2,1l-3,2Z\" fill=\"#FFFFFF\"/><path d=\"M47,19l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M53,78l4,1Z\" fill=\"#AFAFAF\"/><path d=\"M43,20l4,1Z\" fill=\"#A5A5A5\"/><path d=\"M42,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,73l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,29l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,73l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M33,73l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M81,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,33l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M78,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,24l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M37,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,21l2,1Z\" fill=\"#D4D4D4\"/></symbol><symbol id=\"icon-109\" viewBox=\"0 0 100 100\"><path d=\"M64,8l7,1l6,4l4,4l0,3l2,4l5,4l4,2l-1,2l0,17l-3,2l0,22l-2,9l-3,4L73,88L55,91L37,90L23,88l-7-3l-3-3l-1-4L11,63l0-11L9,51L9,29l9-3l0-5l1-4l5-3l4-4l3-1l8,0l9,5l1,2l6-3l6-4ZM26,23l1,2Zm21,4l1,2Zm20,4l0,1l6,0l0-1ZM48,31L35,32l0,1l29,0l1-2ZM15,34l1,2Zm68,3l0,5l1,0l0-5ZM15,40l1,4Zm5,7l0,1l6,0l0-1Zm37,0l0,2l8,0l0-1Zm22,1l0,8l1,0l0-8Zm7,5l0,19l1,0l0-19ZM12,54l0,8l1,0l0-8Zm8,9l1,2Zm-7,2l0,12l1,0l0-12Zm7,4l1,2Zm58,0l1,4Zm7,4l0,6l1,0l0-6ZM21,78l1,2Zm50,2l4,1Zm-7,1l0,1l5,0l0-1Z\" fill=\"#F9EFF1\"/><path d=\"M32,15l6,1l7,7l3,4l3-1l2,1l1-4l2,0l2-4l5-4l7,1l3,4l1,4l-2,4l-4,3l14,1l0,2l2,0L83,45l-3,3L78,78l-2,2L49,85L32,82l-7-1l2-2l16,3l0-13l-1-3l0-16L28,50l-7-1l0-1l8-1l11,0l0,2l3,0l-1-2l0-12L18,34l0-1l45-1L35,32l-6-4l-2-2l1-7ZM57,47l0,2l8,0l0-1Z\" fill=\"#E88199\"/><path d=\"M21,49l21,1l1,5l0,27L26,80l-4,0l-1-4L19,50Z\" fill=\"#F3B2C0\"/><path d=\"M77,47l2,1l0,19L78,78l-2,2L64,82l-6,0L57,50l17-2Z\" fill=\"#EA8EA3\"/><path d=\"M32,15l6,1l7,7l3,4l3-1l2,1l1-4l2,0l2-4l5-4l7,1l3,4l1,4l-2,4l-4,3l7,0l0,2L64,33l-1-1L35,32l-6-4l-2-2l1-7Z\" fill=\"#73272E\"/><path d=\"M44,50l12,0l0,32l-8,1l-3-1L44,69Z\" fill=\"#F67391\"/><path d=\"M67,46l12,0l1,2L66,50l-9,0l1,10l0,22l2,1L48,85l-9-2L25,81l2-2l16,3l0-13l-1-3l0-16L28,50l-7-1l0-1l8-1l11,0l0,2l3-1l22,0ZM44,50l0,31l6,2l6-1l0-32Z\" fill=\"#6A2D35\"/><path d=\"M18,33l40,0l1,3L58,47l-1,1L43,48l-1-1l0-12L18,34Z\" fill=\"#C6586B\"/><path d=\"M32,15l6,1l7,7l2,3l0,5L37,27l-6-3l8,5l2,2L31,30l-4-4l1-7Z\" fill=\"#D56374\"/><path d=\"M64,16l5,1l2,2l-1,4l-4,2L55,30l-2,0l2-5l7-8Z\" fill=\"#E86E82\"/><path d=\"M68,16l4,2l2,6l-2,4l-4,3l7,0l0,2L64,33l-1-1l-7,0l3-3l8-4l3-3l-1-4Z\" fill=\"#A14453\"/><path d=\"M7,33l1,0L8,45L7,45Z\" fill=\"#FFFFFF\"/><path d=\"M61,90l5,0l-4,2l-5,0Z\" fill=\"#E0E0E0\"/><path d=\"M23,89l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,92l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,7l8,0l0,1L31,8Z\" fill=\"#FFFFFF\"/><path d=\"M66,89l7,0l0,1l-7,0Z\" fill=\"#ECECEC\"/><path d=\"M91,40l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,91l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M32,90l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,87l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,25l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,6l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,24l3,1Z\" fill=\"#888888\"/><path d=\"M21,14l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,12l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-110\" viewBox=\"0 0 100 100\"><path d=\"M83,15l8,1l2,3l0,8l-4,8l-2,7L81,58l-1,1L77,69l-4,9l-5,3L56,80l-5-5l-8,6l-5,3l-9-3l-2-4L24,57L13,51L9,49L6,45l1-6l10-5l29-9l18-5Zm8,4l0,7l1,0l0-7Zm-8,2l-4,2l6,0l0-2Zm-4,4l1,2l1-2ZM56,28l4,1Zm26,1l1,2Zm-2,5l1,2Zm-2,5l1,2ZM7,42l1,2Zm7,0l0,2l2,0l0-2Zm70,1l1,2ZM19,46l1,2l2-1Zm7,4l1,2l2-1Zm47,2l1,2Zm-2,5l1,2ZM33,59l1,4Zm-7,1l0,5l1,0l0-5Zm42,5l1,2ZM27,66l1,4Zm12,3l1,2Zm-4,2l1,3Zm-7,1l1,4Zm7,3l1,2l4-2Z\" fill=\"#DDEDF5\"/><path d=\"M75,26l2,1l-2,5L65,41l-2,0l0,2l-8,7L45,59l0,4l5,4l-5,4l-1,2l-4,1l-4-1l-2-6l0-13l5-3l2-2l7-5l10-5l4-4l2,0l1-2l2,0l0-2l4,0l1-2ZM39,69l1,2Z\" fill=\"#5E97BB\"/><path d=\"M63,18l5,0l-4,2l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M78,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M63,82l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,25l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,23l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,21l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M71,16l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,29l3,1Z\" fill=\"#949494\"/><path d=\"M33,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,26l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,24l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M56,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,15l3,1Z\" fill=\"#C6C6C6\"/><path d=\"M83,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,80l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M45,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-111\" viewBox=\"0 0 100 100\"><path d=\"M76,15l11,1l4,5l0,2l2,2l0,30l-4,6l-6,2l2,4l0,6l-4,2l-3,3l0,1l-8,1l-6,3l-7,1l-4-5l-3-8L45,82l-2,0l0,2l-6,0l-6-3L18,76l-3-3l1-7l1-2l-5-3L8,57L7,55L7,44L6,33l2-8l5-7l13-1l11,4l8,6l9,0l7-7l4-1l6-3Zm8,11l1,2Zm7,0l0,15l1,0l0-15ZM8,27l1,4ZM7,34l1,4Zm1,4l0,5l1,0l0-5Zm76,0l1,2Zm7,5l0,11l1,0l0-11ZM9,44l1,2Zm34,0l1,2ZM8,47l0,7l1,0l0-7Zm7,0l1,2Zm0,4l1,2Zm69,0l1,2ZM65,54l1,2l1-2ZM43,61l1,2Zm-1,4l1,2ZM17,67l1,2Zm33,0l1,2ZM16,69l1,3Zm60,0l1,2ZM52,72l1,2Zm1,3l1,2ZM26,77l4,1Z\" fill=\"#F4DCE2\"/><path d=\"M20,23l7,1l9,4l9,6l9-1l3,1l0-2l4-2l1,3l-4,5l10-1l0,4l-9,3l-1,2l9,1l9,3l1,2L67,50l-6-2l4,5l3,5l8,10l0,3L66,71l-3,5l-3-1L52,51l0-2l-4,1L42,68l-3,8l-4-1l-4-4l-6,1l0-3l2-5l6-8l-8,3l-6-1l-3-3L15,43l0-14l3-5ZM43,44l1,2Z\" fill=\"#EB8FA5\"/><path d=\"M60,30l2,3l-4,5l10-1l0,4l-9,3l-1,2l9,1l9,3l1,2L67,50l-6-2l4,5l3,5l8,10l0,3L66,71l-3,5l-3-1L52,51l0-2l-6-1l-4-3l0-5L31,40l1-2l8,0l2,1l2-4l1-1l9-1l3,1l0-2Z\" fill=\"#D3738D\"/><path d=\"M41,46l4,1l3,3L42,68l-3,8l-4-1l-4-4l-6,1l0-3l2-5l6-8l-8,3l-6-1l3-1l0-3l16-7Z\" fill=\"#DB7F96\"/><path d=\"M60,30l2,3l-3,3l-2,1l-1,9l-5,2l-5,0l-4-3l0-5L31,40l1-2l8,0l2,1l2-4l1-1l9-1l3,1l0-2Z\" fill=\"#D3788D\"/><path d=\"M41,46l4,1l1,2l-4,1l-1,3l-8,7l-4,3l2-4l2-3l-8,3l-6-1l3-1l0-3l16-7Z\" fill=\"#A9455B\"/><path d=\"M56,36l2,0l0,2l10-1l0,4l-9,3l-1,2l9,1l9,3l1,2L67,50l-6-2l1,5l-2,0l-2-3l-5-1l-1,2l0-2l-4-1l7-1Z\" fill=\"#752A39\"/><path d=\"M56,36l2,0l0,2l10-1l0,4l-9,3l-3,0Z\" fill=\"#A54257\"/><path d=\"M19,15l7,0l0,1l-7,0Z\" fill=\"#E6E6E6\"/><path d=\"M59,84l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M45,26l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M80,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,13l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M23,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,73l1,2l-2-1Z\" fill=\"#EEEEEE\"/><path d=\"M50,25l3,1Z\" fill=\"#545454\"/><path d=\"M61,19l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M34,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,83l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M33,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,77l2,1Z\" fill=\"#CCB2B2\"/><path d=\"M80,76l2,1Z\" fill=\"#FF7F7F\"/><path d=\"M15,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,23l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M38,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,15l2,1Z\" fill=\"#666666\"/></symbol><symbol id=\"icon-112\" viewBox=\"0 0 100 100\"><path d=\"M29,33l7,0l6,3l6,4l3,4l7-5l7-1l5,3l3,0l0,2l6-1l7-1l6,4l2,2l-1,6l-5,5l-7,5l-3,1l-7,0l-6-2l-6,0l-6,4L39,66l-1-3l-3,0l-5-7l-7,8l-8,0l-4-2L8,61L7,58l0-8l2,0l1-5l4-3l5-5l3-2l3-1ZM92,47l1,3Zm-1,4l1,2Z\" fill=\"#F7F7F7\"/><path d=\"M31,38l6,1l5,5l5,8l5-1l4-5l8-3l5,4l2,4l9,0l-1-3l2,0l1-3l4,2l-1,6l-3,3l-2,0l0,2l-9,1l-6-5l-2-2l-4,2l-7,7l-8,0l-6-7l0-3l-3-1l0-2l-6,0l-5,2l0,3l-2,1l-1,3l-4,2l-4-4l2-6l5-5l2,0l0-2l4-1l0-2Z\" fill=\"#8DBF71\"/><path d=\"M42,67l11,0l0,1L42,68Z\" fill=\"#DEDEDE\"/><path d=\"M28,31l8,0l0,1l-8,0Z\" fill=\"#DFDFDF\"/><path d=\"M71,65l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,52l1,0l0,6L6,58Z\" fill=\"#FFFFFF\"/><path d=\"M15,65l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M81,39l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M58,37l4,1Z\" fill=\"#B2B2B2\"/><path d=\"M78,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,59l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M62,36l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M36,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,40l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M53,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,33l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-113\" viewBox=\"0 0 100 100\"><path d=\"M49,33l13,1l14,5l10,8l5,3l3,4l0,5l-7,4l-7-1l-2-5l-3-2l-3-1l0-2l-8-4l-7-2L46,46L33,50l-9,9l-1,3l-3,3l-2,1l-7,0L6,63l0-5l3-3l2-4l5-3l8-7l12-6Zm3,5l0,2l8,1l1-2ZM40,39l-4,2l2,1l6-2Zm27,3l3,3l5,1l-3-3ZM28,44l0,3l2-1l0-2Zm-3,2l0,3l2-1l0-2Zm55,3l0,3l3,2l0-3Zm4,6l2,2l0-2Zm8,0l1,3ZM15,57l0,3l2-2ZM7,59l1,3Z\" fill=\"#F9F9F9\"/><path d=\"M46,46l10,0l0,1L46,47Z\" fill=\"#FFFFFF\"/><path d=\"M40,32l9,0l0,1l-9,0Z\" fill=\"#F5F5F5\"/><path d=\"M11,67l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,32l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M49,31l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M65,34l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,33l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,63l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,49l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,49l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,48l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M38,48l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,47l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,47l3,1Z\" fill=\"#999999\"/><path d=\"M73,37l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,33l3,1Z\" fill=\"#E9E9E9\"/><path d=\"M85,64l2,1Z\" fill=\"#3F3F3F\"/><path d=\"M87,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,52l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M67,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,36l2,1Z\" fill=\"#D4AAD4\"/><path d=\"M69,35l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-114\" viewBox=\"0 0 100 100\"><path d=\"M36,14l8,1l5,3l4-1l6-3l7,0l5,3l4,1l3,5l0,6l5,0l1,2l2,1l4,4l2,1l-1,4l0,13l-4,2l-5,4l-4,1l3,2l1,7l-4,9l-4,2l-4,3l-5,1l-7,0L47,84l-5,1l-9,0l-7-4l-5-3L18,68l1-4l-1-3l-8-6L8,54l0-3L6,48l1-7l1-1l1-3l4-2l4-3l3-2l2-1l0-5l3-3l1-3Zm40,9l0,5l1,0l0-5Zm-8,1l1,2ZM23,25l0,5l1,0l0-5Zm23,5l1,3Zm7,0l1,2Zm14,5l1,2ZM7,45l1,2Zm22,0l1,3ZM15,47l1,2Zm20,6l1,2ZM21,54l0,1l5,0l0-1Zm45,1l1,2Zm1,2l2,2l0-2Zm2,3l2,2l0-2Zm10,4l1,2ZM20,65l1,3Zm60,2l1,2ZM20,70l1,3Zm1,4l1,2Zm57,0l1,2ZM45,76l4,1Zm-9,2l0,1l5,0l0-1Z\" fill=\"#D3E7EF\"/><path d=\"M47,84l11,1l0,1L42,86l0-1Z\" fill=\"#E2E2E2\"/><path d=\"M33,86l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,12l6,0l0,1l-8,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,86l7,0l0,1l-7,0Z\" fill=\"#E9E9E9\"/><path d=\"M92,41l1,0l0,7l-1,0Z\" fill=\"#DECDD5\"/><path d=\"M59,12l7,0l0,1l-7,0Z\" fill=\"#E6E6E6\"/><path d=\"M65,85l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,57l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M10,55l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M10,35l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,33l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,13l3,1Z\" fill=\"#999999\"/><path d=\"M41,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,16l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M28,16l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M53,15l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M68,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-115\" viewBox=\"0 0 100 100\"><path d=\"M67,14l9,1l6,2l4,2l4,5l2,4L91,39l1,6L86,57l-5,6l-4,2l-6,7l-4,5l-4,1l-5,5l-3,1l-2,1l-9-1l-5-3l-3-1l0-2l-5-3l-2-1l-4-5l-7-5l-2-1l-1-4l-3-1L8,51L6,46L6,33l2,0l1-4l0-3l3-3l11-7l11-1l9,3l7,5l8-6ZM29,21l4,1Zm35,0l0,1l11,0l0-1Zm13,2l4,4l-2-4Zm13,6l1,2ZM46,30l0,2l2-1ZM15,31l1,2Zm33,3l2,2l1-2Zm35,6l1,2Zm7,2l1,2ZM17,49l1,2Zm2,3l1,2Zm57,2l1,2ZM34,68l1,2l2-1Zm27,1l-1,2l3-1ZM48,78l4,1Z\" fill=\"#DC4241\"/><path d=\"M67,14l9,1l6,2l4,2l4,5l2,4L91,39l1,6L86,57l-5,6l-4,2l-6,7l-4,5l-4,1l-5,5l-3,1l-2,1l-9-1l-5-3l-3-1l0-2l-5-3l-2-1l-4-5l-7-5l-2-1l-1-4l-3-1L8,51L6,46L6,33l2,0l1-4l0-3l3-3l11-7l11-1l9,3l7,5l8-6ZM29,21l-9,4l-3,4l-2,2l-1,5l1,10l4,8L30,66L45,77l3,2l5-1l10-8l9-9l0-2l3-1l0-2l2,0l2-5l2,0l4-14l-3-9l-3-5l-4-2L64,21l-8,5l-2,4l-2,0l-1,4l-3,0l-1-4l-8-7l-6-2Zm61,8l1,2Zm0,13l1,2Z\" fill=\"#F8F7F7\"/><path d=\"M47,86l6,0l0,1l-6,0Z\" fill=\"#DFDFDF\"/><path d=\"M28,13l6,0l0,1l-6,0Z\" fill=\"#DFDFDF\"/><path d=\"M67,12l6,0l0,1l-6,0Z\" fill=\"#9B9B9B\"/><path d=\"M34,14l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,14l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M63,13l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,13l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M53,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,83l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M61,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,78l2,1Z\" fill=\"#AA7F7F\"/><path d=\"M23,69l2,1Z\" fill=\"#AA9797\"/><path d=\"M45,19l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M16,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,16l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M79,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-116\" viewBox=\"0 0 100 100\"><path d=\"M66,11l5,0l5,3l2,1l1,4l3,1l1,4l6,5l3,3l-1,2l1,8l-6,7l-4,1L68,64l-8,7l-6,7l-1,2l-2,0l0,2l-2,0l0,2l-2,0l-2,4L35,88l-9-6l-1-4l-8-8l-6-3l-1-3L8,64L6,60l1-6l3-2l2-4l4-2l7-6l1-4l4-1L44,19l8-3l3,0l1-2Zm2,25l-5,1l0,1l6,0l1-2ZM7,57l1,2ZM29,72l1,3l2-1Z\" fill=\"#61ABDE\"/><path d=\"M66,11l5,0l5,3l2,1l1,4l3,1l1,4l6,5l3,3l-1,2l1,8l-6,7l-4,1L68,64l-8,7l-6,7l-1,2l-2,0l0,2l-2,0l0,2l-2,0l-2,4L35,88l-9-6l-1-4l-8-8l-6-3l-1-3L8,64L6,60l1-6l3-2l2-4l4-2l7-6l1-4l4-1L44,19l8-3l3,0l1-2Zm1,6L57,21L46,25L15,56l-1,3l8,7l6,5l2,4l4,2l4,4l4-2l5-3l7-8l10-9l2-4l4-2l10-9l5-5l0-4l-7-7l-4-5l-5-6ZM7,57l1,2Z\" fill=\"#F5F5F5\"/><path d=\"M82,34l3,2l-1,4L73,51l-5,4l-2,0l-2,4l-7,7l-8,7l-4,4l-5,4l-2-1L55,64L68,51l8-7l6-6Z\" fill=\"#264366\"/><path d=\"M48,24l2,1L40,34l-4,5L18,57l-2,0l2-4L46,25Z\" fill=\"#295175\"/><path d=\"M92,34l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M63,10l3,1l-5,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,70l3,1l-3,0Z\" fill=\"#D4D4D4\"/><path d=\"M39,89l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M35,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,78l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,76l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M20,74l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,72l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M84,24l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M82,22l2,0l-1,2Z\" fill=\"#AAAAAA\"/><path d=\"M57,12l3,1Z\" fill=\"#AA8D8D\"/><path d=\"M31,86l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M66,65l2,1Z\" fill=\"#ACACAC\"/><path d=\"M20,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,35l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M45,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-117\" viewBox=\"0 0 100 100\"><path d=\"M49,9l6,2l2,0l6,9l3,7l4,2l0,1l12,1l9,3l1,3l0,8l-2,3l-4,1l-9,9l2,4l2,9l0,12l-2,3l-4,1l-8,0L52,79l-5,1L36,87l-5,2l-5-1l-6-3l-1-1l0-12l2-13L11,50L8,50L6,46l1-7l7-4l14-3l0-2l3-1l6-12l3-3l6-4Zm4,12l1,2Zm3,5l1,2Zm7,10l0,1l7,0l0-1ZM7,41l1,4Zm11,6l1,2Zm57,2l-1,2l2,0Zm-2,2l-1,2l2,0Zm-2,2l1,2ZM22,62l1,4Zm55,1l1,3ZM21,69l1,3Zm58,3l0,10l1,0l0-10ZM20,73l0,11l1,0l0-11Z\" fill=\"#EAC647\"/><path d=\"M49,9l6,2l2,0l6,9l3,7l4,2l0,1l12,1l9,3l1,3l0,8l-2,3l-4,1l-9,9l2,4l2,9l0,12l-2,3l-4,1l-8,0L52,79l-5,1L36,87l-5,2l-5-1l-6-3l-1-1l0-12l2-13L11,50L8,50L6,46l1-7l7-4l14-3l0-2l3-1l6-12l3-3l6-4Zm-2,7L40,28l-3,8L16,41l-2,3l6,7l10,7L27,76l0,5l5,1l2-1l0-2l5-1l10-6l5,1l15,8l4-1L72,70L69,57l3-2l0-2l2,0l0-2l2,0l0-2l4-2l5-6l-1-3L60,35l-3-9L51,16ZM7,41l1,4ZM22,62l1,4Zm55,1l1,3ZM21,69l1,3Zm58,3l0,10l1,0l0-10ZM20,73l0,11l1,0l0-11Z\" fill=\"#F9F9F9\"/><path d=\"M83,52l0,3l-4,4l-2-1Z\" fill=\"#F7F3F3\"/><path d=\"M70,29l12,0l0,1L70,30Z\" fill=\"#FFFFFF\"/><path d=\"M67,88l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,88l3,1l-5,1Z\" fill=\"#C3C3C3\"/><path d=\"M92,37l1,0l0,6l-1,0Z\" fill=\"#DFDFDF\"/><path d=\"M22,31l6,0l0,1l-6,0Z\" fill=\"#F0F0F0\"/><path d=\"M27,90l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,88l3,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M49,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,52l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M10,50l2,2l-2,0Z\" fill=\"#DDDDDD\"/><path d=\"M85,50l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M87,48l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M14,33l3,1Z\" fill=\"#8D8D8D\"/><path d=\"M19,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,30l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M50,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,87l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M65,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,35l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-118\" viewBox=\"0 0 100 100\"><path d=\"M45,10l10,0l13,4l8,4l3,1l1,4l3,3l3,1l2,5l1,1l2,4l1,22l-3,6l-2,0l0,5l-4,4l-7,6L66,86l-9,2L42,88l-9-2l-9-4l-3-1l-1-4l-4-3l-3-1L8,63l1-6L9,44L8,39l2-4l2,0l0-3l2-5l3-2l7-7l11-5ZM10,37l1,2ZM9,39l1,3Zm26,0l-1,2l1,7l4-2l-2,0l0-5l2-1Zm27,2l-2,6l5,0l-2-1l0-5Zm2,0l1,4ZM38,42l1,3Zm-5,1l1,2ZM90,54l1,4ZM9,60l1,2Zm36,1l0,3l8,0l2-2l-2-1Zm43,0l1,2Z\" fill=\"#FDFBFB\"/><path d=\"M42,89l15,0l0,1L42,90Z\" fill=\"#FFFFFF\"/><path d=\"M7,45l1,0L8,56L7,56Z\" fill=\"#E2E2E2\"/><path d=\"M45,8L55,8l0,1L45,9Z\" fill=\"#F2F2F2\"/><path d=\"M16,74l4,4l-4-2Z\" fill=\"#DADADA\"/><path d=\"M91,40l1,0l0,5l-1,0Z\" fill=\"#E5E5E5\"/><path d=\"M80,22l3,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M55,9l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M40,9l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M38,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,11l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,85l2,1Z\" fill=\"#ECECEC\"/><path d=\"M69,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-119\" viewBox=\"0 0 100 100\"><path d=\"M53,8l7,1l7,3l3,5l9,4l5,3l4,11l0,7l-4,6l-3,1l0,12l-4,4l-2,1l2,4l0,7l-5,5L60,88l-6,1l-2,2l-6,0l-7-3l-8-3l-6-4l-4-4l0-8l3-2l-4-2l-2-3l0-8l1-3l-5-2l-2-3l0-15l4-6l5-2l4-3l0-1l5,0l2-5l4-2l4-3L50,9ZM31,17l1,2ZM84,29l1,2ZM13,32l0,6l1,0l0-6Zm63,0l1,2Zm10,4l0,5l1,0l0-5Zm-1,6l1,2ZM32,47l1,2l1-2ZM19,54l0,7l1,0l0-7Zm60,0l0,6l1,0l0-6ZM49,56l0,2l2-1ZM26,57l1,2Z\" fill=\"#DBCAE8\"/><path d=\"M49,35l5,1l3,4l-1,5l-3,3l-5,1l-2-1l0-2l-2,0l-1-5l4-5Z\" fill=\"#CEAD5F\"/><path d=\"M63,71l5,1l1,2l-4,5l-8,4l-5,0l-1-4l6-5l2-2Z\" fill=\"#689644\"/><path d=\"M35,70l1,2l6,2l4,5l0,3l-7,0l-8-5l-1-2l1-3Z\" fill=\"#639240\"/><path d=\"M41,7l6,0l0,1L41,8Z\" fill=\"#FFFFFF\"/><path d=\"M77,70l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,87l4,1Z\" fill=\"#AAAAAA\"/><path d=\"M53,6l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,21l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M22,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,18l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,12l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,10l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,92l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,51l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,16l2,1Z\" fill=\"#000000\"/><path d=\"M63,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-120\" viewBox=\"0 0 100 100\"><path d=\"M41,8L70,8l7,3L76,21L69,33l4,2l4,3l3,1l1,7l-8,8l-1,3l-4,2l-7,7l-4,6l-1,3l-4,2l-4,5l-3,5l-4,2l-3,2l-7,0l-4-3l-2-1l0-7l7-18l-5-1l0-2l-7-2l-2-6l6-16l7-17l5-9Zm19,6l0,1l9,1l0-2Zm7,3l1,2ZM32,19l1,2ZM57,34l1,2Zm1,7l0,1l8,0l0-1Zm21,0l1,4ZM30,42l1,2Zm37,0l0,1l5,0l0-1ZM20,47l1,3Zm45,3l1,2ZM32,52l0,1l13,0l0-1Zm28,4l1,2ZM42,58l1,2Zm15,1l1,2l1-2Zm-8,9l0,3ZM36,74l1,2Zm7,1l1,2Zm-8,1l1,2Zm-8,2l1,2Zm7,1l1,2Zm-8,2l0,5l1,0l0-5Zm10,1l1,2l1-2Z\" fill=\"#F9F9F9\"/><path d=\"M43,14l17,0l8,1l-1,6l-3,3l-4,9l-2,1l-2,6l2,1l13,2l-2,4L59,59l-2,0l-2,4L41,78l-1,3l-6,2l3-11l3-7l4-11l0-1L28,52l1-7l5-11l4-10Z\" fill=\"#E5C74E\"/><path d=\"M41,6L71,6l0,1L41,7Z\" fill=\"#FFFFFF\"/><path d=\"M31,92l7,0l0,1l-7,0Z\" fill=\"#ECECEC\"/><path d=\"M62,65l0,3Z\" fill=\"#FFFFFF\"/><path d=\"M64,63l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M66,61l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M24,59l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-121\" viewBox=\"0 0 100 100\"><path d=\"M43,9L58,9l9,2l0,2l5,2l6,4l6,5l5,5l4,11l0,17L88,69l-5,5l-2,4l-5,2l-1,3l-4,1L61,88l-4,1L41,89L29,85l-6-3l-6-7l-4-2L8,64L6,57L6,43L9,33l7-10l4-2l5-5l3-1l8-4Zm2,17l-7,3l-4,3l-2,2l0,2l-3,5l0,2l-3,1l1,1l1,10l-2,1l4,4l4,6l4,4l5,2l13,0l6-3l1-3l4-1l3-7l4-8l-1-6l-2,0l-3-9l-3-3l-2-1l-3-3l-6-2Zm35,6l1,2ZM8,39l1,2Zm83,1l0,16l1,0l0-16ZM71,41l1,2ZM7,44L7,56l1,0L8,44Zm77,0l1,4ZM26,45l0,9l1,0l0-9ZM14,48l0,6l1,0l0-6Zm76,9l1,2ZM8,59l1,2Zm74,0l1,2ZM69,60l1,2ZM9,62l1,2Zm8,1l1,2Zm62,2l1,2Zm-1,2l0,3ZM42,82l0,1l5,0l0-1Zm9,0l0,1l5,0l0-1Z\" fill=\"#7DBA5D\"/><path d=\"M43,9L58,9l9,2l0,2l5,2l6,4l6,5l5,5l4,11l0,17L88,69l-5,5l-2,4l-5,2l-1,3l-4,1L61,88l-4,1L41,89L29,85l-6-3l-6-7l-4-2L8,64L6,57L6,43L9,33l7-10l4-2l5-5l3-1l8-4Zm1,6L33,19l-8,6l-6,7l-4,8l-1,4l0,12l3,9l7,9l7,5l11,4l15,0l10-4l10-7l8-16l0-16l-5-9l-5-7l-4-1l0-2l-4-2l-3,0l0-2L54,15ZM8,39l1,2Zm83,1l0,16l1,0l0-16ZM7,44L7,56l1,0L8,44ZM90,57l1,2ZM8,59l1,2Zm1,3l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M41,90l16,0l0,1L41,91Z\" fill=\"#FFFFFF\"/><path d=\"M43,7L58,7l0,1L43,8Z\" fill=\"#FFFFFF\"/><path d=\"M43,70l13,0l0,1L43,71Z\" fill=\"#65BD65\"/><path d=\"M61,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,69l3,1Z\" fill=\"#B2C7A1\"/><path d=\"M58,68l3,1Z\" fill=\"#63A963\"/><path d=\"M57,29l3,1Z\" fill=\"#7FD454\"/><path d=\"M39,29l3,1Z\" fill=\"#8DB871\"/><path d=\"M54,28l3,1Z\" fill=\"#556633\"/><path d=\"M42,28l3,1Z\" fill=\"#719333\"/><path d=\"M80,20l2,0l-1,2Z\" fill=\"#D4AAAA\"/><path d=\"M72,13l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M58,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,79l2,1Z\" fill=\"#BF7FBF\"/><path d=\"M56,69l2,1Z\" fill=\"#667F4C\"/><path d=\"M38,68l2,1Z\" fill=\"#D4FF2A\"/><path d=\"M36,67l2,1Z\" fill=\"#94BF94\"/><path d=\"M60,30l2,1Z\" fill=\"#9FBF7F\"/><path d=\"M49,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-122\" viewBox=\"0 0 100 100\"><path d=\"M75,16l6,2l5,4l4,1l3,4l0,7l-7,7l-1,3l-2,1l-5,6l-4,2l-4,5l-1,3l-4,2l-3,4l-2,4L50,81l-5,1l-6,1L27,77L10,60L6,54l0-7l5-7l5-2l5-3l7,1l9,8l5,2l2-3l1-3l4-2L67,20ZM91,28l0,6l1,0l0-6ZM7,48l0,5l1,0l0-5Z\" fill=\"#F37F30\"/><path d=\"M75,16l6,2l5,4l4,1l3,4l0,7l-7,7l-1,3l-2,1l-5,6l-4,2l-4,5l-1,3l-4,2l-3,4l-2,4L50,81l-5,1l-6,1L27,77L10,60L6,54l0-7l5-7l5-2l5-3l7,1l9,8l5,2l2-3l1-3l4-2L67,20Zm-2,6L46,49l-4,5l0,2l-3-1L30,44l-5-4l-5,1l-7,8l2,6L33,73l2,0l0,2l4,2l6-1L57,63l8-8l7-8l6-7l7-7l0-5l-7-6Zm18,6l0,6l1,0l0-6ZM7,48l0,5l1,0l0-5Z\" fill=\"#FAF9F8\"/><path d=\"M78,23l5,3l2,2l0,5l-5,6l-5,4l-7,8L57,63l-8,8l-4,5l-6,1l-4-2l0-2l-4-2L14,54l-1-5l7-8l4,1l-5,3l-3,4l2,5L35,71l5,3l5-2L59,57L74,41l7-8l1-4l-4-3Z\" fill=\"#89371A\"/><path d=\"M78,23l5,3l2,2l0,5l-5,6l-5,4l-7,8L57,63l-2-2l9-9l7-8L82,32l-1-4l-3-2Z\" fill=\"#923D20\"/><path d=\"M72,23l0,3l-4,4l-2,4l-5,3L49,49l-7,9l-3,0L29,48l0-3l2,0l8,10l3,1l2-4l9-10Z\" fill=\"#86391B\"/><path d=\"M21,33l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,15l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,83l3,1Z\" fill=\"#D4BFBF\"/><path d=\"M36,83l3,1Z\" fill=\"#888888\"/><path d=\"M15,36l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,81l2,1Z\" fill=\"#FFDFDF\"/><path d=\"M13,38l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M29,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-123\" viewBox=\"0 0 100 100\"><path d=\"M41,21l9,0l4,2l2,3l0,5l20,0l11,1l2,4l4,2l0,22l-3,5l-4,1L75,66L52,64l2,8l-1,4l-5,2l-7,0L31,71l-4-1l-1-3L15,59L9,55L6,52l0-6l5-3l3-4l4-2L32,27l1-3l5-1Zm13,6l1,3Zm15,5l0,1l6,0l0-1ZM52,33l0,1l17,0l0-1Zm7,6l0,1l9,0l0-1Zm15,0l0,1l5,0l0-1Zm17,0l0,21l1,0l0-21ZM44,40l0,1l5,0l0-1ZM7,47l0,5l1,0l0-5ZM44,57l0,1l7,0l0-1Zm9,0l4,1Z\" fill=\"#4E9BD4\"/><path d=\"M41,21l9,0l4,2l2,3l0,5l20,0l11,1l2,4l4,2l0,22l-3,5l-4,1L75,66L52,64l2,8l-1,4l-5,2l-7,0L31,71l-4-1l-1-3L15,59L9,55L6,52l0-6l5-3l3-4l4-2L32,27l1-3l5-1Zm4,5L30,35l-4,4L16,46l-2,4l2,2l6,5l3,1l3,3l5,4l2,0l0,2l8,5l3,0l1-4L45,58l16,0l14,2l9,0l1-3l0-17l-6-1L55,39L45,40l2-7l1-5Zm9,1l1,3Zm15,5l0,1l6,0l0-1ZM52,33l0,1l17,0l0-1Zm39,6l0,21l1,0l0-21ZM7,47l0,5l1,0l0-5Z\" fill=\"#F9F9F9\"/><path d=\"M57,39l25,0l2,1l1,13l-1,7L74,60L62,58l2-2l19,2l0-17L49,41l0-1Z\" fill=\"#345070\"/><path d=\"M53,65l15,0l0,1L55,66l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,67l11,0l0,1L75,68Z\" fill=\"#F3F3F3\"/><path d=\"M41,79l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M68,66l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,72l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M24,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,35l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M22,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,22l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M39,20l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M48,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,19l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-124\" viewBox=\"0 0 100 100\"><path d=\"M44,8L58,8l7,3l4,2l-1,8l1,6L61,62l-3,6l2,5l0,11l-5,3l-5,4L40,91l-8-7l-2,0l-1-2l0-8l3-5l2-1l-3-7l0-19l1-4l-1,0l0-21l2-5l4-1ZM65,32l1,3ZM63,42l1,2Zm-8,2l1,2Zm-1,3l1,2Zm7,2l1,4ZM59,59l1,2ZM35,66l1,2Zm20,1l1,2ZM30,75l0,6l1,0l0-6Z\" fill=\"#FAFAFA\"/><path d=\"M42,15l16,0l3,2L60,27L58,37L52,61l-3,4l-8-2l-2-5l0-38l1-4Z\" fill=\"#E0829A\"/><path d=\"M44,70l5,1l3,4l-1,7l-3,2l-7,0l-4-5l2-6Z\" fill=\"#CD6B83\"/><path d=\"M44,6L58,6l0,1L44,7Z\" fill=\"#D1D1D1\"/><path d=\"M60,73l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,92l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,88l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,86l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,84l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,10l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,8l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-125\" viewBox=\"0 0 100 100\"><path d=\"M45,8L58,8l10,4l3,3l0,5l-5,3L56,28l-2,9l0,8l2,7l5,4l8,2l10-4l6-1l6,3l-2,1l1,7l0,5l-6,9l-4,2L70,87L58,91L45,91l-9-2L24,82l-5-3l-2-3l-4-4L9,64l1-5L8,59L7,48l1-6l2-1L9,37l3-4l1-4l7-9l3-2l2-2l10-5Zm24,8l1,3ZM44,33l1,2ZM10,38l1,2Zm41,1l1,3ZM8,49l1,4Zm2,12l1,2Zm3,7l1,2Zm66,0l-1,2l2,0Z\" fill=\"#EBD16E\"/><path d=\"M45,8L58,8l10,4l3,3l0,5l-5,3L56,28l-2,9l0,8l2,7l5,4l8,2l10-4l6-1l6,3l-2,1l1,7l0,5l-6,9l-4,2L70,87L58,91L45,91l-9-2L24,82l-5-3l-2-3l-4-4L9,64l1-5L8,59L7,48l1-6l2-1L9,37l3-4l1-4l7-9l3-2l2-2l10-5Zm0,7l-9,3l-4,2l0,2l-4,1l0,2l-2,1L19,36l-3,8l0,14l4,9l3,5l7,6l6,4l6,2l17,0l9-4l8-5l5-7l2-6l-3-1l-8,3l-8,0l-8-3l-7-6l-4-9l0-11l2-5l0-3l2,0l5-5l8-4l-4-3Zm24,1l1,3ZM10,38l1,2Zm41,1l1,3ZM8,49l1,4Zm2,12l1,2Zm3,7l1,2Z\" fill=\"#F9F9F8\"/><path d=\"M22,32l0,3l-3,9l0,13l3,8l6,8l5,4l9,4l18,1l-1,2L42,84l-9-4l-6-4l-6-7l-4-8l-1-3l0-14l4-10Z\" fill=\"#6E4F27\"/><path d=\"M45,92l13,0l0,1L45,93Z\" fill=\"#E4E4E4\"/><path d=\"M45,6L58,6l0,1L45,7Z\" fill=\"#FFFFFF\"/><path d=\"M41,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M91,59l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M69,56l4,1Z\" fill=\"#CFCFCF\"/><path d=\"M64,56l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,88l3,1Z\" fill=\"#947F94\"/><path d=\"M29,86l2,0l-1,2Z\" fill=\"#999999\"/><path d=\"M61,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,54l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,26l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,84l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M77,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,9l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M61,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-126\" viewBox=\"0 0 100 100\"><path d=\"M44,10l6,0l1,4l3,15l1,7l6,0l0,6l8,3l12,2l-1,3L65,54l-6,3l-3,3l3,1l-1,3l-2,1L52,77l-1,5l-5,1l-3-3L42,70l-3-1l-1-7l-4-5l-1-2L14,50l0-3l2-1l12-2l0-2l7-2l5-5l1-10Zm5,2l1,2Zm-1,2l1,2Zm-4,2l1,2Zm5,1l1,2Zm-6,4l1,2Zm-1,5l1,3Zm9,0l1,3Zm1,41l1,2Zm-1,3l1,2Zm-8,1l1,4Zm7,4l1,2Zm-1,4l1,2Z\" fill=\"#F8F8F8\"/><path d=\"M72,8l6,0l0,5l3,4l0,2l7,1l0,4l-6,0l-3,6l-2,5l-6,0l-2-9l-6-2l0-3l5-2L71,9Zm0,2l1,2Z\" fill=\"#F8F7F8\"/><path d=\"M19,66l6,0l2,8l4,2l0,4l-5,1l0,7l-6,1l-2-1l-1-8l-5-1l-1-3l3-2l3-3Zm0,2l1,2Zm5,0l1,3Z\" fill=\"#F9F9F9\"/><path d=\"M70,66l7,0l1,4l6,4l-1,2l-5,2l-1,7l-7,0l-1-7l-5-1l0-3l4-2Z\" fill=\"#F3F3F3\"/><path d=\"M20,25l6,1l0,2l3,2l-4,3l-3,0l-3-2Z\" fill=\"#E3E3E3\"/><path d=\"M47,86l5,1l-1,3l-5-1Z\" fill=\"#E8E8E8\"/><path d=\"M31,64l4,0l0,3l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,58l3,0l0,3l-3,0Z\" fill=\"#454446\"/><path d=\"M65,18l3,1l-5,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,57l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M14,51l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,44l5,0l0,1l-5,0Z\" fill=\"#CCCCCC\"/><path d=\"M81,18l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,63l1,2l-3-1Z\" fill=\"#949494\"/><path d=\"M25,63l2,0l0,2l-2,0Z\" fill=\"#414147\"/><path d=\"M27,62l2,0l-1,3Z\" fill=\"#2B2B2B\"/><path d=\"M71,52l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,52l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,51l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,44l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,43l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,37l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,30l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,83l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M14,80l3,1Z\" fill=\"#919191\"/><path d=\"M65,72l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,68l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,54l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,54l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,53l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,43l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,36l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,23l2,0l-1,2Z\" fill=\"#383838\"/><path d=\"M47,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,53l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M63,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,8l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M74,6l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-127\" viewBox=\"0 0 100 100\"><path d=\"M28,33l9,0l9,5l4,4l4-2l5-2l7,0l5,3l3,3l4-2l3-2l5,0l5,4l3,3l0,5l-5,5l-8,6l-3,1l-8,0l-7-4l-4,2l-6,4l-8,1l-7-3l-4-2l-3-5l-3,0l-2,5l-4,2l-4,1l-5-2L7,60L6,58l0-7l2-2l2-4l4-2l9-8ZM92,48l1,3ZM7,52l0,6l1,0l0-6Z\" fill=\"#F0D3DB\"/><path d=\"M28,31l9,0l0,1l-9,0Z\" fill=\"#F7F7F7\"/><path d=\"M70,65l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M59,36l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M76,41l2,1l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M45,68l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M39,65l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M19,65l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,38l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,37l3,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,67l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,66l3,1Z\" fill=\"#8D8D8D\"/><path d=\"M15,65l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M78,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,41l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,38l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,37l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,32l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-128\" viewBox=\"0 0 100 100\"><path d=\"M30,18l6,0l4,3l3,3l7,17l1,4l2,3l-2,6l-4,1l-9,4l-5-2l-5-4l-3-2l-1-4l-7-6l-5-5l0-7l7-4Z\" fill=\"#FBFBFB\"/><path d=\"M70,11l6,2l9,7l3,1l5,5l-1,5l-3,3l-8,6l-9,9l-7-1l-9-6l-3-3l2-7l2-1l1-4l5-13l4-2ZM83,27l1,2Zm8,0l1,2Z\" fill=\"#F6F6F6\"/><path d=\"M77,55l7,0l4,2l2,5l0,11l-5,5l-8,3l-1,3l-6,3l-7,0l-6-4l-3-5l-3-1l-1-4l3-3l7-6l7-5l0-2l6-1Zm10,4l1,2Zm1,3l1,2Zm-6,4l1,2Z\" fill=\"#F8F9FA\"/><path d=\"M18,56l6,1l14,7l3,3l1,0l0,5L36,83l-3,1l-7,0l-4-4L9,75L6,72l1-5l3-1l0-4l2-1l1-3ZM7,70l1,2Z\" fill=\"#F9FAF9\"/><path d=\"M30,25l5,1l9,21l-2,4l-6,1l-1-3l-2,0L21,34l1-4Z\" fill=\"#D57080\"/><path d=\"M70,18l5,2l8,6l-1,4l-5,5l-5,6l-5,1l-2-1l0-2l-3-1l2-5Z\" fill=\"#D7B94C\"/><path d=\"M77,61l5,2l-1,9l-2,0l-2,2l-1-1l-4,4l-7,3l-4-4l1-4l2-4l5-1l3-1l1-2l4-2Z\" fill=\"#6DABD9\"/><path d=\"M20,64l9,3l3,3l-1,5l-4,1L17,71l1-4Z\" fill=\"#7AC595\"/><path d=\"M34,59l4,2l-4,0Z\" fill=\"#E9E9E9\"/><path d=\"M76,12l4,2l1,2l-4-2Z\" fill=\"#EFEFEF\"/><path d=\"M26,85l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M77,53l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M64,88l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M30,16l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,81l3,3l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M27,57l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,79l4,1Z\" fill=\"#AAAAAA\"/><path d=\"M91,69l1,4Z\" fill=\"#D8D8D8\"/><path d=\"M62,60l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,54l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,50l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,46l3,1l-3,0Z\" fill=\"#BFBFBF\"/><path d=\"M14,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,59l3,1Z\" fill=\"#CCCCCC\"/><path d=\"M21,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,54l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,49l3,1Z\" fill=\"#999999\"/><path d=\"M79,42l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M82,39l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M38,19l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M72,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,58l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M44,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,9l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-129\" viewBox=\"0 0 100 100\"><path d=\"M50,10l6,1l5,3l2,3l1,4l4,5l1,2l10,1l0,2l12,2l3,1l0,12l-6,4l-7,7l4,12l-1,6l0,10l-3,1L71,86l-9-4l-6-3l-5,1l-9,6l0,2l-6,1L25,89l-1-5l0-23l-4-2l-5-5L9,50L8,43l3-3l10-4l13-3l3-9l5-9l2-1l0-2ZM45,24l1,2Zm14,3l1,2Zm6,9l0,1l9,0l0-1Zm12,1l0,1l9,0l0-1ZM9,44l1,3Zm9,4l2,2l0-2Zm9,7l1,2l2-1Zm52,3l1,2Zm2,5l1,2Zm-7,1l1,2ZM32,67l1,2Zm43,0l0,4l2-1Zm8,3l1,2Zm-6,5l1,3ZM30,78l1,4Zm44,2l4,1Z\" fill=\"#EACA4F\"/><path d=\"M50,10l6,1l5,3l2,3l1,4l4,5l1,2l10,1l0,2l12,2l3,1l0,12l-6,4l-7,7l4,12l-1,6l0,10l-3,1L71,86l-9-4l-6-3l-5,1l-9,6l0,2l-6,1L25,89l-1-5l0-23l-4-2l-5-5L9,50L8,43l3-3l10-4l13-3l3-9l5-9l2-1l0-2Zm0,6l-5,8L40,37l-1,1L25,41l-9,3l1,4l7,6l9,6L31,71L30,82l1,2l5-1L53,72l10,4l11,5l5-1L75,64l-2-7L85,45l3-5l0-2l-2-1L65,36l-2-2L57,22l-1-4l-3-2ZM9,44l1,3ZM79,58l1,2Zm2,5l1,2Zm2,7l1,2Z\" fill=\"#F9F9F8\"/><path d=\"M27,90l9,0l0,1l-9,0Z\" fill=\"#E2E2E2\"/><path d=\"M79,30l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M85,75l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,70l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M30,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,79l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,56l1,2l-2-1Z\" fill=\"#949494\"/><path d=\"M84,54l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M87,51l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M18,35l3,1Z\" fill=\"#B59999\"/><path d=\"M21,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,83l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M48,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,56l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M13,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,10l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M48,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-130\" viewBox=\"0 0 100 100\"><path d=\"M76,40l9,0l6,4l2,1l0,15l-4,6l-4,2l-9,9l-4,3l-4-1l-9-6l-9-9l-3-1l-1-5l1-7l-1-3l3-3l7-4l9,0l5,3ZM47,58l1,2Z\" fill=\"#EC6B7A\"/><path d=\"M76,40l9,0l6,4l2,1l0,15l-4,6l-4,2l-9,9l-4,3l-4-1l-9-6l-9-9l-3-1l-1-5l1-7l-1-3l3-3l7-4l9,0l5,3Zm3,3l-6,3l-3,4l-6-5l-6-1l-5,3l-2,4l0,7l4,7l10,8l4,3l5-2l7-6l7-10l1-7l-2-5l-5-3ZM47,58l1,2Z\" fill=\"#FBFCFC\"/><path d=\"M86,67l0,3l-4,4l-2-1Z\" fill=\"#F5F5F5\"/><path d=\"M50,65l7,6l-3,0l-4-4Z\" fill=\"#FFFFFF\"/><path d=\"M93,47l1,0l0,11l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,39l9,0l0,1l-9,0Z\" fill=\"#E2E2E2\"/><path d=\"M76,38l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M45,50l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M6,50l1,0l0,5L6,55Z\" fill=\"#FFFFFF\"/><path d=\"M69,81l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,39l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-131\" viewBox=\"0 0 100 100\"><path d=\"M44,27l13,0l7,4l2,0l2,4l12,2l5,6l2,7l4,2l3,7l-1,8l-4,6l-4,2l-5,2L64,77l0,2l-9,2L43,81l-7-3l-5-1L20,77l-6-3l-4-3L7,68L6,66l0-9l4-6l3-1l2-4l4-6l5-2l2-2l0-1l8-1l6-5ZM83,44l0,5l2-1ZM16,47l-1,2l2,0ZM7,58l0,8l1,0l0-8Zm85,1l1,4Zm-1,5l1,2Zm-5,8l1,2Z\" fill=\"#FCFCFC\"/><path d=\"M64,77l16,1l0,1L66,79Z\" fill=\"#FFFFFF\"/><path d=\"M44,25l13,0l0,1L44,26Z\" fill=\"#FAFAFA\"/><path d=\"M43,82l12,0l0,1L43,83Z\" fill=\"#FFFFFF\"/><path d=\"M20,78l11,0l0,1L20,79Z\" fill=\"#FFFFFF\"/><path d=\"M55,81l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,81l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,80l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M31,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,77l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M82,76l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M21,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,26l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-132\" viewBox=\"0 0 100 100\"><path d=\"M48,10l7,0l3,5l0,8l3,0l1-3l4-2l3-2l6,0l2,4l-1,7l-3,5l2,1l6-3l5,1l4,2l0,5L79,44l1,2l7,1l0,2l4,3l0,6l-4,3l-9,0l-1,4l4,3l3,3l0,5l-4,2l-6,0l-4-2l1,5l-2,2l-3,2l-6-1l-3,5l-7,2l-6-3l-2-7l-3,5l-8,1l-3-3l-1-8l0-2l-4,2l-6,0l-5-3l1-5l3,1l2-6l3-1l0-2l-9,0l0-2L6,55l1-5l6-3l0-2l6-1l-2-4l-5-2l0-8l3-1l6,0l6,3l-2-7l0-7l9-1l3,1l5,5l0-7l3-5Zm8,6l0,6l1,0l0-6ZM43,17l0,5l1,0l0-5Zm12,6l2,2l3-1ZM29,30l1,2Zm59,4l1,3ZM71,44l1,2Zm1,7l1,2ZM7,52l1,2Zm6,18l1,2Zm69,1l1,4ZM65,72l2,2l1-2ZM41,77l4,1Zm15,1l1,2l1-2ZM44,79l0,6l1,0l0-6Zm13,2l1,4Z\" fill=\"#F4EBDC\"/><path d=\"M44,29l12,0l8,4l5,5l2,3l2,10L70,61l-9,9l-7,2L43,72l-8-4l-6-7l-2-5l0-10l4-8l8-7Z\" fill=\"#EEC745\"/><path d=\"M74,79l6,0l0,1l-6,0Z\" fill=\"#F0F0F0\"/><path d=\"M17,77l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M92,52l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M15,27l6,0l0,1l-6,0Z\" fill=\"#D4C9C9\"/><path d=\"M24,19l1,0l0,6l-1,0Z\" fill=\"#E1E1E1\"/><path d=\"M31,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,79l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,62l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M48,8l5,0l0,1L48,9Z\" fill=\"#E5E5E5\"/><path d=\"M78,61l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,32l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M77,20l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M29,15l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,84l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M52,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,61l2,1Z\" fill=\"#AA7F7F\"/><path d=\"M10,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,29l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M21,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,15l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-133\" viewBox=\"0 0 100 100\"><path d=\"M69,25l19,0l5,3l-1,8l-3,2l-2,5l-2,3l-3,0l1,2l-3,3l-2,4l-5,7l-3,1l-1,4l-7,9l-4,2l-1,1l-6,0l-5-2l-1-2l-2-1l-1-9l-7,1L23,71l-7,0l-5-2l-1-3L8,65L6,61l1-7l11-5l13-4l-1-5l-1-8l5-3l11-2Zm22,4l1,4ZM63,31l0,1l5,0l0-1ZM30,33l1,4Zm6,1l1,2Zm43,5l1,2ZM49,56l0,9l1,0l0-9ZM7,57l1,3Zm36,7l1,3Zm15,3l1,2ZM44,70l1,3Z\" fill=\"#F8F8F8\"/><path d=\"M77,30l9,1l-3,6l-3,2l-1,3l-2,0l-2,5l-4,5l-7,9l-1,3l-5,5l-3,4l-3,0l-2-4L49,55l-8,2l-8,4L23,65l-4,1l-3-3l-2-5l3-3l25-8l2-1l-2-1L37,35l4-2Z\" fill=\"#4E92C7\"/><path d=\"M69,23l19,0l0,1L69,24Z\" fill=\"#FFFFFF\"/><path d=\"M47,25l12,0l0,1L47,26Z\" fill=\"#F4F4F4\"/><path d=\"M59,24l10,0l0,1L59,25Z\" fill=\"#E0E0E0\"/><path d=\"M50,80l7,0l0,1l-7,0Z\" fill=\"#ECECEC\"/><path d=\"M37,26l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M16,72l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M25,45l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M27,69l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,67l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,65l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,49l3,1Z\" fill=\"#FFEEEE\"/><path d=\"M19,47l3,1Z\" fill=\"#6E6E6E\"/><path d=\"M34,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,71l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M25,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,68l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,66l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M11,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,44l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-134\" viewBox=\"0 0 100 100\"><path d=\"M74,17l6,0l5,1l2,4l5,3l1,2l0,6l-6,8l-4,2l-1,4l-2,1l-2,4l-7,6l-3,3l-1,3l-4,2l-2,3l-2,4l-8,8l-5,2l-9,1l-8-5l-8-8l-4-2l-1-4l-5-4L7,57L6,55l0-6l6-7l3,1l0-2l5-2l8,1l7,7l5,1l5-3l3-4l1-3l4-2L68,21ZM91,28l1,4ZM74,43l-3,3l1,2l3-3ZM7,50l0,5l1,0l0-5ZM57,62l1,2l1-2Zm-2,2l1,2l1-2Zm-8,9l1,2Z\" fill=\"#69B64E\"/><path d=\"M74,17l6,0l5,1l2,4l5,3l1,2l0,6l-6,8l-4,2l-1,4l-2,1l-2,4l-7,6l-3,3l-1,3l-4,2l-2,3l-2,4l-8,8l-5,2l-9,1l-8-5l-8-8l-4-2l-1-4l-5-4L7,57L6,55l0-6l6-7l3,1l0-2l5-2l8,1l7,7l5,1l5-3l3-4l1-3l4-2L68,21Zm1,5l-7,6l-5,5L48,49l-8,9l-5-2l-2-4l-4-4l-2,0l-1-3l-6-1l-5,4l-2,3l1,4l7,8L35,77l2,0l0,2l7-1l4-3l0-2l2,0l7-8L67,54l7-8L86,32l-2-6l-5-4Zm16,6l1,4ZM7,50l0,5l1,0l0-5Z\" fill=\"#FBFBFB\"/><path d=\"M37,85l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M74,15l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M20,37l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,45l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M32,43l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M30,41l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M25,38l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,38l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,82l2,1Z\" fill=\"#666666\"/><path d=\"M15,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,16l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-135\" viewBox=\"0 0 100 100\"><path d=\"M69,11l11,1l1,3l5,3l3,2l0,12l-6,4L71,48l4,2l2,3l5,5l-1,1l5,2l6,8l-1,6l-3,3l-7,6l-1,3L70,88l-4-2l-5-5L50,71l-4,2L31,88l-9,0l-7-6l-4-1l-1-3L8,77L7,71l3-5l4-6l4-2l2-4l4-2l2-4l-4-3l-7-7l-4-3l0-2L8,30l1-7l4-4l8-6l2-1l7,0l11,9l6,5l6-1l0-3l5-3l0-2l5-2ZM9,26l1,3Zm72,1l0,3Zm-7,7l1,2l1-2ZM26,38l1,3l0-3Zm42,2l1,2l1-2ZM46,63l0,3Zm44,7l1,2ZM8,72l1,2Zm1,2l1,2Z\" fill=\"#9066BF\"/><path d=\"M69,11l11,1l1,3l5,3l3,2l0,12l-6,4L71,48l4,2l2,3l5,5l-1,1l5,2l6,8l-1,6l-3,3l-7,6l-1,3L70,88l-4-2l-5-5L50,71l-4,2L31,88l-9,0l-7-6l-4-1l-1-3L8,77L7,71l3-5l4-6l4-2l2-4l4-2l2-4l-4-3l-7-7l-4-3l0-2L8,30l1-7l4-4l8-6l2-1l7,0l11,9l6,5l6-1l0-3l5-3l0-2l5-2ZM24,18l-2,1l0,2l-4,2l-1,1l0,6l5,5l6,7l2,0l2,4l4,0l-2,5l-5,6l-4,3l0,2l-4,2l-5,5l0,6l4,4l3,0l0,2l8-1L48,63l4,1l6,6l2,0l1,3l10,8l7-3l2-2l2-1l1-5l-7-8l-3-1l-2-4l-7-7l-2,0l0-3l5-2l7-8l8-8l0-5l-7-6l-7,0L50,36l-2,1l-2-4L30,19ZM9,26l1,3ZM90,70l1,2ZM8,72l1,2Zm1,2l1,2Z\" fill=\"#FCFCFC\"/><path d=\"M89,22l1,0l0,8l-1,0Z\" fill=\"#DFDFDF\"/><path d=\"M69,9l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M24,89l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M87,78l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M32,86l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-136\" viewBox=\"0 0 100 100\"><path d=\"M43,12l14,0l8,2l7,3l2,1l5,5l5,3l0,2l2,0l5,11l-1,7l0,8l1,6l-3,7l-2,1l-2,5l-2,1l-1,3l-4,1l-3,5l-5,1l-6,3l-7,2L45,90L29,86l-6-3l-8-6l-2-1l-1-4L9,71L6,65L6,40l6-11l2-3l5-2l6-5l2-2l3-1l7-3Zm4,14l-8,2l-5,3l-6,5l-1,5l-3,7l0,9l2,5l-2,1l4,3l6,6l9,3l12-1l10-5l2-3l4-4l0-3l2-8L71,37l-4-2l-3-5l-5-3ZM89,40l1,2ZM72,42l1,2Zm1,2l1,2ZM22,50l0,5l1,0l0-5Zm51,2l1,3Zm16,5l1,2ZM7,62l1,2Z\" fill=\"#E26C2A\"/><path d=\"M43,12l14,0l8,2l7,3l2,1l5,5l5,3l0,2l2,0l5,11l-1,7l0,8l1,6l-3,7l-2,1l-2,5l-2,1l-1,3l-4,1l-3,5l-5,1l-6,3l-7,2L45,90L29,86l-6-3l-8-6l-2-1l-1-4L9,71L6,65L6,40l6-11l2-3l5-2l6-5l2-2l3-1l7-3Zm-3,4l-9,4l-9,6l-7,9l-4,8l0,18l5,10l8,8l10,5l3,1l18,0l11-4l8-6l7-8l4-8l1-5l0-8l-2-8l-5-9l-9-8L59,16ZM89,40l1,2Zm0,17l1,2ZM7,62l1,2Z\" fill=\"#FBF7F4\"/><path d=\"M43,10l14,0l0,1L43,11Z\" fill=\"#E6E6E6\"/><path d=\"M46,90l10,0l0,1L46,91Z\" fill=\"#FFFFFF\"/><path d=\"M40,72l9,1l0,1l-9-1Z\" fill=\"#A6653C\"/><path d=\"M91,46l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M39,90l6,0l0,1l-6,0Z\" fill=\"#F0F0F0\"/><path d=\"M49,72l6,0l0,1l-6,0Z\" fill=\"#895F54\"/><path d=\"M53,28l6,0l0,1l-6,0Z\" fill=\"#5F3C23\"/><path d=\"M41,28l6,0l0,1l-6,0Z\" fill=\"#6A1515\"/><path d=\"M18,22l2,1l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M57,11l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,11l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M58,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M27,86l4,2l-4-1Z\" fill=\"#B7B7B7\"/><path d=\"M48,27l5,0l0,1l-5,0Z\" fill=\"#BF583F\"/><path d=\"M35,89l4,1Z\" fill=\"#CFCFC4\"/><path d=\"M31,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,71l4,1Z\" fill=\"#4F0F0F\"/><path d=\"M55,71l3,1Z\" fill=\"#941515\"/><path d=\"M60,30l3,1Z\" fill=\"#7F7F55\"/><path d=\"M34,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,87l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M24,85l2,1Z\" fill=\"#555555\"/><path d=\"M69,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,81l2,1Z\" fill=\"#9B9B9B\"/><path d=\"M58,70l2,1Z\" fill=\"#855219\"/><path d=\"M34,70l2,1Z\" fill=\"#942A15\"/><path d=\"M60,69l2,1Z\" fill=\"#FF3F3F\"/><path d=\"M32,69l2,1Z\" fill=\"#942A2A\"/><path d=\"M62,68l2,1Z\" fill=\"#AA3F3F\"/><path d=\"M39,29l2,1Z\" fill=\"#724415\"/><path d=\"M75,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,12l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-137\" viewBox=\"0 0 100 100\"><path d=\"M49,8L59,8l9,2l3,0l2,3l0,9L69,40l-2,3l0,3L65,57l-2,5l-2,1l1,2l-1,4l1,4l2,3l-1,6l-2,0l-1,5L50,91L38,89l0-2l-2-1l-3-3l0-8l3-6l4-1l-4-2l-1-2L34,51L33,17l3-6Zm-5,6l0,1l9,0l0-1Zm15,0l0,1l5,0l0-1Zm12,0l0,8l1,0l0-8Zm-6,2l1,2ZM34,18l1,2Zm7,1l0,7l1,0l0-7Zm29,5l1,4ZM35,26l0,24l1,0l0-24Zm27,3l1,2ZM41,32l0,8l1,0l0-8Zm27,1l0,3Zm-1,4l1,3Zm-7,1l1,2Zm-1,3l1,2Zm-1,2l1,4Zm-1,6l1,2ZM36,53l0,11l1,0l0-11Zm20,0l-1,2l2,2Zm7,1l1,3ZM53,62l1,2l1-2Zm0,10l0,2l2-1ZM34,75l0,7l1,0l0-7Zm28,2l1,2ZM41,80l1,2Zm12,1l1,2l1-2Zm-7,3l0,1l5,0l0-1Z\" fill=\"#F7F8F9\"/><path d=\"M53,14l11,1l1,1L64,26L60,41L57,53l-1,5l0,3l-3,3l-8,1l-2-3L41,42l1-6l2,0l0-11l-2,3l0-12l1-1Z\" fill=\"#4399D1\"/><path d=\"M46,71l7,1l0,2l2,0l0,6l-4,4l-7,1l-3-5l0-5Z\" fill=\"#408CC3\"/><path d=\"M49,6L59,6l0,1L49,7Z\" fill=\"#FFFFFF\"/><path d=\"M59,7l6,0l0,1L59,8Z\" fill=\"#FFFFFF\"/><path d=\"M43,7l6,0l0,1L43,8Z\" fill=\"#FFFFFF\"/><path d=\"M42,91l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,92l3,1Z\" fill=\"#999999\"/><path d=\"M50,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-138\" viewBox=\"0 0 100 100\"><path d=\"M46,8l8,0l10,3l9,6l4,4l2,4l-1,5l0,9l1,4l-3,6l-5,2l-8,7l-2,2l-2,9l0,2l2,4l0,7l-4,6l-4,1l-4,2l-6,0l-6-1l0-2l-4-2l-1-2l0-9l2-2l2-4l-2-3l-1,0l0-10l1-2l3,0l-2-4l3-2l-2-2l-6,0l-7-3l-5-5l0-9l5-10l8-5l5-3Zm13,7l0,2l2-1Zm4,3l1,2l2-1Zm4,3l0,2l2-1ZM20,27l1,2Zm25,0l4,1Zm4,1l4,2l-1-2ZM19,30l0,7l1,0l0-7Zm19,3l1,2Zm8,0l-3,3l2,6l3-3l0-4l2-1Zm26,0l1,4ZM37,36l1,2Zm6,2l1,2Zm26,4l1,2Zm-1,2l1,2Zm-2,2l1,2l1-2ZM42,53l1,2Zm11,4l-1,2l2,0ZM40,60l0,5l1,0l0-5Zm12,0l1,3Zm6,3l1,4ZM43,66l0,1l8,0l0-1Zm12,3l1,2ZM33,75l0,8l1,0l0-8Zm26,1l0,5l1,0l0-5Zm-7,1l1,3l1-3Zm-1,4l1,2l1-2Zm-8,3l0,1l6,0l0-1Z\" fill=\"#FDFCFC\"/><path d=\"M45,14l9,0l5,1l0,2l5,2l3,2l0,2l2,0l3,7l0,8l-4,8l-2,0l-1,3l-9,6l-3,4l-2,7l-9,0l-1-1l0-8l3-6l9-9l2-6l-1-5l-5-3l-6,1l-4,4l-3,6l-3,1l-7-3l0-8l3-6l8-6Z\" fill=\"#DF6F80\"/><path d=\"M44,72l6,1l2,2l0,6l-3,3l-6,0l-3-3l0-6l2,0l0-2Z\" fill=\"#D05E6C\"/><path d=\"M79,30l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M46,6l8,0l0,1L46,7Z\" fill=\"#FFFFFF\"/><path d=\"M30,47l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,92l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M70,52l0,3l-2-1Z\" fill=\"#ADADAD\"/><path d=\"M41,7l5,0l0,1L41,8Z\" fill=\"#FFFFFF\"/><path d=\"M72,50l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M60,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,88l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M28,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-139\" viewBox=\"0 0 100 100\"><path d=\"M65,8l8,1l2,2l0,6L66,34l8,0l0,2l5,2l0,9l-3,2l-1,3l-4,2l-2,5l-4,3l-4,4l-2,4l-4,2l-2,3l-1,3l-4,2l-7,7l-1,3l-7,1l-5-1l-1-3l0-9l3-6l3-11l-7,0l0-1l9,0l1-1L26,59l-7-3l-1-7l4-8l2-1l-1-3l6-14l4-10l5-3l8-1Zm8,4l0,5l1,0l0-5ZM62,23l1,2Zm-1,2l1,2Zm-5,9l1,2Zm-2,6l0,1l9,0l0-1ZM21,44l1,2Zm45,5l1,2ZM19,50l1,3Zm7,2l0,1l8,0l0-1Zm16,6l1,2ZM38,69l1,2Zm-3,8l1,2Zm-7,1l1,3Zm10,2l-1,2l2,0Zm-5,3l0,2l3-1Z\" fill=\"#FDFDFD\"/><path d=\"M50,14l16,0l-1,6L57,34l-2,6l16,1l1,2l-4,6l-2,0l0,3l-5,4l-7,9L36,83l-2-1l3-10l5-12l2-6L26,52l3-9L40,15Z\" fill=\"#E6C557\"/><path d=\"M46,7L65,7l0,1L46,8Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l8,0l0,1L38,9Z\" fill=\"#FFFFFF\"/><path d=\"M26,82l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,40l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,64l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M35,10l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,92l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M31,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,6l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-140\" viewBox=\"0 0 100 100\"><path d=\"M41,9L56,9l5,2l1,1l0,5l-5,3l-3,3l-4,6l-1,4l0,9l1,7l5,4l2,1l5,3l7,1l7-2l6-4l5,0l5,3l0,9L87,74l-8,9l-5,1l-7,4L57,91L45,91L31,87L20,79l-5-3L9,66L8,60l1-2L8,37l6-11l3-2l1-3l4-2l6-4l1-3l7-1Zm19,4l1,4ZM46,33l0,7l1,0l0-7ZM9,38l1,2ZM90,60l1,3ZM9,61l1,2Zm80,3l1,2ZM12,68l1,2Z\" fill=\"#EAF4F9\"/><path d=\"M41,9L56,9l5,2l1,1l0,5l-5,3l-3,3l-4,6l-1,4l0,9l1,7l5,4l2,1l5,3l7,1l7-2l6-4l5,0l5,3l0,9L87,74l-8,9l-5,1l-7,4L57,91L45,91L31,87L20,79l-5-3L9,66L8,60l1-2L8,37l6-11l3-2l1-3l4-2l6-4l1-3l7-1Zm19,4l1,4ZM43,14l-9,3l-6,4l-5,4L16,36L14,46l0,9l2,9l6,9l7,6l12,6l14,0l10-2l8-4l8-8l4-8l-1-5L73,62L62,62l-8-3l-8-7l-4-9l0-9l2-7l6-8l4-3l0-2Zm3,19l0,7l1,0l0-7ZM9,38l1,2ZM90,60l1,3ZM9,61l1,2Zm80,3l1,2ZM12,68l1,2Z\" fill=\"#FAFBFB\"/><path d=\"M43,14l11,0l-2,4l-5,5l-4,6l-1,5l0,9l4,9l9,8l7,2l11,0l8-3l3-1l1,5l-5,9l-7,7l-8,4L55,85L41,85L29,79l-9-8l-5-9l-1-7l0-9l2-10l7-11l7-6l10-4Zm0,2L33,20l-8,6l-4,5l-4,8l-1,5l0,10l2,8l4,8l7,7l10,5l4,1l15,0l10-4l9-7l4-6l1-5L71,65L60,64l-7-3l-8-6l-4-8l-1-3l0-11l2-7l6-8l1-2Z\" fill=\"#5F7F99\"/><path d=\"M42,46l2,3l7,8l4,3l7,2l11,0l8-3l3-1l1,5l-5,9l-7,7l-8,4L55,85L41,85l-9-4l1-2l10,3l15,0l10-4l9-7l4-8l-3,1l-7,2L60,65l-7-3l-8-6l-4-6Z\" fill=\"#64839E\"/><path d=\"M42,46l2,3l7,8l4,3l7,2l11,0l8-3l3-1l1,5l-4-1l-6,3L65,66l-9-2L46,57l-5-7Z\" fill=\"#6E8AA4\"/><path d=\"M15,42l1,0l2,18l5,10l8,7l2,1l0,2l-5-2l-8-7l-5-9l-1-7l0-9Z\" fill=\"#5A7492\"/><path d=\"M7,44l1,0L8,58L7,58Z\" fill=\"#ECECEC\"/><path d=\"M45,7l9,0l0,1L45,8Z\" fill=\"#FFFFFF\"/><path d=\"M69,56l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,56l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,50l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M57,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,91l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,90l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-141\" viewBox=\"0 0 100 100\"><path d=\"M82,17l9,0l2,3l-1,7L84,46L79,58L72,75l-4,6l-7,0l-8-4l-3-3l-5,2l-3,3l-2,0l0,2l-4,1l-7-5l-1-2L26,62l-1-6l-6-3l-3-1l0-2l-6-2L9,45L6,44l1-5l1-2l4-1l13-4L77,18Zm9,3l1,4ZM78,23l0,1l5,0l0-1Zm2,3l-3,2l4,0ZM47,31l4,1Zm34,0l1,2Zm4,6l1,2Zm-7,2l1,2Zm6,1l1,2ZM7,41l1,2Zm6,0l2,2l0-2Zm61,7l1,2Zm-2,4l1,2Zm6,2l1,2ZM33,56l1,3Zm-6,3l1,2Zm41,2l1,2ZM34,63l1,3Zm40,0l1,2ZM28,64l1,2Zm20,1l0,2l2-1ZM29,67l0,7l1,0l0-7Zm9,1l1,2Zm26,2l1,2Z\" fill=\"#FCFCFC\"/><path d=\"M82,15l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M32,28l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,20l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,18l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,82l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,33l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,26l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,24l4,1Z\" fill=\"#E9E9E9\"/><path d=\"M54,22l4,1Z\" fill=\"#E9E9E9\"/><path d=\"M37,82l3,1Z\" fill=\"#949494\"/><path d=\"M25,30l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M37,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,17l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M79,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,50l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,29l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-142\" viewBox=\"0 0 100 100\"><path d=\"M76,14l7,1l6,3l3,6l1,8l0,14l-2,7l-3,3l-5,2l0,6l4,2l1,5l-3,4l-4,1l0,2L71,79l-4,4l-6-1l-5-3L50,67L44,81l-5,3l-6,0l-5-2l0-2l-8,0l0-2l-5-2l0-7l3-3l4-3l-7-2l-4-3L8,55L6,42l0-9l3-9l4-5l13,0l13,5l6,4l9-1l11-8l5-3ZM18,24l0,1l7,0l0-1Zm72,0l0,6l1,0l0-6ZM15,27l1,2ZM8,29l1,2Zm6,2l0,5l1,0l0-5Zm77,1l0,13l1,0l0-13ZM7,34l0,7l1,0l0-7Zm78,4l1,4ZM43,39l1,3Zm13,0l1,3ZM14,42l1,4ZM8,44l0,5l1,0l0-5Zm35,2l4,1Zm13,0l3,2l0-2Zm-9,1l0,1l5,0l0-1Zm43,1l1,3ZM9,51l1,3Zm27,0l2,2l0-2Zm10,1l1,2Zm-2,6l1,2ZM29,61l1,2Zm50,7l1,2ZM40,69l1,2Zm6,1l1,2Zm27,0l0,1l6,0l0-1ZM61,71l1,2ZM38,74l1,2Zm6,1l1,2Zm-7,1l1,2Z\" fill=\"#DA7178\"/><path d=\"M76,14l7,1l6,3l3,6l1,8l0,14l-2,7l-3,3l-5,2l0,6l4,2l1,5l-3,4l-4,1l0,2L71,79l-4,4l-6-1l-5-3L50,67L44,81l-5,3l-6,0l-5-2l0-2l-8,0l0-2l-5-2l0-7l3-3l4-3l-7-2l-4-3L8,55L6,42l0-9l3-9l4-5l13,0l13,5l6,4l9-1l11-8l5-3Zm1,5L65,25l-8,6l-2,3l-7-1l-4,1l-9-6L25,24l-7,0l-3,3L13,38l2,15l3,4l4,1l12-4l3-2l-7,8L22,70l1,3l8,0l4,6l3-1l5-13l5-15l0-2l4,0l2,7l4,10l5,12l3,0l4-6l9,0l0-4l-3-4l-2,0l-2-4l-5-6l-2-1l7,1l10,0l3-4l1-11L85,25l-4-5Zm13,5l0,6l1,0l0-6ZM8,29l1,2Zm83,3l0,13l1,0l0-13ZM7,34l0,7l1,0l0-7ZM8,44l0,5l1,0l0-5Zm82,4l1,3ZM9,51l1,3ZM46,70l1,2Zm-2,5l1,2Z\" fill=\"#FEFEFE\"/><path d=\"M18,25l9,0l14,7l2,5l-1,2L31,39l0,2l11,2l1,4l5,1L45,58L38,76l-1,2l-3,0l-2-3l0-3l-9,1l1-5l9-10l5-7L24,57l-6-1l-3-5L14,36l2-9Z\" fill=\"#E98386\"/><path d=\"M76,20l6,1l3,7l0,20l-5,2l-6-2L57,45l1-6l-2-5l3-4l2,0l0-2l11-7Z\" fill=\"#E67D80\"/><path d=\"M39,47l8,0l1,3L39,74l-2,4l-3,0l-2-3l0-3l-9,1l1-5l9-10l5-7l-5,2l1-4Z\" fill=\"#D26D70\"/><path d=\"M49,33l6,1l4,5l-2,6l9,1l12,2l6,2l-4,3l-8,0L60,49l-1-3l-5,1l-2,3l0-3l-9-1l-1-2L31,42l0-4l8,0l3,1l0-5l4,0Zm-6,6l1,3Zm13,0l1,3Z\" fill=\"#CE6668\"/><path d=\"M56,37l3,2l-2,6l9,1l12,2l6,2l-4,3l-8,0L60,49l-1-3l-5,1l-2,3l0-3l-3-1l5-2l1-2l2,0Z\" fill=\"#853134\"/><path d=\"M17,17l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,26l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,85l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,63l4,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,84l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,70l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M70,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,12l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,81l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M71,79l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M45,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,20l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-143\" viewBox=\"0 0 100 100\"><path d=\"M35,14l8,0l7,2l0,2l3-1l2,0l2-2l11,0l8,5l2,4l0,6l5,0l0,2l7,5l3,3l0,10l-5,8L76,62l3,2l0,7l-3,7l-5,2l-5,4l-3,1l-9,0l-6-2L32,83l-7-1l-2-4l-3-1l-3-4l0-14l1-2l-7-3l-1-2L7,49l1-3l0-7L7,36l4-3l9-6l3-1l2-5l3-3ZM24,25l1,2Zm52,0l0,5l1,0l0-5ZM91,41l0,8l1,0l0-8ZM77,65l0,5l1,0l0-5Zm-7,1l1,2Z\" fill=\"#FDFDFD\"/><path d=\"M44,43l9,0l6,4l6,7l5,10l0,6l-4,6l-3,2L53,78l-7-2L34,77l-6-4l-3-3l0-8l4-6l8-9l2,0l1-3Z\" fill=\"#E89B46\"/><path d=\"M59,21l7,0l4,5l0,6l-5,8l-8-1l-3-2l-1-8l1-4Z\" fill=\"#D28A40\"/><path d=\"M36,20l6,0l4,5l1,6l-3,7l-2,1l-6,0l0-2l-3,0l0-3l-2,0l0-8l2-4Z\" fill=\"#D48B43\"/><path d=\"M75,38l6,0l4,4L83,52l-5,4l-5-1l-4-5l0-6l4-5Z\" fill=\"#D2873F\"/><path d=\"M18,35l6,0l5,5l1,7l-5,5l-5,0l-4-3l-2-5l1-6Z\" fill=\"#CF8740\"/><path d=\"M57,13l11,0l0,1L57,14Z\" fill=\"#FFFFFF\"/><path d=\"M54,86l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M32,84l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M35,12l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M41,83l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,79l2,1l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M48,84l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,27l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,62l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-144\" viewBox=\"0 0 100 100\"><path d=\"M57,11l6,2l4,12l-1,4l1,1l5,8l2,2l6,2l10,1l2,4l-3,5l-9,4l-7,3l-3,3l-1,3l-2,0l0,3L65,78l-3,9L52,87l-2-2l1-8l-2,0L46,65l-4-6l-2-2L25,52l0-6l8-3l9-3l3-5l4-12l2-2l-1-6l4-3Zm-6,5l1,3ZM65,69l1,2Zm-1,3l1,2Zm-2,8l1,2ZM51,81l1,3Zm10,3l1,2Z\" fill=\"#EDC760\"/><path d=\"M57,11l6,2l4,12l-1,4l1,1l5,8l2,2l6,2l10,1l2,4l-3,5l-9,4l-7,3l-3,3l-1,3l-2,0l0,3L65,78l-3,9L52,87l-2-2l1-8l-2,0L46,65l-4-6l-2-2L25,52l0-6l8-3l9-3l3-5l4-12l2-2l-1-6l4-3Zm0,4l-2,2L53,28L48,40l-6,4L31,47l0,4l8,2l7,4l2,0l2,5l3,8l2,13l3,1l4-16l4-8l5-4l11-4l5-2l-1-3L72,43l-6-4l-4-7L59,16Zm-6,1l1,3ZM65,69l1,2Zm-1,3l1,2Zm-2,8l1,2ZM51,81l1,3Zm10,3l1,2Z\" fill=\"#F8F6F4\"/><path d=\"M23,57l6,0l-1,3l2,1l0,2l2,1l4,3l3,1l-1,4l-5,2l-3,7l-2,2l1,2l-6,1l-3-1L17,75l-6-3l0-4l9-3l-2-1l2-6Z\" fill=\"#FCFAF6\"/><path d=\"M18,14l8,0l2,4l0,5l8,3l1,2l-1,2l-7,3l-3,8l-8,1l-2-3l0-5l-5-3L7,30l1-3l7-4l2-8Zm7,2l1,2Zm-8,2l1,4Zm0,19l1,2Z\" fill=\"#F4F1ED\"/><path d=\"M24,59l2,2l2,5l6,3l0,2l-6,3l-3,9l-2-1l-3-8l-6-3l1-3l6-2Z\" fill=\"#DFBB5F\"/><path d=\"M21,17l2,0l2,8l7,2l-3,3l-4,1l-2,8l-2,0l-4-8l-5-2l0-2l6-3Z\" fill=\"#DDB85F\"/><path d=\"M78,50l3,1L68,58l-4,5L60,74l-2,0l1-8l3-6l8-7Z\" fill=\"#C08434\"/><path d=\"M55,22l1,4L53,36l-4,6l-2-1l5-10ZM44,43l2,1Zm-2,1l2,0l0,2l-9,2l0,2l6,1l-4,1l-7-2l1-3Z\" fill=\"#BF8940\"/><path d=\"M80,41l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,88l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,55l4,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M9,68l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M34,41l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,9l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,64l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,58l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,57l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,57l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,56l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M83,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M91,50l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M20,43l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,42l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,40l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,39l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,22l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,61l2,1Z\" fill=\"#666666\"/><path d=\"M35,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,31l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M31,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-145\" viewBox=\"0 0 100 100\"><path d=\"M39,30l10,0l8,5l7,5l2,5l0,4l5-1l11-9l6,0l5,2l1,3l-1,6l1,3l-1,5l-5,1l-9,7l-8,3l-9,0l-9-4l-4-3l-2,0l-3-5l-1-5l-7,1l-5,6l-2,4l-4,2l-5,2l-7-5L9,61L7,58l1-6l6-8l5-3l1-3l6-3ZM38,45l0,1l6,0l0-1Zm26,1l1,2ZM8,54l1,3Z\" fill=\"#C8E8E4\"/><path d=\"M59,69l12,1l0,1L61,71Z\" fill=\"#E4E4E4\"/><path d=\"M82,37l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M38,52l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,33l3,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M79,39l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,69l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,68l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,68l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,68l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M49,62l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M90,59l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,48l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,29l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,62l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M36,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,46l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,29l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-146\" viewBox=\"0 0 100 100\"><path d=\"M73,38l15,0l6,2l0,5l-6,2l-3-1L75,46l-6,3l5,5l-1,7l-3,3l-8,1l-5-2l-2-2l-2-4l-1,5l-3,8l-6,1l-5-2l0-6l4-8l5-3l5-4l4-2l7-2l5-4ZM62,54l2,2l0-2Zm10,1l1,3ZM56,56l1,4ZM40,61l1,2Zm8,5l1,2Z\" fill=\"#C1A2DB\"/><path d=\"M73,38l7,0l-1,2l-8,2l-9,6l-3,1l0,6l-2,3l2,0l1,5l-3,0l-2-2l-2-4l-1,5l-3,8l-6,1l-5-2l0-6l4-8l5-3l5-4l4-2l7-2l5-4ZM40,61l1,2Zm8,5l1,2Z\" fill=\"#D6BEE7\"/><path d=\"M80,38l8,0l6,2l0,5l-6,2l-3-1L75,46l-6,3l-5,1l-2-1l1-3l10-6Z\" fill=\"#BA9DD0\"/><path d=\"M6,50l5,2l0,6L6,59Zm3,3l1,4Z\" fill=\"#F5F5F5\"/><path d=\"M73,36l15,0l0,1L73,37Z\" fill=\"#938699\"/><path d=\"M75,46l10,0l0,1L75,47Z\" fill=\"#D4B2F6\"/><path d=\"M61,43l2,1l-1,1l-6,0l0-1Z\" fill=\"#FFF4FF\"/><path d=\"M62,66l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,72l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,47l3,1Z\" fill=\"#E2C6E2\"/><path d=\"M72,47l3,1Z\" fill=\"#CDB1E9\"/><path d=\"M68,38l3,1Z\" fill=\"#9494FF\"/><path d=\"M66,65l2,1Z\" fill=\"#BFBFFF\"/><path d=\"M60,65l2,1Z\" fill=\"#FFBFFF\"/><path d=\"M7,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,48l2,1Z\" fill=\"#FFDFFF\"/><path d=\"M50,47l2,1Z\" fill=\"#FFD4FF\"/><path d=\"M52,46l2,1Z\" fill=\"#D4D4FF\"/><path d=\"M54,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M90,38l2,1Z\" fill=\"#FF7FFF\"/><path d=\"M88,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,37l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-147\" viewBox=\"0 0 100 100\"><path d=\"M68,15l9,0l2,4l10,5l1,3l3,1l0,5l-7,4L71,49l-2,4l-8-1l-4-2l-1-7l3-5l2-9l2-4l2-1l0-6ZM62,29l1,2Zm29,0l1,3ZM60,36l1,2Zm-3,8l1,4Z\" fill=\"#FBF9F9\"/><path d=\"M40,18l7,1l3,5l1,6l0,2l2,4l2,16l-3,5l-8,0l-5-3l0-2l-2,0l-1-3l-4-4l-3-4l-1-3l-4-4l0-2l-1-4l11-6Zm9,9l1,3Zm2,10l1,4Zm1,5l0,8l1,0l0-8Z\" fill=\"#FBFCFC\"/><path d=\"M20,53l5,0L39,64l7,3l2,2l0,5l-4,3l-2,4l-4,2l-5,1l-7-3l-2-1l-1-2L9,72L7,71l0-6l6-6l5-4ZM46,70l1,3Z\" fill=\"#FEFDFE\"/><path d=\"M81,55l6,0l2,2l1,10l2,4l0,3l-3,3L78,79l-7,2l-5,0l0-2l-4,0l-3-6l-1-3l-4-4l2-4l13-3Zm6,3l1,3Zm1,3l1,2Zm-3,9l1,2Z\" fill=\"#FBFAFA\"/><path d=\"M71,19l4,1l12,9l-1,4L73,43l-7,6l-4-1l-1-3l6-15Z\" fill=\"#F67859\"/><path d=\"M79,59l3,0l3,9l-1,5L69,77L60,66l1-2l15-4Z\" fill=\"#F7C749\"/><path d=\"M20,59l5,0L40,70l-1,4l-5,5L22,72l-7-3l1-6Z\" fill=\"#9C6FBC\"/><path d=\"M38,24l5,0l3,9l2,13l0,5l-4-1L36,39l0-2l-2,0l-3-4l0-4l6-4Z\" fill=\"#4EB8BF\"/><path d=\"M71,19l4,1l12,9l-1,4L73,43l-7,6l-4-1l-1-3l6-15Zm1,2l-4,9L64,42l0,5l5-3L85,31l0-2l-7-4Z\" fill=\"#943B32\"/><path d=\"M79,59l3,0l3,9l-1,5L69,77L60,66l1-2l15-4Zm-1,2l-9,3l-6,1l2,4l4,6l15-3l-2-9l-1-2Z\" fill=\"#7E532E\"/><path d=\"M71,81l3,1l-2,1l-6,0l0-1Z\" fill=\"#FFFFFF\"/><path d=\"M78,79l4,1l-6,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,53l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,78l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,59l4,2l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,58l6,0l0,1l-6,0Z\" fill=\"#F0F0F0\"/><path d=\"M18,52l0,3l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,51l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M33,85l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,58l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M71,56l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,39l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M40,16l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,59l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,53l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,21l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,18l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-148\" viewBox=\"0 0 100 100\"><path d=\"M44,10l14,0l11,4l6,2l0,3l4,2l4,1l1,3l3,3l5,12l1,3l0,11L89,66l-6,9l-4,2l-9,7L60,88L39,88L28,84l-5-2l-6-6l-3-2l-1-3l-3-3L7,61L8,51l0-7L7,40l7-14l3-4l4-1l2-4l4-1l8-4Zm-4,6l0,1l5,0l0-1ZM28,22l-3,2l1,2l4-4Zm42,0l2,3l2-1Zm4,3l1,2Zm4,4l1,2ZM20,30l-1,2l2,0Zm59,1l1,2ZM17,35l-1,2l2,0Zm41,5l1,3Zm3,0l1,2ZM36,41l1,3l1-3Zm54,0l1,2ZM14,43L13,53l2,4l0-14Zm77,1l0,9l1,0l0-9Zm-7,1l1,2ZM33,55l0,2l2-1Zm57,1l1,2ZM35,58l1,3l4,1l-4-4Zm26,0l-4,4l5-2Zm21,1l-1,2l2,0ZM40,62l2,2l4-1Zm14,0l-3,2l6-1ZM17,63l1,2Zm-6,2l1,3Zm65,4l1,2ZM22,70l0,3l4,2l-2-4Zm49,4l-3,3l4-1l1-2ZM26,75l1,2l2-1Zm5,3l1,2l4-1Zm30,1l-1,2l5-1Zm-6,2l4,1ZM44,82l0,1l11,0l0-1Z\" fill=\"#ECC55E\"/><path d=\"M44,10l14,0l11,4l6,2l0,3l4,2l4,1l1,3l3,3l5,12l1,3l0,11L89,66l-6,9l-4,2l-9,7L60,88L39,88L28,84l-5-2l-6-6l-3-2l-1-3l-3-3L7,61L8,51l0-7L7,40l7-14l3-4l4-1l2-4l4-1l8-4Zm6,5L37,17L25,24l0,2l-4,2l-5,9l-2,5L13,53l3,11l7,10l9,6l10,3l13,0l12-4l6-4l4-4l0-2l2,0l5-10l1-14l-2-9l-3-5l-3-4l-2,0l-2-4L63,17ZM90,41l1,2Zm1,3l0,9l1,0l0-9ZM90,56l1,2ZM11,65l1,3Z\" fill=\"#F8F8F8\"/><path d=\"M39,89l21,0l0,1L39,90Z\" fill=\"#F2F2F2\"/><path d=\"M44,8L58,8l0,1L44,9Z\" fill=\"#E5E5E5\"/><path d=\"M33,87l6,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,11l4,1l-2,1Z\" fill=\"#BFBFBF\"/><path d=\"M35,10l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,86l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M17,76l2,2l-2,0Z\" fill=\"#DFDFDF\"/><path d=\"M29,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,83l2,1Z\" fill=\"#909090\"/><path d=\"M74,81l2,1Z\" fill=\"#CFCFCF\"/><path d=\"M71,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,13l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M33,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-149\" viewBox=\"0 0 100 100\"><path d=\"M46,10l13,1l11,4l8,4l9,9l5,12l1,4l0,12L89,67l-4,6l-4,2l-8,7l-8,4l-6,2L40,88L30,85l-6-3l-2-3l-4-1l-2-5l-3-1L8,62L7,53l1,0L8,39l4-9l3-3l2-4l5-4l15-7ZM33,23l-2,2l5-1ZM9,39l1,2Zm23,2l0,3l2,0l0-3Zm29,0l0,3l2,0l0-3ZM30,43l1,2Zm29,0l1,2Zm1,2l4,1Zm31,0l0,10l1,0l0-10ZM47,55l-2,2l7,0l-2-2Zm43,1l1,2ZM52,57l0,2l2-1Zm-9,1l1,2ZM9,59l1,2Zm33,3l0,7l2-4l0-3Zm13,3l1,2Z\" fill=\"#F4CB63\"/><path d=\"M46,10l13,1l11,4l8,4l9,9l5,12l1,4l0,12L89,67l-4,6l-4,2l-8,7l-8,4l-6,2L40,88L30,85l-6-3l-2-3l-4-1l-2-5l-3-1L8,62L7,53l1,0L8,39l4-9l3-3l2-4l5-4l15-7Zm-4,4L31,18l-8,6L15,35l-2,7l0,15l4,11l8,9l12,6l3,1l19,0l10-4l9-7l6-9l3-11L86,41L82,31l-7-9l-9-6l-7-2ZM9,39l1,2Zm82,6l0,10l1,0l0-10ZM90,56l1,2ZM9,59l1,2Z\" fill=\"#FAF8F3\"/><path d=\"M31,32l6,0l5,4l1,9l-3,5l-4,2l-6,0l-5-5l-1-7l4-6Zm1,9l0,3l2,0l0-3Zm-2,2l1,2Z\" fill=\"#FDFCFD\"/><path d=\"M61,32l6,0l5,3l3,7l-2,6l-4,3l-8,0l-6-7l1-7Zm0,9l0,3l2,0l0-3Zm-2,2l1,2Zm1,2l4,1Z\" fill=\"#FDFDFD\"/><path d=\"M45,57l7,0l0,2l3-1l2,6l-1,7l-4,5l-7-1l-3-4l2-13Zm10,8l1,2Z\" fill=\"#D25B50\"/><path d=\"M45,57l7,0l0,2l3-1l2,6l-1,7l-2-4l-2-2l-6,1l-3,0l1-8Zm10,8l1,2Z\" fill=\"#63271E\"/><path d=\"M40,89l19,0l0,1L40,90Z\" fill=\"#FFFFFF\"/><path d=\"M50,9l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M7,42l1,0l0,5L7,47Z\" fill=\"#FFFFFF\"/><path d=\"M37,10l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,86l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,10l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,9l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,8l4,1Z\" fill=\"#B2B2B2\"/><path d=\"M59,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,84l2,1Z\" fill=\"#909090\"/><path d=\"M74,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,17l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M72,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,15l2,1Z\" fill=\"#6A6A6A\"/><path d=\"M70,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,13l2,1Z\" fill=\"#BF7FBF\"/><path d=\"M66,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-150\" viewBox=\"0 0 100 100\"><path d=\"M45,11l10,0l10,2l15,9l2,1l1,3l5,5l1,4l-1,1l3,3l1,7l0,15l-3,3l0,3l-3,3l-2,4l-2,3l-6,3l0,2l-6,1L58,87L47,88L30,84L20,77l-6-5l-3-3l0-2L8,66L9,36l3-6l2-1l1-3l4-2l9-8l10-4ZM40,42l-2,3l3-1Zm17,0l1,2Zm33,0l1,3ZM58,44l4,3l6-1l0-1ZM34,46l-5,1l1,2l7-1l-1-2Zm31,1l0,1l5,0l0-1Zm25,9l1,2ZM47,61l0,1l5,0l0-1ZM9,62l1,3Zm43,0l3,3l2-1Zm-8,1l-1,2l2,0Zm-2,2l1,2Z\" fill=\"#F0C55D\"/><path d=\"M7,41l1,0L8,61L7,61Z\" fill=\"#FFF259\"/><path d=\"M45,9L55,9l0,1L45,10Z\" fill=\"#876132\"/><path d=\"M92,46l1,0l0,9l-1,0Z\" fill=\"#C61C00\"/><path d=\"M41,88l6,0l0,1l-6,0Z\" fill=\"#E9D469\"/><path d=\"M53,88l5,0l0,1l-5,0Z\" fill=\"#CB9865\"/><path d=\"M40,10l5,0l0,1l-5,0Z\" fill=\"#C3A972\"/><path d=\"M58,87l4,1Z\" fill=\"#D88C66\"/><path d=\"M37,87l4,1Z\" fill=\"#BF8C3F\"/><path d=\"M30,85l4,1Z\" fill=\"#9F9F1F\"/><path d=\"M55,10l4,1Z\" fill=\"#BF9F5F\"/><path d=\"M62,86l3,1Z\" fill=\"#A4852D\"/><path d=\"M34,86l3,1Z\" fill=\"#7F6338\"/><path d=\"M65,85l3,1Z\" fill=\"#D4D42A\"/><path d=\"M66,13l3,1Z\" fill=\"#735932\"/><path d=\"M62,11l3,1Z\" fill=\"#AA7F54\"/><path d=\"M35,11l3,1Z\" fill=\"#AA7F54\"/><path d=\"M68,84l2,1Z\" fill=\"#D4D4AA\"/><path d=\"M28,84l2,1Z\" fill=\"#DF3F1F\"/><path d=\"M70,83l2,1Z\" fill=\"#AC8836\"/><path d=\"M22,80l2,1Z\" fill=\"#BF7F5F\"/><path d=\"M77,79l2,1Z\" fill=\"#DA8876\"/><path d=\"M77,20l2,1Z\" fill=\"#7F462A\"/><path d=\"M73,17l2,1Z\" fill=\"#D48A3F\"/><path d=\"M24,17l2,1Z\" fill=\"#5F5F3F\"/><path d=\"M29,14l2,1Z\" fill=\"#FFFF7F\"/><path d=\"M31,13l2,1Z\" fill=\"#E9D43F\"/><path d=\"M33,12l2,1Z\" fill=\"#A56C52\"/></symbol><symbol id=\"icon-151\" viewBox=\"0 0 100 100\"><path d=\"M75,9l9,0l6,2l-1,2l1,6l-2,3l5,2l0,5l-5,3l-5,1l1,3l3,1l1,4l2,7l0,10l-2,6l-2,0l1,4l-6,9l-4,2l-5,4l-8,4l-7,2L40,89L28,85l-7-4l-4-2l-2-3l-3-3L7,63L7,43l7-13l4,0l-1-3l5-3l2,0l0-4l6-1l8-3l5-1l10,0l14,2l0-5l4-2ZM91,25l1,3ZM11,37l1,2ZM8,44l1,2Zm79,0l1,4ZM38,47l-7,3l-6-1l0,2l9,1l5-3Zm17,2l2,2l9,1l3-2l-2-1Zm33,0l0,8l1,0l0-8Zm-1,9l1,3ZM8,60l1,3Zm36,2l-2,2l6-1Zm-6,3l0,3l2-3Zm16,2l1,2Z\" fill=\"#F2CA68\"/><path d=\"M75,9l9,0l6,2l-1,2l1,6l-2,3l5,2l0,5l-5,3l-5,1l1,3l3,1l1,4l2,7l0,10l-2,6l-2,0l1,4l-6,9l-4,2l-5,4l-8,4L54,89l0-2l13-5l10-9l4-6l2-6l0-16l-4-9l-2-3l-8-3l0-2l-3,0l0,3l-6-2l-3-5l0-5l-8-1l2-1l0-2l16,2l0-5l4-2ZM91,25l1,3ZM87,44l1,4Zm1,5l0,8l1,0l0-8Zm-1,9l1,3Z\" fill=\"#F6F5F2\"/><path d=\"M45,63l6,0l4,6l-1,4l-6-2l-7,0l-5,1l-1,0l0-5l4-1Z\" fill=\"#943D31\"/><path d=\"M74,13l10,0l-1,5l-4,6l7,2l0,2L73,28l1-4l6-8l-6,0Z\" fill=\"#466788\"/><path d=\"M60,64l2,0l4,7l-1,5l-2,2l-4-1l-1-1l0-9Z\" fill=\"#4997BC\"/><path d=\"M14,30l5,0L11,45L8,46l3,0l-1,5L8,51L7,43Zm-3,7l1,2Z\" fill=\"#FBF7E9\"/><path d=\"M75,7L85,7l2,2L75,8Z\" fill=\"#FFFFFF\"/><path d=\"M43,13l10,0l0,1L43,14Z\" fill=\"#B29088\"/><path d=\"M45,90l7,0l0,1l-7,0Z\" fill=\"#FFFFDA\"/><path d=\"M57,15l7,0l0,1l-7,0Z\" fill=\"#F7F7F7\"/><path d=\"M83,33l5,0l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M38,14l5,0l0,1l-5,0Z\" fill=\"#DBAF9E\"/><path d=\"M57,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,88l4,1Z\" fill=\"#7F744A\"/><path d=\"M53,14l4,1Z\" fill=\"#DCC5AE\"/><path d=\"M71,8l4,1Z\" fill=\"#C9C9C9\"/><path d=\"M37,89l3,1Z\" fill=\"#AAAA63\"/><path d=\"M61,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M88,21l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M31,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,15l3,1Z\" fill=\"#DDDDCC\"/><path d=\"M64,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,87l2,1Z\" fill=\"#8C7219\"/><path d=\"M67,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,86l2,1Z\" fill=\"#FFFF3F\"/><path d=\"M70,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,84l2,1Z\" fill=\"#A9947F\"/><path d=\"M72,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,18l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-152\" viewBox=\"0 0 100 100\"><path d=\"M79,18l3,1l2,4l4,2l2,5l1,20l-1,0l0,12l1,3l-3,3l-7,4l-2,1L62,75L39,78L25,80l-9-1L9,73L7,69l1-7l1-1l2-6L7,53L6,51L6,37l5-5l1-2l30-6Zm8,9l1,2Zm1,3l0,10l1,0l0-10ZM7,38L7,51l1,0L8,38Zm5,18l1,2ZM8,66l1,2Z\" fill=\"#FBFAFA\"/><path d=\"M9,73l6,5l-1,2L9,75Z\" fill=\"#FFFFFF\"/><path d=\"M45,77l11,0l0,1L45,78Z\" fill=\"#FFFFFF\"/><path d=\"M71,17l8,0l0,1l-8,0Z\" fill=\"#DFDFDF\"/><path d=\"M42,22l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,81l6,0l0,1l-6,0Z\" fill=\"#E5E5E5\"/><path d=\"M39,78l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,76l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M73,74l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,19l6,0l0,1l-6,0Z\" fill=\"#BFBFBF\"/><path d=\"M25,80l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,79l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M62,75l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M91,57l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,23l5,0l0,1l-5,0Z\" fill=\"#D2D2D2\"/><path d=\"M53,20l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M22,26l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,25l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,24l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,21l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,18l4,1Z\" fill=\"#D8D8D8\"/><path d=\"M16,80l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,28l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-153\" viewBox=\"0 0 100 100\"><path d=\"M74,9L85,9l4,2l-1,4l1,59l-3,2l-1,2l-9,5l-9,1l-8-3l-4-3l-2-2l-2,0l-2,5l-2,1l-1,3L34,91L23,91l-9-5l-3-2L9,79l0-7l2-3l1-4l4-1l3-4l1-2l8-2l0-33l2-2l4-2l22-5l5-2Zm-9,8l4,1ZM29,23l0,33l1,0l0-33Zm53,5l1,4ZM69,32l4,1ZM35,35l1,2Zm23,0l4,1Zm-4,1l4,1Zm28,2l0,28l1,0l0-28ZM43,39l4,1Zm-7,1l0,22l1,0l0-22Zm30,0l4,1ZM41,42l1,2Zm22-1L51,44l-3,1l1,3l1,1l1,13l5-5l14-7l-2-1l0-7Zm6,1l0,7l1,0l0-7ZM49,49l0,27l1,0l0-27Zm19,7l0,1l6,0l0-1ZM42,59l0,14l1,0l0-14Zm19,1l1,2ZM27,63l4,1Zm25,0l1,2Zm-1,3l1,3Zm30,2l1,2ZM52,70l1,3ZM17,71l1,2Zm-7,2l0,5l1,0l0-5Zm7,4l1,2Zm31,0l1,2ZM25,84l0,1l7,0l0-1Z\" fill=\"#FAFAF9\"/><path d=\"M79,14l2,0l1,2l1,18l0,33l-4,6l-4,3l-8,1l-5-2l0-2l-2,0l-2-4l1-5l1-2l2,0l1-3l4-2l8,0l1-26L43,40l-1,4l0,33l-2,3l-2,0l0,2l-4,2L23,84l-5-5l-1-6l1-4l8-5l7-1l3,0l0-37l8-3l21-5Z\" fill=\"#DAB542\"/><path d=\"M89,15l1,0l0,54l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,92l11,0l0,1L23,93Z\" fill=\"#E7E7E7\"/><path d=\"M74,7L85,7l0,1L74,8Z\" fill=\"#FFFFFF\"/><path d=\"M55,12l4,1l-7,1Z\" fill=\"#EFEFEF\"/><path d=\"M67,85l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M16,61l2,1l-3,2Z\" fill=\"#FFFFFF\"/><path d=\"M57,43l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M46,14l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M72,84l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,84l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,45l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,17l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M70,8l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,50l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,42l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,19l2,1Z\" fill=\"#666666\"/><path d=\"M59,11l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-154\" viewBox=\"0 0 100 100\"><path d=\"M48,15l6,1l5,3l2,1l-1,8l1,4l1,3l4,5l3-1l0-7l5-3l3-2l7,0l7,3l2,5l-1,6l-7,7l1,8L83,75l-4,6l-2-1l-5,2L62,83L35,83L25,82l-6-4l-2-1L14,61l0-7l-2-3l-1-4L8,46L6,43l1-7l2-3l7-3l7,1l5,2l2,3l0,5l3,0l5-8L37,23l4-6l4-1ZM38,24l1,4Zm6,3l2,3l5,1l1-2Zm-4,4l1,2Zm5,2l1,2Zm25,0l1,3Zm6,2l1,3Zm15,1l1,2ZM28,37l1,2Zm28,1l1,2ZM7,39l1,3Zm50,1l1,2Zm22,0l2,2l2-2ZM21,41l1,2Zm-7,1l1,2l2-1Zm56,2l-1,2l3-1ZM60,45l1,2ZM19,47l0,4l2-1Zm18,0l1,2Zm-6,2l2,3l2-1Zm47,0l1,2Zm6,3l1,4Zm-7,2l1,2Zm6,3l1,2ZM15,58l1,2Zm67,4l0,5l1,0l0-5Zm-7,3l-1,4l2,0ZM17,66l1,3Zm7,2l1,2Zm57,2l1,4ZM18,72l1,4Zm6,1l1,2Zm44,2l0,1l5,0l0-1Zm-8,1l4,1ZM36,77l4,1Zm5,0l0,1l18,0l0-1Z\" fill=\"#E8C254\"/><path d=\"M48,15l6,1l5,3l2,1l-1,8l1,4l1,3l4,5l3-1l0-7l5-3l3-2l7,0l7,3l2,5l-1,6l-7,7l1,8L83,75l-4,6l-2-1l-5,2L62,83L35,83L25,82l-6-4l-2-1L14,61l0-7l-2-3l-1-4L8,46L6,43l1-7l2-3l7-3l7,1l5,2l2,3l0,5l3,0l5-8L37,23l4-6l4-1ZM38,24l1,4Zm6,3l2,5L37,47l-1,3l-5-2l-7-5l-2,0l1-5l-3-3l-5,1l-1,7l4,2l5,21l1,9l5,2l12,1l18,0l14-2l2-2l1-3l-2,0l0-2l2,0l1-9l4-18l2-2l-6-1L67,47l-4,2L56,37l-4-7l0-1Zm-4,4l1,2Zm30,2l1,3Zm6,2l1,3Zm15,1l1,2ZM28,37l1,2ZM7,39l1,3ZM84,52l1,4Zm-1,5l1,2ZM15,58l1,2Zm67,4l0,5l1,0l0-5ZM17,66l1,3Zm64,4l1,4ZM18,72l1,4Z\" fill=\"#F5F3ED\"/><path d=\"M25,69l49,0l1,4l-2,2L60,77L34,77l-8-1l-1-1Z\" fill=\"#D9B54C\"/><path d=\"M25,69l49,0l1,4l-2,1l0-3L58,72L26,72l-1,3Z\" fill=\"#673E13\"/><path d=\"M35,84l27,0l0,1L35,85Z\" fill=\"#F0F0F0\"/><path d=\"M62,83l10,0l0,1L62,84Z\" fill=\"#FFFFFF\"/><path d=\"M25,83l10,0l0,1L25,84Z\" fill=\"#FFFFFF\"/><path d=\"M77,25l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,23l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M72,82l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,31l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M23,30l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M86,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,15l2,1Z\" fill=\"#555555\"/><path d=\"M45,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-155\" viewBox=\"0 0 100 100\"><path d=\"M41,13l18,0l12,7l9,9l4,2l7,10l2,6l-1,9l-4,4l-9,5l-7,2l0,11l-5,5l-5,2l-6,1L42,86L31,84l-4-4l-1-9l1-2l-4-2l0-1L13,64l-2-4L8,59L6,56l0-9l3-7l6-6l2-4l2-1l2-2l7-6l9-6ZM77,34l1,2Zm4,5l1,2Zm9,4l1,2ZM14,46l1,2ZM7,48l0,7l1,0l0-7Zm77,0l1,3Zm7,0l1,4ZM13,52l1,2Zm34,0l0,1l5,0l0-1ZM18,58l2,2l4-1Zm57,0l4,1ZM25,60l0,1l10,1l0-2Zm35,0l0,1l10,0l0-1ZM36,64l1,2Zm27,6l0,5l1,0l0-5Zm7,0l0,7l1,0l0-7ZM27,72l0,5l1,0l0-5Zm7,0l-1,3l2,0Zm28,4l-1,2l3-1ZM42,80l0,1l12,0l0-1Z\" fill=\"#F9F6F2\"/><path d=\"M45,18l9,0l10,4L76,33l8,11l0,11l-4,3l-8,2l-9,0l-4-1l1-7l1-1l-1-7l-3-2l-9,0l-2,2l0,6l1,3l2,1l-7,0l-2-1l-1,3l0-2L26,57l-3,0l-1,2l-6-2l-2-2l0-7l4-8l4,1l8,0l6-5l1-6l0-3l-2,0l0-2l-2-1l6-4Z\" fill=\"#DA463B\"/><path d=\"M64,25l5,1l8,8l1,4l-4,2l-6-1l-5-5l0-8Z\" fill=\"#FCF9F8\"/><path d=\"M60,54l11,1l4,2l0,2l-3,1l-9,0l-4-1Z\" fill=\"#C8A78A\"/><path d=\"M35,54l4,0l1,4l-4,2L26,60l0-2l-3-1Z\" fill=\"#CFB094\"/><path d=\"M42,87l14,0l0,1L42,88Z\" fill=\"#E5E2E2\"/><path d=\"M56,86l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M36,86l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,11l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M41,11l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,66l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,66l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,65l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,27l2,0l-1,2Z\" fill=\"#D4D4D4\"/><path d=\"M77,25l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M21,25l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,23l2,0l-1,2Z\" fill=\"#DDDDDD\"/><path d=\"M23,23l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,13l3,1Z\" fill=\"#EEEEEE\"/><path d=\"M62,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,12l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-156\" viewBox=\"0 0 100 100\"><path d=\"M30,9l8,0l5,2l2,0l0,2l2,0l1,4l8-6l5-2L71,9l5,1l1,2l3,2l2,5l1,7l8,3l2,4l0,14l-5,5l0,14L87,83l-3,5L74,90L60,91L34,91L21,90l-7-3l1-4l-1-5l-2,0L9,53L7,49l1,0L8,31l6-3l8,0l-1-2l0-11l5-3ZM80,20l1,2Zm-8,3l1,2ZM50,30l0,2l2-1ZM36,32l0,1l6,0l0-1Zm8,0l0,1l5,0l0-1Zm16-1l-5,1l0,1l9,0Zm17,1l0,1l6,0l0-1ZM17,33l2,2l6-1l0-1Zm9,0l0,1l10,0l0-1Zm16,0l0,11l1,0l0-11Zm49,0l0,13l1,0l0-13ZM14,37l0,9l1,0l0-9Zm42,2l0,8l3-1l-2,0l0-7Zm8,7l0,1l19,0l0-1ZM42,46L25,47l0,1l19,0Zm14,2l0,17l1,0l0-17Zm24,0l1,3ZM18,50l1,3Zm-7,2l0,7l1,0l0-7Zm75,2l0,10l1,0l0-10Zm-7,5l0,8l1,0l0-8ZM12,62l0,7l1,0l0-7Zm7,0l0,5l1,0l0-5Zm24,0l0,8l1,0l0-8Zm42,6l0,15l1,0l0-15ZM20,69l-1,4l1,4l2-1l-1-7Zm36,2l1,3Zm22,2l0,7l1,0l0-7ZM61,83l0,1l12,0l0-1Z\" fill=\"#5B5652\"/><path d=\"M30,9l8,0l5,2l2,0l0,2l2,0l1,4l8-6l5-2L71,9l5,1l1,2l3,2l2,5l1,7l8,3l2,4l0,14l-5,5l0,14L87,83l-3,5L74,90L60,91L34,91L21,90l-7-3l1-4l-1-5l-2,0L9,53L7,49l1,0L8,31l6-3l8,0l-1-2l0-11l5-3Zm34,5l-7,4l-5,7l-1,4l3,1l0,2l-4-2l-1-1l-5-9l-6-5l-8,0l-4,6l1,5l5,4l3,0l1,3l6,0l0,13L18,47l-1,2l1,1l0,5l3-1l2,26l2,4l18,0l1-1l0,1l14,0l0-2l1,2l14,0l6-2l2-31l0-3l3-3l0-11l-1-2L64,32l3-3l6-4l1-6l-4-4Zm16,6l1,2ZM17,33l2,2l6-1l0-1Zm9,0l0,1l10,0l0-1Zm65,0l0,13l1,0l0-13ZM14,37l0,9l1,0l0-9ZM11,52l0,7l1,0l0-7Zm75,2l0,10l1,0l0-10ZM12,62l0,7l1,0l0-7Zm7,0l0,5l1,0l0-5Zm66,6l0,15l1,0l0-15ZM20,69l-1,4l1,4l2-1l-1-7Z\" fill=\"#F9F9FA\"/><path d=\"M20,48l22,1l0,21l2,0l1-2l0,11l-2,5L25,84l-2-4L21,54l-3-1Z\" fill=\"#71B5DE\"/><path d=\"M58,48l21,0L78,64l0,12l1,6l-3,1L59,84l-1-2L57,72Z\" fill=\"#4CA1D8\"/><path d=\"M44,49l11,0l1,22l1,5l0,8L45,84l-1-5l0-11l-1-9Z\" fill=\"#F1C961\"/><path d=\"M32,15l6,0l5,4l5,8l1,5l-4,1l10,1l0,12L44,46L43,35l-1-2l-7-2l-6-3l-2-3l0-6Z\" fill=\"#D6AF56\"/><path d=\"M64,32l13,0l7,2l0,11l-1,1L57,46L56,33Z\" fill=\"#5EA5D2\"/><path d=\"M25,33l17,0l1,13l-1,1L17,48l-1-2l0-9l3-3Z\" fill=\"#7CBEE5\"/><path d=\"M64,14l5,1l3,2l1,6l-5,5l-4,1l0,3l-4-2l-2,0l-3,1l0-3l-1,2l-2,0l1-6l7-8Z\" fill=\"#C79A46\"/><path d=\"M43,33l12,1l0,12L44,46Z\" fill=\"#FCD974\"/><path d=\"M35,21l4,1l5,3l3,0l2,7l-7,1l-7-2l2-1l7-1l-6-5l1,3l-3,0l-2-2Z\" fill=\"#794E26\"/><path d=\"M34,92l26,0l0,1L34,93Z\" fill=\"#EBEBEB\"/><path d=\"M60,91l14,0l0,1L60,92Z\" fill=\"#E9E9E9\"/><path d=\"M19,19l1,0l1,8l-7,0l0-1l5,0Z\" fill=\"#FFFFFF\"/><path d=\"M21,91l13,0l0,1L21,92Z\" fill=\"#FFFFFF\"/><path d=\"M30,7l8,0l0,1L30,8Z\" fill=\"#FFFFFF\"/><path d=\"M13,78l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M74,90l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-157\" viewBox=\"0 0 100 100\"><path d=\"M48,11l6,1l1,2l4,1l7,13l0,2l5,0l1,2l13,2l8,4l0,6l-3,3l0,2l-4,1l-4,6l-3,3l-2,6l2,0l2,10l0,8l-1,2l-6,2l-8-1l-6-3l-4-1l-4-4l-4,1l-7,5l-2,2l-6,2l-6,0l-5-3l-2-1l-1-6l2-10l2-1l-1-7l-4-4l-4-1l-3-4L9,49L7,48l0-7l1-2l9-3l13-3l0-2l3,0l2-7l5-9l4-1Zm7,13l1,2Zm1,2l1,2Zm2,5l1,3l0-3Zm3,6l0,1l7,1l8,0l0-1l-7-1Zm30,2l1,4ZM16,46l2,2l0-2Zm63,0l1,2l1-2ZM19,49l1,2l2-1Zm57,0l-1,2l3-1ZM27,55l1,2l2-1Zm41,2l1,2ZM31,58l1,2Zm45,2l1,2ZM23,62l1,3Zm47,2l1,3Zm1,3l-1,2l2,3l0-5ZM28,72l1,3Zm17,0l-1,2l3-1ZM21,73l1,3Zm51,0l1,3Zm7,0l1,2ZM27,76l1,2Zm46,2l1,2ZM20,79l1,2Z\" fill=\"#E9CA4E\"/><path d=\"M48,11l6,1l1,2l4,1l7,13l0,2l5,0l1,2l13,2l8,4l0,6l-3,3l0,2l-4,1l-4,6l-3,3l-2,6l2,0l2,10l0,8l-1,2l-6,2l-8-1l-6-3l-4-1l-4-4l-4,1l-7,5l-2,2l-6,2l-6,0l-5-3l-2-1l-1-6l2-10l2-1l-1-7l-4-4l-4-1l-3-4L9,49L7,48l0-7l1-2l9-3l13-3l0-2l3,0l2-7l5-9l4-1Zm0,6l-6,9l-2,5l-3,7L20,41l-5,5l8,7l7,5L29,68L27,78l1,4l5-1l14-8l4-2l12,7l7,3l4-1L71,64l-1-7L85,43l0-3L69,37l-8,0l-2-6L54,21l-3-4ZM91,39l1,4ZM76,60l1,2ZM23,62l1,3ZM21,73l1,3Zm58,0l1,2ZM20,79l1,2Z\" fill=\"#FAF9F9\"/><path d=\"M27,89l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M76,31l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M70,88l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,34l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,78l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,50l1,2l-2-1Z\" fill=\"#8D8D8D\"/><path d=\"M14,35l3,1Z\" fill=\"#BFBFBF\"/><path d=\"M85,33l3,1Z\" fill=\"#998888\"/><path d=\"M23,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,12l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,12l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,83l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M43,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,80l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M20,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-158\" viewBox=\"0 0 100 100\"><path d=\"M64,14l10,0l7,3l5,4l4,4l3,10L91,45L85,57l-2,1l-2-1l-2,4L66,74l-2,4l-5,2l-8,5l-9-3l-2,0l0-2l-2-1l-5-4l-5-2l-2-4l-8-7l-8-8L7,48l1-3L8,28l4-6l2,0l2-4l10-3l10,0l15,6l9-6ZM26,21l4,1Zm-6,3l-2,4l4-4Zm20,0l4,5l2-1l-4-4Zm50,6l1,3ZM15,32l1,2Zm33,1l2,2l0-2ZM14,37l1,4Zm69,0l0,5l1,0l0-5Zm7,0l1,4Zm-9,7l1,2Zm-1,2l1,2Zm-1,2l1,2ZM17,49l1,2Zm61,1l-1,2l2,0ZM19,52l1,2Zm1,2l0,2l2-1Zm55,0l1,2l1-2ZM22,56l2,4l2-1Zm51,1l-2,3l3-1Zm-3,3l-2,3l3-1ZM26,61l1,2l2-1Zm3,2l0,2l2-1Zm37,1l-1,2l2,0ZM31,65l2,2l0-2Zm30,3l0,3l2-3ZM40,71l0,2l4,1l-3-3Zm17,0l-1,2l4-2Z\" fill=\"#F08598\"/><path d=\"M64,14l10,0l7,3l5,4l4,4l3,10L91,45L85,57l-2,1l-2-1l-2,4L66,74l-2,4l-5,2l-8,5l-9-3l-2,0l0-2l-2-1l-5-4l-5-2l-2-4l-8-7l-8-8L7,48l1-3L8,28l4-6l2,0l2-4l10-3l10,0l15,6l9-6Zm-1,6l-6,3l0,2l-3,1l-4,5l0,2l-2,0l0-4l-8-6l-5-2l-9,0l-8,5l-3,6l-1,9l3,10l3,5l2,0l2,4l3,3l2,0l0,2l6,4l3,0l0,2l2,0l0,2l11,6l7-6l9-7l4-4l0-2l3-1l6-9l4-8l0-10l-3-7l-6-5ZM90,30l1,3Zm0,7l1,4Z\" fill=\"#F7F7F7\"/><path d=\"M64,12l10,0l0,1L64,13Z\" fill=\"#EFEFEF\"/><path d=\"M23,68l4,2l1,2l-4-2Z\" fill=\"#EFEFEF\"/><path d=\"M14,58l3,2l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M71,69l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M75,65l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M78,62l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M42,17l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,75l2,1Z\" fill=\"#3F3F3F\"/><path d=\"M52,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,14l2,1Z\" fill=\"#BFBFBF\"/></symbol><symbol id=\"icon-159\" viewBox=\"0 0 100 100\"><path d=\"M44,8l9,1l6,4l2,1l8,1l12,6l3,5l0,11l-1,2l-4,0l2,7l0,7l3,1l0,3l3,2l2,4l-3,8l-5,5l-8,6L63,87l-5,4l-6-1l-2-4l-2,1L33,87L23,83l-2-1l-3-4l-4-2l0-7l7-4l-1-4l-1-2l0-9l-5-2l-1-3l-1-2l0-13l2-1l0-3l5-2l5-3l6-1l0-4l2-3l4-1l5-3ZM82,26l0,10l1,0l0-10ZM73,48l1,3ZM20,52l1,3Zm7,2l-1,2l2,0Zm23,0l1,2Zm2,1l0,2l2-1ZM20,57l1,2ZM53,74l1,2Zm-4,4l0,2l2-1Zm8,3l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M26,69l9,0l10,4l0,2l4,2l0,3l-3,2L36,82l-8-3l-5-3l-1-3Z\" fill=\"#6F954A\"/><path d=\"M75,62l5,1l-1,7l-1,1l-4,3l-8,5l-5,0l0,2l-3-1l0-2l2-1l2-7l4-2l1-3l3-2Z\" fill=\"#779C51\"/><path d=\"M45,34l8,0l2,3l-1,7l-5,3l-6-2l-2-2l0-5Z\" fill=\"#D1A032\"/><path d=\"M51,59l3,0l3,13l1,9l-1,4l-3,0L52,70L50,60Z\" fill=\"#698248\"/><path d=\"M33,88l15,0l0,1L33,89Z\" fill=\"#FFFFFF\"/><path d=\"M11,32l1,0l0,11l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,6l6,0l0,1L44,7Z\" fill=\"#BFBFBF\"/><path d=\"M55,92l3,1Z\" fill=\"#8A6060\"/><path d=\"M30,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,11l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,85l2,1Z\" fill=\"#BF7FBF\"/><path d=\"M69,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,17l2,1Z\" fill=\"#9F9F9F\"/><path d=\"M72,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,8l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-160\" viewBox=\"0 0 100 100\"><path d=\"M54,21l8,1l1,3l12,8l3,0l0,4l5,2l4,3l4,4l-1,6l-1,2l-5,2l-8,8L66,72l-8,6l-9,0l-3-3l-1-8l-8,0l-2-1L17,69l-6-1L6,65l1-9L7,45L6,42l5-4l10-1l21-2l0-2l3,0l1-8l3-3Zm-8,8l1,4Zm6,0l0,7l1,0l0-7Zm11,3l2,3l2-1ZM33,41l0,1l10,0l0-1ZM23,42l0,1l5,0l0-1Zm57,8l-2,4l4-4Zm-4,4l-1,2l3-1ZM13,56l1,3Zm31,2l0,1l9,0l0-1Zm-9,1l0,1l7,0l0-1Zm35,0l-1,2l3-1ZM28,60l0,1l5,0l0-1Zm-7,1l0,1l7,0l0-1Zm-4,1l4,1Zm46,3l-2,3l3-1ZM46,66l0,5l1,0l0-5Z\" fill=\"#72B658\"/><path d=\"M54,21l8,1l1,3l12,8l3,0l0,4l5,2l4,3l4,4l-1,6l-1,2l-5,2l-8,8L66,72l-8,6l-9,0l-3-3l-1-8l-8,0l-2-1L17,69l-6-1L6,65l1-9L7,45L6,42l5-4l10-1l21-2l0-2l3,0l1-8l3-3Zm0,6l-2,2L51,40l-6,0l-2,1L33,41L18,43l-5,2l-1,8l1,10l4,1l16-3l20-2l-1,9l1,4l3,1l8-6l0-2l4-2L81,52l2-3l0-3L70,36L57,27Zm-8,2l1,4Zm0,37l0,5l1,0l0-5Z\" fill=\"#F5F5F4\"/><path d=\"M31,34l11,0l0,1L31,35Z\" fill=\"#E3E3E3\"/><path d=\"M21,35l10,0l0,1L21,36Z\" fill=\"#FFFFFF\"/><path d=\"M84,56l0,3l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M52,79l6,0l0,1l-6,0Z\" fill=\"#E9E9E9\"/><path d=\"M29,67l6,0l0,1l-6,0Z\" fill=\"#CCCCCC\"/><path d=\"M16,36l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M13,70l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,69l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,68l4,1Z\" fill=\"#A4A4A4\"/><path d=\"M12,37l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,70l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M54,19l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M62,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,69l2,1Z\" fill=\"#666666\"/><path d=\"M74,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,55l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,20l2,1Z\" fill=\"#909090\"/><path d=\"M52,20l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-161\" viewBox=\"0 0 100 100\"><path d=\"M48,9L60,9l10,3l7,3l2,1l2,2l4,2l1,2l4,4l4,7l0,31l-1,3l-2,1l-2,4l-7,8l-4,2L63,89L48,90L37,88L25,82l-5-4l-2,0l-6-8L9,63L8,58L8,44l3-9l3-5l4-6l4-2l7-6l10-5Zm1,15l-8,3l-9,6l-2,4l-2,8l0,12l3,6l2,5l3-1l0,4l6,3l9,1l10-1l6-3l0-2l4-2l3-4l3-9l0-9l-3-8l-6-8l-4-3l-6-2ZM10,39l1,3Zm17,3l1,2Zm50,0l1,2ZM9,45L9,58l1,0l0-13Zm17,2l0,8l1,0l0-8Zm52,0l0,5l1,0l0-5ZM10,61l1,2Zm19,1l1,2Z\" fill=\"#63B05E\"/><path d=\"M48,9L60,9l10,3l7,3l2,1l2,2l4,2l1,2l4,4l4,7l0,31l-1,3l-2,1l-2,4l-7,8l-4,2L63,89L48,90L37,88L25,82l-5-4l-2,0l-6-8L9,63L8,58L8,44l3-9l3-5l4-6l4-2l7-6l10-5Zm1,4L38,16L28,22L19,32l-4,9L14,55l3,10l6,9l9,7l10,4l19,0l14-7l6-5l6-9l3-8l0-14l-3-9L79,23L69,16L59,13ZM10,39l1,3ZM9,45L9,58l1,0l0-13Zm1,16l1,2Z\" fill=\"#F6F7F6\"/><path d=\"M88,39l2,3l0,14l-4,9l-6,9L70,81l-6,3l-6,0l1-2l10-4l9-7l6-9l2-5l1-15Z\" fill=\"#4A8844\"/><path d=\"M83,66l1,3l-6,7L64,84l-6,0l1-2l10-4l9-7Z\" fill=\"#407F38\"/><path d=\"M47,7L60,7l0,1L44,9Z\" fill=\"#FFFFFF\"/><path d=\"M54,90l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M52,72l9,0l0,1l-9,0Z\" fill=\"#88C87F\"/><path d=\"M49,25l9,0l0,1l-9,0Z\" fill=\"#51864D\"/><path d=\"M40,90l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,91l6,0l0,1l-6,0Z\" fill=\"#313131\"/><path d=\"M42,72l6,0l0,1l-6,0Z\" fill=\"#79C379\"/><path d=\"M34,32l2,1l-3,2Z\" fill=\"#48B648\"/><path d=\"M39,9l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,27l4,1Z\" fill=\"#398539\"/><path d=\"M64,9l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M60,8l4,1Z\" fill=\"#AAAA9F\"/><path d=\"M37,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,78l2,2l-2,0Z\" fill=\"#8D8D8D\"/><path d=\"M58,26l3,1Z\" fill=\"#549454\"/><path d=\"M46,26l3,1Z\" fill=\"#3F943F\"/><path d=\"M63,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,73l2,1Z\" fill=\"#7FBF7F\"/><path d=\"M62,70l2,1Z\" fill=\"#3FBF3F\"/><path d=\"M39,70l2,1Z\" fill=\"#2A942A\"/><path d=\"M67,67l2,1Z\" fill=\"#002A00\"/><path d=\"M39,29l2,1Z\" fill=\"#2A942A\"/><path d=\"M64,28l2,1Z\" fill=\"#2A942A\"/><path d=\"M26,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-162\" viewBox=\"0 0 100 100\"><path d=\"M83,28l6,1l5,3l0,6l-5,3l-3,4l-2,4l-5,3l-2,5l-5,3l-1,4l-4,2l-7,1l-7-7l-4-1l-1-4l-4-3l-2-1l1-6l6-3l9,0l4,4l5-4l7-6ZM43,47l1,3Z\" fill=\"#E66C28\"/><path d=\"M83,28l6,1l5,3l0,6l-5,3l-3,4l-2,4l-5,3l-2,5l-5,3l-1,4l-4,2l-7,1l-7-7l-4-1l-1-4l-4-3l-2-1l1-6l6-3l9,0l4,4l5-4l7-6Zm0,3L62,52l-7-7l-4-1l-4,3l1,5L59,63l6,1L76,52L90,36l-2-4ZM43,47l1,3Z\" fill=\"#F6F3F1\"/><path d=\"M6,41l1,0L7,53L6,53Z\" fill=\"#FFFFFF\"/><path d=\"M51,60l4,2l2,3l-4-2Z\" fill=\"#FFFFFF\"/><path d=\"M60,68l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M83,26l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,55l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M45,53l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M65,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,27l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-163\" viewBox=\"0 0 100 100\"><path d=\"M70,10l7,1l5,3l5,4l4,4l0,6l-3,5l-4,2L73,46l3,5l2,4l5,3l3,3l2,4l3,1l1,2l0,6l-3,2l-1,3l-4,2l-5,5L67,88l-1-3l-8-7l-3-1l-6-7l-7,6L32,86l-4,2l-6-1l-4-1l-5-5L9,79L7,75l0-6l3-3l4-3l2-5l6-5l2-1l0-6l-5-4L8,31L7,25l2-4l4-2l4-4l1-3l10-1l9,6l5,4l3,1l2,4l3,1l3-3l2-4l6-3l2-4ZM9,23l1,2Zm80,0l1,4ZM8,25l1,3ZM90,69l1,4ZM8,70l0,5l1,0l0-5Z\" fill=\"#3F96DB\"/><path d=\"M70,10l7,1l5,3l5,4l4,4l0,6l-3,5l-4,2L73,46l3,5l2,4l5,3l3,3l2,4l3,1l1,2l0,6l-3,2l-1,3l-4,2l-5,5L67,88l-1-3l-8-7l-3-1l-6-7l-7,6L32,86l-4,2l-6-1l-4-1l-5-5L9,79L7,75l0-6l3-3l4-3l2-5l6-5l2-1l0-6l-5-4L8,31L7,25l2-4l4-2l4-4l1-3l10-1l9,6l5,4l3,1l2,4l3,1l3-3l2-4l6-3l2-4Zm2,5L62,23l0,2l-2,0l-6,7l-2,1l0,2l-5,1l-2-4l-8-7l-8-8l-6,0l-7,7l-1,4L34,47l1,4l-3,0l-7,8L16,69l-1,6l6,5l4,2l4-1l7-7l6-5l5-6l5,1l9,9l2,0l0,2l7,6l4,1l9-9l0-5l-8-7L64,50l0-4l8-7l7-8l4-4l-1-5l-7-6ZM9,23l1,2Zm80,0l1,4ZM8,25l1,3ZM90,69l1,4ZM8,70l0,5l1,0l0-5Z\" fill=\"#FAFAFA\"/><path d=\"M72,15l1,3L63,26L50,39l-2,0l0-2l-4-2L31,23l-4-3l-4,1l-4,4l1,4L33,42l2,4l-4-2L15,28l2-5l6-6l6,0l7,6l7,8l4,4l5,0l0-2l7-6l1-2l2,0l2-4Z\" fill=\"#234874\"/><path d=\"M36,47l2,1l-2,4l-7,7l-4,5l-2,0l-2,4l-3,3l2,4l4,3l0,2l9-7l7-7l8-7l2,0l1,3l-5,2l-4,5l-8,7l-6,6l-5-1l-6-4l-2-2l1-6L27,57l5-6l3,0Z\" fill=\"#234A77\"/><path d=\"M81,26l2,1L73,37l-7,8l-3,3l1,3l8,7l2,4l-8-6l-6-6l1-4Z\" fill=\"#113664\"/><path d=\"M52,63l5,2l9,9l5,4l0,2l8-7l2-4l2-1l0,5l-8,8l-5,0l-7-6l0-2l-4-2l-7-7Z\" fill=\"#18406E\"/><path d=\"M48,59l2,0l1,3l-5,2l-4,5l-8,7l-6,6l-3,0l2-4l10-9Z\" fill=\"#1C4270\"/><path d=\"M69,88l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M84,81l0,3l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,8l5,0l0,1L70,9Z\" fill=\"#FFFFFF\"/><path d=\"M24,89l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,9l4,1Z\" fill=\"#C2C2C2\"/><path d=\"M21,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,25l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M40,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,17l2,1Z\" fill=\"#6A6A6A\"/><path d=\"M30,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-164\" viewBox=\"0 0 100 100\"><path d=\"M44,8L54,8l14,3l2,2l0,10l-2,6l-2,1l1,5l-2,5l-2,1l1,5L60,58l-2,1l1,4l-3,3l0,3l3,5l0,7l-2,0l-1,4l-7,5l-8,1l-6-3l-4-3l-3-3l0-7l4-6l3-1l-2-2l-2-1L30,55l1-4l0-24l2,0l1-12l0-4l2-1l3-1Zm24,6l0,8l1,0l0-8Zm-1,9l1,2ZM39,24l0,6l1,0l0-6Zm20,3l1,2Zm-1,4l-1,3l2,1Zm7,0l1,3ZM38,36l0,24l1,0l0-24Zm18,2l1,2Zm6,5l1,2Zm-9,6l1,2Zm7,1l1,2ZM31,56l1,2Zm1,3l0,5l1,0l0-5Zm25,1l1,2ZM41,70l0,1l5,0l0-1ZM29,75l0,6l1,0l0-6Zm21,1l1,3ZM36,80l1,2Zm4,4l0,1l7,0l0-1Z\" fill=\"#F7F6F7\"/><path d=\"M50,14l9,1l3,2l0,6l-2,0l-1,8L54,49L51,61l-2,0l0,3l-8,0l-2-2l0-23l2,0l-2-9l2-15l9,1Z\" fill=\"#9B6EC9\"/><path d=\"M40,71l5,0l0,2l5,1l0,7l-3,3l-7,0l-3-2l0-7l2-1Z\" fill=\"#A370C7\"/><path d=\"M32,17l1,0l0,10l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,6L54,6l0,1L44,7Z\" fill=\"#FFFFFF\"/><path d=\"M54,7l6,0l0,1L54,8Z\" fill=\"#FFFFFF\"/><path d=\"M41,92l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M39,7l5,0l0,1L39,8Z\" fill=\"#FFFFFF\"/><path d=\"M33,66l2,2l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,87l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M60,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-165\" viewBox=\"0 0 100 100\"><path d=\"M47,8l7,0l12,4l7,5l5,5l3,6l0,13l-4,8l-5,3l-3,4l-2,1l0,2l-5,1L61,72l2,4l-1,7l-3,5l-6,2l-2,1l-8,0l-7-3l-2-4l1-1l0-11l-1-6l1,0l0-14l2-3l-5-2l-8,0l0-2l-4-2l0-14l-1-3l5-7l4-2l8-6ZM67,21l1,3l0-3Zm3,4l1,2ZM45,28l0,1l6,0l0-1Zm34,1l0,5l1,0l0-5ZM40,31l1,2Zm32,0l0,8l1,0l0-8ZM55,35l0,3l2-1Zm-9,1l-2,6l3,0l1-3l0-3Zm33,0l1,4ZM37,37l1,2l1-2Zm-1,2l-6,1l0,1l7,0Zm35,1l1,2Zm-1,2l1,2ZM35,46l4,1Zm32,0l0,3l2-3Zm-3,3l-1,2l3-1ZM43,52l1,2l1-2Zm-2,6l0,5l1,0l0-5Zm17,9l1,2ZM37,70l1,2Zm24,6l1,4Zm-8,4l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M44,15l12,0l10,5l4,4l2,6l0,10l-3,6L58,55l-4,6l-2,5l-1,1l-7,0l-2-2l0-10l2-4l8-7l3-5l1-5l-5-5l-6,0l-5,2l-2,6l-2,3l-7,0l-3-2l0-7l2-5l2-4l10-6Z\" fill=\"#E2C046\"/><path d=\"M45,72l6,1l3,3l-1,6l-3,3l-7-1l-2-3l1-6Z\" fill=\"#C8A135\"/><path d=\"M18,30l1,0l0,9l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,92l8,0l0,1l-8,0Z\" fill=\"#D4D4D4\"/><path d=\"M33,76l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M26,47l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M42,7l5,0l0,1L42,8Z\" fill=\"#DDDDDD\"/><path d=\"M54,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,48l3,1Z\" fill=\"#9B8D8D\"/><path d=\"M58,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,91l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,90l2,1Z\" fill=\"#E9E9E9\"/><path d=\"M55,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M63,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-166\" viewBox=\"0 0 100 100\"><path d=\"M41,8L71,8l7,3l1,5l-2,5L69,34l-3,1l9,1l4,3l2,1l-1,6l-3,3l-3,4l-1,2l-4,1L36,89l0,2l-8,0l-5-2l-1-7l5-13l4-8l-4-2l-4-3l-5-3l1-7l3-2l-1-3l6-15l8-16ZM61,29l1,2ZM60,40l4,1Zm19,1l1,2ZM19,49l1,3Zm7,0l1,2ZM38,63l1,2Zm-2,5l0,3ZM31,79l1,2Zm-8,4l1,3Zm6,0l1,2Z\" fill=\"#F8F8F8\"/><path d=\"M41,14l29,0l1,3l-2,0l-2,5l-1,3l-2,1l-1,3l-2,0l-2,6l-2,4l15,3l-2,4L47,69l-7,8l-6,6l-3-1l4-11l7-15l1-3L30,52l-3-1l2-9l4-9l5-13Z\" fill=\"#E090A6\"/><path d=\"M42,21l1,3L36,41l-3,1l-2-5l4-9l5-2Z\" fill=\"#E3B6C3\"/><path d=\"M41,6L69,6l0,1L41,7Z\" fill=\"#ECECEC\"/><path d=\"M28,92l5,0l0,1l-5,0Z\" fill=\"#DDDDDD\"/><path d=\"M39,86l0,3l-2-1Z\" fill=\"#B2B2B2\"/><path d=\"M59,66l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M69,34l5,0l0,1l-5,0Z\" fill=\"#EAE0E0\"/><path d=\"M41,84l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M44,81l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M47,78l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M50,75l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M52,73l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M55,70l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M61,64l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M64,61l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M67,58l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M24,58l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,56l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M77,37l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M71,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,91l2,1Z\" fill=\"#555555\"/></symbol><symbol id=\"icon-167\" viewBox=\"0 0 100 100\"><path d=\"M48,23l10,1l7,3l3,3l5,1l0,2l5,3l5,2l2,6l6,4l2,4l0,10l-5,7l-4,1l-9,3L65,72l-9,4L42,76l-9-4L22,73l-8-4l-4-1L9,65L7,64L6,55l3-7l4-3l3-2l2-4l4-2l3-3l4-2l5-4l4-2ZM76,42l1,2ZM91,52l0,9l1,0l0-9ZM7,56l1,3Zm6,0l1,3Z\" fill=\"#FAFAFA\"/><path d=\"M56,76l3,1l-2,1L42,78l0-1Z\" fill=\"#F0F0F0\"/><path d=\"M35,74l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M15,71l4,2l-4-1Z\" fill=\"#FFFFFF\"/><path d=\"M53,22l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,22l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,21l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M71,74l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,74l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,73l4,1Z\" fill=\"#DFDFDF\"/><path d=\"M67,73l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,32l4,1Z\" fill=\"#BFBFBF\"/><path d=\"M39,76l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,75l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,73l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,73l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,72l3,1Z\" fill=\"#E2E2E2\"/><path d=\"M30,72l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,35l2,2l-2,0Z\" fill=\"#B2B2B2\"/><path d=\"M73,32l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,24l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,73l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M65,72l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,43l2,1Z\" fill=\"#5F5F5F\"/><path d=\"M77,34l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,23l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-168\" viewBox=\"0 0 100 100\"><path d=\"M42,9L58,9l4,3l2,1l-1,5l-4,2l-5,5l-2,5l-3,3l1,2l0,8l-1,1l4,4l2,6l5,4l13,1l6-2l3-2l9,0l1,3l0,8l-5,9l-4,0l-2,4l-7,6L62,90l-4,1L44,91L30,86l-9-7l-4-3l-5-5L8,63L9,47L8,39l4-9l5-5l1-3l4-2l9-7Zm20,5l1,2ZM48,36l0,6l1,0l0-6ZM9,40l1,2ZM9,60l1,2Z\" fill=\"#B0E4E0\"/><path d=\"M42,9L58,9l4,3l2,1l-1,5l-4,2l-5,5l-2,5l-3,3l1,2l0,8l-1,1l4,4l2,6l5,4l13,1l6-2l3-2l9,0l1,3l0,8l-5,9l-4,0l-2,4l-7,6L62,90l-4,1L44,91L30,86l-9-7l-4-3l-5-5L8,63L9,47L8,39l4-9l5-5l1-3l4-2l9-7Zm5,4L36,16L26,23l-6,7l-4,8l-2,9l1,11l3,9l7,9l9,6l5,2l7,1l12,0l14-5L83,69l2-5l-1-4L74,64L63,64L53,59l-7-8L43,41l1-9l4-8l4-5l4-3l0-2l-2-1Zm15,1l1,2ZM48,36l0,6l1,0l0-6ZM9,40l1,2ZM9,60l1,2Z\" fill=\"#F6F7F7\"/><path d=\"M47,13l7,0l2,1l-2,4l-5,5l-3,4L43,37l1,9l4,8l8,7l7,3l11,0l11-4l-1,7l-7,8l-7,6L58,85L46,85L36,83l-1-4l9,3l14,0l11-4l6-4l7-10l-8,3L61,67l-8-4l-7-6l-4-7l-2-6l0-10l4-10l6-7L40,18l-8,4l-6,5l-6,9L17,46l0,7l2,8l0,4l-2,0L14,52l1-10l3-8l6-9l7-6l5-3Z\" fill=\"#51818E\"/><path d=\"M44,7L56,7l0,1L44,8Z\" fill=\"#FFFFFF\"/><path d=\"M7,47l1,0l0,7L7,54Z\" fill=\"#C8C8C8\"/><path d=\"M66,58l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,53l6,0l0,1l-6,0Z\" fill=\"#F0F0F0\"/><path d=\"M58,91l5,0l0,1l-5,0Z\" fill=\"#BBBBBB\"/><path d=\"M83,77l0,3l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M73,57l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M60,57l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,90l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,91l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,89l2,1Z\" fill=\"#9F7F9F\"/><path d=\"M68,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,83l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M80,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#9F9F9F\"/></symbol><symbol id=\"icon-169\" viewBox=\"0 0 100 100\"><path d=\"M89,16l4,0l0,8l1,3L93,38l0,3L88,51l-3,8L77,74l-4,8l-3,1l-6,0l-6-2l-2-4l-5-3l-8,7l-3,2l-8-2l-2-5l-1-6l0-13l-3-1l0-2l-6-3l-4-4l-4-3L9,44L8,42l0-7l10-4l30-7l20-4l13-3ZM79,23l4,1Zm-5,1l4,1Zm12,1l2,2l1-2ZM65,26l4,1Zm-6,1l4,1Zm31,0l1,2ZM45,30l0,1l5,0l0-1Zm-9,2l0,1l5,0l0-1Zm51,1l1,2ZM28,34l4,1ZM9,36l0,6l1,0l0-6Zm7,1l4,1Zm69,0l1,2ZM80,47l1,2ZM30,49l3,3l-1-3Zm48,2l1,2ZM36,55l0,7l1,0l0-7Zm-6,4l0,10l1,0l0-10Zm7,6l0,8l1,0l0-8Zm5,1l1,2Zm11,1l2,3l2-1ZM41,68l1,2Zm5,1l-1,2l3-1Zm11,1l2,3l2-1ZM44,71l-1,2l2,0ZM31,72l1,3Zm30,1l1,2l2-1ZM39,74l0,2l3-1Zm25,1l1,3l3-1Z\" fill=\"#BCDC90\"/><path d=\"M89,16l4,0l0,8l1,3L93,38l0,3L88,51l-3,8L77,74l-4,8l-3,1l-6,0l-6-2l-2-4l-5-3l-8,7l-3,2l-8-2l-2-5l-1-6l0-13l-3-1l0-2l-6-3l-4-4l-4-3L9,44L8,42l0-7l10-4l30-7l20-4l13-3Zm-5,6l-5,1l-9,2l-7,2l-7,1l-6,2l-8,1l-1,1l-7,1l-1,2l-5-1l-5,2l-7,1l3,1l0,2l2,1l1,4l10,7l5,2l-1,1l1,18l2,3l6-3l0-2l4-2l4-1l9,7l2,0l1,3l3-1l2-8l0-2l3-1l-1-3l2-1l3-5l8-17l5-10l-1-5l-3,0l0-3Zm6,5l1,2ZM9,36l0,6l1,0l0-6ZM30,59l0,10l1,0l0-10Zm1,13l1,3Z\" fill=\"#F9FAF9\"/><path d=\"M85,26l4,2l1,2L81,47L72,66l-4,9l-3,1L53,67l-6-5l0-3L60,49l11-9l10-8l-1-3Z\" fill=\"#BFDE93\"/><path d=\"M78,29l3,2l-1,3l-5,3l-6,5l-1,2l-7,4l-3,4l-7,4l-4,2l0,5l4,2l0,2l-8,6l-4,1l-1-1l-1-8l0-10l5-5l4-1l1-2l3-1l2-2l5-2l4-2l2-2l3-2l3-1l2,0l1-2l3-1ZM42,66l1,2Zm-1,2l1,2Z\" fill=\"#7EAF60\"/><path d=\"M81,15l8,0l0,1l-8,0Z\" fill=\"#CFCFCF\"/><path d=\"M48,22l7,0l0,1l-7,0Z\" fill=\"#C8C8C8\"/><path d=\"M64,84l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M39,24l6,0l0,1l-6,0Z\" fill=\"#DFDFDF\"/><path d=\"M72,17l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,29l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M51,74l2,2l-3-1Z\" fill=\"#FFFFFF\"/><path d=\"M23,28l4,1Z\" fill=\"#D4D4D4\"/><path d=\"M32,26l4,1Z\" fill=\"#D2D2D2\"/><path d=\"M58,20l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,18l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,30l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,21l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,19l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M62,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,77l2,1Z\" fill=\"#CCCCCC\"/><path d=\"M24,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,49l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-170\" viewBox=\"0 0 100 100\"><path d=\"M83,24l6,1l4,2l1,7l0,12l-5,5l2,5l-1,4l-3,1l0,2l-7,1l-5,1l-4-2l-3-4l-2,4l-4,2l-5-1l-6-2l-4-1l1-7l1-2l-4-1l-2-3l-1-5l0-9l2-5l9-3l10,4l2,2l4-1l5-2l2-4Zm9,6l1,3ZM44,31l1,2Zm-1,3l0,8l1,0l0-8Zm49,9l1,3ZM44,45l1,2Zm17,0l1,2l1-2ZM48,56l1,4Zm41,0l1,2Z\" fill=\"#F4EFF8\"/><path d=\"M83,28l4,0l2,5l0,9l-2,5L77,46l7,9l-1,2l-4,2l-4,0l-2-5l0-5l-3-1l-1-4l-2,0l-1,3l-1-3l-8,4l-5,1l-3-2l-1-5l0-7l1-3l5-2l10,5l1,3l5-2l2,0l3-2Z\" fill=\"#9D75C0\"/><path d=\"M52,30l9,3l4,3l0,2l5-2l3,3l-2,4l2,1l-6,0l-1,3l-1-3l-8,4l-5,1l-3-2l-1-5l0-7l1-3Z\" fill=\"#AA82CA\"/><path d=\"M6,24l4,2l1,6L9,34L6,36Z\" fill=\"#FFFFFF\"/><path d=\"M51,63l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,66l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,66l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,26l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M53,25l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,22l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M48,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,29l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,24l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,23l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M6,22l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-171\" viewBox=\"0 0 100 100\"><path d=\"M36,15l7,1l6,2l7-3l10,0l6,4l3,3l1,6l-1,2l7,0l6,5l2,2l2,1l1,8L88,56l-5,2l-3,3l0,11l-3,6l-5,4l-7,2L55,84L45,83l-3,1L32,84l-9-3l-1-2l-3-3l-2-5l0-10l4-1l-5-1l-6-4L7,52L7,39l5-5l4-2l0-2l6,0l0-6l7-7ZM23,25l1,3l1-3Zm51,0l1,2ZM90,39l1,2Zm1,3l1,3ZM78,64l0,7l1,0l0-7ZM18,66l1,4Z\" fill=\"#FCFCFC\"/><path d=\"M44,44l10,0l6,4l5,6l0,2l2,0l4,8l0,7l-4,5l-3,2l-7,0l-9-2l-8,2l-6,0l-6-4l-2-3l0-8l9-13l5-4Z\" fill=\"#EBA146\"/><path d=\"M35,21l5,1l4,3l1,9l-3,5l-2,2l-7-1l-3-3l-1-8l3-6Z\" fill=\"#D18D40\"/><path d=\"M57,21l7,0l4,5l0,8l-6,6l-7-1l-3-4l0-8l3-5Z\" fill=\"#D68F41\"/><path d=\"M76,36l6,1l2,3l0,7l-4,7l-5,1l0-2l-5-1l-1-1l-1-8l1-2l2,0l2-4Z\" fill=\"#D38E40\"/><path d=\"M19,37l5,1l4,4l1,7l-2,4l-2,1l-6,0l-4-4l-1-2l0-7l3-3Z\" fill=\"#C9873F\"/><path d=\"M55,85l10,0l0,1L55,86Z\" fill=\"#FFFFFF\"/><path d=\"M32,85l10,0l0,1L32,86Z\" fill=\"#FFFFFF\"/><path d=\"M56,13l10,0l0,1L56,14Z\" fill=\"#FFFFFF\"/><path d=\"M45,83l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M51,84l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,83l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,28l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,14l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,14l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,59l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-172\" viewBox=\"0 0 100 100\"><path d=\"M50,13l5,1l1,1l2,19l0,2l3,3l2,5l9,3l9,2l0,3L68,55l-2,2l-4,2l-3,8l-1,1L56,86l-4,1l-3-1L46,69l1-5l-3-1l-1-4l-3-1l0-2L24,52l0-2l15-5l3-2l0-4l2,0l1-3l2-1l-1-5l1-3l1-12Zm-1,3l1,2Zm5,0l1,3Zm-5,4l0,5l1,0l0-5Zm5,1l1,3Zm-6,7l1,2Zm-1,3l1,2Zm9,0l1,3Zm0,38l1,2Zm-1,3l1,3Zm-6,3l1,2Zm5,1l0,9l1,0l0-9Z\" fill=\"#FBFBFB\"/><path d=\"M79,13l4,1l2,9l7,2l-1,3l-6,2l-2,8l-7,0l-1-7l-3-1l-3-2l0-3l5-2l2-9Zm3,5l1,2Z\" fill=\"#F9F9F9\"/><path d=\"M25,63l5,0l1,6l5,2l-2,4l-3,1l-2,6l-6,0l1-3l-2-1l0-3l-7-2l1-2l7-3Zm3,1l1,2Z\" fill=\"#FEFEFE\"/><path d=\"M74,63l5,0l2,2l0,4l7,2l-2,2l-7,2l2,1l-1,5l-6,0l-1-5l-6-3l0-2l5-2Zm0,2l1,2Zm0,11l1,3Z\" fill=\"#F6F6F6\"/><path d=\"M23,21l7,0l1,5l2,1l0,6l-2,0l-1,4l-6,0l-1-5l-2-1l0-5l2,0Z\" fill=\"#FFFFFF\"/><path d=\"M12,39l7,1l-1,5l-6-1L9,43l0-3Z\" fill=\"#F7F6F6\"/><path d=\"M86,54l5,1l0,3l-1,2l-4,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,75l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,62l2,0l0,2l-2,0Z\" fill=\"#353535\"/><path d=\"M28,54l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,52l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,47l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,46l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,46l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,41l1,3l-2-1Z\" fill=\"#AFAFAF\"/><path d=\"M71,36l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M82,74l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,56l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,55l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,54l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,48l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,47l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,45l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,44l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M12,37l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,29l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,29l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,23l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,53l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M37,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M15,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M51,11l2,1Z\" fill=\"#000000\"/></symbol><symbol id=\"icon-173\" viewBox=\"0 0 100 100\"><path d=\"M40,30l8,0l7,2l4,2l2,5l4,3l4-1l5-3l9-1l6,2l4,2l0,4L90,57l1,3l-1,3l0,3l-4,2l-3-1l-8,0l-6,2L55,69l-8-4l-5-4l-7,1l-7,4l-5,2l-7-1l-6-2L8,65L6,62l1-7L6,51l0-8l3-2l5,0l2,2l5,0l4-4l1-3l5-2l5-3Zm17,4l1,2ZM7,44l1,3Zm82,5l1,4ZM7,51l1,2Zm56,3l4,1ZM9,55l1,2ZM7,60l1,2Z\" fill=\"#559AC9\"/><path d=\"M40,30l8,0l7,2l4,2l2,5l4,3l4-1l5-3l9-1l6,2l4,2l0,4l-2,8l-7-1l-5-1l-6,4L60,54l-4-2l0-2l-4-1l-1,2l-3-4l-4-3L33,46l-3,4l-5,4l-2,1l-8,0l-4-1L7,55L6,51l0-8l3-2l5,0l2,2l5,0l4-4l1-3l5-2l5-3Zm17,4l1,2ZM7,44l1,3Zm0,7l1,2Z\" fill=\"#DEEBF2\"/><path d=\"M39,54l6,1l8,7l4,2l8,0l12-4l9,2l4,1l0,3l-4,2l-3-1l-8,0l-6,2L55,69l-8-4l-5-4l-7,1l-7,4l-5,2l-7-1l-6-2L8,65L6,62l1-5l2-2l0,2l3,0l0,4l4,1l9,0l11-7ZM7,60l1,2Z\" fill=\"#91BCD7\"/><path d=\"M55,70l14,0l0,1L55,71Z\" fill=\"#A0C2C2\"/><path d=\"M77,35l7,0l0,1L74,37Z\" fill=\"#FFFFFF\"/><path d=\"M75,67l8,0l0,1l-8,0Z\" fill=\"#8FB9DF\"/><path d=\"M40,28l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M28,66l3,1l-5,1Z\" fill=\"#74949F\"/><path d=\"M42,62l4,2l-3,0Z\" fill=\"#3B6E85\"/><path d=\"M18,69l5,0l0,1l-5,0Z\" fill=\"#3366CC\"/><path d=\"M37,61l5,0l0,1l-5,0Z\" fill=\"#B6D4D4\"/><path d=\"M16,42l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,69l4,1Z\" fill=\"#2E7B90\"/><path d=\"M12,67l4,1Z\" fill=\"#94AAAA\"/><path d=\"M48,29l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,29l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,69l3,1Z\" fill=\"#7777DD\"/><path d=\"M23,68l3,1Z\" fill=\"#223333\"/><path d=\"M11,39l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,69l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M73,68l2,1Z\" fill=\"#19334C\"/><path d=\"M50,68l2,1Z\" fill=\"#33334C\"/><path d=\"M16,68l2,1Z\" fill=\"#526CA5\"/><path d=\"M47,66l2,1Z\" fill=\"#2A7F94\"/><path d=\"M32,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,62l2,1Z\" fill=\"#94BFBF\"/><path d=\"M22,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,38l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M86,37l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,34l2,1Z\" fill=\"#6A6A6A\"/><path d=\"M53,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,30l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-174\" viewBox=\"0 0 100 100\"><path d=\"M65,23l12,0l11,4l4,3l1,3l-4,4l-5,1l-8-3L64,35l0,2l-5,0l0,2l-5,1l5,7l1,3l0,7l-1,3l-2,0l-1,3l-5,2l-7,1l-6-4l-4-2l-1-9l-4,2l-3,7L22,71l-2,4l-7,1L8,75L6,73L7,63l6-12l3-2l2-2l7-6l9-4l0-2l8-1l5-5l5-1l10-4ZM35,50l0,9l1,0l0-9Zm8,0l1,5l2-1l-1-4Zm15,1l0,5l1,0l0-5ZM42,52l1,2Zm5,0l1,2Zm-5,3l1,2l3-1Zm15,2l1,2ZM21,66l1,2ZM7,68l1,4Zm12,3l1,3Z\" fill=\"#CD8490\"/><path d=\"M65,21l12,0l0,1L65,22Z\" fill=\"#BF1515\"/><path d=\"M61,22l4,1l-7,1Z\" fill=\"#BF7F87\"/><path d=\"M44,67l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M13,77l4,1Z\" fill=\"#5F2F2F\"/><path d=\"M76,36l4,1Z\" fill=\"#8A1555\"/><path d=\"M64,35l4,1Z\" fill=\"#724C4C\"/><path d=\"M80,23l4,1Z\" fill=\"#D9748A\"/><path d=\"M10,76l3,1Z\" fill=\"#6A5454\"/><path d=\"M18,45l2,1l-2,1Z\" fill=\"#EE6BDD\"/><path d=\"M20,43l2,1l-2,1Z\" fill=\"#E2D4D4\"/><path d=\"M31,36l3,1Z\" fill=\"#E2C6C6\"/><path d=\"M73,35l3,1Z\" fill=\"#936071\"/><path d=\"M53,25l3,1Z\" fill=\"#AA6363\"/><path d=\"M77,22l3,1Z\" fill=\"#943F3F\"/><path d=\"M49,66l2,1Z\" fill=\"#B27992\"/><path d=\"M42,66l2,1Z\" fill=\"#B27992\"/><path d=\"M51,65l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M40,65l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M31,51l2,1Z\" fill=\"#7F5555\"/><path d=\"M84,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,39l2,1Z\" fill=\"#4C3333\"/><path d=\"M86,38l2,1Z\" fill=\"#7F3F7F\"/><path d=\"M82,38l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M27,38l2,1Z\" fill=\"#D4AAAA\"/><path d=\"M80,37l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M29,37l2,1Z\" fill=\"#E5CCCC\"/><path d=\"M50,27l2,1Z\" fill=\"#BF5555\"/><path d=\"M86,25l2,1Z\" fill=\"#D455D4\"/><path d=\"M84,24l2,1Z\" fill=\"#905D77\"/><path d=\"M56,24l2,1Z\" fill=\"#A56C6C\"/></symbol><symbol id=\"icon-175\" viewBox=\"0 0 100 100\"><path d=\"M43,15l7,0l5,3l0,23l1,3l-1,7l-5,3l-6-1l-4-2L32,35l-5-9l0-5l3-3l6-1Zm10,4l0,8l1,0l0-8ZM28,22l1,3ZM38,42l1,2Zm15,3l0,5l1,0l0-5Z\" fill=\"#FDFAFA\"/><path d=\"M23,50l5,0L38,60l3,1l2,4l4,2l2,6l-3,4l-5,1l-4,2L27,79l-1-3L13,68L9,66l0-5l5-3Z\" fill=\"#FDFDFC\"/><path d=\"M72,17l6,0l4,2l3,3l5,6l2,0l0,6l-4,2L78,43l-9,7l-5,1l-4-1l-1-3l0-9L69,18Z\" fill=\"#FDFAF8\"/><path d=\"M80,55l8,0l0,13l1,9l-3,1L62,78l-5-6l1-4l-3,1l-2-3l1-5l3-1ZM54,63l1,3Zm28,1l0,7l1,0l0-7ZM61,66l2,2l0-2Zm8,7l4,1Z\" fill=\"#FDFCFC\"/><path d=\"M45,18l4,1l1,2l0,28l-4,1L36,31l-3-6l1-3Z\" fill=\"#DD6E46\"/><path d=\"M74,20l4,2l9,7l-1,4L75,41l-8,7l-4-2l1-7Z\" fill=\"#F9D45D\"/><path d=\"M80,60l3,1L82,72l-1,1L67,74l-5-8l1-3Z\" fill=\"#4B97C9\"/><path d=\"M25,57l7,3l7,8l1,2l-3,4l-5,0l-5-4l-2,0l0-2l-5-1l-2-4l3-5Z\" fill=\"#7FBF80\"/><path d=\"M13,31l5,1l4,2l0,5l2,0l-1,5l-9,1L9,43L6,39l1-5l5-2ZM7,37l1,2Z\" fill=\"#DFBACA\"/><path d=\"M74,20l4,2l9,7l-1,4L75,41l-8,7l-4-2l1-7Zm1,3L66,39l-1,5l4-1L84,32l-2-4l-5-5Z\" fill=\"#C37038\"/><path d=\"M57,77l5,1l24,1l0,1L62,81l0,4l-7,0l-4-2l1-4Z\" fill=\"#BEC99F\"/><path d=\"M55,28l1,0l0,13l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M32,53l4,2l0,3Z\" fill=\"#FFFFFF\"/><path d=\"M43,13l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,80l6,1l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M89,68l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M14,46l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M58,41l1,0l0,6l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,15l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,86l5,0l0,1l-5,0Z\" fill=\"#7F7F4C\"/><path d=\"M57,58l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M80,53l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M36,15l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M89,59l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M62,57l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,56l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,55l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,55l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,54l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,52l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,48l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,45l2,0l0,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M86,37l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,58l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M30,51l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M51,15l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M37,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M58,76l2,1Z\" fill=\"#6A6A4A\"/><path d=\"M24,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,75l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,70l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,54l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,52l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,48l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M12,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,41l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,40l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-176\" viewBox=\"0 0 100 100\"><path d=\"M44,11l14,0l10,3l9,6l5,2l2,4l3,3l5,10l1,4l0,13L89,68l-5,7l-4,2l-6,5l-2,2l-1,2l-6,0l-5,2L39,88L29,84l-6-4l-5-2l-2-4l-4-4L8,61L8,48L7,48l1-9l6-12l5-3l7-6l7-4l4-2Zm7,5l4,1Zm-9,1l4,1Zm17,1l4,1ZM78,31l1,3l0-3ZM9,40l1,2Zm29,2l1,2Zm53,2l0,11l1,0l0-11ZM15,46l0,8l1,0l0-8Zm68,6l0,5l1,0l0-5ZM62,55l1,3l1-3Zm-1,3l-2,3l3-1ZM9,59l1,2Zm31,3l2,2l4-1Zm15,0l-2,2l5-1Zm-9,2l0,1l6,0l0-1ZM20,66l1,2Zm59,0l-1,2l2,0ZM26,74l1,2l2-1Zm44,1l-2,2l3,0ZM32,78l2,2l3-1Zm23,3l4,1Zm-6,1l0,1l6,0l0-1Z\" fill=\"#ECC75B\"/><path d=\"M44,11l14,0l10,3l9,6l5,2l2,4l3,3l5,10l1,4l0,13L89,68l-5,7l-4,2l-6,5l-2,2l-1,2l-6,0l-5,2L39,88L29,84l-6-4l-5-2l-2-4l-4-4L8,61L8,48L7,48l1-9l6-12l5-3l7-6l7-4l4-2Zm2,5L33,20l-9,7l-5,7l-3,5l-1,7l0,8l2,9l7,10l5,4l8,4l11,2l7,0l12-4l4-2l0-2l4-2l6-7l2-4l1-5l0-17l-5-9l-6-7l-6-4l-9-3l-9-1ZM9,40l1,2Zm82,4l0,11l1,0l0-11ZM9,59l1,2Z\" fill=\"#F9F9F8\"/><path d=\"M39,89l21,0l0,1L39,90Z\" fill=\"#FFFFFF\"/><path d=\"M44,9L58,9l0,1L44,10Z\" fill=\"#FFFFFF\"/><path d=\"M37,10l7,0l0,1l-7,0Z\" fill=\"#DADADA\"/><path d=\"M7,52l1,0l0,6L7,58Z\" fill=\"#FFFFFF\"/><path d=\"M58,10l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M65,86l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,88l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M61,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,87l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,82l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M20,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,20l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,11l2,1Z\" fill=\"#BF9F9F\"/></symbol><symbol id=\"icon-177\" viewBox=\"0 0 100 100\"><path d=\"M74,19l9,0l6,2l4,5l-1,4l2,0l0,37l-4,4l-2-1l0,2l-9,2L57,77L40,79l-8,1L18,80l-5-3L9,73L8,70l0-7l2-2l1-4l0-2L8,52L7,49L7,37l3-5l4-2l8-3l23-4l19-3ZM8,37l0,9l1,0l0-9ZM9,49l1,2Zm4,6l1,2ZM9,64l0,5l1,0l0-5Z\" fill=\"#FAFDFD\"/><path d=\"M74,19l9,0l6,2l4,5l-1,4l2,0l0,37l-4,4l-2-1l0,2l-9,2L57,77L40,79l-8,1L18,80l-5-3L9,73L8,70l0-7l2-2l1-4l0-2L8,52L7,49L7,37l3-5l4-2l8-3l23-4l19-3Zm-1,7L47,30L30,33l-9,1l-4,3l0,11l5,5l-1,6l-3,6l0,5l2,2l11,0l29-3l21-3l4-2l1-9L84,29l-3-3ZM8,37l0,9l1,0l0-9ZM9,49l1,2Zm4,6l1,2ZM9,64l0,5l1,0l0-5Z\" fill=\"#F8FAFA\"/><path d=\"M78,23l7,3l1,2l3,29l-1,7l-4,4L65,71L39,74L20,75l-4-4l0-7l3-7l-1-4l-3-3l-1-4l0-7l2-4l5-3l13-2l22-4l17-2Zm-5,3L47,30L30,33l-9,1l-4,3l0,11l5,5l-1,6l-3,6l0,5l2,2l11,0l29-3l21-3l4-2l1-9L84,29l-3-3Z\" fill=\"#6EA8A9\"/><path d=\"M85,47l3,0l1,14l-3,6l-8,2L47,73L24,75l-4-1l1-2l39-4l21-3l3-1l1-9Z\" fill=\"#6EAFB3\"/><path d=\"M78,23l7,3l1,2l1,9l0,13l-2-3L83,29l-2-2l-8,0l-4,1L58,28l3-2Z\" fill=\"#5EA1A4\"/><path d=\"M48,69l5,0l2,3L39,74L20,75l1-3Z\" fill=\"#79B7BB\"/><path d=\"M45,78l7,0l0,1L40,80l0-1Z\" fill=\"#FFFFFF\"/><path d=\"M74,17l9,0l0,1l-9,0Z\" fill=\"#FFFFFF\"/><path d=\"M20,81l8,0l0,1l-8,0Z\" fill=\"#D2CCCC\"/><path d=\"M32,80l8,0l0,1l-8,0Z\" fill=\"#EFEFEF\"/><path d=\"M58,77l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M65,76l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,75l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M48,21l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M58,19l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M34,23l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M39,22l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,18l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M18,26l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,25l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,24l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,20l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,74l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,18l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-178\" viewBox=\"0 0 100 100\"><path d=\"M85,19l5,0l4,2l0,32l-1,1l-1,3l-8,4l-6,0l-6-4l-3,5l-4,1l-2,1l-8,0l-5-3l-2-1l0-10l4-2l3-3l2-1l0-17l2-1l1-2ZM77,37l4,1Zm-5,1l-2,2l2,0l0,5l9-2l-1-4l0,3l-1-3Zm-2,3l0,16l2-3L71,41Z\" fill=\"#FCFDFD\"/><path d=\"M82,23l7,0l0,20L88,53l-4,4l-6,0l-3-3l1-6l3-2l6,0L84,33L67,36l0,18l-3,5l-6,2l-5-3l-1-3l3-5l1-1l7,0l0-21l5-2Z\" fill=\"#E57432\"/><path d=\"M82,23l7,0l0,20L88,53l-4,4l-6,0l-3-3l1-6l3-2l6,0l0-8l1-1l1-12l-9,0Z\" fill=\"#CD6B35\"/><path d=\"M63,28l1,0l1,13l1-5l1,0l0,18l-3,5l-6,2l-5-3l-1-3l3-5l1-1l7,0Z\" fill=\"#CE7037\"/><path d=\"M55,65l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M8,43l1,0l0,7L8,50Z\" fill=\"#FFFFFF\"/><path d=\"M6,43l1,0l0,7L6,50Z\" fill=\"#FFFFFF\"/><path d=\"M78,62l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M47,52l1,0l0,6l-1,0Z\" fill=\"#F0F0F0\"/><path d=\"M72,39l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M61,22l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M70,20l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,19l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M80,18l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M85,17l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M66,21l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,61l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,45l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-179\" viewBox=\"0 0 100 100\"><path d=\"M47,15l6,0l7,4l1,2l0,8l4,9l4,1l1-7l3-3l6-3l7,1l5,2l2,4l-1,9l-5,3l0,2l-1,1l1,0l-1,9L83,77l-3,3l-9,3L28,83L18,79L15,67L13,57l0-5l1-4L9,44L7,43L6,37l3-5l4-2l7-2l7,3l3,3l3,6l5-7l0-12l3-4l4-1Zm-8,7l0,7l1,0l0-7Zm9,7l4,1Zm22,5l1,3Zm21,0l0,5l1,0l0-5ZM44,35l1,2Zm32,0l1,2ZM29,36l1,2Zm26,0l1,3l0-3ZM43,37l1,2Zm34,0l1,2ZM14,39l1,2Zm27,1l1,2ZM23,42l2,3l2-1Zm17,0l1,2Zm32,1l-1,2l2,0ZM19,44l1,3Zm11,3l2,3l2-1Zm7,1l1,2Zm41,3l1,3ZM20,55l2,2l0-2Zm64,0l1,2Zm-1,3l0,7l1,0l0-7ZM16,62l1,4Zm66,4l1,2ZM17,67l1,2Zm48,3l0,1l6,0l0-1Zm10,1l1,3Zm6,0l0,6l1,0l0-6ZM18,72l0,5l1,0l0-5Zm8,4l4,1Zm40,0l0,1l7,0l0-1Zm-7,1l0,1l6,0l0-1Z\" fill=\"#EECB54\"/><path d=\"M47,15l6,0l7,4l1,2l0,8l4,9l4,1l1-7l3-3l6-3l7,1l5,2l2,4l-1,9l-5,3l0,2l-1,1l1,0l-1,9L83,77l-3,3l-9,3L28,83L18,79L15,67L13,57l0-5l1-4L9,44L7,43L6,37l3-5l4-2l7-2l7,3l3,3l3,6l5-7l0-12l3-4l4-1Zm-8,7l0,7l1,0l0-7Zm9,7L40,42l-4,8l-9-6l-4-2l0-7l-1-1l-6,0l-3,5l3,4l3,0l1,10l2,0l0,2l-2,1l1,1l3,17l2,3l8,1l31,0l10-2l2-10l4-24l4-2l1-5l-4-4l-5,2l-1,4l1,3l-6,4l-7,5l-3-4l-5-9l-4-7Zm22,5l1,3Zm21,0l0,5l1,0l0-5ZM29,36l1,2ZM84,55l1,2Zm-1,3l0,7l1,0l0-7ZM16,62l1,4Zm66,4l1,2ZM17,67l1,2Zm64,4l0,6l1,0l0-6ZM18,72l0,5l1,0l0-5Z\" fill=\"#FBFAF7\"/><path d=\"M61,69l13,0l1,1l0,5l-1,1L59,78L37,78L25,76l-1-6Zm4,1l0,1l6,0l0-1Z\" fill=\"#B69143\"/><path d=\"M80,31l4,2l1,1l0,5l-4,3l-1,5l-1,0l-1-5l-3,3l-2,0l0-2l5-4l-1-5Z\" fill=\"#B49040\"/><path d=\"M17,34l6,1l0,8l-2,0l0,7l-1,0l-2-7l-3-1l-1-5Z\" fill=\"#B19140\"/><path d=\"M28,84l43,0l0,1L28,85Z\" fill=\"#FFFFFF\"/><path d=\"M61,21l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,82l2,1l-1,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,82l5,1l-4,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,13l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,24l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M9,44l2,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M11,47l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,29l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M13,28l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,27l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M15,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M75,26l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,25l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-180\" viewBox=\"0 0 100 100\"><path d=\"M45,13l11,0l10,3l2,1l3,2l2,1l6,7l4,1l1,3l4,4l3,5l-1,4l2,0l1,2l0,7l-4,7l-5,2l-6,3l-6,1l-2,5l0,5l1,3l-3,3l-6,3l-7,1L44,86L32,84l-4-5l-1-2l0-6l2-4L17,64l-6-4L7,56L6,49l2-3l1-3l2-5l3-3l0-2l2,0l2-4l4-2l10-9l9-4ZM74,30l2,4l0-3ZM22,34l1,2Zm56,1l1,3l2-1ZM15,45l1,2Zm76,2l0,5l1,0l0-5ZM14,49l1,2ZM7,50l1,2Zm1,3l1,2Zm7,0l1,2Zm31,0l0,1l13,0l0-1Zm13,2l1,2Zm17,2l1,2l4-2ZM20,58l3,2l2,1l11,0l0-1L26,59Zm51,1l4,1Zm-8,1l0,1l8,0l0-1ZM36,65l1,2Zm-7,4l1,2Zm34,0l1,2ZM28,72l1,4Zm35,3l-2,3l3-1ZM35,76l1,2l2-1Zm19,3l4,1Zm-8,1l0,1l5,0l0-1Z\" fill=\"#F9F5F1\"/><path d=\"M50,18l12,3l6,4l-3,1l-1,7l3,5l5,2l6,0l1-3l4,4l2,7l-1,7l-2,2l-6,0l0,2l-5,1l-9,0l-3-1l-1-5L46,54l-1,1l-5,0l0,3l-2,0l0-2L25,57l-1,2l-8-3l-1-9l5-9l1,3l9,0l5-2l2-4l0-7l-1-3l-2-1l7-4Z\" fill=\"#D74A3E\"/><path d=\"M51,42l6,1l3,3l0,6l-1,1l-9,0l-6-2l1-5l3-3Z\" fill=\"#FDF9F8\"/><path d=\"M44,11l12,0l0,1L44,12Z\" fill=\"#FFFFFF\"/><path d=\"M44,87l11,0l0,1L44,88Z\" fill=\"#FFFFFF\"/><path d=\"M21,66l8,1l0,1l-6,0Z\" fill=\"#D7D7D7\"/><path d=\"M76,23l4,2l0,3Z\" fill=\"#FFFFFF\"/><path d=\"M39,86l5,0l0,1l-5,0Z\" fill=\"#DBDBDB\"/><path d=\"M71,71l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M72,66l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M55,86l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,84l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M36,14l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M78,65l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M32,16l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M35,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,83l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M17,65l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M82,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,63l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,62l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,21l2,1Z\" fill=\"#BFBFBF\"/><path d=\"M68,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,13l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-181\" viewBox=\"0 0 100 100\"><path d=\"M31,9l7,0l7,3l2,2l4,3l2-4l2,0l0-2l5-1l2-1L72,9l4,3l3,0l3,5l1,9l-4,1l9,1l4,2l1,2l0,16l-3,4L88,68L87,83l-3,3l-4,2l-6,1L44,90L21,89l-7-3l-1-2L10,57L8,52L7,51l0-5l1,0L8,32l3-2l2-2l9,0l-1-2l0-11l7-4Zm33,5l0,1l5,0l0-1ZM32,15l4,1Zm48,3l0,6l1,0l0-6ZM43,20l1,2Zm30,0l1,3ZM26,24l2,2l0-2Zm45,1l-2,3l3-1ZM52,26l1,2Zm1,5l-5,1l0,1l9,1l24-1l0-1Zm38,1l0,15l1,0l0-15ZM38,32L23,33l2,2l17-1l1,4l0-4l5,0l0-1ZM17,34l0,1l6,0l0-1Zm-3,1l0,10l1,0l0-10Zm70,1l0,8l1,0l0-8ZM56,39l0,7l1,0l0-7ZM43,46l-1,2l2,0Zm21,0l-7,1l0,1l27,0l0-2ZM28,47l0,1l8,0l0-1Zm52,1l0,5l1,0l0-5ZM43,49l0,14l1,0l0-14ZM18,50l1,4Zm-7,4l1,3Zm76,0l1,3Zm-8,2l0,9l1,0l0-9ZM12,58l0,7l1,0l0-7Zm7,1l0,5l1,0l0-5Zm67,1l0,7l1,0l0-7ZM20,67l0,9l2-3l-1-6Zm58,0l1,2ZM13,68l0,6l1,0l0-6Zm72,2l-1,7l1,5l1,0l0-12Zm-7,2l0,5l1,0l0-5ZM14,77l0,7l1,0l0-7Zm47,5l0,1l17,0l0-1ZM56,48l0,35L45,83l0-13l-1,0l0,13L23,83l0,1l38,0l-4-1l0-35Z\" fill=\"#E6D8EE\"/><path d=\"M79,47l2,1L79,66l0,5l-1,1l0,8l-2,2L57,83l0-35Z\" fill=\"#A26EC8\"/><path d=\"M48,33l10,0l0,6l-2,0l-1,8l1,1l0,35L45,83L43,48l1-14Z\" fill=\"#F4C951\"/><path d=\"M23,34l21,0l0,12l-3,4l-5-1l0-2L24,48l-1,2l-2,0l0-2l-6-1l1-10Z\" fill=\"#B083C7\"/><path d=\"M58,33l22,0l4,1l0,12L64,47l-8,1l-1-1l0-12l2,4Z\" fill=\"#A273C3\"/><path d=\"M31,15l6,0l6,5l5,7l-1,5l-1,1l-6,0L30,28l-3-4l1-6Z\" fill=\"#BF9949\"/><path d=\"M64,15l7,1l2,2l0,6l-6,5l-6,3l-7,0l-2-4l6-9Z\" fill=\"#C69E48\"/><path d=\"M48,33l10,0l0,6l-2,0l-1,8L44,47l0-13Z\" fill=\"#ECC866\"/><path d=\"M44,47l10,0l2,1l0,35L45,83l0-6l1,0l0,5l9,0l0-33L44,50Z\" fill=\"#80582E\"/><path d=\"M51,90l23,0l0,1L51,91Z\" fill=\"#FFFFFF\"/><path d=\"M21,90l23,0l0,1L21,91Z\" fill=\"#FFFFFF\"/><path d=\"M44,91l7,0l0,1l-7,0Z\" fill=\"#D3D3D3\"/><path d=\"M19,19l1,0l0,7l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M31,7l7,0l0,1L31,8Z\" fill=\"#FFFFFF\"/><path d=\"M74,89l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M13,27l5,0l0,1l-5,0Z\" fill=\"#BBBBBB\"/><path d=\"M83,26l5,0l0,1l-5,0Z\" fill=\"#CCCCCC\"/><path d=\"M18,89l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-182\" viewBox=\"0 0 100 100\"><path d=\"M41,8L57,8l7,4l3,2l0,2l6,0l0,2l7,3l3,3l3,9L85,43l-4,3l-2,2l1,2L79,60l8,2l1,2l0,6l-6,9l-4,2L68,87l0,1L52,89l-3,2l-8-1l-1-1l-9-1l0-2L21,82l-7-7l-3-1l-1-2l0-6l8-4L17,52l0-3l-4-2l-3-6l0-6l6-12l4-2l4-3l0-1l6,0l2-4l4-2ZM35,27l1,2l2,0l0-2Zm47,0l1,3Zm2,7l1,4Zm-7,1l0,2l2-1ZM11,36l1,4Zm54,8l2,2l0-2ZM30,45l1,2l2-2ZM19,50l1,2Zm52,1l1,4Zm7,0l1,4ZM18,53l1,3Zm47,5l0,2l4-2ZM50,60l0,15l1,0l0-15Zm21,5l0,1l8,0l0-1Zm15,0l0,5l1,0l0-5ZM47,66l0,7l1,0l0-7ZM11,67l1,4Zm67,3l1,2Zm-3,4l-1,2l2,0ZM63,80l4,1ZM35,81l4,1Zm19,0l0,1l9,0l0-1Z\" fill=\"#F8F9F7\"/><path d=\"M45,14l6,1l4-1l4,2l1,7l-2,5l4-2l6-2l5,1l3,5l1,3l0,7l-7,4l-4,1l5,4l0,7l-2,2l-4,0l-2,4l-5,1l-4-1l-4-5l0-2l-3,0l0,4l-2,0l-1,3l-3,2l-7-1l-2-2l-4-1l0-2l-2,0l0-6l5-6l-9-2l-3-2l-1-6l2,0l1-4l3-6l10,0l4,3l-1-6l3-5Z\" fill=\"#7AB0DF\"/><path d=\"M45,14l6,1l4-1l4,2l1,7l-2,5l4-2l6-2l5,1l3,5l1,3l0,7l-4,3L61,43l-5-2l1-3l2-2l-5,2l-4-3l-1-3l-3,3l-5-1l-3-5l-1-6l3-5Z\" fill=\"#77B1DF\"/><path d=\"M49,29l1,0l0,6l5,2l5-3l2,1l-5,4l-1,2l14,2l-4,2l5,4l0,7l-2,2l-4,0l-2,4l-5,1l-4-1l-6-9l1-7l-5,0l-2-3l1-7l4-2Z\" fill=\"#76A9D7\"/><path d=\"M71,66l7,0l0,6l-9,8l-6,1l-8,0l-1-4l2,0l1-4l9-6Z\" fill=\"#719E52\"/><path d=\"M20,67l9,0l10,5l4,5l-2,4L30,80l-7-4l-5-4Z\" fill=\"#6A944C\"/><path d=\"M49,29l1,0l0,6l4,2l-1,8l-3,1l-6,0l-2-3l1-7l4-2Z\" fill=\"#C49D46\"/><path d=\"M43,91l8,0l-1,2l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,59l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,7l3,1L38,9Z\" fill=\"#FFFFFF\"/><path d=\"M27,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,84l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,78l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M13,75l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M69,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M21,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M16,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,7l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-183\" viewBox=\"0 0 100 100\"><path d=\"M44,11l10,0l5,4l2,1l0,3l3,4l3,6l9,1l0,2l12,3l2,0l3,4l0,5l-4,4l-7,6l-5,5l4,17l-1,7l-5,3l-1,1l-9-1l-6-1l0-2l-8-5l-4,1l0,2l-4,1l-9,5l-2,1l-7,0l-4-3l-2-1l-1-5l3-15l0-5L10,49L7,48l0-7l5-3l8-3l11-2l1-3l1-1l2-5l2-4l2-1l2-5l2-1Zm8,6l1,2Zm-7,4l1,2Zm8,0l2,2l0-2ZM43,24l1,2Zm-1,2l1,2Zm-2,5l-1,2l2,0Zm21,6l0,1l7,0l0-1Zm11,1l0,1l5,0l0-1ZM29,39l0,1l5,0l0-1Zm49,0l0,1l5,0l0-1ZM24,40l0,1l5,0l0-1Zm67,0l1,3ZM77,48l-1,2l3-1ZM20,50l4,5l2,0l0-2l-4-3Zm55,0l-2,4l3-2Zm-4,3l0,2l2-1Zm-3,5l1,3Zm1,5l1,2Zm7,0l1,2ZM22,65l1,3Zm55,1l0,5l1,0l0-5Zm-7,2l1,2ZM21,70l1,3Zm50,1l0,5l2-1ZM44,72l1,2l1-2ZM27,73l1,3Zm-7,1l1,4Zm36,0l2,2l3-1ZM36,77l-1,2l3-1Zm26,0l1,2l3-1Zm9,0l2,2l0-2Zm8,0l1,3ZM20,80l1,3Zm48,0l0,1l5,0l0-1Z\" fill=\"#96C55F\"/><path d=\"M44,11l10,0l5,4l2,1l0,3l3,4l3,6l9,1l0,2l12,3l2,0l3,4l0,5l-4,4l-7,6l-5,5l4,17l-1,7l-5,3l-1,1l-9-1l-6-1l0-2l-8-5l-4,1l0,2l-4,1l-9,5l-2,1l-7,0l-4-3l-2-1l-1-5l3-15l0-5L10,49L7,48l0-7l5-3l8-3l11-2l1-3l1-1l2-5l2-4l2-1l2-5l2-1Zm5,5L42,26l-3,7l-1,5L24,40l-8,2l1,3l-2,1l9,9l6,4L28,70l-1,3l0,9l6-1l9-5l6-4l5,1l9,5l6,3l5,0L72,71L69,56l5-2l2-4l4-2l6-7l-3-2L61,36l-2-6L52,16ZM91,40l1,3ZM76,63l1,2ZM22,65l1,3Zm55,1l0,5l1,0l0-5ZM21,70l1,3Zm-1,4l1,4Zm59,3l1,3ZM20,80l1,3Z\" fill=\"#FCFCFB\"/><path d=\"M46,9l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M25,89l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M68,88l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M76,31l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M20,33l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M81,32l4,1Z\" fill=\"#B2B2B2\"/><path d=\"M27,32l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M77,84l1,2l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M14,35l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,34l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,33l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M54,10l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M32,88l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,81l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M52,80l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M17,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,56l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-184\" viewBox=\"0 0 100 100\"><path d=\"M66,14l7,0l9,4l6,3l4,7l0,15L85,57l-4,3l-1,3l-4,2l-7,7L59,80l-2,4l-8,1L39,79l-8-5l-2-1l-5-5l-5-4l-4-3l-1-3l-3-3l0-3L8,49l1-8L8,30l4-6l4-2l8-6l15,0l7,4l4,2l12-7ZM31,21l4,2l3-1Zm45,1l5,6l0-3l-3-3ZM43,25l0,2l2-1Zm13,0l-1,2l2,0Zm-3,3l1,2Zm37,1l1,3ZM47,30l1,3l0-3Zm36,3l1,3Zm7,7l1,3Zm-1,3l1,2ZM16,44l1,2ZM9,46l1,2Zm9,3l1,2Zm60,1l1,2ZM19,51l0,2l2-1Zm2,4l1,2l2-1Zm7,7l0,2l2-1Zm40,0l1,2l1-2ZM31,65l2,3l2-1Zm5,4l3,2l0-2Zm21,3l-3,3l4-1ZM42,73l1,2l2-1Zm11,2l-5,2l3,2l3-2Z\" fill=\"#ED6C7A\"/><path d=\"M66,14l7,0l9,4l6,3l4,7l0,15L85,57l-4,3l-1,3l-4,2l-7,7L59,80l-2,4l-8,1L39,79l-8-5l-2-1l-5-5l-5-4l-4-3l-1-3l-3-3l0-3L8,49l1-8L8,30l4-6l4-2l8-6l15,0l7,4l4,2l12-7Zm0,6l-7,3l-6,5l-2,3l-4-2l-5-5l-6-3l-8,0l-6,3l-5,6l-2,5l0,8l4,10l5,6l4,5L48,78l3,1l3-2l0-2l4-1l5-5l9-8l4-5l0-2l2,0l2-3l0-3l2,0l2-9l0-11l-2,0l-2-4l-4-3Zm24,9l1,3Zm0,11l1,3Zm-1,3l1,2ZM9,46l1,2Z\" fill=\"#F9F8F8\"/><path d=\"M7,33l1,0L8,45L7,45Z\" fill=\"#FFFFFF\"/><path d=\"M27,14l10,0l0,1L27,15Z\" fill=\"#FFFFFF\"/><path d=\"M62,77l2,1l-4,3Z\" fill=\"#FFFFFF\"/><path d=\"M66,12l7,0l0,1l-7,0Z\" fill=\"#E3E3E3\"/><path d=\"M92,33l1,0l0,6l-1,0Z\" fill=\"#D4D4D4\"/><path d=\"M62,13l4,1Z\" fill=\"#B4B4B4\"/><path d=\"M49,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,15l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,13l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M47,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M43,83l2,1Z\" fill=\"#666666\"/><path d=\"M36,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M34,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,73l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,69l2,1Z\" fill=\"#AAAAAA\"/><path d=\"M44,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M18,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,16l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,15l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M76,14l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-185\" viewBox=\"0 0 100 100\"><path d=\"M59,19l6,0l5,2l2,1l4,3L94,37l0,18l-8,4l-9,9l-5,2l-6,4l-7,0l-5-2l-1-2l0-7L43,63L29,69l-8,6l-6,2l-5-1L9,74L7,73l0-9l6-11l2-1l2,1l-1-3l5-3l2-4l7-3l9-5l10-3l0-2l3,0l0-7Zm-6,5l0,6l1,0l0-6Zm13,3l1,2l2-1Zm3,2l3,3l2-1Zm7,4l1,2l2-1Zm12,8l0,2l3-1ZM83,51l-4,3l1,2l5-5ZM50,54l0,1l12,0l0-1Zm-5,1l4,1Zm-8,2l4,1Zm24,3l0,6l1,0l0-6ZM50,61l0,1l6,0l0-1Zm4,2l0,7l2-1l-1-6Zm14,0l-1,2l3-1ZM15,65l1,2Zm50,0l-1,2l3-1Z\" fill=\"#F7F7F7\"/><path d=\"M59,75l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M24,72l2,1l-4,2Z\" fill=\"#FFFFFF\"/><path d=\"M59,17l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M45,63l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M17,77l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,73l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,69l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,65l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,33l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M46,31l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M54,20l2,1l-2,1Z\" fill=\"#DFDFDF\"/><path d=\"M15,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M13,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,73l2,1Z\" fill=\"#555555\"/><path d=\"M70,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,71l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M73,69l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,67l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,66l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M41,64l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,61l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M28,39l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M30,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,36l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M92,35l2,1Z\" fill=\"#4C4C4C\"/><path d=\"M36,35l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,33l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,32l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M85,30l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M83,29l2,1Z\" fill=\"#D4D4D4\"/><path d=\"M80,27l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,23l2,1Z\" fill=\"#5B5B5B\"/><path d=\"M72,22l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,18l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M57,18l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-186\" viewBox=\"0 0 100 100\"><path d=\"M82,20l7,1l5,3l0,6l-5,3l-1,4l-6,4l-1,4l-5,3L66,58l-7-1L47,45l-3-1l1-7l6-5l6,1l5,4l4-3l2-2l7-6l3-5Z\" fill=\"#58C1B0\"/><path d=\"M82,20l7,1l5,3l0,6l-5,3l-1,4l-6,4l-1,4l-5,3L66,58l-7-1L47,45l-3-1l1-7l6-5l6,1l5,4l4-3l2-2l7-6l3-5Zm1,3L73,32L64,43l-2,0l-7-8l-5,1l-2,4l6,8l4,2l2,4l5,1L76,43l7-8l6-7l-1-4Z\" fill=\"#F9F9F9\"/><path d=\"M6,33l5,2l-1,5L6,41Z\" fill=\"#FFFFFF\"/><path d=\"M73,51l0,3l-4,4l-2-1Z\" fill=\"#FFFFFF\"/><path d=\"M61,59l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,37l1,0l0,5l-1,0Z\" fill=\"#F2F2F2\"/><path d=\"M82,18l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M51,30l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M55,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M49,31l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M87,19l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,19l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-187\" viewBox=\"0 0 100 100\"><path d=\"M24,11l6,1l8,4l2,4l4,2l5,6l8-6l7-8l6-3l7,0l7,3l4,4l1,3l2,1l0,6l-6,8l-5,3l-2,4l-4,3l-4,1l7,8l6,5l4,2l2,4l2,1l1,5l-2,5l-5,3l-8,7l-8,0l-6-3l-5-5l-6-5l-1-3l-3-1l-3,5l-6,3l-8,8l-2,1l-8,0l-5-2l-3-5L7,76l0-7l3-3l7-6L27,50l-2-4L14,35l-3-1l-1-3L7,28l1-6l4-2l1-4l4-2ZM89,23l1,4ZM8,70l0,5l1,0l0-5Z\" fill=\"#E86729\"/><path d=\"M24,11l6,1l8,4l2,4l4,2l5,6l8-6l7-8l6-3l7,0l7,3l4,4l1,3l2,1l0,6l-6,8l-5,3l-2,4l-4,3l-4,1l7,8l6,5l4,2l2,4l2,1l1,5l-2,5l-5,3l-8,7l-8,0l-6-3l-5-5l-6-5l-1-3l-3-1l-3,5l-6,3l-8,8l-2,1l-8,0l-5-2l-3-5L7,76l0-7l3-3l7-6L27,50l-2-4L14,35l-3-1l-1-3L7,28l1-6l4-2l1-4l4-2Zm47,4L56,29l-5,5l-4-1L35,22l-8-6l-5,1l-8,8l2,5l8,8l7,8l4,2l0,2l-4,2L16,67l-2,3l1,5l9,8l4-1l7-7l8-7l5-5l4,2L67,79l4,3l5-1l9-8l-1-5L63,47l4-2L81,31l3-4l-1-5l-9-7Zm18,8l1,4ZM8,70l0,5l1,0l0-5Z\" fill=\"#FBF8F7\"/><path d=\"M21,43l4,4l-4-2Z\" fill=\"#FFFFFF\"/><path d=\"M13,35l4,4l-4-2Z\" fill=\"#FFFFFF\"/><path d=\"M70,9l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,88l6,0l0,1l-6,0Z\" fill=\"#BFBFBF\"/><path d=\"M71,88l5,0l0,1l-5,0Z\" fill=\"#E5E5E5\"/><path d=\"M55,21l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M62,14l0,3Z\" fill=\"#FFFFFF\"/><path d=\"M12,80l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M27,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M24,9l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M66,86l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,77l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M80,57l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M20,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M68,10l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M22,10l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-188\" viewBox=\"0 0 100 100\"><path d=\"M47,8l8,0l11,3l10,5l5,4l6,6l4,8l0,5l2,3l0,10l-2,4l0,2l-1,4l-3,6l-2,1l-1,3l-4,2l-7,6L63,85l-8,2L44,87L31,83l-5-2l-2-1l-6-7l-4-3l-3-2L9,64l1-5L8,59L6,51L7,41l1-2l2,0L9,34l8-12l4-2l10-7l7-3ZM46,23l-8,3l-8,6l-1,3l-2,2l-1,4l0,13l4,10l2,1l4,4l3,2l6,1l10,0l8-3l6-4l0-3l4-8l1-3l0-8l-2-9l-5-3l1-2l-8-5l-4-1ZM91,43l0,8l1,0l0-8ZM24,44l0,8l1,0l0-8Zm51,1l1,4ZM7,46l0,5l1,0l0-5Zm1,6l1,4Z\" fill=\"#986EBD\"/><path d=\"M47,8l8,0l11,3l10,5l5,4l6,6l4,8l0,5l2,3l0,10l-2,4l0,2l-1,4l-3,6l-2,1l-1,3l-4,2l-7,6L63,85l-8,2L44,87L31,83l-5-2l-2-1l-6-7l-4-3l-3-2L9,64l1-5L8,59L6,51L7,41l1-2l2,0L9,34l8-12l4-2l10-7l7-3Zm1,4L36,15L25,22l-7,8l-4,9l0,17l3,9l3,5l11,8l4,2l8,2l12,0l10-3l9-6l7-7l4-9l1-6l0-9l-2-8l-4-8l-9-8l-8-4l-9-2ZM91,43l0,8l1,0l0-8ZM7,46l0,5l1,0l0-5Zm1,6l1,4Z\" fill=\"#F6F5F6\"/><path d=\"M83,37l2,1l1,4l0,9l-2,8l-4,8l-8,8l-9,5l-5,0l2-2l7-3l8-6l6-9l2-7Z\" fill=\"#56346C\"/><path d=\"M18,62l4,5l2,4l14,7l5,1l15,1l-3,2L43,82L33,79l-9-6l-5-5l-2-5Z\" fill=\"#5D386F\"/><path d=\"M44,88l12,0l0,1L44,89Z\" fill=\"#FFFFFF\"/><path d=\"M46,24l10,0l0,1L46,25Z\" fill=\"#835EA7\"/><path d=\"M45,70l9,0l0,1l-9,0Z\" fill=\"#9E88AF\"/><path d=\"M47,6l9,0l0,1L47,7Z\" fill=\"#FFFFFF\"/><path d=\"M39,69l6,0l0,1l-6,0Z\" fill=\"#A2A2C6\"/><path d=\"M54,69l5,0l0,1l-5,0Z\" fill=\"#9865B2\"/><path d=\"M40,87l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,86l4,1Z\" fill=\"#A5A5A5\"/><path d=\"M60,26l3,1l-3,0Z\" fill=\"#7F7F7F\"/><path d=\"M56,25l4,1Z\" fill=\"#7F3FBF\"/><path d=\"M42,25l4,1Z\" fill=\"#9F7F9F\"/><path d=\"M26,14l2,1l-3,0Z\" fill=\"#FFFFFF\"/><path d=\"M43,7l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,87l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M59,86l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M63,85l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,83l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M19,75l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M14,70l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M79,18l2,0l-1,2Z\" fill=\"#8D8D8D\"/><path d=\"M66,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,10l3,1Z\" fill=\"#7F7F7F\"/><path d=\"M59,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M40,8l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M56,7l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,85l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,84l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,83l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,82l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,81l2,1Z\" fill=\"#AA7FAA\"/><path d=\"M74,79l2,1Z\" fill=\"#E2D4E2\"/><path d=\"M59,68l2,1Z\" fill=\"#D4BFE9\"/><path d=\"M61,67l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M36,67l2,1Z\" fill=\"#945594\"/><path d=\"M34,66l2,1Z\" fill=\"#AAAAD4\"/><path d=\"M64,65l2,1Z\" fill=\"#F0E2F0\"/><path d=\"M33,30l2,1Z\" fill=\"#552A55\"/><path d=\"M39,26l2,1Z\" fill=\"#6A3F94\"/><path d=\"M22,17l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,14l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M72,13l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M29,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M69,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M31,11l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,9l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M36,9l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-189\" viewBox=\"0 0 100 100\"><path d=\"M44,7L55,7l9,1l5,3l1,3l0,8L66,36l-2,1l1,4L61,54l-2,1l1,4l-4,8l3,5l0,7l-2,5l-5,2l-5,3l-7,0l-6-4l-4-1l-1-2l0-11l5-5l-2-2l0-52l6-4ZM33,12l0,7l1,0l0-7Zm23,1l4,1Zm12,6l1,2Zm-2,6l1,4ZM38,30l1,4Zm27,0l1,2ZM38,40l0,19l1,0l0-19Zm17,2l1,2Zm-1,3l1,2Zm7,1l1,2Zm-1,3l1,2Zm-2,7l1,2ZM53,66l1,2ZM30,71l0,10l1,0l1-10Zm20,1l1,2Zm7,1l0,5l1,0l0-5Zm-7,4l1,2Z\" fill=\"#FBFBFB\"/><path d=\"M40,13l21,0l1,5L60,28l-3,9l-1,5L53,54l-1,6l-2,0l0,2l-7,1l-4-3l0-46Z\" fill=\"#E4C34E\"/><path d=\"M41,68l6,1l3,2l0,3l2,1l-4,6l-6,2l-6-3l0-6Z\" fill=\"#CCA73D\"/><path d=\"M31,21l1,0l0,40l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M56,6l8,0l0,1L56,7Z\" fill=\"#FFFFFF\"/><path d=\"M40,90l7,0l0,1l-7,0Z\" fill=\"#F2E6E6\"/><path d=\"M38,6l6,0l0,1L38,7Z\" fill=\"#FFFFFF\"/><path d=\"M53,85l2,1l-3,2Z\" fill=\"#B2B2B2\"/><path d=\"M32,85l3,1l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M70,14l1,4Z\" fill=\"#FFFFFF\"/><path d=\"M35,8l2,1l-2,1Z\" fill=\"#E2E2E2\"/><path d=\"M47,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M38,89l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-190\" viewBox=\"0 0 100 100\"><path d=\"M42,8L60,8l8,3l2,0l0,4l3-1l5,6l0,2l3,4l0,15l-3,3l-1,4l-4,2l-8,6l-1,3l-2,0l-2,9l-3,2l3,0l2,4l0,7l-3,5l-8,4l-7,0L34,84l1-10l0-4l3-2l-3-1l0-8l-1,0l1-8l3-4l-1-1L27,44l-5-3l-3-2l1-8l-1-5l3-3l1-4l5-3l5-5l4-1ZM70,23l1,2Zm1,2l1,2ZM52,28l2,3l2-1Zm20,0l1,2ZM46,33l4,1Zm-8,1l1,2Zm12,0l1,2Zm-4,1l-1,5l3,0l1-5Zm-9,1l1,2Zm42,2l1,2Zm-8,2l-1,2l2,0Zm-3,4l1,2ZM36,52l1,2Zm17,7l1,2Zm-1,2l0,2l2-1Zm7,0l1,4ZM45,71l4,1Zm15,4l0,5l1,0l0-5Zm-7,2l1,2ZM41,80l1,3l2-1Zm11,0l1,2l1-2Zm-5,3l4,1Z\" fill=\"#FCFBFB\"/><path d=\"M46,13l8,0l12,5l1,3l2,0l4,9l0,10l-9,9l-2,0l-1,3l-5,3L52,65l-6,1l-3-1l-1-7l1-5l3-5l8-7l2-6l-1-5l-4-2l-9,0l0,2l-2,0l-2,6l-2,3l-8-1l-2-3l1-8l7-8l6-4Z\" fill=\"#E0849D\"/><path d=\"M44,72l7,0l2,2l0,6l-2,3l-6,1l-4-4l0-5Z\" fill=\"#D26F88\"/><path d=\"M44,6L57,6l0,1L44,7Z\" fill=\"#FFFFFF\"/><path d=\"M33,74l1,0l0,8l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,46l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M44,91l7,0l0,1l-7,0Z\" fill=\"#FFFFFF\"/><path d=\"M37,86l2,2l-2,0Z\" fill=\"#FFFFFF\"/><path d=\"M60,7l3,1Z\" fill=\"#8D8D8D\"/><path d=\"M51,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M42,90l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,89l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M65,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M27,45l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M25,44l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M64,9l2,1Z\" fill=\"#E9E9E9\"/><path d=\"M37,8l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M39,7l2,1Z\" fill=\"#FFFFFF\"/></symbol><symbol id=\"icon-191\" viewBox=\"0 0 100 100\"><path d=\"M59,7l9,0l7,2l1,1l0,7L69,29l-1,3l7,0l2,4l4,2l0,6l-9,9l-1,3l-4,2L57,68l-1,4l-8,8l-3,0l-1,4l-2,0l0,2l-4,1l-4,3l-6,0l-4-2l0-11l5-12l2-6l0-2L21,56l-3-4l1-8l7-16l5-12l2-5l4-3Zm15,4l0,5l1,0l0-5ZM61,12l0,1l7,0l0-1ZM41,13l0,1l17,0l0-1Zm-3,6l1,2Zm25,2l1,2ZM36,23l1,2Zm-2,4l1,2Zm25,2l0,3Zm6,2l1,2ZM32,32l1,2Zm24,2l1,2Zm-1,4l0,1l7,0l0-1Zm24,0l0,5l1,0l0-5ZM66,39l4,1ZM27,44l1,2Zm-8,4l1,3Zm8,2l0,1l11,0l0-1Zm37,0l-3,3l1,2l3-3ZM38,51l4,1ZM27,73l1,2Zm6,3l0,3Zm-8,2l1,2Z\" fill=\"#F6F7F8\"/><path d=\"M58,13l9,0l-1,5L60,29l-3,5l-1,4l15,2l1,2l-4,6l-6,5l-1,3l-8,7L35,81l-1,2l-2,0l1-5l5-13l4-5l1-7l1-2L28,50l-1-4l3-8l2-4l4-3l2-7l0-6l2,0l0-2l5-2Z\" fill=\"#60ADDE\"/><path d=\"M38,6L59,6l0,1L38,7Z\" fill=\"#FFFFFF\"/><path d=\"M23,57l8,0l0,1l-8,0Z\" fill=\"#FFFFFF\"/><path d=\"M29,91l5,0l0,1l-5,0Z\" fill=\"#FFFFFF\"/><path d=\"M23,81l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M68,6l4,1Z\" fill=\"#FFFFFF\"/><path d=\"M45,80l2,1Z\" fill=\"#4F4F4F\"/></symbol><symbol id=\"icon-192\" viewBox=\"0 0 100 100\"><path d=\"M45,6l7,0l3,3l0,10l2,1l1-1l4-2l5-5l5,1l2,2l0,9l-3,6l7-2l1-1l6,0l5,3l-1,5l-2,2l-9,4l-1,1l2,1l0,2l9,1l5,3l0,5l-5,3l-5,1l0,1l-5,1l4,2l1,2l2,0l0,9l-4,2l-9-3l2,4l-1,5l-3,3l-9,0l-2-3l-3-3l-1-2l-5,1l0,5l1,3l-7,4l-7-1l-3-5l1-10l-5-1l-2,4l-5,2l-4,1l-5-3l-2-1l0-5l2-1l2,1l2-4l2-5l-3-1L9,60L6,58l0-6l3-3l3-2l4-3L7,38L6,38l0-6l4-2l4-1l10,3l2-3l-4-2l-2-5l0-7l6-2l5,3l4,2l0,2l6,1l-2-1l0-9l2-4Zm8,4l0,9l1,0l0-9ZM88,31l1,2ZM18,44l1,2Zm52,0l0,5l1,0l0-5Zm21,6l1,4ZM44,69l0,1l7,0l0-1ZM13,71l1,3Zm59,6l1,2ZM35,79l1,4Z\" fill=\"#F1EEE9\"/><path d=\"M9,61l8,0l0,1L9,62Z\" fill=\"#AFAFAF\"/><path d=\"M63,85l6,0l0,1l-6,0Z\" fill=\"#FFFFFF\"/><path d=\"M85,66l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M19,17l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M75,15l1,0l0,5l-1,0Z\" fill=\"#FFFFFF\"/><path d=\"M83,25l3,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M41,90l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M50,77l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M78,75l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M9,47l3,1Z\" fill=\"#949494\"/><path d=\"M85,44l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M78,41l3,1Z\" fill=\"#888888\"/><path d=\"M20,30l3,1Z\" fill=\"#AAAAAA\"/><path d=\"M17,29l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,28l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M10,28l3,1Z\" fill=\"#D4D4D4\"/><path d=\"M86,27l2,0l-1,2Z\" fill=\"#FFFFFF\"/><path d=\"M75,27l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M79,25l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M60,16l2,1l-2,1Z\" fill=\"#FFFFFF\"/><path d=\"M26,12l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M67,10l3,1Z\" fill=\"#FFFFFF\"/><path d=\"M44,89l2,1Z\" fill=\"#B2B2B2\"/><path d=\"M39,89l2,1Z\" fill=\"#7F7F7F\"/><path d=\"M21,79l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M23,78l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M53,76l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M74,74l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M33,73l2,1Z\" fill=\"#555555\"/><path d=\"M17,60l2,1Z\" fill=\"#E5E5E5\"/><path d=\"M7,60l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M86,58l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M89,56l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M14,43l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M11,42l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M84,38l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M71,29l2,1Z\" fill=\"#DFDFDF\"/><path d=\"M23,12l2,1Z\" fill=\"#FFFFFF\"/><path d=\"M70,11l2,1Z\" fill=\"#FFFFFF\"/></symbol></svg>";
  // __STICKER_SPRITE_END__
  // 每个大分区对应的小分区定义：统一数据结构，未开放的大分区先留空数组，后续往这里填即可
  // { key, label, emoji? }；media 的列表由 partitionList() 动态提供（可拖动排序并记住）
  const SMALL_PARTITION_SETS = {
    media: null,
    audio: HOT_CATS.map(([key, label]) => ({ key, label })),
    sticker: STICKER_CATS.map(([emoji, label], i) => ({ key: String(i), label, emoji })),
    text: [], effect: [], transition: [], caption: [], smart: [],
    filter: [], adjust: [], template: [], avatar: [], plugin: []
  };
  function smallPartitionsOf(tab) {
    if (tab === 'media') return partitionList().map(([key, label]) => ({ key, label }));
    return SMALL_PARTITION_SETS[tab] || [];
  }
  function activeSmallPartitionKey(tab) {
    if (tab === 'media') return state.folderKey;
    if (tab === 'audio') return state.hotCat;
    if (tab === 'sticker') return String(state.stickerCat);
    return '';
  }
  const PARTITION_KEY = 'jy_partitions_v1';
  const RTABS = [
    ['text', '文本', false], ['comment', '评论', false], ['track', '跟踪', false], ['read', '朗读', false], ['digital', '数字人', true]
  ];

  function injectStyle() {
    if (document.getElementById('jy-style')) return;
    const st = document.createElement('style');
    st.id = 'jy-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function buildShell() {
    if (refs.root) return;
    injectStyle();
    const root = document.createElement('div');
    root.id = 'jy-root';
    root.innerHTML = `
      <div class="jy-top">
        <div class="jy-top-left">
          <div class="jy-logo">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="6" cy="6.5" r="2.6"/><circle cx="6" cy="17.5" r="2.6"/><path d="M8.3 8L20 17M8.3 16L20 7"/></svg>
            <span>剪映</span>
          </div>
          <button class="jy-menu-btn" id="jy-menu-btn">菜单 ${IC.chevron}</button>
        </div>
        <div class="jy-top-right">
          <div class="jy-vip">${IC.diamond} 现在开通，低至1.97元/天</div>
          <div class="jy-credit">${IC.star} 762</div>
          <button class="jy-top-btn" id="jy-share-btn">${IC.share} 分享</button>
          <button class="jy-top-btn" id="jy-publish-btn">${IC.export} 发布模板</button>
          <div class="jy-login-wrap">
            <button class="jy-login-btn" id="jy-login-btn" title="登录 B 站账号">${IC.user}<span>登录</span></button>
            <div class="jy-login-pop" id="jy-login-pop">
              <div class="jy-login-name" id="jy-login-name"></div>
              <button class="jy-logout-btn" id="jy-logout-btn">退出登录</button>
            </div>
          </div>
          <button class="jy-export" id="jy-export-btn">${IC.export} 导出</button>
          <div class="jy-win">
            <button title="最小化" id="jy-min-btn">—</button>
            <button title="最大化" id="jy-max-btn">□</button>
            <button title="关闭窗口" id="jy-close-btn">×</button>
          </div>
        </div>
        <div class="jy-folder-tip" id="jy-folder-tip">按住拖到可移动位置</div>
        <div class="jy-menu-pop" id="jy-menu-pop">
          <button data-act="help">使用帮助</button>
          <button data-act="diag">运行诊断 <small>Alt+Shift+D</small></button>
          <button data-act="devtools" id="jy-menu-devtools" style="display:none">打开开发者工具 <small>F12</small></button>
          <div class="jy-sep"></div>
          <button data-act="about">关于剪映专业版 <small>v${VERSION}</small></button>
        </div>
      </div>
      <div class="jy-main">
        <section class="jy-left">
          <div class="jy-bar">
            <div class="jy-tabs" id="jy-tabs">
              ${TABS.map(([key, label, icon]) => `<button class="jy-tab${key === 'media' ? ' active' : ''}" data-tab="${key}" title="${label}">${IC[icon]}<span>${label}</span></button>`).join('')}
            </div>
            <div class="jy-bar-right">
              <button class="jy-icon-btn" title="帮助" id="jy-bar-help">${IC.eye}</button>
            </div>
          </div>
          <div class="jy-left-toolbar">
            <button class="jy-import-btn" id="jy-import-menu">导入 ${IC.chevron}</button>
            <button class="jy-import-btn" id="jy-import-btn"><span class="jy-dot"></span>导入</button>
            <button class="jy-icon-btn" title="网格视图">${IC.grid}</button>
            <div class="jy-search">${IC.search}<input id="jy-search-input" type="text" placeholder="搜索文件名" spellcheck="false"></div>
            <button class="jy-icon-btn" title="筛选" id="jy-filter-btn">${IC.filter2}</button>
          </div>
          <div class="jy-left-body">
            <nav class="jy-folders" id="jy-folders"></nav>
            <div class="jy-media">
              <div class="jy-media-head"><span id="jy-media-title">全部</span><span class="jy-media-count" id="jy-media-count"></span><span class="jy-thumb-ctls"><button class="jy-thumb-btn" id="jy-ratio-btn" title="点击切预览图横竖屏显示"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="7" y="3" width="10" height="18" rx="1.5"/><path d="M3 8v8M21 8v8"/></svg></button><button class="jy-thumb-btn" id="jy-refresh-btn" title="刷新当前小分区的预览视频"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg></button><span class="jy-thumb-ctl" title="预览图显示数量"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg><input class="jy-range jy-thumb-range jy-count-range" id="jy-cols-range" type="range" min="1" max="100" step="1" value="100" title="预览图显示数量"></span><span class="jy-thumb-ctl" title="调整预览图大小"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="7" height="7" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg><input class="jy-range jy-thumb-range" id="jy-thumb-range" type="range" min="28" max="160" step="4" value="60" title="调整预览图大小"></span></span></div>
              <div class="jy-grid" id="jy-grid"></div>
              <div class="jy-sticker-grid" id="jy-sticker-grid"></div>
            </div>
          </div>
        </section>
        <div class="jy-split jy-split-v" id="jy-split-left" title="拖动调整左侧宽度（双击复位）"></div>
        <section class="jy-center">
          <div class="jy-center-head">
            <div class="jy-center-tools">
              <button class="jy-icon-btn" title="比例 16:9">${IC.crop}</button>
              <button class="jy-icon-btn" title="画质">${IC.eye}</button>
            </div>
          </div>
          <div class="jy-monitor-wrap">
            <div class="jy-monitor" id="jy-monitor">
              <div class="jy-monitor-stage" id="jy-monitor-stage">
                <div id="jy-preview"><div class="jy-preview-empty">暂无预览</div></div>
              </div>
            </div>
          </div>
          <div class="jy-transport${mode === 'video' ? '' : ' jy-transport--home'}" id="jy-transport">
            <div class="jy-time"><span class="jy-cur" id="jy-cur">00:00:00:00</span><span class="jy-total" id="jy-total">00:00:00:00</span></div>
            <span class="jy-transport-loading" id="jy-transport-loading">正在加载视频</span>
            <div class="jy-transport-center"><button class="jy-play-btn" id="jy-play-btn" title="播放 / 暂停 (空格)">${IC.play}</button></div>
            <div class="jy-transport-right">
              <span class="jy-watch" id="jy-watch" title="正在观看人数">${IC.eye}<span id="jy-watch-num">--</span>人正在看</span>
              <button class="jy-dm-toggle on" id="jy-dm-toggle" title="显示 / 隐藏弹幕">${IC.danmaku}</button>
              <div class="jy-dm-box">
                <input id="jy-dm-input" type="text" placeholder="发个友善的弹幕见证当下" maxlength="100" spellcheck="false">
                <button class="jy-dm-send" id="jy-dm-send">发送</button>
              </div>
              <div class="jy-quality-wrap">
                <button class="jy-chip jy-chip--quality" id="jy-quality-btn" title="清晰度">清晰度</button>
                <div class="jy-quality-pop" id="jy-quality-pop"></div>
              </div>
              <span class="jy-chip jy-chip--ar">16:9</span>
              <div class="jy-zoom-wrap" id="jy-zoom-wrap">
                <button class="jy-zoom-btn" id="jy-video-zoom-btn" title="缩放播放画面">${IC.zoomIn}<span>缩放</span></button>
                <div class="jy-zoom-pop" id="jy-video-zoom-pop">
                  <div class="jy-zoom-pop-label"><span>画面缩放</span><span id="jy-video-zoom-val">100%</span></div>
                  <div class="jy-video-zoom-track"><input class="jy-range" id="jy-video-zoom-range" type="range" min="50" max="300" step="1" value="100" title="缩放播放画面，点击竖线可吸附到 100%"></div>
                </div>
              </div>
              <button class="jy-fs-btn" id="jy-fs-btn" title="全屏">${IC.fs}</button>
            </div>
          </div>
        </section>
        <div class="jy-split jy-split-v" id="jy-split-right" title="拖动调整右侧宽度（双击复位）"></div>
        <section class="jy-right">
          <div class="jy-right-tabs" id="jy-rtabs">
            ${RTABS.map(([key, label, vip], i) => `<button class="jy-rtab${i === 0 ? ' active' : ''}" data-rtab="${key}">${esc(label)}${vip ? IC.diamond : ''}</button>`).join('')}
          </div>
          <div class="jy-right-sub" id="jy-rsub">
            <button class="jy-subtab active">基础</button>
            <button class="jy-subtab">气泡</button>
            <button class="jy-subtab">花字</button>
          </div>
          <div class="jy-right-body" id="jy-right-body"></div>
          <div class="jy-right-foot" id="jy-right-foot">
            <button>保存预设</button><button>添加到品牌库</button>
          </div>
        </section>
      </div>
      <div class="jy-split jy-split-h" id="jy-split-tl" title="拖动调整时间线高度（双击复位）"></div>
      <div class="jy-timeline">
        <div class="jy-tl-toolbar">
          <div class="jy-tl-tools">
            <button class="jy-tool" title="撤销">${IC.undo}</button>
            <button class="jy-tool" title="重做">${IC.redo}</button>
            <span class="jy-tool-sep"></span>
            <button class="jy-tool" title="分割">${IC.split}</button>
            <button class="jy-tool" title="删除">${IC.trash}</button>
            <button class="jy-tool" title="定格">${IC.freeze}</button>
            <button class="jy-tool" title="倒放">${IC.reverse}</button>
            <button class="jy-tool" title="镜像">${IC.mirror}</button>
            <button class="jy-tool" title="旋转">${IC.rotate}</button>
            <button class="jy-tool" title="裁剪">${IC.crop}</button>
          </div>
          <div class="jy-tl-right">
            <button class="jy-tool jy-tool-text" id="jy-tl-import-btn" title="导入剪映草稿时间线">${IC.importTl}<span>导入时间线</span></button>
            <button class="jy-tool jy-tool-text" id="jy-tl-restore-btn" title="切回当前 B 站视频的演示时间线" style="display:none">${IC.undo}<span>切回演示</span></button>
            <button class="jy-tool jy-demo" title="主轨磁吸">${IC.magnet}</button>
            <button class="jy-tool jy-demo" title="自动吸附">${IC.link}</button>
            <button class="jy-tool jy-demo" title="预览轴">${IC.eye}</button>
            <span class="jy-tool-sep"></span>
            <button class="jy-tool" id="jy-zoom-out" title="缩小时间线">${IC.zoomOut}</button>
            <input class="jy-range jy-zoom-range" id="jy-zoom-range" type="range" min="0" max="100" value="0" title="缩放时间线">
            <button class="jy-tool" id="jy-zoom-in" title="放大时间线">${IC.zoomIn}</button>
          </div>
        </div>
        <div class="jy-tl-body" id="jy-tl-body">
          <div class="jy-tl-scroll" id="jy-tl-scroll">
            <div class="jy-tl-content" id="jy-tl-content">
              <div class="jy-ruler-row">
                <div class="jy-ruler-head"></div>
                <div class="jy-ruler" id="jy-ruler"></div>
              </div>
              <div class="jy-tracks" id="jy-tracks">
                <div class="jy-track jy-track-sticker">
                  <div class="jy-track-head" title="贴纸轨道">${IC.sticker}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-ic">${IC.eye}</span></div>
                  <div class="jy-track-lane" id="jy-sticker-lane" data-track="sticker"></div>
                </div>
                <div class="jy-track jy-track-text">
                  <div class="jy-track-head" title="文本轨道 1">${IC.text}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-ic">${IC.eye}</span></div>
                  <div class="jy-track-lane" id="jy-text-lane" data-track="text"></div>
                </div>
                <div class="jy-track jy-track-text">
                  <div class="jy-track-head" title="文本轨道 2">${IC.text}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-ic">${IC.eye}</span></div>
                  <div class="jy-track-lane" id="jy-text2-lane" data-track="text"></div>
                </div>
                <div class="jy-track jy-track-filter">
                  <div class="jy-track-head" title="滤镜轨道">${IC.filter}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-ic">${IC.eye}</span></div>
                  <div class="jy-track-lane" id="jy-filter-lane" data-track="filter"></div>
                </div>
                <div class="jy-track jy-track-video">
                  <div class="jy-track-head" title="主视频轨道">${IC.media}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-ic">${IC.eye}</span><button class="jy-cover-btn" title="设置封面">${IC.crop}<span>封面</span></button></div>
                  <div class="jy-track-lane" id="jy-video-lane" data-track="video"></div>
                </div>
                <div class="jy-track jy-track-audio">
                  <div class="jy-track-head" title="音频轨道 1">${IC.audio}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-s">S</span><span class="jy-th-ic">${IC.volume}</span></div>
                  <div class="jy-track-lane" id="jy-audio-lane" data-track="audio"></div>
                </div>
                <div class="jy-track jy-track-audio">
                  <div class="jy-track-head" title="音频轨道 2">${IC.audio}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-s">S</span><span class="jy-th-ic">${IC.volume}</span></div>
                  <div class="jy-track-lane" id="jy-audio2-lane" data-track="audio"></div>
                </div>
                <div class="jy-track jy-track-audio">
                  <div class="jy-track-head" title="音效轨道">${IC.audio}<span class="jy-th-ic">${IC.lock}</span><span class="jy-th-s">S</span><span class="jy-th-ic">${IC.volume}</span></div>
                  <div class="jy-track-lane" id="jy-audio3-lane" data-track="sfx"></div>
                </div>
              </div>
              <div class="jy-playhead" id="jy-playhead"></div>
            </div>
          </div>
        </div>
        <div class="jy-tl-foot">
          <span id="jy-tl-info">时间线：00:00:00:00 / 00:00:00:00</span>
          <span id="jy-tl-meta">1080P · 30fps</span>
        </div>
      </div>
      <button class="jy-cinema-exit" id="jy-cinema-exit" title="退出全屏 (Esc)">退出全屏 (Esc)</button>
      <div class="jy-toast" id="jy-toast"></div>
      <div class="jy-diag" id="jy-diag"></div>
      <div id="jy-modal-host"></div>
    `;
    document.body.appendChild(root);
    if (STICKER_SPRITE && STICKER_SPRITE !== '__JY_STICKER_SPRITE__') {
      const sp = document.createElement('div');
      sp.id = 'jy-sticker-sprite-host';
      sp.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
      sp.innerHTML = STICKER_SPRITE;
      document.body.appendChild(sp);
    }
    state.root = root;
    refs = {
      root,
      menuBtn: root.querySelector('#jy-menu-btn'),
      menuPop: root.querySelector('#jy-menu-pop'),
      tabs: root.querySelector('#jy-tabs'),
      folders: root.querySelector('#jy-folders'),
      folderTip: root.querySelector('#jy-folder-tip'),
      searchInput: root.querySelector('#jy-search-input'),
      mediaTitle: root.querySelector('#jy-media-title'),
      mediaCount: root.querySelector('#jy-media-count'),
      thumbRange: root.querySelector('#jy-thumb-range'),
      colsRange: root.querySelector('#jy-cols-range'),
      ratioBtn: root.querySelector('#jy-ratio-btn'),
      refreshBtn: root.querySelector('#jy-refresh-btn'),
      grid: root.querySelector('#jy-grid'),
      stickerGrid: root.querySelector('#jy-sticker-grid'),
      media: root.querySelector('.jy-media'),
      stickerLane: root.querySelector('#jy-sticker-lane'),
      tlBody: root.querySelector('#jy-tl-body'),
      monitor: root.querySelector('#jy-monitor'),
      monitorStage: root.querySelector('#jy-monitor-stage'),
      preview: root.querySelector('#jy-preview'),
      transportLoading: root.querySelector('#jy-transport-loading'),
      videoZoomWrap: root.querySelector('#jy-zoom-wrap'),
      videoZoomBtn: root.querySelector('#jy-video-zoom-btn'),
      videoZoomPop: root.querySelector('#jy-video-zoom-pop'),
      videoZoomRange: root.querySelector('#jy-video-zoom-range'),
      videoZoomVal: root.querySelector('#jy-video-zoom-val'),
      cur: root.querySelector('#jy-cur'),
      total: root.querySelector('#jy-total'),
      playBtn: root.querySelector('#jy-play-btn'),
      fsBtn: root.querySelector('#jy-fs-btn'),
      transport: root.querySelector('#jy-transport'),
      watchNum: root.querySelector('#jy-watch-num'),
      dmToggle: root.querySelector('#jy-dm-toggle'),
      dmInput: root.querySelector('#jy-dm-input'),
      dmSend: root.querySelector('#jy-dm-send'),
      qualityBtn: root.querySelector('#jy-quality-btn'),
      qualityPop: root.querySelector('#jy-quality-pop'),
      loginBtn: root.querySelector('#jy-login-btn'),
      loginPop: root.querySelector('#jy-login-pop'),
      loginName: root.querySelector('#jy-login-name'),
      logoutBtn: root.querySelector('#jy-logout-btn'),
      rtabs: root.querySelector('#jy-rtabs'),
      rsub: root.querySelector('#jy-rsub'),
      rightBody: root.querySelector('#jy-right-body'),
      rightFoot: root.querySelector('#jy-right-foot'),
      tlBody: root.querySelector('#jy-tl-body'),
      tlScroll: root.querySelector('#jy-tl-scroll'),
      tlContent: root.querySelector('#jy-tl-content'),
      ruler: root.querySelector('#jy-ruler'),
      tracks: root.querySelector('#jy-tracks'),
      textLane: root.querySelector('#jy-text-lane'),
      text2Lane: root.querySelector('#jy-text2-lane'),
      filterLane: root.querySelector('#jy-filter-lane'),
      videoLane: root.querySelector('#jy-video-lane'),
      audioLane: root.querySelector('#jy-audio-lane'),
      audio2Lane: root.querySelector('#jy-audio2-lane'),
      audio3Lane: root.querySelector('#jy-audio3-lane'),
      zoomRange: root.querySelector('#jy-zoom-range'),
      zoomIn: root.querySelector('#jy-zoom-in'),
      zoomOut: root.querySelector('#jy-zoom-out'),
      tlImportBtn: root.querySelector('#jy-tl-import-btn'),
      tlRestoreBtn: root.querySelector('#jy-tl-restore-btn'),
      tlMeta: root.querySelector('#jy-tl-meta'),
      tlInfo: root.querySelector('#jy-tl-info'),
      toast: root.querySelector('#jy-toast'),
      diag: root.querySelector('#jy-diag'),
      modalHost: root.querySelector('#jy-modal-host'),
      splitLeft: root.querySelector('#jy-split-left'),
      splitRight: root.querySelector('#jy-split-right'),
      splitTl: root.querySelector('#jy-split-tl')
    };
    if (refs.diag) {
      refs.diag.addEventListener('mouseenter', () => { state.diagHover = true; });
      refs.diag.addEventListener('mouseleave', () => { state.diagHover = false; });
    }
    state.demoTracksHtml = refs.tracks ? refs.tracks.innerHTML : '';
    ensureTrackHandles();
    initLayout();
    initThumbSize();
    renderFolders();
    bindSplitters();
    bindWindowResize();
    initDraftBridge();
    bindShellEvents();
    setInterval(tick, 200);
  }

  // ---------------------------------------------------------------------------
  // 模块大小调整（左 / 中 / 右 / 时间线），大小持久化到 localStorage
  // ---------------------------------------------------------------------------
  const LAYOUT_KEY = 'jy_layout_v1';
  const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function layoutBounds() {
    const w = refs.root ? refs.root.clientWidth : window.innerWidth;
    const h = refs.root ? refs.root.clientHeight : window.innerHeight;
    const gap = 6;
    const mainW = Math.max(400, w - 12);
    const topH = 44 + gap;
    const leftMin = 190, rightMin = 210, centerMin = 300;
    const leftMax = Math.max(leftMin, mainW - rightMin - centerMin - gap * 2);
    const rightMax = Math.max(rightMin, mainW - leftMin - centerMin - gap * 2);
    const maxSum = Math.max(leftMin + rightMin, mainW - centerMin - gap * 2);
    const tlMin = 160;
    const tlMax = Math.max(tlMin, h - 6 - topH - gap - 220);
    return { mainW, gap, leftMin, leftMax, rightMin, rightMax, centerMin, maxSum, tlMin, tlMax };
  }
  function defaultLayout() {
    const b = layoutBounds();
    const h = refs.root ? refs.root.clientHeight : window.innerHeight;
    return {
      left: clampNum(Math.round(b.mainW * 0.23), b.leftMin, b.leftMax),
      right: clampNum(Math.round(b.mainW * 0.26), b.rightMin, b.rightMax),
      tl: clampNum(Math.max(312, Math.round(h * 0.4)), b.tlMin, b.tlMax)
    };
  }
  function applyLayout(l, save) {
    if (!refs.root) return;
    const b = layoutBounds();
    const src = l || state.layout || defaultLayout();
    let left = clampNum(Math.round(Number(src.left) || 0), b.leftMin, b.leftMax);
    let right = clampNum(Math.round(Number(src.right) || 0), b.rightMin, b.rightMax);
    // 左右两栏加上中间播放窗口最小宽度不能超出主区域：窗口变窄时按超出比例一起收缩
    if (left + right > b.maxSum) {
      const over = left + right - b.maxSum;
      const leftRoom = left - b.leftMin;
      const rightRoom = right - b.rightMin;
      const room = leftRoom + rightRoom;
      if (room <= 0) {
        left = b.leftMin;
        right = b.rightMin;
      } else {
        left = Math.round(left - over * (leftRoom / room));
        right = Math.round(right - over * (rightRoom / room));
        if (left + right > b.maxSum) right = Math.max(b.rightMin, b.maxSum - left);
        if (left + right > b.maxSum) left = Math.max(b.leftMin, b.maxSum - right);
      }
    }
    const next = {
      left,
      right,
      tl: clampNum(Math.round(Number(src.tl) || 0), b.tlMin, b.tlMax)
    };
    state.layout = next;
    refs.root.style.setProperty('--jy-left-w', next.left + 'px');
    refs.root.style.setProperty('--jy-right-w', next.right + 'px');
    refs.root.style.setProperty('--jy-tl-h', next.tl + 'px');
    if (save) {
      try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch (e) { /* ignore */ }
    }
    if (state.timelineTotal) applyTimelineZoom();
  }
  function initLayout() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch (e) { saved = null; }
    applyLayout(saved && typeof saved === 'object' ? saved : defaultLayout(), false);
  }
  const THUMB_KEY = 'jy_thumb_w_v1';
  const PREVIEW_PCT_KEY = 'jy_preview_pct_v1';
  function applyThumbSize(w, save) {
    const val = clampNum(Math.round(Number(w) || 60), 28, 160);
    state.thumbW = val;
    if (refs.root) refs.root.style.setProperty('--jy-thumb-w', val + 'px');
    if (refs.thumbRange) refs.thumbRange.value = String(val);
    if (save) { try { localStorage.setItem(THUMB_KEY, String(val)); } catch (e) { /* ignore */ } }
  }
  // 预览图横/竖屏显示切换：容器固定 3:2，横屏铺满，竖屏在正中显示 9:16；状态写入本地存储，重启后恢复
  const PREVIEW_RATIO_KEY = 'jy_preview_ratio_v1';
  function applyPreviewRatio(ratio, save) {
    const val = ratio === 'portrait' ? 'portrait' : 'landscape';
    state.previewRatio = val;
    if (refs.root) refs.root.classList.toggle('jy-ratio-portrait', val === 'portrait');
    if (refs.ratioBtn) refs.ratioBtn.classList.toggle('on', val === 'portrait');
    if (save) { try { localStorage.setItem(PREVIEW_RATIO_KEY, val); } catch (e) { /* ignore */ } }
  }
  // 预览图数量滑块：最右显示全部已拉取素材，往左按比例减少显示数量
  function applyPreviewCount(pct, save) {
    const val = clampNum(Math.round(Number(pct) || 100), 1, 100);
    state.previewPct = val;
    if (refs.colsRange) refs.colsRange.value = String(val);
    renderGrid(state.allGridItems);
    if (save) { try { localStorage.setItem(PREVIEW_PCT_KEY, String(val)); } catch (e) { /* ignore */ } }
  }
  function initThumbSize() {
    let saved = 0;
    try { saved = Number(localStorage.getItem(THUMB_KEY) || 0); } catch (e) { saved = 0; }
    applyThumbSize(saved || 60, false);
    let pct = 100;
    try { pct = Number(localStorage.getItem(PREVIEW_PCT_KEY) || 100); } catch (e) { pct = 100; }
    state.previewPct = clampNum(Math.round(pct || 100), 1, 100);
    if (refs.colsRange) refs.colsRange.value = String(state.previewPct);
    let ratio = 'landscape';
    try { ratio = localStorage.getItem(PREVIEW_RATIO_KEY) || 'landscape'; } catch (e) { ratio = 'landscape'; }
    applyPreviewRatio(ratio, false);
  }
  // 播放画面缩放：center=true 以播放区中心为缩放中心，否则以指定鼠标坐标为缩放中心
  function setVideoZoom(scale, origin) {
    const z = clampNum(scale, 0.5, 3);
    state.videoZoom = z;
    state.videoZoomOrigin = origin ? (Math.round(origin.x) + 'px ' + Math.round(origin.y) + 'px') : '50% 50%';
    if (refs.monitorStage) {
      refs.monitorStage.style.transform = 'scale(' + z + ')';
      refs.monitorStage.style.transformOrigin = state.videoZoomOrigin;
    }
    const pct = Math.round(z * 100);
    if (refs.videoZoomRange) refs.videoZoomRange.value = String(pct);
    if (refs.videoZoomVal) refs.videoZoomVal.textContent = pct + '%';
  }
  function setVideoLoading(on) {
    state.videoLoading = !!on;
    if (refs.transportLoading) refs.transportLoading.classList.toggle('show', !!on);
  }
  function closeVideoZoomPop() {
    if (refs.videoZoomPop) refs.videoZoomPop.classList.remove('open');
    if (refs.videoZoomBtn) refs.videoZoomBtn.classList.remove('on');
  }
  // 真实全屏（影院模式）：通知桌面程序把窗口铺满当前显示器，同时隐藏其它模块，只保留播放画面
  function setCinema(on) {
    const active = !!on;
    if (state.cinema === active) return;
    if (active) {
      state.cinemaPrevZoom = state.videoZoom || 1;
      setVideoZoom(1, null);
    }
    state.cinema = active;
    document.documentElement.classList.toggle('jy-cinema', active);
    const w = frameWin();
    try { if (w && w.__jySetCinema) w.__jySetCinema(active); } catch (e) { /* ignore */ }
    if (DESKTOP) desktopPost({ jy: 'win', act: 'fs', on: active });
    else if (active) { if (refs.monitor && refs.monitor.requestFullscreen) refs.monitor.requestFullscreen().catch(() => {}); }
    else if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) { /* ignore */ } }
    if (!active) setVideoZoom(state.cinemaPrevZoom || 1, null);
    closeVideoZoomPop();
  }
  // 窗口边缘拖拽缩放：WebView2 铺满整个客户区，窗体收不到 WM_NCHITTEST，由页面检测边缘并通知桌面程序
  function bindWindowResize() {
    if (!DESKTOP) return;
    const cursors = { left: 'ew-resize', right: 'ew-resize', top: 'ns-resize', bottom: 'ns-resize', topleft: 'nwse-resize', bottomright: 'nwse-resize', topright: 'nesw-resize', bottomleft: 'nesw-resize' };
    const edge = (x, y) => {
      const w = window.innerWidth, h = window.innerHeight, e = 6;
      const l = x <= e, r = x >= w - e, t = y <= e, b = y >= h - e;
      if (l && t) return 'topleft';
      if (r && t) return 'topright';
      if (l && b) return 'bottomleft';
      if (r && b) return 'bottomright';
      if (l) return 'left';
      if (r) return 'right';
      if (t) return 'top';
      if (b) return 'bottom';
      return '';
    };
    document.addEventListener('mousemove', (e) => {
      if (document.documentElement.classList.contains('jy-layout-dragging')) return;
      if (document.documentElement.classList.contains('jy-cinema')) { document.documentElement.style.cursor = ''; return; }
      const d = edge(e.clientX, e.clientY);
      document.documentElement.style.cursor = d ? cursors[d] : '';
    });
    document.addEventListener('mouseleave', () => { document.documentElement.style.cursor = ''; });
    document.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (document.documentElement.classList.contains('jy-cinema')) return;
      const d = edge(e.clientX, e.clientY);
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      document.documentElement.style.cursor = cursors[d];
      desktopPost({ jy: 'win', act: 'resize', dir: d });
    }, true);
  }
  function bindSplitters() {
    const bind = (el, axis) => {
      if (!el) return;
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (!state.layout) initLayout();
        const start = { left: state.layout.left, right: state.layout.right, tl: state.layout.tl, x: e.clientX, y: e.clientY };
        el.classList.add('dragging');
        document.documentElement.classList.add('jy-layout-dragging');
        const mask = document.createElement('div');
        mask.className = 'jy-drag-mask';
        mask.style.cursor = axis === 'tl' ? 'row-resize' : 'col-resize';
        refs.root.appendChild(mask);
        const onMove = (ev) => {
          const dx = ev.clientX - start.x;
          const dy = ev.clientY - start.y;
          const b = layoutBounds();
          if (axis === 'left') {
            const maxLeft = Math.max(b.leftMin, b.mainW - start.right - b.centerMin - b.gap * 2);
            applyLayout({ ...state.layout, left: clampNum(start.left + dx, b.leftMin, maxLeft) }, false);
          } else if (axis === 'right') {
            const maxRight = Math.max(b.rightMin, b.mainW - start.left - b.centerMin - b.gap * 2);
            applyLayout({ ...state.layout, right: clampNum(start.right - dx, b.rightMin, maxRight) }, false);
          } else {
            applyLayout({ ...state.layout, tl: clampNum(start.tl - dy, b.tlMin, b.tlMax) }, false);
          }
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove, true);
          window.removeEventListener('mouseup', onUp, true);
          el.classList.remove('dragging');
          document.documentElement.classList.remove('jy-layout-dragging');
          if (mask.parentNode) mask.parentNode.removeChild(mask);
          applyLayout(state.layout, true);
        };
        window.addEventListener('mousemove', onMove, true);
        window.addEventListener('mouseup', onUp, true);
      });
      el.addEventListener('dblclick', () => {
        applyLayout(defaultLayout(), true);
        toast('模块大小已复位');
      });
    };
    bind(refs.splitLeft, 'left');
    bind(refs.splitRight, 'right');
    bind(refs.splitTl, 'tl');
  }

  // ---------------------------------------------------------------------------
  // 外壳事件
  // ---------------------------------------------------------------------------
  function bindShellEvents() {
    // 顶栏
    refs.menuBtn.addEventListener('click', (e) => { e.stopPropagation(); refs.menuPop.classList.toggle('open'); });
    refs.root.addEventListener('click', (e) => {
      if (!e.target.closest('#jy-menu-pop') && !e.target.closest('#jy-menu-btn')) refs.menuPop.classList.remove('open');
      if (!e.target.closest('.jy-login-wrap') && refs.loginPop) refs.loginPop.classList.remove('open');
      if (!e.target.closest('.jy-quality-wrap') && refs.qualityPop) refs.qualityPop.classList.remove('open');
      if (!e.target.closest('#jy-zoom-wrap') && refs.videoZoomPop) closeVideoZoomPop();
    });
    refs.menuPop.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      refs.menuPop.classList.remove('open');
      const act = btn.dataset.act;
      if (act === 'help') openHelp();
      else if (act === 'diag') toggleDiag();
      else if (act === 'devtools') desktopPost({ jy: 'win', act: 'devtools' });
      else if (act === 'about') toast('剪映专业版皮肤 v' + VERSION + ' · 个人外观演示');
    });
    if (DESKTOP) {
      const dt = refs.menuPop.querySelector('#jy-menu-devtools');
      if (dt) dt.style.display = '';
    }
    refs.root.querySelector('#jy-export-btn').addEventListener('click', openExport);
    refs.root.querySelector('#jy-close-btn').addEventListener('click', () => {
      if (DESKTOP) desktopPost({ jy: 'win', act: 'close' });
      else toast('浏览器中请直接关闭标签页');
    });
    refs.root.querySelector('#jy-min-btn').addEventListener('click', () => {
      if (DESKTOP) desktopPost({ jy: 'win', act: 'min' });
      else toast('窗口已最小化（外观示意）');
    });
    refs.root.querySelector('#jy-max-btn').addEventListener('click', () => {
      if (DESKTOP) desktopPost({ jy: 'win', act: 'max' });
      else toast('窗口已最大化（外观示意）');
    });
    refs.root.querySelector('#jy-share-btn').addEventListener('click', () => toast('已复制项目链接（外观示意）'));
    refs.root.querySelector('#jy-publish-btn').addEventListener('click', () => toast('模板发布为外观示意'));
    refs.root.querySelector('#jy-bar-help').addEventListener('click', openHelp);

    // 登录按钮 / 退出登录
    refs.loginBtn.addEventListener('click', onLoginClick);
    if (refs.logoutBtn) refs.logoutBtn.addEventListener('click', doLogout);

    // 清晰度按钮
    if (refs.qualityBtn) {
      refs.qualityBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (refs.qualityPop.classList.contains('open')) { refs.qualityPop.classList.remove('open'); return; }
        openQualityPop();
      });
    }
    if (refs.qualityPop) {
      refs.qualityPop.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-i]');
        if (!b) return;
        refs.qualityPop.classList.remove('open');
        const d = frameDoc();
        const items = d ? d.querySelectorAll('.bpx-player-ctrl-quality-menu-item') : [];
        const li = items[Number(b.dataset.i)];
        if (li) {
          li.click();
          toast('清晰度已切换为 ' + b.textContent.trim());
          setTimeout(syncQualityChip, 400);
          setTimeout(syncQualityChip, 1500);
        }
      });
    }

    // 桌面版：顶栏拖动窗口 / 双击最大化
    // 拖动必须等鼠标位移超过阈值再通知窗口，否则系统级标题栏捕获会吞掉双击事件
    const topBar = refs.root.querySelector('.jy-top');
    let topDrag = null;
    topBar.addEventListener('mousedown', (e) => {
      if (!DESKTOP || e.button !== 0) return;
      if (e.target.closest('button, input, .jy-menu-pop')) return;
      topDrag = { x: e.clientX, y: e.clientY, sent: false };
    });
    document.addEventListener('mousemove', (e) => {
      if (!topDrag || topDrag.sent) return;
      if (Math.abs(e.clientX - topDrag.x) + Math.abs(e.clientY - topDrag.y) > 5) {
        topDrag.sent = true;
        desktopPost({ jy: 'win', act: 'drag' });
      }
    });
    document.addEventListener('mouseup', () => { topDrag = null; });
    topBar.addEventListener('dblclick', (e) => {
      if (!DESKTOP) return;
      if (e.target.closest('button, input, .jy-menu-pop')) return;
      e.preventDefault();
      e.stopPropagation();
      topDrag = null;
      desktopPost({ jy: 'win', act: 'max' });
    });

    // 滚轮：禁止滚动/缩放原版页面；预览图网格/分区栏等允许原生滚动；
    // 播放区 Ctrl+滚轮以鼠标坐标为中心缩放视频，时间线内滚轮滚动/Ctrl+滚轮缩放时间线
    refs.root.addEventListener('wheel', (e) => {
      const t = e.target;
      const inMonitor = t.closest && t.closest('.jy-monitor');
      if (inMonitor && e.ctrlKey) {
        e.preventDefault();
        e.stopPropagation();
        const r = refs.monitor.getBoundingClientRect();
        setVideoZoom(state.videoZoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), { x: e.clientX - r.left, y: e.clientY - r.top });
        return;
      }
      const tl = t.closest ? t.closest('.jy-timeline') : null;
      if (tl) {
        e.preventDefault();
        e.stopPropagation();
        if (e.ctrlKey) {
          setTimelineZoom(state.timelineZoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX);
          return;
        }
        const sc = refs.tlScroll;
        if (!sc) return;
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) sc.scrollLeft += (e.deltaX || e.deltaY);
        else if (sc.scrollHeight > sc.clientHeight + 1) sc.scrollTop += e.deltaY;
        else sc.scrollLeft += e.deltaY;
        return;
      }
      const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'textarea' || tag === 'input' || tag === 'select') return;
      // 任意可滚动容器（素材网格、贴纸区、分区栏、评论区、文本区、弹层等）都放行原生滚轮滚动
      let sc = t;
      while (sc && sc !== document.documentElement && sc !== document.body) {
        if (sc.scrollHeight > sc.clientHeight + 1 || sc.scrollWidth > sc.clientWidth + 1) {
          const cs = window.getComputedStyle(sc);
          if (/(auto|scroll)/.test(cs.overflowY + ' ' + cs.overflowX)) return;
        }
        sc = sc.parentElement;
      }
      e.preventDefault();
      e.stopPropagation();
    }, { passive: false, capture: true });

    // 弹幕控制（播放器底部控件已隐藏，由控制栏代理）
    refs.dmToggle.addEventListener('click', toggleDanmaku);
    refs.dmSend.addEventListener('click', sendDanmaku);
    refs.dmInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); sendDanmaku(); }
      e.stopPropagation();
    });

    // 模块标签（左侧面板顶部：分区 / 热门 / 其余外观示意）
    refs.tabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.jy-tab');
      if (!btn) return;
      setLeftTab(btn.dataset.tab);
      try { btn.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (err) { /* ignore */ }
    });
    refs.tabs.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        refs.tabs.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    // 左侧工具
    refs.root.querySelector('#jy-import-btn').addEventListener('click', () => { selectPartition(state.folderKey || 'home'); });
    refs.root.querySelector('#jy-import-menu').addEventListener('click', () => { selectPartition(state.folderKey || 'home'); });
    refs.root.querySelector('#jy-filter-btn').addEventListener('click', () => toast('筛选为外观示意'));
    if (refs.thumbRange) {
      refs.thumbRange.addEventListener('input', () => applyThumbSize(refs.thumbRange.value, true));
    }
    if (refs.colsRange) {
      refs.colsRange.addEventListener('input', () => applyPreviewCount(refs.colsRange.value, true));
    }
    if (refs.ratioBtn) {
      refs.ratioBtn.addEventListener('click', () => {
        applyPreviewRatio(state.previewRatio === 'portrait' ? 'landscape' : 'portrait', true);
      });
    }
    if (refs.refreshBtn) {
      refs.refreshBtn.addEventListener('click', refreshCurrentPartition);
    }
    if (refs.videoZoomBtn) {
      refs.videoZoomBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = refs.videoZoomPop.classList.toggle('open');
        refs.videoZoomBtn.classList.toggle('on', open);
      });
    }
    if (refs.videoZoomRange) {
      const ZOOM_SNAP = 8;
      const nearHundred = (clientX) => {
        const r = refs.videoZoomRange.getBoundingClientRect();
        const x = clientX - r.left - 5.5;
        const val = 50 + x / Math.max(1, r.width - 11) * 250;
        return Math.abs(val - 100) <= ZOOM_SNAP;
      };
      refs.videoZoomRange.addEventListener('pointerdown', (e) => {
        if (nearHundred(e.clientX)) { e.preventDefault(); setVideoZoom(1, null); }
      });
      refs.videoZoomRange.addEventListener('input', () => {
        const v = Number(refs.videoZoomRange.value);
        setVideoZoom(Math.abs(v - 100) <= ZOOM_SNAP ? 1 : v / 100, null);
      });
    }
    if (refs.videoZoomPop) refs.videoZoomPop.addEventListener('wheel', (e) => e.stopPropagation());
    refs.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const kw = refs.searchInput.value.trim();
        if (kw) searchVideos(kw);
      }
      e.stopPropagation();
    });

    // 左侧小分区：所有大分区共用同一套点击分发逻辑
    refs.folders.addEventListener('click', (e) => {
      const btn = e.target.closest('.jy-folder, .jy-sticker-cat');
      if (!btn) return;
      if (state.suppressFolderClick) { state.suppressFolderClick = false; return; }
      onSmallPartitionClick(state.activeTab, btn);
    });
    refs.folders.addEventListener('mouseover', (e) => {
      const btn = e.target.closest('.jy-folder');
      if (!btn || state.activeTab !== 'media') return;
      showFolderTip(btn);
    });
    refs.folders.addEventListener('mouseout', (e) => {
      if (!e.relatedTarget || !refs.folders.contains(e.relatedTarget)) hideFolderTip();
    });
    refs.folders.addEventListener('scroll', hideFolderTip);
    // 按住分区上下拖动调整顺序（鼠标事件实现，避免原生拖拽在 WebView2 里的怪异表现）
    refs.folders.addEventListener('mousedown', (e) => {
      if (state.activeTab !== 'media' || e.button !== 0) return;
      const btn = e.target.closest('.jy-folder[data-folder]');
      if (!btn) return;
      const startY = e.clientY, startX = e.clientX;
      let dragging = false;
      const onMove = (ev) => {
        if (!dragging) {
          if (Math.abs(ev.clientY - startY) + Math.abs(ev.clientX - startX) < 5) return;
          dragging = true;
          btn.classList.add('dragging');
          refs.folders.classList.add('jy-folders--drag');
          hideFolderTip();
        }
        ev.preventDefault();
        const y = ev.clientY;
        const others = Array.from(refs.folders.querySelectorAll('.jy-folder:not(.dragging)'));
        let placed = false;
        for (const it of others) {
          const r = it.getBoundingClientRect();
          if (y < r.top + r.height / 2) { refs.folders.insertBefore(btn, it); placed = true; break; }
        }
        if (!placed) refs.folders.appendChild(btn);
        // 靠近列表上下边缘时自动滚动
        const nr = refs.folders.getBoundingClientRect();
        if (y < nr.top + 24) refs.folders.scrollTop -= 10;
        else if (y > nr.bottom - 24) refs.folders.scrollTop += 10;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('mouseup', onUp, true);
        btn.classList.remove('dragging');
        refs.folders.classList.remove('jy-folders--drag');
        if (dragging) {
          state.suppressFolderClick = true;
          savePartitionOrder();
          setTimeout(() => { state.suppressFolderClick = false; }, 0);
        }
      };
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    });

    // 贴纸栏
    bindStickerInteractions();

    // 素材网格
    refs.grid.addEventListener('mouseover', (e) => {
      const card = e.target.closest('.jy-card');
      if (!card) return;
      const i = Number(card.dataset.index);
      if (i !== state.selected) selectCard(i, true);
    });
    refs.grid.addEventListener('click', (e) => {
      const card = e.target.closest('.jy-card');
      if (!card) return;
      const i = Number(card.dataset.index);
      const item = state.gridItems[i];
      if (item && item.href) openVideo(item.href, { item });
    });
    // 预览图固定由各小分区缓存提供，滚动网格不再自动追加/替换视频


    // 播放控制
    refs.playBtn.addEventListener('click', onPlayClick);
    refs.fsBtn.addEventListener('click', () => { setCinema(!state.cinema); });
    const cinemaExitBtn = refs.root.querySelector('#jy-cinema-exit');
    if (cinemaExitBtn) cinemaExitBtn.addEventListener('click', () => setCinema(false));
    document.addEventListener('fullscreenchange', () => {
      if (DESKTOP) return;
      const on = !!document.fullscreenElement;
      if (on && !state.cinema) { state.cinema = true; document.documentElement.classList.add('jy-cinema'); }
      if (!on && state.cinema) { state.cinema = false; document.documentElement.classList.remove('jy-cinema'); setVideoZoom(state.cinemaPrevZoom || 1, null); }
    });

    // 右侧标签
    refs.rtabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.jy-rtab');
      if (!btn) return;
      setRightTab(btn.dataset.rtab);
    });
    refs.rsub.addEventListener('click', (e) => {
      const btn = e.target.closest('.jy-subtab');
      if (!btn) return;
      refs.rsub.querySelectorAll('.jy-subtab').forEach((b) => b.classList.toggle('active', b === btn));
      if (btn.textContent.trim() !== '基础') toast('「' + btn.textContent.trim() + '」为外观示意');
    });

    // 时间线
    if (refs.tlImportBtn) refs.tlImportBtn.addEventListener('click', openImportDialog);
    if (refs.tlRestoreBtn) refs.tlRestoreBtn.addEventListener('click', restoreDemoTimeline);
    bindTrackResize();
    refs.ruler.addEventListener('click', (e) => {
      if (state.imported) { seekDraftFromClientX(e.clientX); return; }
      if (state.mode !== 'video') return;
      seekFromClientX(e.clientX, false);
    });
    refs.tracks.addEventListener('click', (e) => {
      if (state.imported) {
        if (e.target.closest('.jy-clip') || e.target.closest('.jy-track-lane')) seekDraftFromClientX(e.clientX);
        return;
      }
      const textClip = e.target.closest('.jy-clip-text');
      if (textClip) {
        if (state.mode === 'video') seekTimelineTime(Number(textClip.dataset.start || 0) + 0.05, false);
        return;
      }
      const videoClip = e.target.closest('.jy-clip-video');
      if (videoClip) {
        if (state.mode === 'video') {
          const idx = Number(videoClip.dataset.i);
          const range = state.timelineRanges[idx];
          if (range && range.isCurrent) seekFromClientX(e.clientX, false);
          else if (range && range.item && range.item.href) openVideo(range.item.href, { item: range.item });
        } else {
          const item = state.timelineItems[Number(videoClip.dataset.i)];
          if (item && item.href) openVideo(item.href, { item });
        }
        return;
      }
      if (state.mode === 'video' && e.target.closest('.jy-track-lane')) seekFromClientX(e.clientX, false);
    });
    refs.tlBody.addEventListener('mousemove', (e) => {
      if (state.imported && state.draftTimeline) {
        const lane = refs.tracks.querySelector('.jy-track-lane');
        if (!lane) return;
        const rect = lane.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right) return;
        const t = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * state.draftTimeline.duration;
        refs.tlInfo.textContent = '时间线：' + fmtTC(t) + ' / ' + fmtTC(state.draftTimeline.duration);
        return;
      }
      if (state.mode !== 'video') return;
      const lane = refs.videoLane;
      if (!lane) return;
      const rect = lane.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right) return;
      const t = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * state.timelineTotal;
      refs.tlInfo.textContent = '时间线：' + fmtTC(t) + ' / ' + fmtTC(state.timelineTotal);
    });

    // 时间线缩放
    refs.zoomRange.addEventListener('input', () => {
      setTimelineZoom(Math.pow(24, Number(refs.zoomRange.value) / 100), null);
    });
    refs.zoomIn.addEventListener('click', () => setTimelineZoom(state.timelineZoom * 1.4, null));
    refs.zoomOut.addEventListener('click', () => setTimelineZoom(state.timelineZoom / 1.4, null));

    // 时间线装饰按钮
    refs.root.querySelectorAll('.jy-tl-tools .jy-tool').forEach((b) => {
      b.addEventListener('click', () => toast('「' + (b.title || '编辑') + '」为外观示意'));
    });
    refs.root.querySelectorAll('.jy-tl-right .jy-tool.jy-demo').forEach((b) => {
      b.addEventListener('click', () => toast('「' + (b.title || '视图') + '」为外观示意'));
    });
    refs.tracks.addEventListener('click', (e) => {
      if (e.target.closest('.jy-cover-btn')) { toast('「设置封面」为外观示意'); e.stopPropagation(); }
    });
    window.addEventListener('resize', () => {
      if (state.layout) applyLayout(state.layout, false);
      else if (state.timelineTotal && refs.tlContent) applyTimelineZoom();
    });
  }

  // ---------------------------------------------------------------------------
  // 渲染：左侧素材
  // ---------------------------------------------------------------------------
  function renderGrid(items) {
    const all = items || [];
    state.allGridItems = all;
    const pct = clampNum(state.previewPct || 100, 1, 100);
    const count = all.length ? Math.max(1, Math.round(all.length * pct / 100)) : 0;
    state.gridItems = pct >= 100 ? all : all.slice(0, count);
    const grid = refs.grid;
    const st = grid.scrollTop;
    grid.innerHTML = '';
    if (!state.gridItems.length) {
      grid.innerHTML = '<div class="jy-empty">暂无素材</div>';
      refs.mediaCount.textContent = '0 个预览图';
      return;
    }
    const frag = document.createDocumentFragment();
    state.gridItems.forEach((it, i) => {
      const card = document.createElement('div');
      card.className = 'jy-card' + (i === state.selected ? ' selected' : '');
      card.dataset.index = String(i);
      card.title = it.title + (it.owner ? '\n' + it.owner : '');
      card.innerHTML = `
        <div class="jy-card-thumb">
          <div class="jy-card-media">${it.cover ? `<img loading="lazy" src="${esc(it.cover)}" alt="">` : ''}</div>
          ${it.dur ? `<span class="jy-card-dur">${esc(it.dur)}</span>` : ''}
          <span class="jy-card-add">＋</span>
        </div>
        <div class="jy-card-title">${esc(it.title)}</div>`;
      frag.appendChild(card);
    });
    grid.appendChild(frag);
    grid.scrollTop = st;
    refs.mediaCount.textContent = state.gridItems.length < all.length
      ? state.gridItems.length + ' / ' + all.length + ' 个预览图'
      : all.length + ' 个预览图';
  }

  // ---------------------------------------------------------------------------
  // 贴纸栏：固定尺寸网格、按容器整除排列、随机重排、拖拽到时间线
  // ---------------------------------------------------------------------------
  const STICKER_MIN_COUNT = 25;
  function randomStickerOrder() {
    const r = STICKER_IDS.slice();
    for (let i = r.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = r[i]; r[i] = r[j]; r[j] = t;
    }
    const count = STICKER_MIN_COUNT + Math.floor(Math.random() * (r.length - STICKER_MIN_COUNT + 1));
    return r.slice(0, count);
  }
  function stickerCatInfo() {
    return STICKER_CATS[state.stickerCat] || STICKER_CATS[0];
  }
  function renderStickerGrid() {
    const grid = refs.stickerGrid;
    if (!grid || !refs.media) return;
    if (!state.stickerOrder.length) state.stickerOrder = STICKER_IDS.slice();
    const availW = Math.max(0, grid.clientWidth - STICKER_PAD_X * 2);
    const availH = Math.max(0, grid.parentElement.clientHeight - 34 - STICKER_PAD_Y * 2);
    const cols = Math.max(1, Math.floor((availW + STICKER_GAP) / (STICKER_SIZE + STICKER_GAP)));
    const rows = Math.max(1, Math.floor((availH + STICKER_GAP) / (STICKER_SIZE + STICKER_GAP)));
    grid.style.gridTemplateColumns = `repeat(${cols}, ${STICKER_SIZE}px)`;
    grid.style.maxHeight = (rows * (STICKER_SIZE + STICKER_GAP) - STICKER_GAP) + 'px';
    const frag = document.createDocumentFragment();
    state.stickerOrder.forEach((id) => {
      const el = document.createElement('div');
      el.className = 'jy-sticker';
      el.dataset.id = id;
      el.title = id + '（拖到时间线添加）';
      el.innerHTML = `<svg viewBox="0 0 100 100"><use href="#${id}"/></svg>`;
      frag.appendChild(el);
    });
    grid.innerHTML = '';
    grid.appendChild(frag);
    const [emoji, label] = stickerCatInfo();
    if (refs.mediaTitle) refs.mediaTitle.textContent = emoji + ' ' + label;
    if (refs.mediaCount) refs.mediaCount.textContent = cols + '列×' + rows + '行 · ' + state.stickerOrder.length + ' 个';
  }
  function renderStickerClips() {
    const lane = refs.stickerLane;
    if (!lane) return;
    state.tlClips = (state.tlClips || []).filter((c) => c.kind !== 'sticker');
    lane.innerHTML = state.stickerClips.map((c) =>
      `<div class="jy-clip jy-clip-sticker-add" data-start="${c.start.toFixed(3)}" data-dur="${c.dur.toFixed(3)}" title="贴纸 ${esc(c.id)}"><svg viewBox="0 0 100 100"><use href="#${c.id}"/></svg><span>${esc(c.id)}</span></div>`
    ).join('');
    collectClips(lane, 'sticker');
    applyTimelineZoom();
  }
  function addStickerClip(id, clientX) {
    const total = state.timelineTotal || 60;
    const sc = refs.tlScroll;
    const pps = state.timelinePps || (laneViewportWidth() / total);
    const dur = Math.max(3, Math.min(60, total * 0.08));
    let start = 0;
    if (sc && pps > 0) {
      const rect = sc.getBoundingClientRect();
      const laneX = (clientX - rect.left) + sc.scrollLeft - TL_HEAD_W;
      start = Math.max(0, Math.min(total - dur, laneX / pps));
    }
    state.stickerClips.push({ id, start, dur, cat: state.stickerCat });
    renderStickerClips();
    toast('已添加贴纸 ' + id);
  }
  function bindStickerInteractions() {
    const grid = refs.stickerGrid;
    if (grid) {
      grid.addEventListener('mousedown', (e) => {
        const it = e.target.closest('.jy-sticker');
        if (!it || e.button !== 0) return;
        e.preventDefault();
        const id = it.dataset.id;
        const ghost = document.createElement('div');
        ghost.className = 'jy-sticker-drag';
        ghost.innerHTML = `<svg viewBox="0 0 100 100"><use href="#${id}"/></svg>`;
        ghost.style.left = (e.clientX - STICKER_SIZE / 2) + 'px';
        ghost.style.top = (e.clientY - STICKER_SIZE / 2) + 'px';
        document.body.appendChild(ghost);
        const body = refs.tlBody;
        const onMove = (ev) => {
          ghost.style.left = (ev.clientX - STICKER_SIZE / 2) + 'px';
          ghost.style.top = (ev.clientY - STICKER_SIZE / 2) + 'px';
          if (body) {
            const r = body.getBoundingClientRect();
            body.classList.toggle('jy-sticker-drop', ev.clientY >= r.top && ev.clientY <= r.bottom);
          }
        };
        const onUp = (ev) => {
          window.removeEventListener('mousemove', onMove, true);
          window.removeEventListener('mouseup', onUp, true);
          ghost.remove();
          if (body) {
            const r = body.getBoundingClientRect();
            body.classList.remove('jy-sticker-drop');
            if (ev.clientY >= r.top && ev.clientY <= r.bottom) addStickerClip(id, ev.clientX);
          }
        };
        window.addEventListener('mousemove', onMove, true);
        window.addEventListener('mouseup', onUp, true);
      });
      if (window.ResizeObserver) {
        new ResizeObserver(() => { if (state.activeTab === 'sticker') renderStickerGrid(); }).observe(grid.parentElement);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 左侧分区 / 热门分类列表（分区可拖动排序并记住）
  // ---------------------------------------------------------------------------
  function partitionList() {
    let saved = [];
    try {
      const raw = JSON.parse(localStorage.getItem(PARTITION_KEY) || '[]');
      if (Array.isArray(raw)) saved = raw.filter((k) => typeof k === 'string' && PARTITION_DEFAULT.includes(k));
    } catch (e) { saved = []; }
    const out = saved.slice();
    PARTITION_DEFAULT.forEach((k) => { if (!out.includes(k)) out.push(k); });
    return out.map((k) => [k, PARTITION_LABEL[k] || k]);
  }
  function savePartitionOrder() {
    if (!refs.folders) return;
    const keys = Array.from(refs.folders.querySelectorAll('.jy-folder[data-folder]')).map((b) => b.dataset.folder);
    try { localStorage.setItem(PARTITION_KEY, JSON.stringify(keys)); } catch (e) { /* ignore */ }
  }
  function renderFolders() {
    if (!refs.folders) return;
    const tab = state.activeTab;
    const sticker = tab === 'sticker';
    refs.folders.classList.toggle('jy-sticker-cats', sticker);
    const items = smallPartitionsOf(tab);
    const active = activeSmallPartitionKey(tab);
    refs.folders.innerHTML = items.map((p) => sticker
      ? `<button class="jy-sticker-cat${active === p.key ? ' active' : ''}" data-sticker-cat="${esc(p.key)}" title="${esc(p.emoji + ' ' + p.label)}"><span class="jy-cat-emoji">${p.emoji}</span><span>${esc(p.label)}</span></button>`
      : `<button class="jy-folder${active === p.key ? ' active' : ''}" data-folder="${esc(p.key)}" title="${esc(p.label)}">${esc(p.label)}</button>`).join('');
  }
  function setFolderActive(key) {
    state.folderKey = key || '';
    if (!refs.folders || state.activeTab !== 'media') return;
    refs.folders.querySelectorAll('.jy-folder').forEach((b) => {
      b.classList.toggle('active', b.dataset.folder === key);
    });
  }
  // 所有大分区的小分区点击统一入口，后续新增大分区只需补 SMALL_PARTITION_SETS 与此处的分发
  function onSmallPartitionClick(tab, btn) {
    const key = btn.dataset.folder != null ? btn.dataset.folder : btn.dataset.stickerCat;
    if (key == null) return;
    if (tab === 'media') {
      selectPartition(key);
    } else if (tab === 'audio') {
      loadHot(key);
    } else if (tab === 'sticker') {
      state.stickerCat = Number(key) || 0;
      state.stickerOrder = state.stickerCat === 0 ? STICKER_IDS.slice() : randomStickerOrder();
      renderFolders();
      renderStickerGrid();
    }
  }

  // ---------------------------------------------------------------------------
  // 视频小分区缓存：启动先显示首分区，其余后台预加载；预览图固定，只有手动刷新才换一批
  // ---------------------------------------------------------------------------
  const PRELOAD_CONCURRENCY = 1;
  function dedupeItems(items) {
    const out = [];
    const seen = new Set();
    (items || []).forEach((it) => {
      if (!it || !it.href || !it.cover || seen.has(it.href)) return;
      seen.add(it.href);
      out.push(it);
    });
    return out;
  }
  const warmedCovers = new Set();
  let warmQueue = Promise.resolve();
  // 封面图严格逐张预热，不并发；返回队列 Promise 供顺序预加载等待
  function warmCovers(items) {
    const urls = (items || []).slice(0, 16).map((it) => it.cover).filter((u) => u && !warmedCovers.has(u));
    if (!urls.length) return warmQueue;
    warmQueue = warmQueue.then(async () => {
      for (const url of urls) {
        if (warmedCovers.has(url)) continue;
        warmedCovers.add(url);
        await new Promise((resolve) => {
          const im = new Image();
          const done = () => { clearTimeout(timer); im.onload = im.onerror = null; resolve(); };
          const timer = setTimeout(done, 4000);
          im.onload = done;
          im.onerror = done;
          im.src = url;
        });
      }
    }).catch(() => {});
    return warmQueue;
  }
  function cachePartition(key, items) {
    const clean = dedupeItems(items);
    state.partitionCache[key] = clean;
    if (key === 'home') state.homeCards = clean;
    return warmCovers(clean);
  }
  async function fetchPartitionBatch(key, refresh) {
    const k = key || 'home';
    const prev = state.partitionCache[k] || [];
    const prevSet = new Set(prev.map((it) => it.href));
    const prevTitles = new Set(prev.map((it) => it.title));
    const isFresh = (it) => it && !(refresh && (prevSet.has(it.href) || prevTitles.has(it.title)));
    if (k === 'home') {
      // 推荐：从隐藏的 B 站首页取推荐卡片；刷新时排除当前批次，必要时再补一页搜索结果保证完全不同
      let collected = [];
      const rounds = refresh ? 3 : 1;
      for (let i = 0; i < rounds; i++) {
        try {
          const res = await fetchListFrame('https://www.bilibili.com/?jy_t=' + Date.now() + '_' + i, 'home');
          collected = collected.concat(res.items || []);
        } catch (e) { /* ignore */ }
        if (!refresh || dedupeItems(collected).filter(isFresh).length >= 15) break;
        await sleep(200);
      }
      let fresh = dedupeItems(collected).filter(isFresh);
      if (refresh && fresh.length < 8) {
        const idx = (state.homeRefreshCount || 0) % (PARTITION_DEFAULT.length - 1) + 1;
        const kw = PARTITION_DEFAULT[idx];
        state.homeRefreshCount = (state.homeRefreshCount || 0) + 1;
        const page = state.partitionPage[kw] || 1;
        state.partitionPage[kw] = page + 1;
        try {
          const res = await fetchListFrame('https://search.bilibili.com/all?keyword=' + encodeURIComponent(kw) + '&page=' + page, 'search');
          fresh = dedupeItems(fresh.concat(res.items || [])).filter(isFresh);
        } catch (e) { /* ignore */ }
      }
      return dedupeItems(fresh).slice(0, 60);
    }
    // 其他小分区：按页码轮换 B 站搜索结果，刷新时递增页码并排除当前批次
    let page = state.partitionPage[k] || 1;
    if (refresh) page = page + 1;
    if (page > 30) page = 1;
    let all = [];
    const attempts = refresh ? 3 : 2;
    for (let attempt = 0; attempt < attempts; attempt++) {
      let res;
      try {
        res = await fetchListFrame('https://search.bilibili.com/all?keyword=' + encodeURIComponent(k) + '&page=' + page, 'search');
      } catch (e) { state.preloadBackoff = Math.min(5, (state.preloadBackoff || 0) + 1); await sleep(1500); continue; }
      const items = dedupeItems(res.items || []).filter(isFresh);
      all = dedupeItems(all.concat(items));
      if (all.length >= 20) { state.preloadBackoff = 0; break; }
      page = page >= 30 ? 1 : page + 1;
      if (!all.length) state.preloadBackoff = Math.min(5, (state.preloadBackoff || 0) + 1);
      await sleep(all.length ? 150 : 2000);
    }
    state.partitionPage[k] = page;
    return all.slice(0, 60);
  }
  function loadPartition(key, refresh) {
    const k = key || 'home';
    if (!refresh && state.partitionCache[k]) return Promise.resolve(state.partitionCache[k]);
    if (!refresh && state.partitionPending[k]) return state.partitionPending[k];
    const p = fetchPartitionBatch(k, refresh)
      .then((items) => cachePartition(k, items))
      .finally(() => { delete state.partitionPending[k]; });
    state.partitionPending[k] = p;
    return p;
  }
  // 首页初次只渲染少量卡片，后台再补一批推荐，让首分区也有充足的固定预览图
  async function enrichHomeCache() {
    const token = state.selectToken;
    const before = state.partitionCache.home || [];
    try {
      const res = await fetchListFrame('https://www.bilibili.com/?jy_t=' + Date.now(), 'home');
      if (state.partitionCache.home !== before) return;
      const merged = dedupeItems(before.concat(res.items || []));
      if (merged.length <= (state.partitionCache.home || []).length) return;
      await cachePartition('home', merged);
      if (state.folderKey === 'home' && state.activeTab === 'media' && state.selectToken === token && !state.refreshing) {
        renderPartition('home');
      }
    } catch (e) { /* ignore */ }
  }
  function preloadAllPartitions() {
    const keys = partitionList().map(([k]) => k).filter((k) => k !== 'home' && !state.partitionCache[k]);
    let idx = 0;
    const worker = async () => {
      await enrichHomeCache();
      while (idx < keys.length) {
        const k = keys[idx++];
        if (state.partitionCache[k] || state.partitionPending[k]) continue;
        try { await loadPartition(k, false); } catch (e) { /* ignore */ }
        await sleep(250 + Math.min(5, state.preloadBackoff || 0) * 800);
      }
    };
    const workers = [];
    for (let i = 0; i < PRELOAD_CONCURRENCY; i++) workers.push(worker());
    Promise.all(workers).catch(() => {});
  }
  function renderPartition(key) {
    const k = key || 'home';
    const items = state.partitionCache[k] || [];
    state.folderKey = k;
    state.browseMode = k === 'home' ? 'home' : 'search';
    if (!state.frame) state.mode = k === 'home' ? 'home' : 'search';
    state.keyword = k === 'home' ? '' : k;
    state.selected = 0;
    state.searchPage = 1;
    state.searchHasMore = false;
    state.searchToken++;
    state.frameToken++;
    state.pendingHref = '';
    activateMediaTab();
    setFolderActive(k);
    refs.mediaTitle.textContent = k === 'home' ? '全部' : '“' + k + '”';
    renderGrid(items);
    selectCard(0);
    const tlItems = items.slice(0, 8).map((c) => ({ ...c, seconds: c.seconds || 20 }));
    ensureTimeline(tlItems);
    if (state.activeRtab === 'comment') renderRightComments();
  }
  async function selectPartition(key) {
    const k = key || 'home';
    const token = ++state.selectToken;
    state.folderKey = k;
    activateMediaTab();
    setFolderActive(k);
    if (state.partitionCache[k]) { renderPartition(k); return; }
    refs.mediaTitle.textContent = k === 'home' ? '全部' : '“' + k + '”';
    refs.grid.innerHTML = '<div class="jy-empty">正在加载「' + esc(PARTITION_LABEL[k] || k) + '」…</div>';
    refs.mediaCount.textContent = '';
    try {
      const items = await loadPartition(k, false);
      if (token !== state.selectToken || state.folderKey !== k || state.activeTab !== 'media') return;
      if (items.length) renderPartition(k);
      else {
        refs.grid.innerHTML = '<div class="jy-empty">暂无内容，可点刷新重试</div>';
        refs.mediaCount.textContent = '0 个预览图';
      }
    } catch (e) {
      if (token !== state.selectToken || state.folderKey !== k) return;
      refs.grid.innerHTML = '<div class="jy-empty">加载失败，请点刷新重试</div>';
    }
  }
  async function refreshCurrentPartition() {
    if (state.refreshing) return;
    const k = state.folderKey || 'home';
    const label = PARTITION_LABEL[k] || k;
    if (state.activeTab !== 'media') activateMediaTab();
    state.refreshing = true;
    if (refs.refreshBtn) { refs.refreshBtn.classList.add('loading'); refs.refreshBtn.disabled = true; }
    toast('正在刷新「' + label + '」的预览视频…');
    try {
      const items = await loadPartition(k, true);
      if (state.folderKey === k && state.activeTab === 'media') {
        renderPartition(k);
        toast('「' + label + '」已换一批：' + items.length + ' 个预览视频');
      }
    } catch (e) {
      logErr(e);
      toast('刷新失败，请稍后重试');
    } finally {
      state.refreshing = false;
      if (refs.refreshBtn) { refs.refreshBtn.classList.remove('loading'); refs.refreshBtn.disabled = false; }
    }
  }
  let folderTipTimer = null;
  function showFolderTip(btn) {
    if (!refs.folderTip || !btn) return;
    const r = btn.getBoundingClientRect();
    refs.folderTip.style.left = Math.round(r.right + 8) + 'px';
    refs.folderTip.style.top = Math.round(r.top + (r.height - 24) / 2) + 'px';
    refs.folderTip.classList.add('show');
    clearTimeout(folderTipTimer);
    folderTipTimer = setTimeout(() => { if (refs.folderTip) refs.folderTip.classList.remove('show'); }, 2600);
  }
  function hideFolderTip() {
    clearTimeout(folderTipTimer);
    if (refs.folderTip) refs.folderTip.classList.remove('show');
  }

  function selectCard(i, fromHover) {
    const it = state.gridItems[i];
    if (!it) return;
    state.selected = i;
    refs.grid.querySelectorAll('.jy-card').forEach((el) => el.classList.toggle('selected', Number(el.dataset.index) === i));
    if (state.imported) return;
    if (state.frame) return;
    // 未播放视频时悬停只切换卡片高亮，播放窗口保持第一个加载的视频预览图不变
    if (fromHover) return;
    refs.preview.innerHTML = it.cover
      ? `<img class="jy-preview-img" src="${esc(it.cover)}" alt="">`
      : '<div class="jy-preview-empty">暂无预览</div>';
    refs.cur.textContent = '00:00:00:00';
    refs.total.textContent = fmtTC(it.seconds || 0);
    setProgress(0);
    setPlayIcon(false);
  }

  async function loadMoreCards() {
    if (state.loadingMore) return;
    state.loadingMore = true;
    try {
      if (state.browseMode === 'search') {
        if (!state.searchHasMore) return;
        const token = state.searchToken;
        const page = (state.searchPage || 1) + 1;
        const res = await openListFrame('https://search.bilibili.com/all?keyword=' + encodeURIComponent(state.keyword) + '&page=' + page, 'search');
        if (token !== state.searchToken || state.browseMode !== 'search') return;
        const seen = new Set(state.gridItems.map((it) => it.href));
        const fresh = (res.items || []).filter((it) => it && it.href && !seen.has(it.href));
        if (!fresh.length) { state.searchHasMore = false; return; }
        state.searchPage = page;
        state.searchHasMore = (res.items || []).length >= 20;
        const all = state.gridItems.concat(fresh);
        state.cards = all;
        renderGrid(all);
      } else if (state.browseMode === 'home' && state.activeTab === 'media' && state.folderKey === 'home' && TOP_IS_HOME) {
        const before = state.gridItems.length;
        for (let attempt = 0; attempt < 3; attempt++) {
          window.scrollBy(0, 1500);
          await sleep(1400);
          const cards = collectCards();
          if (cards.length > before) {
            state.cards = cards;
            state.homeCards = cards;
            renderGrid(cards);
            break;
          }
        }
      }
    } catch (e) { logErr(e); }
    finally { state.loadingMore = false; }
  }

  // ---------------------------------------------------------------------------
  // 渲染：右侧面板（文本 / 评论 / 其他）
  // ---------------------------------------------------------------------------
  const PRESET_STYLES = [
    { none: true },
    { c: '#ffffff', stroke: '#111111' }, { c: '#ffffff', stroke: '#111111' }, { c: '#ffd400', stroke: '#111111' },
    { c: '#ff4d4f', stroke: '#111111' }, { c: '#4aa8ff', stroke: '#111111' }, { c: '#ff8ad8', stroke: '#111111' },
    { c: '#00c1cd', stroke: '#111111' }, { c: '#ffd400', stroke: '#6b3d00' }, { c: '#59c36a', stroke: '#111111' },
    { c: '#ffffff', stroke: '#4aa8ff' },
    { bg: '#ff4d4f', c: '#ffffff' }, { bg: '#ff7a45', c: '#2b1200' }, { bg: '#ffd400', c: '#3a2a00' },
    { bg: '#59c36a', c: '#0b2a10' }, { bg: '#00c1cd', c: '#04292c' }, { bg: '#4aa8ff', c: '#04203f' },
    { bg: '#7c5cff', c: '#ffffff' }, { bg: '#ff8ad8', c: '#3a0f28' }, { bg: '#2b2b2b', c: '#ffffff' }
  ];
  const TEXT_FONTS = ['Alibaba-PuHuiTi-Heavy', '抖音美好体', '思源黑体-Heavy', '站酷快乐体'];
  const TEXT_COLORS = ['#ececec', '#ffd400', '#ff4d4f', '#4aa8ff', '#ff8ad8', '#00c1cd', '#59c36a'];

  function setRightTab(key) {
    state.activeRtab = key;
    if (refs.rtabs) refs.rtabs.querySelectorAll('.jy-rtab').forEach((b) => b.classList.toggle('active', b.dataset.rtab === key));
    if (!refs.rightBody) return;
    if (key === 'text') {
      refs.rsub.style.display = '';
      refs.rightFoot.style.display = '';
      renderRightText();
    } else if (key === 'comment') {
      refs.rsub.style.display = 'none';
      refs.rightFoot.style.display = 'none';
      renderRightComments();
    } else {
      refs.rsub.style.display = 'none';
      refs.rightFoot.style.display = 'none';
      refs.rightBody.classList.remove('jy-right-body--subs');
      const label = (RTABS.find((t) => t[0] === key) || [])[1] || '';
      refs.rightBody.innerHTML = `<div class="jy-empty">「${esc(label)}」面板为外观示意<br>切回「文本」或「评论」查看内容</div>`;
    }
  }

  function renderRightText() {
    refs.rightBody.classList.remove('jy-right-body--subs');
    refs.rightBody.innerHTML = `
      <div class="jy-prop">
        <div class="jy-textbox">
          <div class="jy-textbox-input" id="jy-prop-text" contenteditable="true" spellcheck="false" data-placeholder="输入文字内容"></div>
          <div class="jy-textbox-foot">
            <span class="jy-tbox-chip">✦ 文案推荐 <i>限免</i></span>
            <span class="jy-tbox-chip blue">AI 写旁白 <i>深度思考</i></span>
            <button class="jy-tbox-expand" title="放大编辑">⤢</button>
          </div>
        </div>
        <div class="jy-row"><span class="jy-label">字体</span>
          <div class="jy-select" id="jy-prop-font"><span>${TEXT_FONTS[0]}</span><span class="jy-steppers"><b>▲</b><b>▼</b></span></div>
        </div>
        <div class="jy-row"><span class="jy-label">字号</span><input class="jy-range" type="range" min="8" max="44" value="16" id="jy-prop-size"><input class="jy-num-input" id="jy-prop-size-num" type="number" min="8" max="44" value="16"></div>
        <div class="jy-row"><span class="jy-label">样式</span>
          <div class="jy-seg">
            <button class="on" data-style="b" title="加粗"><b>B</b></button>
            <button data-style="u" title="下划线"><u>U</u></button>
            <button data-style="i" title="斜体"><i>I</i></button>
          </div>
        </div>
        <div class="jy-row"><span class="jy-label">颜色</span>
          <div class="jy-color-pick"><span class="jy-color-swatch" id="jy-prop-color-box" title="点击切换颜色"></span><span class="jy-color-arrow">▾</span></div>
          <div class="jy-kf"><span>◇</span><span>‹</span><span>›</span></div>
        </div>
        <div class="jy-row"><span class="jy-label">字间距</span><input class="jy-num-input" type="number" value="0" min="-5" max="20"><span class="jy-label" style="width:auto">行间距</span><input class="jy-num-input" type="number" value="0" min="-5" max="20"></div>
        <div class="jy-row"><span class="jy-label">对齐方式</span>
          <div class="jy-seg jy-seg--align" id="jy-prop-align">
            <button class="on" data-align="left" title="左对齐">${IC.alignLeft}</button>
            <button data-align="center" title="居中">${IC.alignCenter}</button>
            <button data-align="right" title="右对齐">${IC.alignRight}</button>
            <button data-align="justify" title="两端对齐">${IC.alignJustify}</button>
          </div>
        </div>
        <div class="jy-divider"></div>
        <div class="jy-section-title">预设样式 <span>共 ${PRESET_STYLES.length} 款</span></div>
        <div class="jy-swatches" id="jy-swatches">
          ${PRESET_STYLES.map((s, i) => s.none
            ? `<button class="jy-swatch jy-swatch--none${i === 0 ? ' on' : ''}" data-i="${i}" title="无样式">∅</button>`
            : `<button class="jy-swatch${i === 0 ? ' on' : ''}" data-i="${i}" title="预设样式" style="${s.bg ? `background:${s.bg};color:${s.c}` : `color:${s.c};-webkit-text-stroke:1px ${s.stroke || '#111'}`}">T</button>`
          ).join('')}
        </div>
        <div class="jy-section-title" style="margin-top:4px">位置大小 <span>↺ 重置</span></div>
        <div class="jy-row"><span class="jy-label">缩放</span><input class="jy-range" type="range" min="50" max="200" value="112" id="jy-prop-scale"><input class="jy-num-input" id="jy-prop-scale-num" type="number" min="50" max="200" value="112"></div>
        <div class="jy-row"><span class="jy-label">等比缩放</span><div class="jy-toggle" id="jy-prop-ratio" style="margin-left:auto"></div></div>
        <div class="jy-row"><span class="jy-label">位置</span><span style="color:#777;font-size:11px">X</span><input class="jy-num-input" id="jy-prop-x" type="number" value="-80"><span style="color:#777;font-size:11px">Y</span><input class="jy-num-input" id="jy-prop-y" type="number" value="238"></div>
        <div class="jy-row"><span class="jy-label">平面旋转</span><input class="jy-num-input" id="jy-prop-rot" type="number" value="0" step="0.5" style="width:60px"><span style="color:#777;font-size:11px">°</span></div>
        <div class="jy-align-row">
          <button title="左对齐">${IC.alignLeft}</button><button title="水平居中">${IC.alignCenter}</button><button title="右对齐">${IC.alignRight}</button>
          <button title="顶部对齐">${IC.alignTop}</button><button title="垂直居中">${IC.alignMiddle}</button><button title="底部对齐">${IC.alignBottom}</button>
        </div>
      </div>`;
    const body = refs.rightBody;
    const textEl = body.querySelector('#jy-prop-text');
    const sizeRange = body.querySelector('#jy-prop-size');
    const sizeNum = body.querySelector('#jy-prop-size-num');
    const scaleRange = body.querySelector('#jy-prop-scale');
    const scaleNum = body.querySelector('#jy-prop-scale-num');
    const xIn = body.querySelector('#jy-prop-x');
    const yIn = body.querySelector('#jy-prop-y');
    const rotIn = body.querySelector('#jy-prop-rot');
    const colorBox = body.querySelector('#jy-prop-color-box');
    let fontIdx = 0;
    let colorIdx = 0;
    const applyTransform = () => {
      const sc = (Number(scaleRange.value) || 100) / 100;
      const x = (Number(xIn.value) || 0) / 10;
      const y = (Number(yIn.value) || 0) / 10;
      const r = Number(rotIn.value) || 0;
      textEl.style.transform = `translate(${x}px, ${y}px) scale(${sc}) rotate(${r}deg)`;
    };
    const applySize = (v) => {
      const n = Math.max(8, Math.min(44, Number(v) || 16));
      sizeRange.value = String(n);
      sizeNum.value = String(n);
      textEl.style.fontSize = n + 'px';
    };
    const applyScale = (v) => {
      const n = Math.max(50, Math.min(200, Number(v) || 100));
      scaleRange.value = String(n);
      scaleNum.value = String(n);
      applyTransform();
    };
    textEl.addEventListener('keydown', (e) => e.stopPropagation());
    sizeRange.addEventListener('input', () => applySize(sizeRange.value));
    sizeNum.addEventListener('change', () => applySize(sizeNum.value));
    scaleRange.addEventListener('input', () => applyScale(scaleRange.value));
    scaleNum.addEventListener('change', () => applyScale(scaleNum.value));
    [xIn, yIn, rotIn].forEach((el) => el.addEventListener('input', applyTransform));
    body.querySelector('#jy-prop-font').addEventListener('click', () => {
      fontIdx = (fontIdx + 1) % TEXT_FONTS.length;
      body.querySelector('#jy-prop-font > span').textContent = TEXT_FONTS[fontIdx];
      textEl.style.fontFamily = fontIdx === 0 ? '' : '"' + TEXT_FONTS[fontIdx] + '", "Microsoft YaHei", sans-serif';
    });
    body.querySelectorAll('.jy-seg [data-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.classList.toggle('on');
        const on = (k) => body.querySelector(`.jy-seg [data-style="${k}"]`).classList.contains('on');
        textEl.style.fontWeight = on('b') ? '700' : '400';
        textEl.style.textDecoration = on('u') ? 'underline' : 'none';
        textEl.style.fontStyle = on('i') ? 'italic' : 'normal';
      });
    });
    body.querySelectorAll('#jy-prop-align button').forEach((btn) => {
      btn.addEventListener('click', () => {
        body.querySelectorAll('#jy-prop-align button').forEach((b) => b.classList.toggle('on', b === btn));
        textEl.style.textAlign = btn.dataset.align;
      });
    });
    body.querySelectorAll('.jy-align-row button').forEach((btn) => {
      btn.addEventListener('click', () => toast('对齐方式：' + (btn.title || '')));
    });
    colorBox.addEventListener('click', () => {
      colorIdx = (colorIdx + 1) % TEXT_COLORS.length;
      textEl.style.color = TEXT_COLORS[colorIdx];
      colorBox.style.background = TEXT_COLORS[colorIdx];
    });
    body.querySelector('#jy-swatches').addEventListener('click', (e) => {
      const btn = e.target.closest('.jy-swatch');
      if (!btn) return;
      body.querySelectorAll('.jy-swatch').forEach((b) => b.classList.toggle('on', b === btn));
      const s = PRESET_STYLES[Number(btn.dataset.i)] || {};
      textEl.style.color = s.c || '#ececec';
      textEl.style.background = s.bg || 'transparent';
      textEl.style.webkitTextStroke = s.stroke ? '1px ' + s.stroke : '';
      colorBox.style.background = s.bg || s.c || '#ececec';
    });
    body.querySelector('#jy-prop-ratio').addEventListener('click', (e) => {
      e.currentTarget.classList.toggle('off');
    });
  }

  // ---------------------------------------------------------------------------
  // 渲染：右侧评论（视频页）
  // ---------------------------------------------------------------------------
  const COMMENT_PAGE_SIZE = 8;
  function renderRightComments() {
    const body = refs.rightBody;
    body.classList.add('jy-right-body--subs');
    const isVideo = state.mode === 'video';
    body.innerHTML = `
      <div class="jy-subs">
        <div class="jy-subs-head"><span>评论列表</span><span class="jy-subs-count" id="jy-subs-count">${isVideo ? '加载中…' : ''}</span></div>
        <div class="jy-subs-pager">
          <button id="jy-cmt-prev" disabled>上一页</button>
          <span id="jy-cmt-page">1 / 1</span>
          <button id="jy-cmt-next" disabled>下一页</button>
        </div>
        <div class="jy-sub-list" id="jy-sub-list"><div class="jy-empty">${isVideo ? '正在读取评论…' : '打开视频播放页后显示评论'}</div></div>
        ${isVideo ? `
        <div class="jy-reply">
          <textarea id="jy-reply-input" placeholder="发一条友善的评论…" maxlength="1000" spellcheck="false"></textarea>
          <div class="jy-reply-foot"><span class="jy-reply-hint">发送后同步为 B 站评论</span><button class="jy-send" id="jy-reply-send">发送</button></div>
        </div>` : ''}
      </div>`;
    if (!isVideo) return;
    const sendBtn = body.querySelector('#jy-reply-send');
    const input = body.querySelector('#jy-reply-input');
    sendBtn.addEventListener('click', sendReply);
    input.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendReply(); }
      e.stopPropagation();
    });
    const prevBtn = body.querySelector('#jy-cmt-prev');
    const nextBtn = body.querySelector('#jy-cmt-next');
    if (prevBtn) prevBtn.addEventListener('click', () => {
      if ((state.commentsPage || 1) <= 1 || state.commentsLoadingMore) return;
      state.commentsPage = Math.max(1, (state.commentsPage || 1) - 1);
      renderComments();
      const le = refs.rightBody.querySelector('#jy-sub-list');
      if (le) le.scrollTop = 0;
    });
    if (nextBtn) nextBtn.addEventListener('click', commentsNextPage);
    renderComments();
  }

  function renderComments() {
    const listEl = refs.rightBody.querySelector('#jy-sub-list');
    const countEl = refs.rightBody.querySelector('#jy-subs-count');
    if (!listEl) return;
    const list = (state.comments && state.comments.list) || [];
    const total = (state.comments && state.comments.total) || 0;
    countEl.textContent = total ? `共 ${total} 条` : '';
    const prevBtn = refs.rightBody.querySelector('#jy-cmt-prev');
    const nextBtn = refs.rightBody.querySelector('#jy-cmt-next');
    const pageEl = refs.rightBody.querySelector('#jy-cmt-page');
    const syncPager = (page, pages, nextDisabled, nextLabel) => {
      if (prevBtn) prevBtn.disabled = page <= 1 || !!state.commentsLoadingMore;
      if (nextBtn) { nextBtn.disabled = nextDisabled; nextBtn.textContent = nextLabel || '下一页'; }
      if (pageEl) pageEl.textContent = `${page} / ${pages}`;
    };
    if (state.commentsError) {
      syncPager(1, 1, true);
      listEl.innerHTML = `<div class="jy-empty">${esc(state.commentsError)}</div>`;
      return;
    }
    if (!list.length) {
      syncPager(1, 1, true);
      listEl.innerHTML = '<div class="jy-empty">还没有评论，来抢沙发吧</div>';
      return;
    }
    const dur = (state.videoData && state.videoData.duration) || 60;
    const n = list.length;
    state.commentTimes = list.map((c, i) => dur * ((i + 1) / (n + 1)));
    const pages = Math.max(1, Math.ceil(n / COMMENT_PAGE_SIZE));
    const page = Math.min(Math.max(1, state.commentsPage || 1), pages);
    state.commentsPage = page;
    const mayMore = n < total && !state.commentsNoMore;
    const nextDisabled = !!state.commentsLoadingMore || (page >= pages && !mayMore);
    syncPager(page, pages, nextDisabled, state.commentsLoadingMore ? '加载中…' : '下一页');
    const start = (page - 1) * COMMENT_PAGE_SIZE;
    const slice = list.slice(start, start + COMMENT_PAGE_SIZE);
    listEl.innerHTML = slice.map((c, k) => {
      const i = start + k;
      const t = state.commentTimes[i];
      return `
        <div class="jy-sub" data-i="${i}" title="点击定位到 ${fmtTC(t)}">
          <span class="jy-sub-idx">${String(i + 1).padStart(2, '0')}</span>
          <div class="jy-sub-main">
            <div class="jy-sub-name">${esc(c.name)}</div>
            <div class="jy-sub-text">${esc(c.text)}</div>
            <div class="jy-sub-meta"><span class="jy-sub-tc">${fmtTC(t)}</span><span>赞 ${c.like || 0}</span></div>
          </div>
        </div>`;
    }).join('');
    listEl.onclick = (e) => {
      const row = e.target.closest('.jy-sub');
      if (!row) return;
      const i = Number(row.dataset.i);
      if (state.mode === 'video' && state.commentTimes) seekVideoTo(state.commentTimes[i]);
    };
  }

  async function commentsNextPage() {
    if (state.commentsLoadingMore) return;
    const list = (state.comments && state.comments.list) || [];
    const total = (state.comments && state.comments.total) || 0;
    const pages = Math.max(1, Math.ceil(list.length / COMMENT_PAGE_SIZE));
    if ((state.commentsPage || 1) < pages) {
      state.commentsPage = (state.commentsPage || 1) + 1;
      renderComments();
      const le0 = refs.rightBody.querySelector('#jy-sub-list');
      if (le0) le0.scrollTop = 0;
      return;
    }
    if (state.commentsNoMore || list.length >= total) return;
    const w = frameWin();
    if (!w || !w.__jyComments || !w.__jyComments.more) { state.commentsNoMore = true; renderComments(); return; }
    state.commentsLoadingMore = true;
    renderComments();
    try {
      // 滚动同源 iframe 触发 B 站原生评论组件加载下一批（只读 DOM，不调用评论接口）
      const grew = await w.__jyComments.more();
      if (!grew) {
        state.commentsNoMore = true;
      } else {
        const res = await w.__jyComments.load();
        if (res && res.list.length > list.length) {
          state.comments = res;
          state.commentsPage = pages + 1;
        } else {
          state.commentsNoMore = true;
        }
      }
    } catch (e) { logErr(e); }
    state.commentsLoadingMore = false;
    renderComments();
    const le = refs.rightBody.querySelector('#jy-sub-list');
    if (le) le.scrollTop = 0;
  }

  async function sendReply() {
    const input = refs.rightBody.querySelector('#jy-reply-input');
    const btn = refs.rightBody.querySelector('#jy-reply-send');
    if (!input || !btn || btn.disabled) return;
    const msg = input.value.trim();
    if (!msg) { toast('请输入内容'); return; }
    if (!state.videoData) { toast('当前页面无法发送评论'); return; }
    const w = frameWin();
    if (!w || !w.__jyComments) { toast('原生评论框尚未就绪，请稍后重试'); return; }
    btn.disabled = true; btn.textContent = '发送中…';
    try {
      // 由同源 iframe 里的原生评论组件提交（脚本只操作 DOM，不调用评论接口）
      const r = await w.__jyComments.send(msg);
      if (r && r.ok) {
        toast('已发送');
        input.value = '';
        const res = await w.__jyComments.load();
        const result = (res && Array.isArray(res.list)) ? res : { list: [], total: 0 };
        if (!result.list.some((c) => c && c.text === msg)) {
          result.list.unshift({ name: '我', avatar: (state.videoData && state.videoData.upAvatar) || '', text: msg, like: 0, rpid: 0 });
          result.total = (result.total || 0) + 1;
        }
        state.comments = result;
        state.commentsError = '';
        renderComments();
      } else {
        toast((r && r.message) || '发送失败，请稍后再试');
      }
    } catch (e) {
      logErr(e);
      toast('发送失败，请检查网络');
    }
    btn.disabled = false; btn.textContent = '发送';
  }

  // ---------------------------------------------------------------------------
  // 登录按钮
  // ---------------------------------------------------------------------------
  async function refreshLoginState() {
    // 登录态只根据页面头部 DOM 判断，不读取任何 Cookie
    const read = () => {
      const loginEntry = document.querySelector('.header-login-entry');
      const mini = document.querySelector('.header-avatar-wrap .header-entry-mini, .header-avatar-wrap');
      const img = document.querySelector('.header-avatar-wrap img');
      const logged = !!mini && !loginEntry;
      return logged
        ? { ok: true, uname: '', face: absUrl(img ? (img.getAttribute('src') || img.src || '') : '') }
        : { ok: false, uname: '', face: '' };
    };
    const info = await waitFor(() => {
      const r = read();
      return (r.ok || document.querySelector('.header-login-entry')) ? r : null;
    }, 4000, 300);
    state.login = info || read();
    renderLoginBtn();
  }
  function renderLoginBtn() {
    const btn = refs.loginBtn;
    if (!btn) return;
    const l = state.login;
    if (l && l.ok) {
      btn.classList.add('logged');
      btn.innerHTML = (l.face ? `<img class="jy-login-face" src="${esc(l.face)}" alt="">` : IC.user) + `<span>已登录</span>`;
      btn.title = '已登录 B 站账号（点击查看）';
      if (refs.loginName) refs.loginName.textContent = '已登录 B 站账号';
      if (refs.logoutBtn) refs.logoutBtn.textContent = '退出登录';
    } else {
      btn.classList.remove('logged');
      btn.innerHTML = IC.user + '<span>登录</span>';
      btn.title = '登录 B 站账号';
      if (refs.loginPop) refs.loginPop.classList.remove('open');
    }
  }
  function onLoginClick() {
    if (state.login && state.login.ok) {
      if (refs.loginPop) refs.loginPop.classList.toggle('open');
      return;
    }
    location.href = 'https://passport.bilibili.com/login?gourl=' + encodeURIComponent(location.href);
  }
  // 退出登录：桌面版由宿主程序清除 WebView2 中 B 站域的登录 Cookie（含 HttpOnly Cookie）后回到首页；
  // 浏览器环境无法清除 HttpOnly Cookie，仍跳转官网账号页完成退出
  function doLogout() {
    if (refs.loginPop) refs.loginPop.classList.remove('open');
    if (DESKTOP) {
      toast('正在退出登录…');
      desktopPost({ jy: 'win', act: 'logout' });
      return;
    }
    location.href = 'https://account.bilibili.com/account/home';
  }

  // ---------------------------------------------------------------------------
  // 弹幕 / 观看人数（控制栏代理，原播放器底栏已隐藏）
  // ---------------------------------------------------------------------------
  function frameDoc() {
    try { return (state.frame && state.frame.contentDocument) || null; } catch (e) { return null; }
  }
  function frameWin() {
    try { return (state.frame && state.frame.contentWindow) || null; } catch (e) { return null; }
  }
  function readDanmakuOn() {
    const d = frameDoc();
    const sw = d ? d.querySelector('.bpx-player-dm-switch') : null;
    if (!sw) return true;
    return !/bui-danmaku-switch-state-3/.test(sw.className);
  }
  function setDanmakuUI(on) {
    if (!refs.dmToggle) return;
    refs.dmToggle.classList.toggle('on', !!on);
    refs.dmToggle.title = on ? '弹幕已开启，点击关闭' : '弹幕已关闭，点击开启';
  }
  function toggleDanmaku() {
    const d = frameDoc();
    const input = d ? d.querySelector('.bpx-player-dm-switch input') : null;
    if (!input) { toast('播放器尚未就绪'); return; }
    const wantOn = !readDanmakuOn();
    for (let i = 0; i < 4; i++) {
      const cls = ((d.querySelector('.bpx-player-dm-switch')) || {}).className || '';
      if (wantOn && /bui-danmaku-switch-state-1/.test(cls)) break;
      if (!wantOn && /bui-danmaku-switch-state-3/.test(cls)) break;
      input.click();
    }
    setDanmakuUI(readDanmakuOn());
    toast(readDanmakuOn() ? '弹幕已开启' : '弹幕已关闭');
  }
  function sendDanmaku() {
    if (!refs.dmInput) return;
    const text = refs.dmInput.value.trim();
    if (!text) { toast('请输入弹幕内容'); return; }
    const logged = !!(state.login && state.login.ok);
    if (!logged) { toast('请先登录 B 站账号后再发送弹幕'); return; }
    const d = frameDoc();
    const win = frameWin();
    const orig = d ? d.querySelector('.bpx-player-dm-input') : null;
    const sendBtn = d ? d.querySelector('.bpx-player-dm-btn-send') : null;
    if (!orig || !sendBtn || !win) { toast('播放器尚未就绪'); return; }
    try {
      const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set;
      setter.call(orig, text);
      orig.dispatchEvent(new win.Event('input', { bubbles: true }));
      sendBtn.click();
      refs.dmInput.value = '';
      toast('弹幕已发送');
    } catch (e) {
      logErr(e);
      toast('弹幕发送失败');
    }
  }
  function syncPlayerControls() {
    if (state.mode !== 'video') { syncQualityChip(); return; }
    if (refs.watchNum) {
      const d = frameDoc();
      const el = d ? d.querySelector('.bpx-player-video-info-online-num') : null;
      const n = el ? el.textContent.trim() : '';
      if (n) refs.watchNum.textContent = n;
    }
    setDanmakuUI(readDanmakuOn());
    syncQualityChip();
  }
  function currentQualityName() {
    const d = frameDoc();
    const el = d ? d.querySelector('.bpx-player-ctrl-quality-result-name') : null;
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }
  function syncQualityChip() {
    if (!refs.qualityBtn) return;
    const q = state.mode === 'video' ? currentQualityName() : '';
    refs.qualityBtn.textContent = q ? ('清晰度 · ' + q) : '清晰度';
    refs.qualityBtn.title = q ? ('当前清晰度：' + q + '（点击切换）') : '清晰度';
  }
  function openQualityPop() {
    if (!refs.qualityPop) return;
    const d = frameDoc();
    if (!d) { toast('播放器尚未就绪'); return; }
    const items = Array.from(d.querySelectorAll('.bpx-player-ctrl-quality-menu-item'));
    if (!items.length) { toast('当前视频暂无可选清晰度'); return; }
    const cur = currentQualityName();
    refs.qualityPop.innerHTML = items.map((li, i) => {
      const txt = li.textContent.replace(/\s+/g, ' ').trim();
      const active = li.classList.contains('bpx-state-active') || (cur && txt.indexOf(cur) === 0);
      return `<button data-i="${i}" class="${active ? 'on' : ''}">${esc(txt)}</button>`;
    }).join('');
    refs.qualityPop.classList.add('open');
  }

  // ---------------------------------------------------------------------------
  // 时间线
  // ---------------------------------------------------------------------------
  const TL_HEAD_W = 86;
  const TL_MAX_ZOOM = 24;
  const TL_PHRASES = ['改一改这自古以来的骂名', '我们干脆就去做一件顶天立地的事', '把热爱做到极致', '这一刻值得被记住', '故事从这里开始', '镜头背后的故事', '你绝对想不到的结局', '慢慢来，比较快'];
  const FILTER_NAMES = ['伤感电影', '青橙色调', '胶片质感', '冷调回忆', '暖阳', '清透', '黑金', '日系清新'];
  const SFX_NAMES = ['转场音效', '室外街道人多杂乱音效', '玻璃墙', '电力灯通电', '提示音', '氛围音', '上升音', '点击音效', '爆炸', '收尾音', '脚步声', '开门声'];
  const DEFAULT_SUBS = ['大家好，欢迎收看本期视频', '今天我们来聊聊这个话题', '记得点赞收藏支持一下', '更多精彩内容请看后续', '感谢观看，我们下期再见'];

  function makeRng(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // 生成仿真波形（镜像填充形状），kind: speech 人声 / music 音乐 / sfx 音效
  function wavePath(seed, kind) {
    const rnd = makeRng(seed);
    const N = 150;
    const vals = [];
    if (kind === 'music') {
      const f1 = 0.7 + rnd() * 2.2;
      const f2 = 2.5 + rnd() * 5;
      const ph = rnd() * 6.283;
      for (let i = 0; i < N; i++) {
        const x = i / (N - 1);
        const mod = 0.56 + 0.2 * Math.sin(x * f1 * 6.283 + ph) + 0.12 * Math.sin(x * f2 * 6.283 + ph * 2);
        const fade = Math.min(1, x * 14, (1 - x) * 14);
        vals.push(Math.max(0.06, Math.min(1, mod * fade * (0.72 + rnd() * 0.52))));
      }
    } else if (kind === 'sfx') {
      const peak = 0.02 + rnd() * 0.16;
      const decay = 0.22 + rnd() * 0.55;
      for (let i = 0; i < N; i++) {
        const x = i / (N - 1);
        let e;
        if (x < peak) e = 0.25 + 0.75 * (x / peak);
        else e = Math.pow(Math.max(0, 1 - (x - peak) / decay), 2);
        if (x > peak + decay) e = 0.03;
        vals.push(Math.max(0.03, Math.min(1, e * (0.5 + rnd() * 0.72))));
      }
    } else {
      const segs = [];
      let t = 0;
      while (t < 1) {
        const len = 0.03 + rnd() * 0.1;
        const r = rnd();
        let lvl;
        if (r < 0.27) lvl = 0.05 + rnd() * 0.05;
        else if (r < 0.72) lvl = 0.34 + rnd() * 0.32;
        else lvl = 0.66 + rnd() * 0.32;
        segs.push({ a: t, b: Math.min(1, t + len), lvl });
        t += len;
      }
      for (let i = 0; i < N; i++) {
        const x = i / (N - 1);
        let v = 0.04;
        for (const sg of segs) {
          if (x >= sg.a && x <= sg.b) {
            const u = (x - sg.a) / Math.max(1e-6, sg.b - sg.a);
            const edge = Math.min(1, u * 5, (1 - u) * 5);
            v = sg.lvl * (0.45 + 0.55 * edge);
            break;
          }
        }
        v = v * (0.55 + 0.45 * rnd());
        if (rnd() > 0.965) v = Math.min(1, v * 1.65 + 0.15);
        vals.push(Math.max(0.03, Math.min(1, v)));
      }
    }
    let top = '';
    let bot = '';
    for (let i = 0; i < N; i++) {
      const y = (50 - vals[i] * 46).toFixed(1);
      top += (i === 0 ? 'M' : 'L') + i + ',' + y;
      bot = 'L' + i + ',' + (100 - Number(y)).toFixed(1) + bot;
    }
    return top + bot + 'Z';
  }

  function uuidName(rnd) {
    const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');
    return hex(8) + '-' + hex(4) + '-' + hex(4) + '-' + hex(4) + '-' + hex(12) + '.mp3';
  }

  // 生成音频片段：长短不一、带空隙，贴近真实剪辑
  function genAudioClips(total, lane, isVideo, seedBase, titles) {
    const rnd = makeRng(seedBase);
    const out = [];
    const push = (start, dur, label, kind, seed) => out.push({ start, dur, label, kind, seed });
    if (lane === 1) {
      // 人声 / 原声：短句 + 中等段落 + 长段混合
      let t = total * (0.005 + rnd() * 0.02);
      let n = 0;
      while (t < total * 0.95 && out.length < 14) {
        const r = rnd();
        let len;
        if (r < 0.46) len = total * (0.012 + rnd() * 0.028);
        else if (r < 0.84) len = total * (0.05 + rnd() * 0.065);
        else len = total * (0.14 + rnd() * 0.12);
        len = Math.max(0.8, Math.min(len, total - t - 0.4));
        if (len < 0.8) break;
        let label;
        if (isVideo && rnd() < 0.55) {
          const ttl = (titles && titles.length ? titles[Math.floor(rnd() * titles.length)] : '原声') || '原声';
          label = '原声 · ' + String(ttl).slice(0, 10);
        } else {
          label = 'spk_' + (100000 + Math.floor(rnd() * 899999)) + '.wav';
        }
        push(t, len, label, 'speech', seedBase + n * 97);
        t += len + total * (0.008 + rnd() * 0.045);
        n++;
      }
    } else if (lane === 2) {
      // 背景音乐：一到两段长片段
      const segs = rnd() < 0.45 ? 2 : 1;
      let cursor = total * (0.008 + rnd() * 0.02);
      for (let i = 0; i < segs && cursor < total * 0.88; i++) {
        const maxLen = total * (segs === 1 ? 0.9 : 0.46);
        const len = maxLen * (0.62 + rnd() * 0.38);
        const d = Math.min(len, total - cursor - total * 0.012);
        if (d < 1.5) break;
        push(cursor, d, uuidName(rnd), 'music', seedBase + 500 + i * 131);
        cursor += d + total * (0.012 + rnd() * 0.03);
      }
    } else {
      // 音效：短片段散布
      let t = total * (0.01 + rnd() * 0.04);
      let n = 0;
      while (t < total * 0.92 && out.length < 11) {
        const len = Math.max(1.2, Math.min(total * (0.014 + rnd() * 0.032), total * 0.06, 45));
        if (t + len > total) break;
        push(t, len, SFX_NAMES[Math.floor(rnd() * SFX_NAMES.length)], 'sfx', seedBase + 900 + n * 53);
        t += len + total * (0.025 + rnd() * 0.1);
        n++;
      }
    }
    return out;
  }

  function audioLaneHtml(clips) {
    return clips.map((c) => {
      const d = wavePath(c.seed, c.kind);
      return `<div class="jy-clip jy-clip-audio" data-start="${c.start.toFixed(3)}" data-dur="${c.dur.toFixed(3)}" title="${esc(c.label)}">` +
        `<svg class="jy-wave" viewBox="0 0 150 100" preserveAspectRatio="none"><path d="${d}"/></svg>` +
        `<span class="jy-clip-audio-label">${esc(c.label)}</span></div>`;
    }).join('');
  }

  function collectClips(lane, kind) {
    if (!lane) return;
    Array.from(lane.children).forEach((el) => {
      const start = Number(el.dataset.start || 0);
      const dur = Number(el.dataset.dur || 0);
      if (dur > 0) state.tlClips.push({ el, start, dur, kind });
    });
  }

  function nicePxStep(pps) {
    const list = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800];
    for (const n of list) if (n * pps >= 78) return n;
    return 3600;
  }

  function laneViewportWidth() {
    const w = refs.tlScroll ? refs.tlScroll.clientWidth : 0;
    return Math.max(160, w - TL_HEAD_W);
  }

  // 根据当前缩放重排标尺与所有片段位置
  function applyTimelineZoom() {
    const total = state.timelineTotal || 0;
    if (!total || !refs.tlContent) return;
    const view = laneViewportWidth();
    const contentW = Math.max(view, Math.round(view * state.timelineZoom));
    const pps = contentW / total;
    state.timelinePps = pps;
    refs.tlContent.style.width = (TL_HEAD_W + contentW) + 'px';
    // 标尺
    const step = nicePxStep(pps);
    let html = '';
    for (let t = 0; t <= total + 1e-6; t += step) {
      const x = t * pps;
      html += `<span class="jy-tick${x < 2 ? ' first' : ''}" style="left:${x.toFixed(1)}px"><b>${fmtClock(t)}</b></span>`;
    }
    const minor = step / 5;
    if (minor * pps >= 7) {
      for (let t = 0; t <= total + 1e-6; t += minor) {
        const x = t * pps;
        const isMajor = Math.abs(t / step - Math.round(t / step)) < 1e-6;
        if (!isMajor) html += `<span class="jy-tick minor" style="left:${x.toFixed(1)}px"></span>`;
      }
    }
    refs.ruler.innerHTML = html;
    // 片段
    for (const c of state.tlClips) {
      c.el.style.left = (c.start * pps).toFixed(1) + 'px';
      c.el.style.width = Math.max(2, c.dur * pps).toFixed(1) + 'px';
    }
  }

  function syncZoomSlider() {
    if (!refs.zoomRange) return;
    const v = Math.round(Math.log(Math.max(1, state.timelineZoom)) / Math.log(TL_MAX_ZOOM) * 100);
    refs.zoomRange.value = String(Math.max(0, Math.min(100, v)));
  }

  // 设置时间线缩放（1 = 适应宽度，最大 24 倍）；anchorClientX 为缩放时保持不动的鼠标位置
  function setTimelineZoom(z, anchorClientX) {
    const total = state.timelineTotal || 0;
    const sc = refs.tlScroll;
    if (!total || !sc) { state.timelineZoom = 1; syncZoomSlider(); return; }
    const rect = sc.getBoundingClientRect();
    const view = laneViewportWidth();
    const oldPps = state.timelinePps || (view / total);
    const ax = anchorClientX == null ? rect.left + TL_HEAD_W + view / 2 : anchorClientX;
    const oldLaneX = (ax - rect.left) + sc.scrollLeft - TL_HEAD_W;
    const anchorTime = Math.max(0, oldLaneX / oldPps);
    state.timelineZoom = Math.max(1, Math.min(TL_MAX_ZOOM, Number(z) || 1));
    applyTimelineZoom();
    const newScroll = anchorTime * state.timelinePps + TL_HEAD_W - (ax - rect.left);
    sc.scrollLeft = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, newScroll));
    syncZoomSlider();
  }

  function buildTimeline(items, opts = {}) {
    state.demoTl = { items: (items || []).map((it) => ({ ...it })), opts: { ...opts } };
    if (state.imported) return;
    const isVideo = !!opts.video;
    let list = (items || []).map((it) => ({ ...it, seconds: Math.max(1, Number(it.seconds) || 20) }));
    list.forEach((it) => { if (!it.current && it.seconds > 600) it.seconds = 600; });
    if (!list.length) list = [{ title: '主轨素材', seconds: 60, cover: '', href: '' }];
    const total = list.reduce((a, b) => a + b.seconds, 0) || 60;
    state.timelineItems = list;
    state.timelineTotal = total;
    state.timelineZoom = 1;
    state.tlClips = [];
    let acc = 0;
    state.timelineRanges = list.map((it) => {
      const r = { start: acc, end: acc + it.seconds, item: it, isCurrent: !!it.current };
      acc += it.seconds;
      return r;
    });
    const seedBase = Math.max(17, Math.round(total * 13) + (isVideo ? 101 : 53));

    // 主视频轨道（封面胶片条 + 标题）
    refs.videoLane.innerHTML = list.map((it, i) => {
      const cover = (it.cover || '').replace(/'/g, '%27');
      const bg = cover ? `background-image:url('${cover}');` : '';
      const label = (it.current ? '▶ ' : '') + (it.title || '素材');
      return `<div class="jy-clip jy-clip-video${it.current ? ' jy-clip-current' : ''}" data-i="${i}" data-start="${state.timelineRanges[i].start.toFixed(3)}" data-dur="${it.seconds.toFixed(3)}" style="${bg}" title="${esc(it.title)}"><span class="jy-clip-video-label">${esc(label)}</span></div>`;
    }).join('');
    collectClips(refs.videoLane, 'video');

    // 滤镜轨道（紫色，位于视频轨上方）
    const filterName = FILTER_NAMES[seedBase % FILTER_NAMES.length];
    refs.filterLane.innerHTML = `<div class="jy-clip jy-clip-filter" data-start="0" data-dur="${total.toFixed(3)}" title="滤镜：${esc(filterName)}">${IC.filter}<span>${esc(filterName)}</span></div>`;
    collectClips(refs.filterLane, 'filter');

    // 文本轨道 1：装饰性标题文字，长短不一
    {
      const rnd = makeRng(seedBase + 7);
      let html = '';
      let t = total * (0.01 + rnd() * 0.03);
      let n = 0;
      while (t < total * 0.9 && n < 6) {
        const len = total * (0.035 + rnd() * 0.075);
        const d = Math.min(len, total - t - total * 0.01);
        if (d < 1) break;
        const text = TL_PHRASES[(seedBase + n * 3) % TL_PHRASES.length];
        html += `<div class="jy-clip jy-clip-text" data-start="${t.toFixed(3)}" data-dur="${d.toFixed(3)}" title="${esc(text)}"><span>${esc(text)}</span></div>`;
        t += d + total * (0.04 + rnd() * 0.1);
        n++;
      }
      refs.textLane.innerHTML = html;
      collectClips(refs.textLane, 'text1');
    }

    // 音频轨道：1 人声/原声、2 背景音乐、3 音效
    const titles = list.map((it) => it.title);
    refs.audioLane.innerHTML = audioLaneHtml(genAudioClips(total, 1, isVideo, seedBase + 31, titles));
    refs.audio2Lane.innerHTML = audioLaneHtml(genAudioClips(total, 2, isVideo, seedBase + 67, titles));
    refs.audio3Lane.innerHTML = audioLaneHtml(genAudioClips(total, 3, isVideo, seedBase + 113, titles));
    collectClips(refs.audioLane, 'audio1');
    collectClips(refs.audio2Lane, 'audio2');
    collectClips(refs.audio3Lane, 'audio3');

    renderTextTrack();
    if (refs.tlScroll) refs.tlScroll.scrollLeft = 0;
    applyTimelineZoom();
    renderStickerClips();
    syncZoomSlider();
    setProgress(0);
    refs.tlInfo.textContent = '时间线：00:00:00:00 / ' + fmtTC(total);
  }

  function renderTextTrack() {
    if (state.imported) return;
    if (!refs.text2Lane) return;
    const total = state.timelineTotal || 60;
    let list = [];
    if (state.mode === 'video') {
      list = (state.comments.list || []).slice(0, 8).map((c) => ({ text: c.text }));
    }
    if (!list.length) {
      list = state.timelineItems.slice(0, 5).map((it) => ({ text: it.title }));
    }
    if (!list.length) {
      list = DEFAULT_SUBS.map((text) => ({ text }));
    }
    const seg = total / list.length;
    state.tlClips = state.tlClips.filter((c) => c.kind !== 'text2');
    refs.text2Lane.innerHTML = list.map((c, i) => {
      const start = i * seg + seg * 0.04;
      const dur = seg * 0.82;
      return `<div class="jy-clip jy-clip-text" data-start="${start.toFixed(3)}" data-dur="${dur.toFixed(3)}" title="${esc(c.text)}"><span>${esc(c.text)}</span></div>`;
    }).join('');
    collectClips(refs.text2Lane, 'text2');
    applyTimelineZoom();
  }

  function setProgress(p) {
    if (!refs.tlBody) return;
    const v = Math.max(0, Math.min(1, p || 0));
    refs.tlBody.style.setProperty('--jy-progress', String(v));
  }

  function tick() {
    if (state.imported && state.draftTimeline) {
      if (state.mode === 'video') {
        const v = getVideoEl();
        if (v) {
          const dur = isFinite(v.duration) ? v.duration : 0;
          const nearEnd = dur > 0 && (v.ended || (!v.paused && v.currentTime >= dur - 0.08));
          if (nearEnd) {
            try { v.currentTime = 0; const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
          }
          setPlayIcon(!v.paused);
        }
        syncDraftClock();
        maybeDrawVideoThumbs();
      } else {
        syncDraftClock();
      }
    } else if (state.mode === 'video' && getVideoEl()) {
      const v = getVideoEl();
      const dur = isFinite(v.duration) ? v.duration : 0;
      const local = Math.min(v.currentTime || 0, dur || 0);
      if (refs.cur) refs.cur.textContent = fmtTC(local);
      if (refs.total) refs.total.textContent = fmtTC(dur);
      const cur = state.timelineRanges.find((r) => r.isCurrent);
      if (cur && state.timelineTotal) {
        const p = (cur.start + (dur ? (local / dur) * cur.item.seconds : 0)) / state.timelineTotal;
        setProgress(p);
      } else if (dur && state.timelineTotal) {
        setProgress(local / dur);
      }
      setPlayIcon(!v.paused);
      state.tickCount++;
      if (state.tickCount % 5 === 0) syncPlayerControls();
    }
    if (state.diagOpen && !state.diagHover) {
      state.diagTick++;
      if (state.diagTick >= 10) { state.diagTick = 0; renderDiag(); }
    }
  }

  function setPlayIcon(playing) {
    if (!refs.playBtn) return;
    const want = playing ? 'pause' : 'play';
    if (refs.playBtn.dataset.state === want) return;
    refs.playBtn.dataset.state = want;
    refs.playBtn.innerHTML = playing ? IC.pause : IC.play;
    refs.playBtn.title = playing ? '暂停' : '播放';
  }

  function onPlayClick() {
    if (state.mode === 'video') {
      const v = getVideoEl();
      if (!v) return;
      if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
      else v.pause();
    } else {
      const it = state.gridItems[state.selected];
      if (it && it.href) openVideo(it.href, { item: it });
    }
  }

  function seekFromClientX(clientX, allowNav) {
    const lane = refs.videoLane;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    seekTimelineTime(ratio * state.timelineTotal, allowNav);
  }

  function seekTimelineTime(t, allowNav) {
    if (state.mode !== 'video') return;
    const ranges = state.timelineRanges;
    if (!ranges.length) return;
    const r = ranges.find((x) => t >= x.start && t <= x.end);
    if (!r) return;
    const hasCur = ranges.some((x) => x.isCurrent);
    if (r.isCurrent) {
      seekVideoTo(t - r.start);
    } else if (hasCur && allowNav && r.item && r.item.href) {
      openVideo(r.item.href, { item: r.item });
    } else if (!hasCur) {
      // 固定时间线里没有当前视频对应片段时，按整条时间线比例定位到当前视频
      const v = getVideoEl();
      if (v && isFinite(v.duration) && state.timelineTotal) {
        v.currentTime = Math.max(0, Math.min(v.duration - 0.05, (t / state.timelineTotal) * v.duration));
        tick();
      }
    }
  }

  function seekVideoTo(local) {
    if (state.imported) return;
    const v = getVideoEl();
    if (!v || !isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 0.05, local));
    tick();
  }

  // ---------------------------------------------------------------------------
  // 导入剪映草稿时间线
  // ---------------------------------------------------------------------------
  const DRAFT_OFFSETS = [0x00, 0x07, 0x14, 0x21, 0x28, 0x2F, 0x3B, 0x42, 0x4C, 0x59, 0x63, 0x7F];
  const DRAFT_TAG_LEN = 16;
  const DRAFT_KIND_INFO = {
    text: { label: '文本', icon: 'text', height: 22 },
    sticker: { label: '贴纸', icon: 'sticker', height: 22 },
    effect: { label: '特效', icon: 'effect', height: 20 },
    filter: { label: '滤镜', icon: 'filter', height: 20 },
    adjust: { label: '调节', icon: 'adjust', height: 20 },
    video: { label: '视频', icon: 'media', height: 44 },
    mixed: { label: '混合', icon: 'template', height: 36 },
    audio: { label: '音频', icon: 'audio', height: 38 },
    other: { label: '轨道', icon: 'media', height: 24 }
  };
  const DRAFT_VIDEO_TYPES = ['video', 'audio', 'text', 'sticker', 'effect', 'filter', 'adjust', 'mixed', 'other'];

  function hashStr(s) {
    let h = 2166136261 >>> 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }
  function baseName(p) {
    const s = String(p || '').replace(/\\/g, '/');
    const i = s.lastIndexOf('/');
    return i >= 0 ? s.slice(i + 1) : s;
  }
  function cleanLabel(s, max) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (!t) return '';
    const m = max || 120;
    return t.length > m ? t.slice(0, m) + '…' : t;
  }
  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function isPlainDraftText(text) {
    return /^\s*\{/.test(String(text || '').replace(/^\uFEFF/, '').slice(0, 64));
  }

  // 剪映 6.0+ 的 draft_content.json 为 AES-256-GCM 密文：密钥/随机数藏在密文固定位置，
  // 剔除 12 个 4 字节区间后剩余部分 base64 解码即为「密文 + 16 字节校验标签」。
  async function decryptDraftText(text) {
    const s = String(text || '').replace(/^\uFEFF/, '');
    if (s.length < 131) throw new Error('草稿文件内容过短，不是有效的剪映草稿');
    const keyBytes = new Uint8Array(32);
    const ivBytes = new Uint8Array(16);
    let ki = 0;
    let vi = 0;
    for (let g = 0; g < 8; g++) {
      const o = DRAFT_OFFSETS[g];
      for (let k = 0; k < 4; k++) keyBytes[ki++] = s.charCodeAt(o + k) & 0xff;
    }
    for (let g = 8; g < 12; g++) {
      const o = DRAFT_OFFSETS[g];
      for (let k = 0; k < 4; k++) ivBytes[vi++] = s.charCodeAt(o + k) & 0xff;
    }
    let stripped = '';
    let cursor = 0;
    for (let g = 0; g < DRAFT_OFFSETS.length; g++) {
      const o = DRAFT_OFFSETS[g];
      stripped += s.slice(cursor, o);
      cursor = o + 4;
    }
    stripped += s.slice(cursor);
    stripped = stripped.replace(/\s+/g, '');
    const raw = base64ToBytes(stripped);
    if (raw.length <= DRAFT_TAG_LEN) throw new Error('草稿密文格式异常');
    const subtle = window.crypto && window.crypto.subtle;
    if (!subtle) throw new Error('当前环境不支持解密（需要桌面版或 https 页面）');
    const key = await subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: ivBytes, tagLength: 128 }, key, raw);
    return new TextDecoder('utf-8').decode(pt);
  }

  function draftMaterialInfo(group, mat) {
    const m = mat || {};
    const name = cleanLabel(m.material_name || m.name || '', 120);
    const path = m.path || m.file_path || '';
    const mtype = String(m.type || '');
    if (group === 'videos') {
      return { kind: 'video', label: name || baseName(path) || ((mtype === 'photo' || mtype === 'image') ? '图片' : '视频') };
    }
    if (group === 'audios') {
      const typeName = { music: '音乐', sound: '音效', video_original_sound: '原声', text_to_audio: '朗读', extract_music: '提取音乐', record: '录音' }[mtype] || '音频';
      const waveKind = (mtype === 'music' || mtype === 'extract_music') ? 'music' : (mtype === 'sound' ? 'sfx' : 'speech');
      return { kind: 'audio', label: name || baseName(path) || typeName, waveKind };
    }
    if (group === 'texts' || group === 'text_templates') {
      let txt = '';
      if (m.content) {
        try {
          const c = typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
          if (c && typeof c.text === 'string') txt = c.text;
        } catch (e) { /* ignore */ }
      }
      if (!txt) txt = m.text || '';
      const full = String(txt || '').replace(/\r/g, '').trim();
      return { kind: 'text', label: cleanLabel(full || m.name || '文本', 120), text: full };
    }
    if (group === 'video_effects' || (group === 'effects' && mtype !== 'filter')) {
      return { kind: 'effect', label: name || '特效' };
    }
    if (group === 'filters' || (group === 'effects' && mtype === 'filter')) {
      return { kind: 'filter', label: name || '滤镜' };
    }
    if (group === 'stickers' || group === 'shapes') {
      const nm = (name && !/_item$/i.test(name)) ? name : '形状';
      return { kind: 'sticker', label: nm };
    }
    if (group === 'placeholders' || group === 'adjusts') {
      return { kind: 'adjust', label: name || '调节' };
    }
    if (group === 'drafts') {
      return { kind: 'video', label: name || '复合片段' };
    }
    return { kind: 'other', label: name || baseName(path) || '素材' };
  }

  function normalizeDraft(j, meta) {
    const fps = Number(j.fps) || 30;
    const canvas = j.canvas_config || {};
    const mats = j.materials || {};
    const index = {};
    ['videos', 'audios', 'texts', 'text_templates', 'effects', 'video_effects', 'filters', 'stickers', 'shapes', 'placeholders', 'adjusts', 'drafts'].forEach((group) => {
      const arr = mats[group];
      if (!Array.isArray(arr)) return;
      arr.forEach((m) => { if (m && m.id) index[m.id] = { group, mat: m }; });
    });
    const rawTracks = Array.isArray(j.tracks) ? j.tracks : [];
    let maxEnd = 0;
    let segCount = 0;
    const tracks = [];
    rawTracks.forEach((t, ti) => {
      const segs = Array.isArray(t && t.segments) ? t.segments : [];
      const items = [];
      segs.forEach((s) => {
        const tr = s && s.target_timerange;
        if (!tr) return;
        const start = Number(tr.start || 0) / 1e6;
        const dur = Number(tr.duration || 0) / 1e6;
        if (!(dur > 0.0005)) return;
        const hit = index[s.material_id];
        const info = hit ? draftMaterialInfo(hit.group, hit.mat) : { kind: 'other', label: '素材' };
        items.push({
          start: Math.max(0, start),
          dur,
          kind: info.kind,
          label: info.label || '素材',
          text: info.text || '',
          waveKind: info.waveKind || '',
          seed: hashStr((s.material_id || '') + '|' + (hit ? (hit.mat.name || hit.mat.material_name || '') : '') + '|' + ti)
        });
        maxEnd = Math.max(maxEnd, start + dur);
      });
      if (!items.length) return;
      const type = DRAFT_VIDEO_TYPES.indexOf(t.type) >= 0 ? t.type : 'other';
      tracks.push({
        srcIndex: ti,
        type,
        isMain: false,
        name: cleanLabel(t.name || '', 20),
        items
      });
      segCount += items.length;
    });
    // 主轨：flag 不为 2 的视频轨；若都没有则取第一条视频轨
    let mainFound = false;
    tracks.forEach((t) => {
      if (t.type === 'video' && !mainFound) {
        const raw = rawTracks[t.srcIndex];
        if (Number(raw && raw.flag) !== 2) { t.isMain = true; mainFound = true; }
      }
    });
    if (!mainFound) {
      const firstVideo = tracks.find((t) => t.type === 'video');
      if (firstVideo) firstVideo.isMain = true;
    }
    // 显示顺序：文本 → 贴纸 → 特效 → 滤镜 → 调节 → 画中画 → 混合 → 主轨 → 音频 → 其他
    const rank = (t) => {
      if (t.type === 'text') return 10;
      if (t.type === 'sticker') return 20;
      if (t.type === 'effect') return 30;
      if (t.type === 'filter') return 40;
      if (t.type === 'adjust') return 50;
      if (t.type === 'video') return t.isMain ? 80 : 60;
      if (t.type === 'mixed') return 70;
      if (t.type === 'audio') return 90;
      return 75;
    };
    tracks.sort((a, b) => (rank(a) - rank(b)) || (a.srcIndex - b.srcIndex));
    const counters = {};
    tracks.forEach((t) => {
      const base = DRAFT_KIND_INFO[t.type] || DRAFT_KIND_INFO.other;
      if (t.type === 'video' && t.isMain) {
        t.kind = 'video';
        t.label = t.name || '主轨';
        t.title = '主视频轨道';
      } else {
        t.kind = t.type;
        const typeLabel = t.type === 'video' ? '画中画' : (base.label || '轨道');
        counters[t.type] = (counters[t.type] || 0) + 1;
        t.label = t.name || (typeLabel + ' ' + counters[t.type]);
        t.title = typeLabel + '轨道' + (t.name ? '（' + t.name + '）' : ' ' + counters[t.type]);
      }
      t.icon = IC[base.icon] || IC.media;
      t.height = base.height;
    });
    let duration = Number(j.duration || 0) / 1e6;
    if (!(duration > 0)) duration = maxEnd;
    duration = Math.max(duration, maxEnd);
    const name = cleanLabel((meta && meta.name) || j.name || '', 60) || ('草稿 ' + String(j.id || '').slice(0, 8));
    return {
      name,
      path: (meta && meta.path) || '',
      cover: (meta && meta.cover) || '',
      duration: Math.max(1, duration),
      fps,
      width: Number(canvas.width) || 0,
      height: Number(canvas.height) || 0,
      tracks,
      segCount
    };
  }

  function draftLaneHtml(track) {
    return track.items.map((it) => {
      const start = it.start.toFixed(3);
      const dur = it.dur.toFixed(3);
      const tip = esc((it.text || it.label) + '\n' + fmtTC(it.start) + ' - ' + fmtTC(it.start + it.dur));
      const label = esc(it.label);
      if (it.kind === 'audio') {
        const d = wavePath(it.seed, it.waveKind || 'speech');
        return `<div class="jy-clip jy-clip-audio jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}">` +
          `<svg class="jy-wave" viewBox="0 0 150 100" preserveAspectRatio="none"><path d="${d}"/></svg>` +
          `<span class="jy-clip-audio-label">${label}</span></div>`;
      }
      if (it.kind === 'video') {
        return `<div class="jy-clip jy-clip-video jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}"><canvas class="jy-clip-thumb"></canvas><span class="jy-clip-video-label">${label}</span></div>`;
      }
      if (it.kind === 'text') {
        return `<div class="jy-clip jy-clip-text jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}"><span>${label}</span></div>`;
      }
      if (it.kind === 'filter') {
        return `<div class="jy-clip jy-clip-filter jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}">${IC.filter}<span>${label}</span></div>`;
      }
      if (it.kind === 'effect') {
        return `<div class="jy-clip jy-clip-effect jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}">${IC.effect}<span>${label}</span></div>`;
      }
      if (it.kind === 'sticker') {
        return `<div class="jy-clip jy-clip-sticker jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}">${IC.sticker}<span>${label}</span></div>`;
      }
      if (it.kind === 'adjust') {
        return `<div class="jy-clip jy-clip-adjust jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}">${IC.adjust}<span>${label}</span></div>`;
      }
      return `<div class="jy-clip jy-clip-other jy-clip-draft" data-start="${start}" data-dur="${dur}" title="${tip}"><span>${label}</span></div>`;
    }).join('');
  }

  function refreshDemoLaneRefs() {
    refs.textLane = refs.root.querySelector('#jy-text-lane');
    refs.text2Lane = refs.root.querySelector('#jy-text2-lane');
    refs.filterLane = refs.root.querySelector('#jy-filter-lane');
    refs.videoLane = refs.root.querySelector('#jy-video-lane');
    refs.audioLane = refs.root.querySelector('#jy-audio-lane');
    refs.audio2Lane = refs.root.querySelector('#jy-audio2-lane');
    refs.audio3Lane = refs.root.querySelector('#jy-audio3-lane');
  }

  function ensureTrackHandles() {
    if (!refs.tracks) return;
    refs.tracks.querySelectorAll('.jy-track-head').forEach((head) => {
      if (head.querySelector('.jy-track-resize')) return;
      const h = document.createElement('span');
      h.className = 'jy-track-resize';
      h.title = '拖动调整轨道高度';
      head.appendChild(h);
    });
  }

  function bindTrackResize() {
    if (!refs.tracks) return;
    refs.tracks.addEventListener('mousedown', (e) => {
      const handle = e.target.closest ? e.target.closest('.jy-track-resize') : null;
      if (!handle || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const track = handle.closest('.jy-track');
      if (!track) return;
      const startY = e.clientY;
      const startH = track.getBoundingClientRect().height;
      document.body.classList.add('jy-track-resizing');
      const onMove = (ev) => {
        const h = Math.max(16, Math.min(260, startH + (ev.clientY - startY)));
        track.style.height = h + 'px';
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('mouseup', onUp, true);
        document.body.classList.remove('jy-track-resizing');
      };
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    });
  }

  function getVideoEl() {
    if (state.videoEl && state.videoEl.isConnected) return state.videoEl;
    const d = frameDoc();
    const v = d ? d.querySelector('#playerWrap video') : null;
    if (v) state.videoEl = v;
    return v || null;
  }

  function applyDraftTimeline(model) {
    if (!model || !model.tracks.length) throw new Error('草稿里没有可显示的时间线片段');
    state.imported = true;
    state.draftTimeline = model;
    state.playT = 0;
    state.timelineItems = [];
    state.timelineRanges = [];
    state.tlClips = [];
    state.timelineTotal = model.duration;
    state.timelineZoom = 1;
    state.lastThumbTs = 0;
    // 只替换时间线；播放器保持原样继续播放当前视频，结尾自动循环
    if (state.mode === 'video') {
      const v = getVideoEl();
      if (v) {
        state.draftPrevLoop = !!v.loop;
        try { v.loop = true; } catch (e) { /* ignore */ }
        setPlayIcon(!v.paused);
      }
    }
    refs.tracks.innerHTML = model.tracks.map((tr, i) => {
      const extra = tr.kind === 'audio' ? `<span class="jy-th-ic">${IC.volume}</span>` : `<span class="jy-th-ic">${IC.lock}</span>`;
      return `<div class="jy-track jy-track-${esc(tr.kind)}" data-track-type="${esc(tr.kind)}" style="height:${tr.height}px">` +
        `<div class="jy-track-head" title="${esc(tr.title)}">${tr.icon}<span class="jy-th-name">${esc(tr.label)}</span>${extra}</div>` +
        `<div class="jy-track-lane" data-track="draft-${i}">${draftLaneHtml(tr)}</div></div>`;
    }).join('');
    Array.from(refs.tracks.querySelectorAll('.jy-track-lane')).forEach((lane) => collectClips(lane, 'draft'));
    ensureTrackHandles();
    applyTimelineZoom();
    syncZoomSlider();
    if (refs.tlScroll) { refs.tlScroll.scrollLeft = 0; refs.tlScroll.scrollTop = 0; }
    if (refs.tlMeta) refs.tlMeta.textContent = (model.width && model.height ? model.width + '×' + model.height + ' · ' : '') + (Math.round(model.fps * 100) / 100) + 'fps';
    if (refs.tlRestoreBtn) refs.tlRestoreBtn.style.display = '';
    syncDraftClock();
    if (state.mode === 'video') {
      requestAnimationFrame(() => { maybeDrawVideoThumbs(true); });
      setTimeout(() => { maybeDrawVideoThumbs(true); }, 120);
    }
  }

  function restoreDemoTimeline() {
    if (!state.imported) return;
    state.imported = false;
    state.draftTimeline = null;
    state.playT = 0;
    if (state.mode === 'video') {
      const v = getVideoEl();
      if (v) {
        try { v.loop = state.draftPrevLoop; } catch (e) { /* ignore */ }
      }
    }
    refs.tracks.innerHTML = state.demoTracksHtml || '';
    refreshDemoLaneRefs();
    ensureTrackHandles();
    if (refs.tlRestoreBtn) refs.tlRestoreBtn.style.display = 'none';
    if (refs.tlMeta) refs.tlMeta.textContent = '1080P · 30fps';
    if (state.mode !== 'video') selectCard(state.selected);
    const demo = state.demoTl;
    if (demo) buildTimeline(demo.items, demo.opts);
    toast('已切回演示时间线');
  }

  function draftProgressRatio() {
    if (state.mode === 'video') {
      const v = getVideoEl();
      if (v && isFinite(v.duration) && v.duration > 0) return Math.max(0, Math.min(1, (v.currentTime || 0) / v.duration));
    }
    const total = state.draftTimeline ? state.draftTimeline.duration : 0;
    return total ? Math.max(0, Math.min(1, (state.playT || 0) / total)) : 0;
  }

  function syncDraftClock() {
    const model = state.draftTimeline;
    if (!model) return;
    const total = model.duration || 0;
    const ratio = draftProgressRatio();
    const t = ratio * total;
    if (refs.cur) refs.cur.textContent = fmtTC(t);
    if (refs.total) refs.total.textContent = fmtTC(total);
    setProgress(ratio);
    if (refs.tlInfo) refs.tlInfo.textContent = '时间线：' + fmtTC(t) + ' / ' + fmtTC(total);
  }

  function seekDraftFromClientX(clientX) {
    if (!state.imported || !state.draftTimeline) return;
    const lane = refs.tracks.querySelector('.jy-track-lane');
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    if (state.mode === 'video') {
      const v = getVideoEl();
      if (v && isFinite(v.duration) && v.duration > 0) {
        try { v.currentTime = Math.max(0, Math.min(v.duration - 0.05, ratio * v.duration)); } catch (e) { /* ignore */ }
        syncDraftClock();
        return;
      }
    }
    state.playT = ratio * state.draftTimeline.duration;
    syncDraftClock();
  }

  // 草稿时间线上的视频片段画面：直接从当前正在播放的视频画面截取（画到片段的 canvas 上）
  function maybeDrawVideoThumbs(force) {
    if (!state.imported || state.mode !== 'video') return;
    const now = performance.now();
    if (!force && now - (state.lastThumbTs || 0) < 350) return;
    state.lastThumbTs = now;
    drawVideoThumbs();
  }

  function drawVideoThumbs() {
    const v = getVideoEl();
    if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return;
    const canvases = refs.tracks.querySelectorAll('.jy-clip-video .jy-clip-thumb');
    if (!canvases.length) return;
    const viewRect = refs.tlScroll ? refs.tlScroll.getBoundingClientRect() : null;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    let drawn = 0;
    for (let i = 0; i < canvases.length; i++) {
      const cv = canvases[i];
      const clip = cv.parentElement;
      if (!clip) continue;
      const cr = clip.getBoundingClientRect();
      if (cr.width < 3 || cr.height < 3) continue;
      if (viewRect && (cr.right < viewRect.left - 4 || cr.left > viewRect.right + 4)) continue;
      const w = Math.max(2, Math.min(480, Math.round(cr.width)));
      const h = Math.max(2, Math.min(270, Math.round(cr.height)));
      if (cv.width !== w) cv.width = w;
      if (cv.height !== h) cv.height = h;
      const scale = Math.max(w / vw, h / vh);
      const sw = w / scale;
      const sh = h / scale;
      const sx = (vw - sw) / 2;
      const sy = (vh - sh) / 2;
      try { cv.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, w, h); } catch (e) { /* ignore */ }
      drawn++;
      if (drawn >= 80) break;
    }
  }

  async function importDraftFromText(text, meta) {
    const raw = String(text == null ? '' : text);
    let jsonText = raw;
    if (!isPlainDraftText(raw)) jsonText = await decryptDraftText(raw);
    let j;
    try { j = JSON.parse(jsonText); } catch (e) { throw new Error('草稿内容解析失败（不是有效的 JSON）'); }
    if (!j || typeof j !== 'object') throw new Error('草稿内容格式异常');
    const model = normalizeDraft(j, meta || {});
    applyDraftTimeline(model);
    return model;
  }

  // 桌面版桥接：草稿列表走 WebView2 消息；草稿内容与封面走 https://jy-draft.local/ 虚拟地址（避免大文件消息限制）
  const draftBridge = { seq: 1, pending: new Map(), covers: new Map(), listCache: null };
  function initDraftBridge() {
    if (!DESKTOP) return;
    try {
      window.chrome.webview.addEventListener('message', (ev) => {
        let m = ev.data;
        if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { return; } }
        if (!m || m.jy !== 'draft') return;
        if (m.act === 'list') {
          const p = draftBridge.pending.get(m.id);
          if (p) { draftBridge.pending.delete(m.id); p.resolve(m); }
        }
      });
    } catch (e) { logErr(e); }
  }
  function draftRequest(payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!DESKTOP) { reject(new Error('浏览器版不支持自动读取本机草稿，请选择草稿文件导入')); return; }
      const id = draftBridge.seq++;
      payload.id = id;
      const timer = setTimeout(() => {
        if (draftBridge.pending.delete(id)) reject(new Error('读取草稿超时'));
      }, timeoutMs || 20000);
      draftBridge.pending.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); } });
      desktopPost(payload);
    });
  }
  function fetchDraftList(force) {
    if (draftBridge.listCache && !force) return Promise.resolve(draftBridge.listCache);
    return draftRequest({ jy: 'draft', act: 'list' }).then((m) => {
      if (m.error) throw new Error(m.error);
      draftBridge.listCache = m;
      return m;
    });
  }
  function draftFileUrl(path) {
    return 'https://jy-draft.local/file?path=' + encodeURIComponent(String(path || ''));
  }
  async function fetchDraftContent(path) {
    if (!DESKTOP) throw new Error('浏览器版不支持自动读取本机草稿，请选择草稿文件导入');
    let res;
    try { res = await fetch(draftFileUrl(path), { cache: 'no-store' }); }
    catch (e) { throw new Error('读取草稿文件失败：' + (e.message || e)); }
    if (!res.ok) throw new Error('读取草稿文件失败（HTTP ' + res.status + '）');
    return await res.text();
  }
  function fetchDraftCover(path) {
    if (!path || !DESKTOP) return Promise.resolve('');
    if (draftBridge.covers.has(path)) return draftBridge.covers.get(path);
    const p = fetch(draftFileUrl(path), { cache: 'no-store' })
      .then((res) => { if (!res.ok) throw new Error('cover'); return res.blob(); })
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => '');
    draftBridge.covers.set(path, p);
    return p;
  }

  function fmtDraftDate(us) {
    const n = Number(us) || 0;
    if (!n) return '';
    const ms = n > 1e14 ? n / 1000 : (n > 1e11 ? n : n * 1000);
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function setDraftDialogStatus(msg) {
    const el = refs.modalHost ? refs.modalHost.querySelector('#jy-draft-status') : null;
    if (el) el.textContent = msg || '';
  }

  function openImportDialog() {
    openModal(`
      <div class="jy-dlg-head"><span>导入时间线</span><button class="jy-dlg-x" data-close>×</button></div>
      <div class="jy-dlg-hint">选择本机剪映草稿，或手动选择草稿文件夹里的 draft_content.json。导入后时间线会按草稿内容显示（轨道、片段、文字、时长），不会改动原草稿。</div>
      <div class="jy-draft-list" id="jy-draft-list"><div class="jy-draft-empty">正在读取本机剪映草稿…</div></div>
      <div class="jy-draft-actions">
        <span class="jy-dlg-status" id="jy-draft-status"></span>
        <div class="jy-draft-actions-btns">
          <input type="file" id="jy-draft-file" accept=".json,application/json" style="display:none">
          <button class="jy-btn-ghost" id="jy-draft-pick">选择草稿文件…</button>
          <button class="jy-btn-main" data-close>关闭</button>
        </div>
      </div>
    `, 'jy-dialog--wide');
    const listEl = refs.modalHost.querySelector('#jy-draft-list');
    const fileInput = refs.modalHost.querySelector('#jy-draft-file');
    const pickBtn = refs.modalHost.querySelector('#jy-draft-pick');
    if (pickBtn) pickBtn.addEventListener('click', () => { if (fileInput) fileInput.click(); });
    if (fileInput) {
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        setDraftDialogStatus('正在读取 ' + f.name + ' …');
        try {
          const text = await f.text();
          const model = await importDraftFromText(text, { name: '', path: f.name, cover: '' });
          closeModal();
          toast('已导入草稿「' + model.name + '」：' + model.tracks.length + ' 条轨道 / ' + model.segCount + ' 个片段');
        } catch (e) {
          logErr(e);
          setDraftDialogStatus('导入失败：' + (e.message || e));
        }
        fileInput.value = '';
      });
    }
    if (!DESKTOP) {
      if (listEl) listEl.innerHTML = '<div class="jy-draft-empty">浏览器版无法自动读取本机剪映草稿目录，请点击下方「选择草稿文件…」选择草稿文件夹里的 draft_content.json。</div>';
      return;
    }
    loadDraftListInto(listEl);
  }

  async function loadDraftListInto(listEl) {
    if (!listEl) return;
    try {
      const res = await fetchDraftList(true);
      const items = Array.isArray(res.items) ? res.items : [];
      if (!items.length) {
        listEl.innerHTML = '<div class="jy-draft-empty">没有找到本机剪映草稿，请点击下方「选择草稿文件…」手动选择 draft_content.json。</div>';
        return;
      }
      listEl.innerHTML = items.map((d, i) => {
        const dur = Number(d.duration) || 0;
        const date = fmtDraftDate(d.modified);
        const cover = d.cover || '';
        return `<button class="jy-draft-item" data-i="${i}" title="${esc(d.path || '')}">` +
          `<span class="jy-draft-thumb" data-cover="${esc(cover)}">${cover ? '加载中' : '无封面'}</span>` +
          `<span class="jy-draft-info"><span class="jy-draft-name">${esc(d.name || '未命名草稿')}</span>` +
          `<span class="jy-draft-meta">${dur > 0 ? fmtClock(dur) : '时长未知'}${date ? ' · ' + esc(date) : ''} · ${esc(d.path || '')}</span></span></button>`;
      }).join('');
      listEl.querySelectorAll('.jy-draft-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = items[Number(btn.dataset.i)];
          if (item) importDraftFromListItem(item);
        });
      });
      const thumbs = Array.from(listEl.querySelectorAll('.jy-draft-thumb[data-cover]'));
      const loadCover = (el) => {
        const cp = el.dataset.cover;
        if (!cp || el.dataset.coverDone === '1') return;
        el.dataset.coverDone = '1';
        fetchDraftCover(cp).then((data) => {
          if (!data) { el.textContent = '无封面'; return; }
          const img = document.createElement('img');
          img.src = data;
          img.alt = '';
          el.innerHTML = '';
          el.appendChild(img);
        }).catch(() => { el.textContent = '无封面'; });
      };
      if (window.IntersectionObserver) {
        const io = new IntersectionObserver((entries) => {
          entries.forEach((en) => {
            if (!en.isIntersecting) return;
            io.unobserve(en.target);
            loadCover(en.target);
          });
        }, { root: listEl, rootMargin: '160px' });
        thumbs.forEach((el) => io.observe(el));
      } else {
        thumbs.slice(0, 30).forEach(loadCover);
      }
    } catch (e) {
      logErr(e);
      listEl.innerHTML = '<div class="jy-draft-empty">读取本机草稿列表失败：' + esc(e.message || String(e)) + '</div>';
    }
  }

  async function importDraftFromListItem(item) {
    setDraftDialogStatus('正在读取草稿「' + (item.name || '') + '」…');
    try {
      const text = await fetchDraftContent(item.path);
      const cover = item.cover ? await fetchDraftCover(item.cover) : '';
      const model = await importDraftFromText(text, { name: item.name || '', path: item.path, cover });
      closeModal();
      toast('已导入草稿「' + model.name + '」：' + model.tracks.length + ' 条轨道 / ' + model.segCount + ' 个片段');
    } catch (e) {
      logErr(e);
      setDraftDialogStatus('导入失败：' + (e.message || e));
    }
  }

  // ---------------------------------------------------------------------------
  // 播放：同源 iframe 里的 B 站视频页只保留播放器画面，外壳常驻不刷新
  // ---------------------------------------------------------------------------
  function bindVideo(v) {
    if (!v) return;
    state.videoEl = v;
    if (v.dataset.jyBound === '1') return;
    v.dataset.jyBound = '1';
    v.addEventListener('timeupdate', tick);
    v.addEventListener('durationchange', tick);
    v.addEventListener('play', () => setPlayIcon(true));
    v.addEventListener('pause', () => setPlayIcon(false));
    tick();
  }

  function pauseCurrentVideo() {
    const w = frameWin();
    if (w && w.__jyFrame) { try { w.__jyFrame.pause(); } catch (e) { /* ignore */ } }
  }

  async function openVideo(href, opts = {}) {
    const url = normalizeVideoHref(href);
    if (!url) return;
    if (state.frame && state.currentVideo && state.currentVideo.href === url) {
      setVideoLoading(false);
      const w = frameWin();
      if (w && w.__jyFrame) { try { w.__jyFrame.play(); } catch (e) { /* ignore */ } }
      return;
    }
    if (state.pendingHref === url) return;
    state.pendingHref = url;
    setVideoLoading(true);
    const token = ++state.frameToken;
    const pendingItem = opts.item || state.gridItems.find((it) => it.href === url) || {};
    const hadFrame = !!state.frame;
    if (!hadFrame && refs.preview) {
      refs.preview.innerHTML = (pendingItem.cover ? `<img class="jy-preview-img" src="${esc(pendingItem.cover)}" alt="">` : '<div class="jy-preview-empty">正在加载视频…</div>') +
        (pendingItem.cover ? '<div class="jy-monitor-loading">正在加载视频…</div>' : '');
    }
    pauseCurrentVideo();
    const f = document.createElement('iframe');
    f.className = 'jy-frame jy-frame-loading';
    f.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture');
    f.setAttribute('allowfullscreen', '');
    // 注意：导航提交前不能访问 iframe.contentWindow/contentDocument，
    // 否则 WebView2 不会把皮肤脚本注入到该 iframe 的真实文档里；改由子框架就绪后 postMessage 通知
    let ready = false;
    let settled = false;
    const onFrameMsg = (ev) => {
      if (settled) return;
      if (!ev.data || ev.data.jy !== 'frame-ready') return;
      let src = null;
      try { src = f.contentWindow; } catch (e) { src = null; }
      if (src && ev.source === src) { ready = true; settled = true; }
    };
    window.addEventListener('message', onFrameMsg);
    f.src = url;
    (refs.monitorStage || refs.monitor).appendChild(f);
    const start = Date.now();
    while (!settled && Date.now() - start < 20000) {
      if (token !== state.frameToken) break;
      await sleep(100);
    }
    settled = true;
    window.removeEventListener('message', onFrameMsg);
    if (token !== state.frameToken) { f.remove(); return; }
    if (state.pendingHref === url) state.pendingHref = '';
    if (!ready) {
      setVideoLoading(false);
      f.remove();
      if (hadFrame) {
        const w = frameWin();
        if (w && w.__jyFrame) { try { w.__jyFrame.play(); } catch (e) { /* ignore */ } }
      } else if (refs.preview) {
        refs.preview.innerHTML = '<div class="jy-preview-empty">视频加载超时，请重试</div>';
      }
      toast('视频加载超时，请重试');
      return;
    }
    const w = f.contentWindow;
    let fdata = {};
    try { fdata = w.__jyFrame.data() || {}; } catch (e) { fdata = {}; }
    const old = state.frame;
    f.classList.remove('jy-frame-loading');
    setVideoLoading(false);
    state.frame = f;
    state.frameWin = w;
    state.frameDoc = f.contentDocument;
    state.videoEl = w.__jyFrame.video();
    if (old && old !== f) old.remove();
    document.documentElement.classList.add('jy-player-mounted');
    refs.transport.classList.remove('jy-transport--home');
    state.mode = 'video';
    state.browseMode = 'video';
    state.comments = { list: [], total: 0 };
    state.commentsError = '';
    state.commentsPage = 1;
    state.commentsLoadingMore = false;
    state.commentsNoMore = false;
    bindVideo(state.videoEl);
    refs.mediaTitle.textContent = '接下来播放';
    setFolderActive('');
    try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
    // 视频信息、相关推荐全部取自同源 iframe 内的原生页面 DOM（不调用 B 站接口）
    const bvid = (url.match(/\/video\/(BV[0-9A-Za-z]+)/i) || [])[1] || '';
    if (!(fdata.related && fdata.related.length) || !fdata.commentParams) {
      await waitFor(() => {
        try {
          const d2 = w.__jyFrame.data() || {};
          if (d2.title) fdata = d2;
          return d2.related && d2.related.length && d2.commentParams ? d2 : null;
        } catch (e) { return null; }
      }, 6000, 400);
      if (token !== state.frameToken) return;
    }
    const commentParams = fdata.commentParams || null;
    const vd = {
      href: url,
      currentHref: url,
      bvid,
      title: fdata.title || pendingItem.title || '视频',
      cover: fdata.cover || pendingItem.cover || '',
      owner: fdata.owner || pendingItem.owner || '',
      upAvatar: fdata.upAvatar || '',
      duration: fdata.duration || pendingItem.seconds || 60,
      aid: commentParams && commentParams.oid ? (Number(commentParams.oid) || 0) : 0,
      related: (fdata.related || []).map((r) => ({ ...r }))
    };
    const v = getVideoEl();
    if (v && isFinite(v.duration) && v.duration > 0) vd.duration = v.duration;
    state.currentVideo = vd;
    state.videoData = vd;
    state.commentParams = commentParams;
    // 播放视频不替换左侧小分区预览图：预览图只随小分区切换或手动刷新变化
    state.videoRelated = vd.related;
    // 换视频不换时间轨道：时间线固定，只更新主轨当前片段标记（匹配不到则按整条时间线比例显示进度）
    updateCurrentClip(url);
    if (state.activeRtab === 'comment') renderRightComments();
    try { if (state.cinema && w.__jySetCinema) w.__jySetCinema(true); } catch (e) { /* ignore */ }
    try { w.__jyFrame.play(); } catch (e) { /* ignore */ }
    syncPlayerControls();
    // 评论列表：读取同源 iframe 里 B 站原生评论组件渲染出的 DOM，不调用评论接口
    if (w.__jyComments) {
      try {
        const res = await w.__jyComments.load();
        if (token !== state.frameToken) return;
        state.comments = res;
        state.commentsError = res.list.length ? '' : '暂未读取到评论，请稍后重试';
      } catch (e) {
        if (token !== state.frameToken) return;
        logErr(e);
        state.commentsError = '评论加载失败：' + (e.message || '网络错误');
      }
    } else {
      state.commentsError = '未找到评论数据';
    }
    if (token !== state.frameToken) return;
    if (state.mode === 'video' && state.activeRtab === 'comment') renderComments();
  }

  // 固定时间线：只更新“当前片段”标记与主轨样式，不重建轨道内容
  function updateCurrentClip(url) {
    const norm = normalizeVideoHref(url);
    let matched = false;
    state.timelineRanges.forEach((r) => {
      r.isCurrent = !!(r.item && r.item.href && normalizeVideoHref(r.item.href) === norm);
      if (r.isCurrent) matched = true;
    });
    if (refs.videoLane) {
      refs.videoLane.querySelectorAll('.jy-clip-video').forEach((el, i) => {
        const r = state.timelineRanges[i];
        if (!r) return;
        el.classList.toggle('jy-clip-current', !!r.isCurrent);
        const label = el.querySelector('.jy-clip-video-label');
        if (label && r.item) label.textContent = (r.isCurrent ? '▶ ' : '') + (r.item.title || '素材');
      });
    }
    return matched;
  }

  // ---------------------------------------------------------------------------
  // 列表子框架（隐藏 iframe 打开 B 站原生搜索页 / 热门页）：只做 DOM 提取并回传父页面
  // ---------------------------------------------------------------------------
  function collectListCards() {
    const out = [];
    const seen = new Set();
    document.querySelectorAll('.bili-video-card, .video-card, .rank-item').forEach((card) => {
      const a = card.querySelector('a[href*="/video/BV"], a[href*="/video/av"]');
      if (!a) return;
      const href = normalizeVideoHref(a.getAttribute('href'));
      if (!href || seen.has(href)) return;
      const titleEl = card.querySelector('.bili-video-card__info--tit, .video-name, .title, h3, p[title]');
      const img = card.querySelector('img');
      let title = titleEl ? (titleEl.getAttribute('title') || titleEl.innerText || titleEl.textContent || '') : '';
      title = title.replace(/\s+/g, ' ').trim();
      if (!title && img) title = (img.alt || '').trim();
      if (!title) return;
      const cover = img ? (img.getAttribute('data-src') || img.currentSrc || img.src || '') : '';
      const durEl = card.querySelector('.bili-video-card__stats__duration, [class*="duration"]');
      const dur = durEl ? durEl.innerText.trim() : '';
      const ownerEl = card.querySelector('.bili-video-card__info--author, .up-name, .upname');
      const owner = ownerEl ? ownerEl.innerText.trim().split('\n')[0].trim() : '';
      seen.add(href);
      out.push({ href, title, cover: absUrl(cover), dur, seconds: parseDur(dur), owner });
    });
    return out;
  }

  function initListFrame(kind) {
    const items = waitFor(() => {
      const list = collectListCards();
      return list.length ? list : null;
    }, 10000, 400).then((list) => {
      const cards = list || [];
      try {
        if (window.parent && window.parent !== window) window.parent.postMessage({ jy: 'list-ready', kind, items: cards, total: cards.length }, '*');
      } catch (e) { /* ignore */ }
    });
    return items;
  }

  // ---------------------------------------------------------------------------
  // 评论区：读取 / 驱动 B 站原生 bili-comments 组件（shadow DOM），不调用评论接口
  // ---------------------------------------------------------------------------
  const CMT_SKIP = { STYLE: 1, SCRIPT: 1, NOSCRIPT: 1, TEMPLATE: 1 };
  function deepText(node, depth) {
    if (!node || depth > 14) return '';
    if (node.nodeType === 3) return node.textContent || '';
    if (node.nodeType !== 1 && node.nodeType !== 11) return '';
    if (node.nodeType === 1 && CMT_SKIP[node.tagName]) return '';
    let s = '';
    for (const c of node.childNodes) s += deepText(c, depth + 1) + ' ';
    if (node.shadowRoot) s += deepText(node.shadowRoot, depth + 1);
    return s;
  }
  function deepFind(root, sel, depth, acc) {
    acc = acc || [];
    if (!root || depth > 8) return acc;
    try { root.querySelectorAll(sel).forEach((x) => acc.push(x)); } catch (e) { /* ignore */ }
    let nodes = [];
    try { nodes = [...root.querySelectorAll('*')]; } catch (e) { nodes = []; }
    for (const e of nodes) if (e.shadowRoot) deepFind(e.shadowRoot, sel, depth + 1, acc);
    return acc;
  }
  function commentHost() {
    const bc = document.querySelector('bili-comments');
    if (!bc) return null;
    // 让原生评论组件处于“原地可见但完全透明”的状态，由它自己加载评论；不改尺寸和布局，不影响播放器
    const ca = bc.closest('#commentapp') || bc.parentElement;
    if (ca && !ca.__jyCmt) {
      ca.__jyCmt = true;
      try {
        ca.style.setProperty('display', 'block', 'important');
        ca.style.setProperty('opacity', '0', 'important');
        ca.style.setProperty('position', 'static', 'important');
        bc.scrollIntoView({ block: 'start' });
      } catch (e) { /* ignore */ }
    }
    return bc;
  }
  function readCommentsDom() {
    const bc = commentHost();
    const sr = bc && bc.shadowRoot;
    if (!sr) return { list: [], total: 0 };
    const list = [];
    sr.querySelectorAll('bili-comment-thread-renderer').forEach((th) => {
      const tsr = th.shadowRoot;
      if (!tsr) return;
      const nameEl = deepFind(tsr, 'bili-comment-user-info', 0)[0];
      const richEl = deepFind(tsr, 'bili-rich-text', 0)[0];
      const actEl = deepFind(tsr, 'bili-comment-action-buttons-renderer', 0)[0];
      const avEl = deepFind(tsr, 'bili-avatar', 0)[0];
      const name = nameEl ? deepText(nameEl, 0).replace(/\s+/g, ' ').trim() : '';
      const text = richEl ? deepText(richEl, 0).replace(/\s+/g, ' ').trim() : '';
      if (!text) return;
      const likeEl = actEl && actEl.shadowRoot ? actEl.shadowRoot.querySelector('#like #count') : null;
      const avImg = avEl && avEl.shadowRoot ? avEl.shadowRoot.querySelector('img') : null;
      list.push({
        name: name || '匿名',
        avatar: avImg ? absUrl(avImg.getAttribute('src') || avImg.src || '') : '',
        text,
        like: likeEl ? (Number(String(likeEl.textContent).trim()) || 0) : 0,
        rpid: 0
      });
    });
    let total = list.length;
    const hdr = sr.querySelector('bili-comments-header-renderer');
    if (hdr) {
      const m = deepText(hdr, 0).replace(/\s+/g, ' ').match(/(\d+)/);
      if (m && Number(m[1]) >= list.length) total = Number(m[1]);
    }
    return { list, total };
  }
  function commentsBridge() {
    return {
      load() {
        return new Promise((resolve) => {
          const started = Date.now();
          const tick = () => {
            let res = { list: [], total: 0 };
            try { res = readCommentsDom(); } catch (e) { res = { list: [], total: 0 }; }
            if (res.list.length || Date.now() - started > 9000) { resolve(res); return; }
            setTimeout(tick, 400);
          };
          tick();
        });
      },
      more() {
        return new Promise((resolve) => {
          const count = () => {
            try { return readCommentsDom().list.length; } catch (e) { return 0; }
          };
          const before = count();
          const started = Date.now();
          const kick = () => {
            try {
              const h = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
              window.scrollTo(0, h);
              window.dispatchEvent(new Event('scroll'));
            } catch (e) { /* ignore */ }
          };
          kick();
          const tick = () => {
            if (count() > before) { resolve(true); return; }
            if (Date.now() - started > 8000) { resolve(false); return; }
            kick();
            setTimeout(tick, 500);
          };
          setTimeout(tick, 500);
        });
      },
      async send(message) {
        const text = String(message || '').trim();
        if (!text) return { ok: false, message: '请输入内容' };
        const bc = commentHost();
        const sr = bc && bc.shadowRoot;
        const box = sr ? sr.querySelector('bili-comment-box') : null;
        const bsr = box && box.shadowRoot;
        const rta = bsr ? bsr.querySelector('bili-comment-rich-textarea') : null;
        const ed = rta && rta.shadowRoot ? rta.shadowRoot.querySelector('.brt-editor') : null;
        if (!ed) return { ok: false, message: '原生评论框尚未就绪，请稍后重试' };
        try { ed.focus(); } catch (e) { /* ignore */ }
        ed.textContent = text;
        ed.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
        await sleep(350);
        const pub = bsr.querySelector('#pub button');
        if (!pub) return { ok: false, message: '未找到发布按钮' };
        pub.click();
        const start = Date.now();
        while (Date.now() - start < 3000) {
          await sleep(300);
          if (!(ed.textContent || '').trim()) return { ok: true };
        }
        return { ok: false, message: '发布未成功，请稍后重试或在原版 B 站视频页查看是否触发登录/验证提示' };
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 列表页数据（父页面侧）：隐藏 iframe + 子框架 postMessage 回传
  // ---------------------------------------------------------------------------
  let listFrameSeq = 0;
  function closeListFrame() {
    const lf = state.listFrame;
    state.listFrame = null;
    if (lf && lf.el) { try { lf.el.remove(); } catch (e) { /* ignore */ } }
  }
  // 独立隐藏 iframe 拉取一次列表（不占用 state.listFrame，可并发后台预加载），完成后立即销毁
  function fetchListFrame(url, kind, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const f = document.createElement('iframe');
      const id = ++listFrameSeq;
      f.className = 'jy-list-frame';
      f.setAttribute('aria-hidden', 'true');
      f.setAttribute('tabindex', '-1');
      f.style.cssText = 'position:fixed;left:-12000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1;';
      let done = false;
      const cleanup = () => { window.removeEventListener('message', onMsg); clearTimeout(timer); try { f.remove(); } catch (e) { /* ignore */ } };
      const onMsg = (ev) => {
        const d = ev.data;
        if (!d || d.jy !== 'list-ready' || d.kind !== kind) return;
        let src = null;
        try { src = f.contentWindow; } catch (e) { src = null; }
        if (!src || ev.source !== src) return;
        done = true;
        const items = Array.isArray(d.items) ? d.items : [];
        cleanup();
        resolve({ el: null, id, kind, items });
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error(kind === 'home' ? '首页推荐加载超时' : (kind === 'search' ? '搜索页加载超时' : '热门页加载超时')));
      }, timeoutMs);
      window.addEventListener('message', onMsg);
      f.src = url;
      document.body.appendChild(f);
    });
  }
  function openListFrame(url, kind) {
    closeListFrame();
    return new Promise((resolve, reject) => {
      const f = document.createElement('iframe');
      const id = ++listFrameSeq;
      f.className = 'jy-list-frame';
      f.setAttribute('aria-hidden', 'true');
      f.setAttribute('tabindex', '-1');
      f.style.cssText = 'position:fixed;left:-12000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1;';
      let done = false;
      const cleanup = () => { window.removeEventListener('message', onMsg); clearTimeout(timer); };
      const onMsg = (ev) => {
        const d = ev.data;
        if (!d || d.jy !== 'list-ready' || d.kind !== kind) return;
        let src = null;
        try { src = f.contentWindow; } catch (e) { src = null; }
        if (!src || ev.source !== src) return;
        done = true;
        cleanup();
        resolve({ el: f, id, kind, items: Array.isArray(d.items) ? d.items : [] });
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        try { f.remove(); } catch (e) { /* ignore */ }
        if (state.listFrame && state.listFrame.el === f) state.listFrame = null;
        reject(new Error(kind === 'search' ? '搜索页加载超时' : '热门页加载超时'));
      }, 20000);
      window.addEventListener('message', onMsg);
      f.src = url;
      document.body.appendChild(f);
      state.listFrame = { el: f, id, kind };
    });
  }
  // ---------------------------------------------------------------------------
  // 页面渲染入口（首页 / 搜索 / 视频都在同一个常驻外壳里切换）
  // ---------------------------------------------------------------------------
  function syncTabButtons() {
    if (!refs.tabs) return;
    refs.tabs.querySelectorAll('.jy-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.activeTab));
  }
  function activateMediaTab() {
    state.activeTab = 'media';
    if (refs.media) refs.media.classList.remove('jy-media--sticker');
    syncTabButtons();
    renderFolders();
  }
  function setLeftTab(key) {
    state.activeTab = key;
    syncTabButtons();
    hideFolderTip();
    renderFolders();
    if (key === 'audio') {
      loadHot(state.hotCat || 'popular');
      return;
    }
    if (key === 'sticker') {
      if (refs.media) refs.media.classList.add('jy-media--sticker');
      hideFolderTip();
      if (!state.stickerOrder.length) state.stickerOrder = STICKER_IDS.slice();
      renderStickerGrid();
      return;
    }
    if (refs.media) refs.media.classList.remove('jy-media--sticker');
    if (key === 'media') {
      const k = state.folderKey || 'home';
      if (state.partitionCache[k]) {
        renderPartition(k);
      } else if (state.browseMode === 'video' && state.mode === 'video') {
        refs.mediaTitle.textContent = '接下来播放';
        renderGrid(state.allGridItems.length ? state.allGridItems : state.gridItems);
        setFolderActive('');
      } else {
        selectPartition(k);
      }
      return;
    }
    const label = (TABS.find((t) => t[0] === key) || [])[1] || '';
    refs.grid.innerHTML = `<div class="jy-empty">「${esc(label)}」面板为外观示意<br>切回「分区」或「热门」可继续浏览</div>`;
    refs.mediaCount.textContent = '';
  }
  function ensureTimeline(tlItems) {
    // 时间轨道固定：只在第一次进入（或草稿恢复后重建）时生成，之后换视频/换分区都不重建
    if (state.imported || state.timelineTotal) return;
    buildTimeline(tlItems);
  }
  function renderHome(cards) {
    closeListFrame();
    state.browseMode = 'home';
    if (!state.frame) state.mode = 'home';
    state.cards = cards;
    state.homeCards = cards;
    state.selected = 0;
    state.searchToken++;
    state.frameToken++;
    state.pendingHref = '';
    if (!state.frame) {
      document.documentElement.classList.remove('jy-player-mounted');
      pauseCurrentVideo();
      if (refs.transport) refs.transport.classList.add('jy-transport--home');
    }
    refs.mediaTitle.textContent = '全部';
    activateMediaTab();
    setFolderActive('home');
    renderGrid(cards);
    selectCard(0);
    const tlItems = cards.slice(0, 8).map((c) => ({ ...c, seconds: c.seconds || 20 }));
    ensureTimeline(tlItems);
    try { history.replaceState(null, '', 'https://www.bilibili.com/'); } catch (e) { /* ignore */ }
    if (!refs.rightBody.innerHTML.trim()) setRightTab('text');
    else if (state.activeRtab === 'comment') renderRightComments();
  }

  function renderSearch(cards, keyword) {
    closeListFrame();
    state.browseMode = 'search';
    if (!state.frame) state.mode = 'search';
    state.cards = cards;
    state.selected = 0;
    state.keyword = keyword;
    state.searchPage = 1;
    state.searchHasMore = cards.length >= 30;
    state.searchToken++;
    state.frameToken++;
    state.pendingHref = '';
    if (!state.frame) {
      document.documentElement.classList.remove('jy-player-mounted');
      pauseCurrentVideo();
      if (refs.transport) refs.transport.classList.add('jy-transport--home');
    }
    refs.mediaTitle.textContent = '“' + keyword + '”';
    activateMediaTab();
    setFolderActive(keyword);
    renderGrid(cards);
    selectCard(0);
    const tlItems = cards.slice(0, 8).map((c) => ({ ...c, seconds: c.seconds || 20 }));
    ensureTimeline(tlItems);
    if (!refs.rightBody.innerHTML.trim()) setRightTab('text');
    else if (state.activeRtab === 'comment') renderRightComments();
  }

  // 热门区（综合热门 / 每周必看 / 入站必刷 / 排行榜）：用隐藏 iframe 打开 B 站原生热门页，提取其 DOM
  const HOT_PAGE_URL = {
    popular: 'https://www.bilibili.com/v/popular/all',
    weekly: 'https://www.bilibili.com/v/popular/weekly',
    precious: 'https://www.bilibili.com/v/popular/history',
    ranking: 'https://www.bilibili.com/v/popular/rank/all'
  };
  async function loadHot(cat) {
    const key = HOT_CATS.some((c) => c[0] === cat) ? cat : 'popular';
    state.hotCat = key;
    renderFolders();
    const label = (HOT_CATS.find((c) => c[0] === key) || [])[1] || '热门';
    const token = ++state.hotToken;
    state.searchToken++;
    state.frameToken++;
    state.pendingHref = '';
    state.browseMode = 'hot';
    if (!state.frame) state.mode = 'hot';
    state.keyword = '';
    state.folderKey = '';
    state.selected = 0;
    state.searchPage = 1;
    state.searchHasMore = false;
    if (!state.frame) {
      document.documentElement.classList.remove('jy-player-mounted');
      pauseCurrentVideo();
      if (refs.transport) refs.transport.classList.add('jy-transport--home');
      refs.preview.innerHTML = '<div class="jy-preview-empty">暂无预览</div>';
    }
    refs.mediaTitle.textContent = label;
    refs.mediaCount.textContent = '';
    refs.grid.innerHTML = `<div class="jy-empty">正在加载「${esc(label)}」…</div>`;
    try {
      const res = await openListFrame(HOT_PAGE_URL[key], 'list');
      if (token !== state.hotToken) return;
      closeListFrame();
      const items = (res.items || []).filter((it) => it && it.href && it.title);
      if (!items.length) {
        state.gridItems = [];
        refs.grid.innerHTML = '<div class="jy-empty">暂无内容</div>';
        refs.mediaCount.textContent = '0 个素材';
        return;
      }
      state.cards = items;
      renderGrid(items);
      selectCard(0);
      if (!refs.rightBody.innerHTML.trim()) setRightTab('text');
      else if (state.activeRtab === 'comment') renderRightComments();
    } catch (e) {
      if (token !== state.hotToken) return;
      closeListFrame();
      logErr(e);
      refs.grid.innerHTML = '<div class="jy-empty">「' + esc(label) + '」加载失败：' + esc(e.message || '网络错误') + '</div>';
    }
  }

  async function showHome() {
    state.searchToken++;
    state.pendingHref = '';
    closeListFrame();
    let cards = [];
    try { cards = collectCards(); } catch (e) { cards = []; }
    if (!cards.length) cards = state.homeCards || [];
    if (!cards.length) {
      // 直接打开视频链接后回首页时，原生首页 DOM 可能仍在加载：滚动一下等待卡片出现
      cards = (await waitFor(() => {
        window.scrollBy(0, 800);
        const list = collectCards();
        return list.length ? list : null;
      }, 6000, 800)) || [];
    }
    if (!cards.length) { toast('推荐内容加载失败'); return; }
    renderHome(cards);
  }

  async function searchVideos(keyword) {
    const kw = String(keyword || '').trim();
    if (!kw) return;
    const token = ++state.searchToken;
    state.frameToken++;
    state.pendingHref = '';
    state.keyword = kw;
    state.browseMode = 'search';
    if (!state.frame) state.mode = 'search';
    state.selected = 0;
    state.searchPage = 1;
    state.searchHasMore = false;
    if (!state.frame) {
      document.documentElement.classList.remove('jy-player-mounted');
      pauseCurrentVideo();
      if (refs.transport) refs.transport.classList.add('jy-transport--home');
      refs.preview.innerHTML = '<div class="jy-preview-empty">暂无预览</div>';
    }
    refs.mediaTitle.textContent = '“' + kw + '”';
    activateMediaTab();
    setFolderActive(kw);
    refs.grid.innerHTML = '<div class="jy-empty">正在搜索“' + esc(kw) + '”…</div>';
    refs.mediaCount.textContent = '';
    try {
      const res = await openListFrame('https://search.bilibili.com/all?keyword=' + encodeURIComponent(kw), 'search');
      if (token !== state.searchToken) return;
      if (!res.items.length) {
        closeListFrame();
        state.gridItems = [];
        refs.grid.innerHTML = '<div class="jy-empty">没有找到相关视频</div>';
        refs.mediaCount.textContent = '0 个素材';
        return;
      }
      state.searchHasMore = res.items.length >= 20;
      state.cards = res.items;
      renderGrid(res.items);
      selectCard(0);
      const tlItems = res.items.slice(0, 8).map((c) => ({ ...c, seconds: c.seconds || 20 }));
      ensureTimeline(tlItems);
      if (!refs.rightBody.innerHTML.trim()) setRightTab('text');
      else if (state.activeRtab === 'comment') renderRightComments();
    } catch (e) {
      if (token !== state.searchToken) return;
      logErr(e);
      refs.grid.innerHTML = '<div class="jy-empty">搜索失败：' + esc(e.message || '网络错误') + '</div>';
    }
  }

  // ---------------------------------------------------------------------------
  // 弹窗 / 提示 / 诊断
  // ---------------------------------------------------------------------------
  let toastTimer = 0;
  function toast(msg) {
    if (!refs.toast) return;
    refs.toast.textContent = msg;
    refs.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => refs.toast.classList.remove('show'), 2200);
  }

  function closeModal() {
    if (refs.modalHost) refs.modalHost.innerHTML = '';
  }
  function openModal(html, cls) {
    if (!refs.modalHost) return;
    refs.modalHost.innerHTML = `<div class="jy-mask"><div class="jy-dialog${cls ? ' ' + cls : ''}">${html}</div></div>`;
    const mask = refs.modalHost.querySelector('.jy-mask');
    mask.addEventListener('click', (e) => {
      if (e.target === mask || e.target.closest('[data-close]')) closeModal();
    });
  }

  function openExport() {
    const name = state.mode === 'video' && state.videoData ? state.videoData.title.slice(0, 18) : '未命名项目';
    openModal(`
      <div class="jy-dlg-head"><span>导出</span><button class="jy-dlg-x" data-close>×</button></div>
      <div class="jy-dlg-row"><span class="jy-dlg-label">作品名称</span><div class="jy-field">${esc(name)}</div></div>
      <div class="jy-dlg-row"><span class="jy-dlg-label">导出至</span><div class="jy-field">C:\\Users\\Public\\Desktop</div></div>
      <div class="jy-dlg-row"><span class="jy-dlg-label">视频导出</span><div class="jy-field">1080P · MP4 · H.264 · 30fps</div></div>
      <div class="jy-dlg-row"><span class="jy-dlg-label">音频导出</span><div class="jy-field">AAC · 320kbps</div></div>
      <div class="jy-dlg-progress"><div class="jy-dlg-bar" id="jy-dlg-bar"></div></div>
      <div class="jy-dlg-foot"><span class="jy-dlg-status" id="jy-dlg-status">就绪</span><button class="jy-btn-main" id="jy-dlg-go">开始导出</button></div>
    `);
    const go = refs.modalHost.querySelector('#jy-dlg-go');
    const bar = refs.modalHost.querySelector('#jy-dlg-bar');
    const st = refs.modalHost.querySelector('#jy-dlg-status');
    go.addEventListener('click', () => {
      if (go.dataset.done === '1') { closeModal(); return; }
      go.disabled = true; go.textContent = '导出中…';
      let p = 0;
      const timer = setInterval(() => {
        p = Math.min(100, p + 4 + Math.random() * 9);
        bar.style.width = p + '%';
        st.textContent = '正在导出 ' + Math.floor(p) + '%';
        if (p >= 100) {
          clearInterval(timer);
          st.textContent = '导出完成';
          go.disabled = false; go.textContent = '完成'; go.dataset.done = '1';
        }
      }, 140);
    });
  }

  function openHelp() {
    openModal(`
      <div class="jy-dlg-head"><span>使用帮助</span><button class="jy-dlg-x" data-close>×</button></div>
      <div class="jy-help">
        <div><b>这是什么</b>：把 B 站首页、搜索页和视频播放页换成剪映专业版界面，内容仍然是真实的 B 站；整个界面常驻，切换分区或视频时不再刷新整个页面。</div>
        <div><b>素材库</b>：首页推荐和搜索结果是“素材”，点击即可播放视频；左侧文件夹和搜索框会在当前界面内切换分区 / 搜索（不再跳转页面）。</div>
        <div><b>监视器</b>：只显示视频画面；观看人数、弹幕开关、弹幕输入和全屏都在画面下方的控制栏，底部播放键与时间码同步。</div>
        <div><b>模块大小</b>：拖动模块之间的分隔缝隙可调整大小（左栏 / 播放窗口 / 右栏宽度、时间线高度），其余模块自动补位；双击分隔条恢复默认大小，大小会自动记住。</div>
        <div><b>右侧面板</b>：第一个「文本」是文字属性面板（字体、字号、样式、预设样式、位置大小等）；第二个「评论」显示真实评论，点击某条可跳到对应时间，输入框发送的内容会作为真实评论提交到 B 站。</div>
        <div><b>时间线</b>：两条文本轨、紫色滤镜轨、主视频轨和三条音频轨（人声、背景音乐、音效），音频波形自动生成；主轨点击其他片段可切换视频，点击标尺或当前片段可跳转进度。</div>
        <div><b>时间线缩放</b>：拖动时间线右侧的缩放滑块，或在时间线区域按住 <code>Ctrl</code> 滚动鼠标滚轮。</div>
        <div><b>导入时间线</b>：点击时间线工具栏的「导入时间线」，可从本机剪映草稿列表选择草稿，或手动选择草稿文件夹里的 <code>draft_content.json</code>；只替换时间线显示（轨道、片段、文字、时长按草稿显示），播放仍是当前视频，时间线结尾自动循环，视频片段画面取自当前视频，点「切回演示」恢复原演示时间线。</div>
        <div><b>轨道高度</b>：把鼠标放在左侧轨道头下边缘（两条轨道交界处），按住上下拖动可调整该轨道高度。</div>
        <div><b>登录</b>：顶栏右上角「登录」按钮会打开 B 站官方扫码登录页；登录后点击头像 →「退出登录」会直接清除本地登录 Cookie 并返回首页，不再跳转官网账号页。</div>
        <div><b>快捷键</b>：<code>Alt+Shift+D</code> 运行诊断；播放页按空格键播放 / 暂停。${DESKTOP ? '桌面调试版：<code>F12</code> 打开开发者工具；顶栏可拖动窗口、双击最大化，右上角为真实窗口控制按钮。' : ''}</div>
        <div class="jy-note">说明：本皮肤只改变页面外观；发送评论、弹幕会作用于你的真实 B 站账号。皮肤不读取 Cookie、不调用 B 站签名接口，也不绕过验证码：搜索、热门、相关推荐、评论都取自同一页面里 B 站原生页面的显示内容。</div>
      </div>
    `);
  }

  function diagText() {
    const v = getVideoEl();
    const fd = frameDoc();
    const l = state.layout || {};
    const lines = [
      '版本: v' + VERSION + ' (桌面版)',
      '模式: ' + state.mode,
      '地址: ' + location.href.slice(0, 150),
      '窗口: ' + window.innerWidth + 'x' + window.innerHeight,
      '模块大小: 左=' + (l.left || 0) + 'px 右=' + (l.right || 0) + 'px 时间线=' + (l.tl || 0) + 'px',
      '素材数: ' + state.gridItems.length + ' / 相关视频: ' + (state.videoData ? state.videoData.related.length : 0),
      'DOM: 卡片=' + document.querySelectorAll('.bili-video-card').length +
        ' 播放iframe=' + (state.frame ? '有' : '无') +
        ' 帧内播放器=' + (fd && fd.querySelector('#playerWrap') ? '有' : '无') +
        ' 帧内视频=' + (fd && fd.querySelector('#playerWrap video') ? '有' : '无'),
      '视频: ' + (v ? ('时长=' + (isFinite(v.duration) ? v.duration.toFixed(1) + 's' : '未知') +
        ' 进度=' + (v.currentTime || 0).toFixed(1) + 's ' + (v.paused ? '暂停' : '播放')) : '无'),
      '评论: ' + state.comments.list.length + ' / 总 ' + state.comments.total + (state.commentsError ? ' 错误: ' + state.commentsError : ''),
      '时间线: ' + state.timelineItems.length + ' 段 / ' + fmtClock(state.timelineTotal) + ' / 轨道 ' + document.querySelectorAll('#jy-tracks .jy-track').length + ' 条 / 缩放 ' + state.timelineZoom.toFixed(1) + 'x',
      '草稿时间线: ' + (state.imported && state.draftTimeline
        ? (state.draftTimeline.name + ' / 轨道 ' + state.draftTimeline.tracks.length + ' 条 / 片段 ' + state.draftTimeline.segCount + ' 个 / 时长 ' + fmtClock(state.draftTimeline.duration))
        : '未导入'),
      '错误: ' + (state.errors.length ? state.errors.join(' | ') : '无'),
      '最近日志:'
    ];
    const logs = state.logs.slice(-10);
    if (logs.length) logs.forEach((l) => lines.push('  ' + l));
    else lines.push('  (暂无)');
    return lines.join('\n');
  }
  function renderDiag() {
    if (!refs.diag || !state.diagOpen) return;
    const txt = diagText();
    refs.diag.innerHTML = '<div class="jy-diag-head"><span>诊断信息</span><span class="jy-diag-btns"><button id="jy-diag-copy">复制</button><button id="jy-diag-refresh">刷新</button></span></div><pre class="jy-diag-pre">' + esc(txt) + '</pre>';
    const copyBtn = refs.diag.querySelector('#jy-diag-copy');
    const refreshBtn = refs.diag.querySelector('#jy-diag-refresh');
    if (copyBtn) copyBtn.onclick = () => copyText(txt, '已复制诊断信息');
    if (refreshBtn) refreshBtn.onclick = renderDiag;
  }
  function copyText(text, okMsg) {
    const done = () => toast(okMsg || '已复制');
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.focus(); ta.select();
        document.execCommand('copy');
        ta.remove();
        done();
      } catch (e) { toast('复制失败，请手动选择文本复制'); }
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
        return;
      }
    } catch (e) { /* ignore */ }
    fallback();
  }
  function toggleDiag() {
    if (!refs.diag) return;
    state.diagOpen = !state.diagOpen;
    refs.diag.classList.toggle('open', state.diagOpen);
    if (state.diagOpen) renderDiag();
  }

  // ---------------------------------------------------------------------------
  // 标题 / favicon / 原版切换
  // ---------------------------------------------------------------------------
  const FAVICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2300C1CD'/%3E%3Cpath d='M25 19l22 13-22 13z' fill='%23fff'/%3E%3C/svg%3E";
  let titleObserver = null;
  function enforceTitle() {
    if (document.title !== APP_TITLE) document.title = APP_TITLE;
  }
  function applyChrome() {
    document.documentElement.classList.add('jy-skin');
    enforceTitle();
    if (!titleObserver) {
      titleObserver = new MutationObserver(enforceTitle);
      const t = document.querySelector('title');
      if (t) titleObserver.observe(t, { childList: true, characterData: true, subtree: true });
      else titleObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
    }
    if (!document.getElementById('jy-favicon')) {
      const link = document.createElement('link');
      link.id = 'jy-favicon';
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      link.href = FAVICON;
      (document.head || document.documentElement).appendChild(link);
    }
  }

  // ---------------------------------------------------------------------------
  // 子框架模式：同源 iframe 里的 B 站视频页只保留播放器画面，并向父页面暴露播放接口
  // ---------------------------------------------------------------------------
  const FRAME_CSS = `
  html.jy-frame-only, html.jy-frame-only body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; background: #1b1b1b !important; }
  html.jy-frame-only body > *:not([data-jy-fc-anc]):not([data-jy-fc-wrap]) { display: none !important; }
  html.jy-frame-only [data-jy-fc-anc] > *:not([data-jy-fc-anc]):not([data-jy-fc-wrap]) { display: none !important; }
  html.jy-frame-only #bilibili-player { width: 100% !important; height: 100% !important; }
  html.jy-frame-only #bilibili-player .bpx-docker { width: 100% !important; height: 100% !important; }
  /* B 站播放器会按自身逻辑给容器写内联 right/bottom 偏移，导致画面被裁切，这里强制贴齐播放器区域 */
  html.jy-frame-only #bilibili-player .bpx-player-container { position: absolute !important; left: 0 !important; top: 0 !important; right: auto !important; bottom: auto !important; width: 100% !important; height: 100% !important; transform: none !important; box-shadow: none !important; background: transparent !important; }
  html.jy-frame-only #bilibili-player .bpx-player-primary-area,
  html.jy-frame-only #bilibili-player .bpx-player-video-area,
  html.jy-frame-only #bilibili-player .bpx-player-video-perch,
  html.jy-frame-only #bilibili-player .bpx-player-video-wrap { background: transparent !important; }
  html.jy-frame-only #bilibili-player .bpx-player-video-wrap video { width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; object-fit: contain !important; }
  html.jy-frame-only #bilibili-player-placeholder { display: none !important; }
  html.jy-frame-only .bpx-player-control-wrap,
  html.jy-frame-only .bpx-player-sending-area,
  html.jy-frame-only .bpx-player-top-wrap,
  html.jy-frame-only .bpx-player-ending-wrap,
  html.jy-frame-only .bpx-player-dialog-wrap,
  html.jy-frame-only .bpx-player-tooltip-area,
  html.jy-frame-only .bpx-player-context-area,
  html.jy-frame-only .bpx-player-toast-wrap,
  html.jy-frame-only .bpx-player-state-wrap,
  html.jy-frame-only .bpx-player-mini-warp,
  html.jy-frame-only .bpx-player-mini-progress,
  html.jy-frame-only .bpx-player-mini-progress-buffer,
  html.jy-frame-only .bpx-player-mini-state,
  html.jy-frame-only .bpx-player-mini-state-play,
  html.jy-frame-only .bpx-player-mini-state-pause,
  html.jy-frame-only .bpx-player-mini-close { display: none !important; }
  html.jy-frame-only.jy-frame-cinema #bilibili-player .bpx-player-video-wrap video { object-fit: cover !important; }
  `;
  let frameAllowPlay = false;
  let frameVideo = null;
  let frameChain = [];
  let frameCmtTouched = false;

  function styleFrameNode(el, isWrap) {
    const s = el.style;
    if (isWrap) {
      const cinema = !!window.__jyCinema;
      s.setProperty('position', 'fixed', 'important');
      s.setProperty('left', '50%', 'important');
      s.setProperty('top', '50%', 'important');
      s.setProperty('transform', 'translate(-50%, -50%)', 'important');
      s.setProperty('width', cinema ? '100vw' : 'min(100vw, calc(100vh * 16 / 9))', 'important');
      s.setProperty('height', cinema ? '100vh' : 'min(100vh, calc(100vw * 9 / 16))', 'important');
      s.setProperty('max-width', 'none', 'important');
      s.setProperty('max-height', 'none', 'important');
      s.setProperty('margin', '0', 'important');
      s.setProperty('padding', '0', 'important');
      s.setProperty('background', 'transparent', 'important');
      s.setProperty('z-index', '2147483001', 'important');
      s.setProperty('display', 'block', 'important');
      s.setProperty('visibility', 'visible', 'important');
      s.setProperty('opacity', '1', 'important');
      return;
    }
    s.setProperty('position', 'fixed', 'important');
    s.setProperty('inset', '0', 'important');
    s.setProperty('width', '100%', 'important');
    s.setProperty('height', '100%', 'important');
    s.setProperty('min-width', '0', 'important');
    s.setProperty('min-height', '0', 'important');
    s.setProperty('max-width', 'none', 'important');
    s.setProperty('max-height', 'none', 'important');
    s.setProperty('margin', '0', 'important');
    s.setProperty('padding', '0', 'important');
    s.setProperty('transform', 'none', 'important');
    s.setProperty('overflow', 'visible', 'important');
    s.setProperty('background', 'transparent', 'important');
    s.setProperty('z-index', '2147483000', 'important');
    s.setProperty('display', 'block', 'important');
    s.setProperty('visibility', 'visible', 'important');
    s.setProperty('opacity', '1', 'important');
    s.setProperty('clip-path', 'none', 'important');
    s.setProperty('filter', 'none', 'important');
    s.setProperty('contain', 'none', 'important');
  }

  // 每次检查 #playerWrap 的祖先链是否变化（B 站脚本可能重建 DOM / 覆盖 class），用内联样式 + data 属性保证稳定
  function applyFrameLayout() {
    const wrap = document.querySelector('#playerWrap');
    if (!wrap) return false;
    const chain = [];
    let el = wrap;
    while (el && el !== document.body && el !== document.documentElement) {
      chain.push(el);
      el = el.parentElement;
    }
    let changed = chain.length !== frameChain.length;
    if (!changed) {
      for (let i = 0; i < chain.length; i++) { if (chain[i] !== frameChain[i]) { changed = true; break; } }
    }
    if (changed) {
      for (const n of frameChain) { try { n.removeAttribute('data-jy-fc-anc'); n.removeAttribute('data-jy-fc-wrap'); } catch (e) { /* ignore */ } }
      for (const n of chain) {
        if (n === wrap) n.setAttribute('data-jy-fc-wrap', '1');
        else n.setAttribute('data-jy-fc-anc', '1');
      }
      frameChain = chain;
    }
    for (const n of chain) styleFrameNode(n, n === wrap);
    if (!document.documentElement.classList.contains('jy-frame-ready')) document.documentElement.classList.add('jy-frame-ready');
    return true;
  }

  function frameCurrentVideo() {
    if (frameVideo && frameVideo.isConnected) return frameVideo;
    const v = document.querySelector('#playerWrap video');
    if (v) frameVideo = v;
    return v || null;
  }

  function ensureFrameStyle() {
    try {
      const rootEl = document.documentElement;
      if (!rootEl) return false;
      if (!document.getElementById('jy-frame-style')) {
        const st = document.createElement('style');
        st.id = 'jy-frame-style';
        st.textContent = FRAME_CSS;
        (document.head || rootEl).appendChild(st);
      }
      rootEl.classList.add('jy-frame-only');
      return true;
    } catch (e) { return false; }
  }

  let frameNotified = false;
  function notifyFrameReady() {
    if (frameNotified) return;
    if (!window.__jyFrame || !window.__jyFrame.ready()) return;
    frameNotified = true;
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage({ jy: 'frame-ready' }, '*');
    } catch (e) { /* ignore */ }
  }

  function initFrameMode() {
    ensureFrameStyle();
    const tickFrame = () => {
      try {
        ensureFrameStyle();
        applyFrameLayout();
        const v = document.querySelector('#playerWrap video');
        if (v) {
          if (frameVideo !== v) {
            frameVideo = v;
            v.addEventListener('play', () => { if (!frameAllowPlay) { try { v.pause(); } catch (e) { /* ignore */ } } });
          }
          if (!frameAllowPlay && !v.paused) { try { v.pause(); } catch (e) { /* ignore */ } }
        }
        if (!frameCmtTouched) { try { if (commentHost()) frameCmtTouched = true; } catch (e) { /* ignore */ } }
        notifyFrameReady();
      } catch (e) { /* ignore */ }
    };
    tickFrame();
    const timer = setInterval(tickFrame, 150);
    setTimeout(() => clearInterval(timer), 600000);
    window.__jySetCinema = (on) => {
      window.__jyCinema = !!on;
      document.documentElement.classList.toggle('jy-frame-cinema', !!on);
    };
    // 播放画面里的 Ctrl+滚轮缩放、Esc 退出全屏：iframe 内的滚轮/按键不会冒泡到外壳，这里转发给父页面
    document.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      try { window.parent.postMessage({ jy: 'video-zoom', deltaY: e.deltaY, x: e.clientX, y: e.clientY }, '*'); } catch (err) { /* ignore */ }
    }, { passive: false, capture: true });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        try { window.parent.postMessage({ jy: 'exit-cinema' }, '*'); } catch (err) { /* ignore */ }
        return;
      }
      // 焦点在视频子框架内时，空格键同样播放 / 暂停（接管后阻止 B 站原生播放器重复响应）
      if ((e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const t = e.target;
        const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a'
          || (t && t.isContentEditable) || (t && t.closest && t.closest('[role="button"]'))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        frameAllowPlay = true;
        const v = frameCurrentVideo();
        if (!v) return;
        if (v.paused) {
          const p = v.play();
          if (p && p.catch) p.catch(() => {});
        } else {
          try { v.pause(); } catch (err) { /* ignore */ }
        }
      }
    }, true);
    window.__jyFrame = {
      ready() {
        const rootEl = document.documentElement;
        if (!rootEl || !rootEl.classList.contains('jy-frame-ready') || !rootEl.classList.contains('jy-frame-only')) return false;
        const v = frameCurrentVideo();
        return !!(v && v.readyState >= 1 && isFinite(v.duration) && v.duration > 0);
      },
      data() {
        const v = frameCurrentVideo();
        const d = collectVideo();
        d.duration = v && isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
        d.currentHref = normalizeVideoHref(location.href);
        return d;
      },
      video() { return frameCurrentVideo(); },
      play() {
        frameAllowPlay = true;
        const v = frameCurrentVideo();
        if (v) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
      },
      pause() {
        frameAllowPlay = false;
        const v = frameCurrentVideo();
        if (v) { try { v.pause(); } catch (e) { /* ignore */ } }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 登录页：加一个常驻「关闭登录页 / 返回首页」按钮，不想登录时无需关闭整个软件
  // ---------------------------------------------------------------------------
  function initLoginExit() {
    const LOGIN_EXIT_CSS = `
    .jy-login-exit { position: fixed; right: 18px; top: 14px; z-index: 2147483647; height: 34px; display: flex; align-items: center; gap: 6px; padding: 0 14px; border-radius: 5px; border: 1px solid #464646; background: #2b2b2b; color: #e8e8e8; font: 13px "Microsoft YaHei", "PingFang SC", sans-serif; cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,.45); }
    .jy-login-exit:hover { background: #363636; border-color: #00c1cd; color: #fff; }
    `;
    const add = () => {
      if (document.getElementById('jy-login-exit')) return;
      const head = document.head || document.documentElement;
      const parent = document.body || document.documentElement;
      if (!head || !parent) return;
      let st = document.getElementById('jy-login-exit-style');
      if (!st) {
        st = document.createElement('style');
        st.id = 'jy-login-exit-style';
        st.textContent = LOGIN_EXIT_CSS;
        head.appendChild(st);
      }
      const btn = document.createElement('button');
      btn.id = 'jy-login-exit';
      btn.className = 'jy-login-exit';
      btn.type = 'button';
      btn.title = '取消登录，返回剪映专业版首页';
      btn.textContent = '× 关闭登录页';
      btn.addEventListener('click', () => { location.href = 'https://www.bilibili.com/'; });
      parent.appendChild(btn);
    };
    add();
    let tries = 0;
    const t = setInterval(() => { add(); if (++tries > 30) clearInterval(t); }, 300);
  }
  if (mode === 'login') {
    initLoginExit();
    return;
  }

  if (IS_FRAME) {
    if (mode === 'video') {
      initFrameMode();
      window.__jyComments = commentsBridge();
    } else if (mode === 'search') {
      initListFrame('search');
    } else if (mode === 'list') {
      initListFrame('list');
    } else if (mode === 'home') {
      initListFrame('home');
    }
    return;
  }

  // 同源视频子框架转发的手势：Ctrl+滚轮缩放播放画面、Esc 退出全屏
  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.jy !== 'video-zoom' && d.jy !== 'exit-cinema') return;
    const f = document.querySelector('iframe.jy-frame');
    if (!f || ev.source !== f.contentWindow) return;
    if (d.jy === 'video-zoom') {
      const dy = Number(d.deltaY) || 0;
      if (!dy) return;
      setVideoZoom(state.videoZoom * (dy < 0 ? 1.1 : 1 / 1.1), { x: Number(d.x) || 0, y: Number(d.y) || 0 });
    } else if (state.cinema) {
      setCinema(false);
    }
  });

  // ---------------------------------------------------------------------------
  // 键盘
  // ---------------------------------------------------------------------------
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.cinema) {
      e.preventDefault();
      setCinema(false);
      return;
    }
    if (e.altKey && e.shiftKey && e.code === 'KeyD') {
      e.preventDefault();
      toggleDiag();
      return;
    }
    // 防止原版页面被键盘方向键/空格/翻页键滚动（不影响播放器快捷键）
    const t = e.target;
    const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
    // 播放页空格键播放 / 暂停：视频在 iframe 里，焦点在外壳时由外壳统一转发
    if (e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space') {
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const interactive = tag === 'button' || tag === 'a' || (t && t.closest && t.closest('[role="button"]'));
        if (!interactive) {
          e.preventDefault();
          if (state.mode === 'video' && !document.querySelector('.jy-mask')) onPlayClick();
        }
      }
      return;
    }
    if (['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].indexOf(e.key) >= 0) {
      if (!e.altKey && !e.ctrlKey && !e.metaKey) e.preventDefault();
    }
  }, true);

  // ---------------------------------------------------------------------------
  // 初始化
  // ---------------------------------------------------------------------------
  async function init() {
    try { localStorage.removeItem(STORE_ORIGINAL); } catch (e) { /* ignore */ }
    if (mode === 'video') {
      // 直接打开视频链接（如登录后跳回）：先搭好外壳，再在监视器里用 iframe 载入视频
      await waitFor(() => document.body && document.documentElement, 5000, 50);
      buildShell();
      applyChrome();
      hideBoot();
      refreshLoginState();
      setRightTab('text');
      refs.preview.innerHTML = '<div class="jy-preview-empty">正在加载视频…</div>';
      await openVideo(location.href);
    } else {
      const cards = await waitFor(() => {
        const list = collectCards();
        return list.length ? list : null;
      }, 12000, 400);
      if (!cards) { addLog('等待推荐卡片超时，保留原页面', 'error'); hideBoot(); return; }
      addLog((mode === 'search' ? '搜索页' : '首页') + '采集: 素材=' + cards.length);
      buildShell();
      applyChrome();
      hideBoot();
      refreshLoginState();
      if (mode === 'search') {
        const kw = (new URLSearchParams(location.search).get('keyword') || '').trim();
        state.keyword = kw;
        refs.searchInput.value = kw;
        renderSearch(cards, kw || '搜索');
        setRightTab('text');
      } else {
        await cachePartition('home', cards);
        renderHome(cards);
        setRightTab('text');
        // 后台预加载其余小分区的预览图与播放链接，点击时直接显示缓存
        preloadAllPartitions();
      }
    }
    addLog('v' + VERSION + ' 已启用，模式=' + mode + '（桌面版）');
  }

  init().catch((e) => { logErr(e); hideBoot(); });
})();
