(function () {
  'use strict';

  var KEY = 'ftc.remote';
  var LOCALE = { enabled: false, url: '', token: '', label: '' };

  var el = {
    statusText: document.getElementById('statusText'),
    statusDot: document.getElementById('statusDot'),
    remoteCard: document.getElementById('remoteCard'),
    offlineCard: document.getElementById('offlineCard'),
    remoteFoot: document.getElementById('remoteFoot'),
    offlineFoot: document.getElementById('offlineFoot'),
    swState: document.getElementById('swState'),
    workspaceList: document.getElementById('workspaceList'),
    settingsToggle: document.getElementById('settingsToggle'),
    settingsForm: document.getElementById('settingsForm'),
    settingsArrow: document.getElementById('settingsArrow'),
    remoteUrl: document.getElementById('remoteUrl'),
    remoteToken: document.getElementById('remoteToken'),
    clearRemote: document.getElementById('clearRemote'),
    reloadBtn: document.getElementById('reloadBtn')
  };

  function readLocal() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      return obj && typeof obj === 'object' ? obj : null;
    } catch (e) { return null; }
  }

  function writeLocal(cfg) {
    localStorage.setItem(KEY, JSON.stringify(cfg));
  }

  function clearLocal() {
    localStorage.removeItem(KEY);
  }

  // 配置优先级：本地覆盖 > config.json > 默认
  async function resolveConfig() {
    var base = LOCALE;
    try {
      var res = await fetch('./config.json', { cache: 'no-store' });
      if (res.ok) {
        var file = await res.json();
        if (file && file.remote) {
          base = {
            enabled: !!file.remote.enabled,
            url: String(file.remote.url || ''),
            token: String(file.remote.token || ''),
            label: String(file.remote.label || '远程 code-server')
          };
        }
      }
    } catch (e) { /* 静态配置缺失时退回本地配置 */ }

    var local = readLocal();
    if (local) {
      // 本地显式覆盖了 url（含空串表示故意清除）
      if (typeof local.url === 'string') {
        base.url = local.url;
        base.enabled = local.url.length > 0;
      }
      if (typeof local.token === 'string') base.token = local.token;
      if (typeof local.label === 'string') base.label = local.label;
    }
    return base;
  }

  async function checkOfflineEntry() {
    // 断网时 HEAD 请求不会走 SW 缓存（SW 只处理 GET），
    // 所以用 GET + cache-only 判断：缓存里有就算就绪。
    try {
      var res = await fetch('./vscode/index.html', { method: 'GET', cache: 'only-if-cached', mode: 'same-origin' });
      if (res.ok) return true;
    } catch (e) { /* 继续尝试网络 */ }
    try {
      var res2 = await fetch('./vscode/index.html', { method: 'HEAD' });
      return res2.ok;
    } catch (e) { return false; }
  }

  function buildRemoteUrl(cfg) {
    var url = cfg.url.trim();
    if (!url) return '';
    if (cfg.token) {
      var u;
      try { u = new URL(url, location.href); }
      catch (e) { return url; }
      u.searchParams.set('token', cfg.token);
      return u.toString();
    }
    return url;
  }

  function goRemote(cfg) {
    var url = buildRemoteUrl(cfg);
    if (!url) return;
    // 用替换而非新窗口，避免 PWA 独立窗口内出现双层标题栏
    location.assign(url);
  }

  function goOffline() {
    location.assign('./vscode/index.html');
  }

  function setStatus(text, cls) {
    el.statusText.textContent = text;
    el.statusDot.className = 'dot' + (cls ? ' ' + cls : '');
  }

  async function render() {
    if (window.FTCWorkspace) window.FTCWorkspace.renderList(el.workspaceList);
    var cfg = await resolveConfig();
    var hasRemote = cfg.enabled && !!cfg.url.trim();
    var offlineOk = await checkOfflineEntry();

    el.remoteUrl.value = cfg.url;
    el.remoteToken.value = cfg.token;

    el.remoteCard.disabled = !hasRemote;
    el.remoteFoot.textContent = hasRemote ? cfg.url : '未配置远程地址 — 在下方填写';

    el.offlineCard.disabled = !offlineOk;
    el.offlineFoot.textContent = offlineOk
      ? './vscode/index.html 就绪'
      : '缺少本地资源 — 运行 npm run build 放入 VS Code Web 产物';

    if (hasRemote) {
      setStatus('已配置远程：' + (cfg.label || 'code-server') + ' — 点击左卡连接', 'remote');
    } else if (offlineOk) {
      setStatus('未配置远程 — 将使用本地离线模式', 'offline');
    } else {
      setStatus('远程未配置且本地资源缺失 — 请先构建', 'warn');
    }

    if ('serviceWorker' in navigator) {
      try {
        var reg = await navigator.serviceWorker.getRegistration();
        el.swState.textContent = 'Service Worker: ' + (reg ? '已激活' : '未注册（离线不可用）');
      } catch (e) {
        el.swState.textContent = 'Service Worker: 检测失败';
      }
    } else {
      el.swState.textContent = 'Service Worker: 浏览器不支持';
    }
  }

  el.settingsToggle.addEventListener('click', function () {
    var open = el.settingsForm.hidden;
    el.settingsForm.hidden = !open;
    el.settingsToggle.setAttribute('aria-expanded', String(open));
    el.settingsArrow.textContent = open ? '▴' : '▾';
  });

  el.settingsForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var url = el.remoteUrl.value.trim();
    var token = el.remoteToken.value.trim();
    if (url && !/^https?:\/\//i.test(url)) {
      setStatus('地址必须以 http:// 或 https:// 开头', 'warn');
      return;
    }
    writeLocal({ enabled: !!url, url: url, token: token, label: '' });
    setStatus('已保存 — 重新检测中…', '');
    render();
  });

  el.clearRemote.addEventListener('click', function () {
    clearLocal();
    el.remoteUrl.value = '';
    el.remoteToken.value = '';
    setStatus('已清除本地远程配置 — 重新检测中…', '');
    render();
  });

  el.remoteCard.addEventListener('click', function () {
    resolveConfig().then(function (cfg) { goRemote(cfg); });
  });

  el.offlineCard.addEventListener('click', function () {
    goOffline();
  });

  el.reloadBtn.addEventListener('click', render);

  // 默认停留在选择页，让用户能明确看到「远程 / 离线」两个按钮。
  // 需要自动进入时用 ?auto=1（或入口页的卡片点击）。
  async function autoRoute() {
    var params = new URLSearchParams(location.search);
    if (params.get('auto') !== '1') return;

    var cfg = await resolveConfig();
    if (cfg.enabled && cfg.url.trim()) {
      goRemote(cfg);
      return;
    }
    var offlineOk = await checkOfflineEntry();
    if (offlineOk) goOffline();
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function (err) {
        console.warn('[FTC] SW 注册失败:', err);
      });
    });
  }

  registerSW();
  render();
  autoRoute();
})();
