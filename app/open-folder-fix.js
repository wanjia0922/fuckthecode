/* 修复 VS Code Web 欢迎页「Open Folder」点击报错。
 *
 * 官方预编译产物（workbench.web.main.internal.js）里 pickFolderAndOpen 对
 * file schema 直接 throw「Can't open folders, try adding a folder to the
 * workspace instead.」——原生 showDirectoryPicker 分支被砍掉了。不动下载产物
 * （否则下次 install-web 覆盖），这里用捕获阶段的 click 拦截把该入口改道到
 * workbench.action.addRootFolder。后者走完整的 showOpenDialog 分支，能正常
 * 调起系统目录选择器并挂载为工作区根目录。
 *
 * 覆盖入口：
 *  - 欢迎页 watermark 的「Open Folder」按钮（aria-label 含 Open Folder）
 *  - File 菜单里标签为 Open Folder... 的原生 action
 *  - 命令面板里同样标签的 quick-input 项（点击时）
 */
(function () {
  'use strict';

  var MOD_URL = null;
  var cmdPromise = null;

  function moduleUrl() {
    if (MOD_URL) return MOD_URL;
    var meta = document.getElementById('vscode-workbench-web-base-url');
    var base = meta && meta.getAttribute('data-settings');
    if (!base) base = new URL('../', location.href).href.replace(/\/$/, '');
    MOD_URL = new URL('out/vs/workbench/workbench.web.main.internal.js', base + '/').href;
    return MOD_URL;
  }

  function runAddRootFolder() {
    if (!cmdPromise) cmdPromise = import(moduleUrl()).then(function (m) { return m.commands; });
    cmdPromise.then(function (commands) {
      return commands.executeCommand('workbench.action.addRootFolder');
    }).catch(function (e) {
      console.warn('[FTC] Open Folder 改道失败', e);
    });
  }

  // 判断一个可点击元素是不是「Open Folder」入口。用 aria-label 和文本兜底，
  // 避免依赖 VS Code 内部 class 名（版本升级会变）。
  function isOpenFolderAction(el) {
    if (!el || !el.closest) return false;
    var label = (el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '');
    return /open folder/i.test(label);
  }

  function onCaptureClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    // watermark：a.watermark-entry；菜单/quick input：.action-label / .monaco-list-row
    var action = t.closest('a.watermark-entry, a.action-label, .action-menu-item, .monaco-list-row');
    if (!action || !isOpenFolderAction(action)) return;
    // 只拦真正会触发 workbench.action.files.openFolder 的入口，别误伤
    // 「Open Folder Settings」「Add Folder to Workspace」这类同名前缀项。
    var label = (action.getAttribute('aria-label') || '') + ' ' + (action.textContent || '');
    if (/open folder settings/i.test(label) || /add folder to workspace/i.test(label)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    window.__ftcOpenFolderFixed = (window.__ftcOpenFolderFixed || 0) + 1;
    runAddRootFolder();
  }

  function start() {
    // 捕获阶段先于 VS Code 的委托监听，能在命令执行前掐掉原生 handler。
    document.addEventListener('click', onCaptureClick, true);

    // 键盘快捷键 Ctrl+K Ctrl+O 是 chord，VS Code 的 keybinding 服务不经过 DOM  click。
    // 无法从 ESM 导出的 commands 覆盖命令（只有 executeCommand），所以这里不拦快捷键；
    // watermark 按钮和菜单是用户主路径。命令面板用鼠标点条目时走上面的 click 拦截。
  }

  window.FTCOpenFolderFix = {
    get count() { return window.__ftcOpenFolderFixed || 0; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
