/* 修复 VS Code Web 欢迎页「Open Folder」点击报错。
 *
 * 官方预编译产物（workbench.web.main.internal.js）里 pickFolderAndOpen 对
 * file schema 直接 throw「Can't open folders, try adding a folder to the
 * workspace instead.」——原生 showDirectoryPicker 分支被砍掉了。不动下载产物
 * （否则下次 install-web 覆盖），这里用捕获阶段的 click 拦截把该入口改道到
 * workbench.action.addRootFolder。后者走完整的 showOpenDialog 分支，能正常
 * 调起系统目录选择器并挂载为工作区根目录。
 *
 * 覆盖入口：欢迎页 watermark 按钮、File 菜单、命令面板鼠标点击条目。
 */
(function () {
  'use strict';

  var MOD_URL = null;
  var commandsCache = null;
  var cmdPromise = null;

  function moduleUrl() {
    if (MOD_URL) return MOD_URL;
    var meta = document.getElementById('vscode-workbench-web-base-url');
    var base = meta && meta.getAttribute('data-settings');
    if (!base) base = new URL('../', location.href).href.replace(/\/$/, '');
    MOD_URL = new URL('out/vs/workbench/workbench.web.main.internal.js', base + '/').href;
    return MOD_URL;
  }

  // 页面加载即预取 commands，避免点击时才异步 import 导致用户手势过期。
  function prefetch() {
    if (cmdPromise) return cmdPromise;
    cmdPromise = import(moduleUrl()).then(function (m) {
      commandsCache = m.commands;
      badge('ready');
      return m.commands;
    }).catch(function (e) {
      badge('cmd-load-fail: ' + (e && e.message || e));
      throw e;
    });
    return cmdPromise;
  }

  function runAddRootFolder() {
    if (commandsCache) {
      // 同步执行，保住 transient user activation —— showDirectoryPicker 必须有用户手势。
      try {
        badge('exec addRootFolder');
        var p = commandsCache.executeCommand('workbench.action.addRootFolder');
        if (p && p.then) p.catch(function (e) { badge('exec-fail: ' + (e && e.message || e)); });
      } catch (e) {
        badge('exec-throw: ' + (e && e.message || e));
      }
      return;
    }
    prefetch().then(function (commands) {
      badge('exec(async) addRootFolder');
      return commands.executeCommand('workbench.action.addRootFolder');
    }).catch(function (e) {
      badge('async-fail: ' + (e && e.message || e));
    });
  }

  // 右下角诊断角标：脚本是否在跑、卡在哪一步，用户一眼可见。
  var badgeEl = null;
  function badge(msg) {
    window.__ftcOpenFolderLog = (window.__ftcOpenFolderLog || []).concat(String(msg));
    if (!badgeEl) {
      badgeEl = document.createElement('div');
      badgeEl.id = 'ftc-openfolder-badge';
      badgeEl.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483000;' +
        'max-width:340px;padding:4px 8px;border-radius:3px;font:11px Consolas,monospace;' +
        'background:rgba(0,0,0,.78);color:#dcdcaa;pointer-events:none;opacity:.85;';
      (document.body || document.documentElement).appendChild(badgeEl);
    }
    var recent = window.__ftcOpenFolderLog.slice(-3);
    badgeEl.textContent = 'FTC OF: ' + recent.join(' | ');
  }

  function isOpenFolderAction(el) {
    if (!el || !el.closest) return false;
    var label = (el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '');
    // 覆盖 Open Folder / Open a folder（Welcome Recent 里的措辞）/ Open Folder...
    return /open\s+(a\s+)?folder/i.test(label);
  }

  function onCaptureClick(ev) {
    var t = ev.target;
    if (!t) return;
    // 记录每个点到的元素，便于定位为什么没命中（用户环境诊断）。
    var rawText = (t.textContent || '').trim().slice(0, 40);
    var rawAria = t.getAttribute && (t.getAttribute('aria-label') || '');
    if (/folder/i.test(rawText + ' ' + rawAria)) badge('hit:' + t.tagName + ':' + (rawAria || rawText));
    // 不限制标签类型：Welcome 的 open a folder 可能是 <a>/<button>/<span>。
    // 从点击目标往上找最近一个命中关键词的可点击祖先。
    var action = null;
    var node = t;
    for (var i = 0; node && i < 5; i++, node = node.parentElement) {
      if (node.nodeType === 1 && isOpenFolderAction(node)) { action = node; break; }
    }
    if (!action) return;
    var label = (action.getAttribute('aria-label') || '') + ' ' + (action.textContent || '');
    if (/open folder settings/i.test(label) || /add folder to workspace/i.test(label)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    window.__ftcOpenFolderFixed = (window.__ftcOpenFolderFixed || 0) + 1;
    badge('clicked #' + window.__ftcOpenFolderFixed);
    runAddRootFolder();
  }

  function start() {
    // hook console.error：VS Code 原生抛错时把信号写进角标，用户点一次就能看清链路。
    var origError = console.error;
    console.error = function () {
      var msg = Array.prototype.map.call(arguments, function (a) { return String(a); }).join(' ');
      if (/can't open folders/i.test(msg)) badge('NATIVE-ERR');
      return origError.apply(console, arguments);
    };
    document.addEventListener('click', onCaptureClick, true);
    badge('loaded');
    prefetch();
  }

  window.FTCOpenFolderFix = {
    get count() { return window.__ftcOpenFolderFixed || 0; },
    get log() { return window.__ftcOpenFolderLog || []; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
