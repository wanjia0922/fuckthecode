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

  // 只认元素"自身"的动作标签，绝不读容器 textContent —— 否则任何嵌在
  // "No Folder Opened / Open Folder" 说明面板里的控件都会被误伤（设置按钮等）。
  function isRecentEntry(el) {
    // Welcome 的 Recent 项 aria-label 是 "Open folder <name> with path <path>"，
    // 点击它应该打开历史工作区，而不是重新选文件夹。
    var aria = el && el.getAttribute ? (el.getAttribute('aria-label') || '') : '';
    if (/\bwith path\b/i.test(aria)) return true;
    return !!(el && el.closest && el.closest('.recently-opened li'));
  }

  function isOpenFolderAction(el) {
    if (!el || el.nodeType !== 1) return false;
    var aria = el.getAttribute('aria-label') || '';
    if (isRecentEntry(el)) return false;
    if (/open folder settings/i.test(aria) || /add folder to workspace/i.test(aria)) return false;
    // 自身 aria-label 以 Open Folder / Open a folder 开头即可（允许快捷键后缀等）。
    // 已排除 Settings / Add Folder to Workspace，不会误伤设置类入口。
    if (/^open\s+(a\s+)?folder\b/i.test(aria.trim())) return true;
    // 无 aria-label 时看元素自身可见文本。允许按钮内含 span（VS Code 常这样渲染），
    // 但文本必须短且整体就是 Open Folder —— 避免匹配到包着多个控件的容器。
    if (!aria) {
      var text = (el.textContent || '').trim();
      if (text.length <= 60 && /^open\s+(a\s+)?folder(\s*\.\.\.)?$/i.test(text)) return true;
    }
    return false;
  }

  function onCaptureClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    // 从点击目标往上找最近的"按钮级"元素：只看 a/button/[role=button]/菜单项，
    // 且必须自身动作标签命中。找到普通容器就停，不继续往上层爬。
    var action = null;
    var node = t;
    for (var i = 0; node && node.nodeType === 1 && i < 8; i++, node = node.parentElement) {
      var aria = node.getAttribute('aria-label') || '';
      // 先做宽匹配：元素自身 aria-label 命中即可，不限制标签类型。
      // 这样侧边栏 <button>、Welcome <a>、菜单 <li> 都能覆盖。
      if (aria && /^open\s+(a\s+)?folder\b/i.test(aria) &&
          !/open folder settings/i.test(aria) && !/add folder to workspace/i.test(aria) &&
          !isRecentEntry(node)) {
        action = node; break;
      }
      // 再按按钮级元素 + 自身短文本匹配（无 aria-label 的 monaco-button）。
      var isAction = /^(A|BUTTON|LI)$/.test(node.tagName) ||
        node.getAttribute('role') === 'button' ||
        node.classList.contains('action-label') ||
        node.classList.contains('monaco-list-row') ||
        node.classList.contains('monaco-button');
      if (isAction && isOpenFolderAction(node)) { action = node; break; }
      // 遇到带 aria-label 的其它动作按钮就停，避免误伤设置等入口。
      if (aria && /^(A|BUTTON)$/.test(node.tagName)) break;
    }
    if (!action) return;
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
