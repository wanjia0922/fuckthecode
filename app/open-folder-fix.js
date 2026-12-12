/* 修复 VS Code Web 欢迎页「Open Folder」点击报错。
 *
 * 官方预编译产物（workbench.web.main.internal.js）里 pickFolderAndOpen 对
 * file schema 直接 throw「Can't open folders, try adding a folder to the
 * workspace instead.」——原生 showDirectoryPicker 分支被砍掉了。不动下载产物
 * （否则下次 install-web 覆盖），这里用捕获阶段的 click 拦截把该入口改道到
 * workbench.action.addRootFolder。后者走完整的 showOpenDialog 分支，能正常
 * 调起系统目录选择器并挂载为工作区根目录。
 *
 * 覆盖入口：欢迎页 watermark 按钮、Welcome Recent 的 open a folder、File 菜单、
 * 命令面板鼠标点击条目。键盘快捷键走 VS Code 内部 keybinding，不经过 DOM click，
 * 不在覆盖范围。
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
    if (!cmdPromise) {
      cmdPromise = import(moduleUrl()).then(function (m) {
        commandsCache = m.commands;
        return m.commands;
      });
    }
    return cmdPromise;
  }

  function runAddRootFolder() {
    if (commandsCache) {
      // 同步执行，保住 transient user activation —— showDirectoryPicker 必须有用户手势。
      try {
        var p = commandsCache.executeCommand('workbench.action.addRootFolder');
        if (p && p.catch) p.catch(function () {});
      } catch (e) { /* 命令服务异常时不阻塞用户 */ }
      return;
    }
    prefetch().then(function (commands) {
      return commands.executeCommand('workbench.action.addRootFolder');
    }).catch(function () {});
  }

  function isOpenFolderAction(el) {
    var label = (el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '');
    // 覆盖 Open Folder / Open a folder（Welcome Recent 措辞）/ Open Folder...
    return /open\s+(a\s+)?folder/i.test(label);
  }

  function onCaptureClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    // 从点击目标往上找最近一个命中关键词的祖先，不依赖具体标签或 class。
    var action = null;
    var node = t;
    for (var i = 0; node && i < 5; i++, node = node.parentElement) {
      if (node.nodeType === 1 && isOpenFolderAction(node)) { action = node; break; }
    }
    if (!action) return;
    var label = (action.getAttribute('aria-label') || '') + ' ' + (action.textContent || '');
    // 别误伤 Open Folder Settings / Add Folder to Workspace 这类同名前缀项。
    if (/open folder settings/i.test(label) || /add folder to workspace/i.test(label)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    window.__ftcOpenFolderFixed = (window.__ftcOpenFolderFixed || 0) + 1;
    runAddRootFolder();
  }

  function start() {
    // 捕获阶段先于 VS Code 的委托监听，能在命令执行前掐掉原生 handler。
    document.addEventListener('click', onCaptureClick, true);
    prefetch();
  }

  window.FTCOpenFolderFix = {
    get count() { return window.__ftcOpenFolderFixed || 0; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
