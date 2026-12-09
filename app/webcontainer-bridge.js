/* 把 WebContainer 的 Node.js 运行时接进当前 VS Code Web 编辑器。
 *
 * 形态：
 *  - 状态栏「Run TS/JS」按钮 / File 菜单项 / Ctrl+Alt+R / 命令 ftc.runInWebContainer
 *  - 当前编辑器内容 → 临时 VFS → node 执行 → 面板输出
 *  - TS 优先用 Node 24 自带类型擦除，失败再回退到 npm + tsx
 *
 * 边界（当前分支是实验原型）：
 *  - WebContainer 的 VFS 与 VS Code 工作区不是同一个文件系统，只同步「当前编辑器内容」
 *  - 首次 boot 要从 StackBlitz CDN 拉运行时，需要联网
 *  - 不支持需要原生 .node 插件 / 真实 socket 的项目
 */
(function () {
  'use strict';

  var STYLE_ID = 'ftc-wc-style';
  var PANEL_ID = 'ftc-wc-panel';
  var STATUS_ID = 'ftc-wc-run';
  var ITEM_ATTR = 'data-ftc-wc-run';
  var TAB_ATTR = 'data-ftc-wc-tab-run';
  var PANEL_TAB_ATTR = 'data-ftc-wc-panel-tab';
  var SEP_ATTR = 'data-ftc-wc-sep';

  var wc = null;
  var bootPromise = null;
  var currentProcess = null;
  var serverHook = false;
  var commandsPromise = null;

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function moduleUrl() {
    var meta = document.getElementById('vscode-workbench-web-base-url');
    var base = meta && meta.getAttribute('data-settings');
    if (!base) base = new URL('../', location.href).href.replace(/\/$/, '');
    return new URL('out/vs/workbench/workbench.web.main.internal.js', base + '/').href;
  }

  function getCommands() {
    if (!commandsPromise) commandsPromise = import(moduleUrl()).then(function (m) { return m.commands; });
    return commandsPromise;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
      '.panel .content #' + PANEL_ID + '{',
      '  position:absolute;inset:0;display:flex;flex-direction:column;z-index:30;',
      '  background:var(--vscode-panel-background,var(--vscode-editor-background,#1e1e1e));',
      '  color:var(--vscode-foreground,#cccccc);',
      '  border-top:1px solid var(--vscode-panel-border,var(--vscode-editorWidget-border,#454545));',
      '  font:12px var(--vscode-font-family,inherit);overflow:hidden;',
      '}',
      '.panel .content #' + PANEL_ID + '.hidden{display:none;}',
      '.panel .composite-bar li[' + PANEL_TAB_ATTR + '] .action-label{',
      '  color:var(--vscode-panelTitle-activeForeground,var(--vscode-foreground)) !important;',
      '}',
      '#' + PANEL_ID + ' .ftc-wc-head{',
      '  display:flex;align-items:center;gap:6px;padding:6px 10px;',
      '  background:var(--vscode-editorGroupHeader-tabsBackground,var(--vscode-titleBar-activeBackground,#252526));',
      '  border-bottom:1px solid var(--vscode-panel-border,var(--vscode-editorWidget-border,#454545));',
      '}',
      '#' + PANEL_ID + ' .ftc-wc-title{flex:1;font-weight:600;letter-spacing:.3px;}',
      '#' + PANEL_ID + ' button{',
      '  border:0;border-radius:2px;padding:3px 9px;cursor:pointer;font:inherit;',
      '  color:var(--vscode-button-foreground,#fff);',
      '  background:var(--vscode-button-background,#0e639c);',
      '}',
      '#' + PANEL_ID + ' button.secondary{',
      '  color:var(--vscode-button-secondaryForeground,#ccc);',
      '  background:var(--vscode-button-secondaryBackground,#3a3d41);',
      '}',
      '#' + PANEL_ID + ' button:disabled{opacity:.45;cursor:default;}',
      '#' + PANEL_ID + ' .ftc-wc-out{flex:1;margin:0;padding:10px 12px;overflow:auto;',
      '  white-space:pre-wrap;word-break:break-word;',
      '  font:12px/1.5 var(--vscode-editor-font-family,Consolas,monospace);}',
      '#' + PANEL_ID + ' .ftc-wc-out a{color:var(--vscode-textLink-foreground,#4fc1ff);}',
      '#' + STATUS_ID + '{',
      '  display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border:0;',
      '  background:transparent;cursor:pointer;font:inherit;font-size:12px;',
      '  color:var(--vscode-statusBar-foreground,var(--vscode-foreground));',
      '}',
      '#' + STATUS_ID + ':hover{background:var(--vscode-statusBarItem-hoverBackground,rgba(255,255,255,.12));}',
      '.editor-actions a.ftc-wc-tab-run{color:var(--vscode-icon-foreground,var(--vscode-foreground)) !important;',
      '  font-size:14px;line-height:1;}',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item),',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item) .action-label,',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item) .menu-item-check,',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item) .submenu-indicator{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:none !important;',
      '  border-color:transparent !important;',
      '}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function ensurePanel() {
    ensureStyle();
    var p = document.getElementById(PANEL_ID);
    if (p) return p;
    p = document.createElement('div');
    p.id = PANEL_ID;
    p.className = 'hidden';
    p.innerHTML = [
      '<div class="ftc-wc-head">',
      '  <span class="ftc-wc-title">WebContainer 输出</span>',
      '  <button type="button" data-act="run">运行</button>',
      '  <button type="button" data-act="stop" class="secondary" disabled>停止</button>',
      '  <button type="button" data-act="clear" class="secondary">清空</button>',
      '  <button type="button" data-act="close" class="secondary">×</button>',
      '</div>',
      '<pre class="ftc-wc-out">WebContainer 尚未启动。点「运行」开始。</pre>'
    ].join('');
    var host = document.querySelector('.panel .content') || document.querySelector('.monaco-workbench') || document.body;
    host.appendChild(p);

    p.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'run') run();
      else if (act === 'stop') stop();
      else if (act === 'clear') out('');
      else if (act === 'close') p.classList.add('hidden');
    });
    return p;
  }

  // togglePanel 会重建 composite-bar，之前注入的标签会被冲掉。每次 show 时补齐。
  function ensurePanelTab() {
    var p = document.getElementById(PANEL_ID);
    var tabList = document.querySelector('.panel .composite-bar ul[aria-label="Active View Switcher"]');
    if (!p || !tabList || tabList.querySelector('[' + PANEL_TAB_ATTR + ']')) return;
    var tab = document.createElement('li');
    tab.className = 'action-item';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('tabindex', '-1');
    tab.setAttribute(PANEL_TAB_ATTR, '1');
    tab.innerHTML = '<a class="action-label" aria-label="WebContainer Output">WebContainer</a>' +
      '<div class="active-item-indicator"><div class="tab-connected-edge"></div></div>' +
      '<span class="tab-divider"></span>';
    tab.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      showPanel();
    });
    tabList.appendChild(tab);
    tabList.addEventListener('click', function (ev) {
      if (!ev.target.closest('[' + PANEL_TAB_ATTR + ']')) p.classList.add('hidden');
    }, true);
  }

  function activatePanelTab() {
    var tab = document.querySelector('[' + PANEL_TAB_ATTR + ']');
    if (!tab) return;
    Array.prototype.forEach.call(tab.parentElement.querySelectorAll('li.action-item'), function (li) {
      li.classList.remove('checked');
      li.setAttribute('aria-selected', 'false');
      var a = li.querySelector('.action-label');
      if (a) a.style.removeProperty('color');
    });
    tab.classList.add('checked');
    tab.setAttribute('aria-selected', 'true');
  }

  function showPanel() {
    var p = ensurePanel();
    p.classList.remove('hidden');
    ensurePanelTab();
    activatePanelTab();
    var panel = document.querySelector('.panel');
    if (panel && panel.getBoundingClientRect().height < 60) {
      // 合成 Ctrl+J 在 VS Code Web / 内嵌预览里不一定会打开 panel。
      // 直接走 workbench 命令，面板才会真正展开；失败才退回键盘事件。
      getCommands().then(function (commands) {
        return commands.executeCommand('workbench.action.togglePanel');
      }).then(function () {
        ensurePanelTab();
        activatePanelTab();
      }).catch(function () {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'j', code: 'KeyJ', ctrlKey: true, bubbles: true, cancelable: true
        }));
        ensurePanelTab();
        activatePanelTab();
      });
    }
  }

  function outEl() {
    var p = ensurePanel();
    return p.querySelector('.ftc-wc-out');
  }

  function log(text, replace) {
    var el = outEl();
    // Node 给数字/类型上色时会写 ANSI 码，<pre> 里是垃圾字符，统一剥掉。
    var clean = String(text).replace(/\u001b\[[0-9;]*m/g, '');
    if (replace) el.textContent = clean;
    else el.textContent += clean;
    el.scrollTop = el.scrollHeight;
  }

  function setStopEnabled(on) {
    var p = ensurePanel();
    var b = p.querySelector('button[data-act="stop"]');
    if (b) b.disabled = !on;
  }

  function ensureStatusButton() {
    ensureStyle();
    var bar = document.querySelector('.statusbar .left-items') || document.querySelector('.statusbar');
    if (!bar || document.getElementById(STATUS_ID)) return;
    var btn = document.createElement('button');
    btn.id = STATUS_ID;
    btn.type = 'button';
    btn.title = '用 WebContainer 运行当前编辑器的 JS / TS（Ctrl+Alt+R）';
    btn.innerHTML = '<span class="codicon codicon-play"></span><span>Run TS/JS</span>';
    btn.addEventListener('click', function () { run(); });
    bar.appendChild(btn);
  }

  function labelsOf(ul) {
    return Array.prototype.map.call(ul.querySelectorAll('.action-label'), function (a) {
      return (a.textContent || '').trim();
    });
  }

  function makeMenuItem(ul) {
    var li = document.createElement('li');
    li.className = 'action-item';
    li.setAttribute('role', 'presentation');
    li.setAttribute(ITEM_ATTR, 'run');
    var a = document.createElement('a');
    a.className = 'action-menu-item ftc-wc-item ftc-menu-item';
    a.setAttribute('role', 'menuitem');
    a.setAttribute('tabindex', '0');
    a.setAttribute('aria-checked', '');
    a.innerHTML = '<span class="menu-item-check codicon codicon-menu-selection"></span>' +
      '<span class="action-label" aria-label="Run in WebContainer...">Run in WebContainer...</span>' +
      '<span class="keybinding">Ctrl+Alt+R</span>';
    li.appendChild(a);
    function clearNativeFocus() {
      Array.prototype.forEach.call(ul.querySelectorAll('li.action-item'), function (x) {
        if (x === li || x.querySelector('.ftc-menu-item')) return;
        x.classList.remove('focused');
        var first = x.firstElementChild;
        if (!first || first.tagName !== 'A') return;
        [first].concat(Array.prototype.slice.call(first.children)).forEach(function (n) {
          ['background-color', 'color', 'outline', 'outline-offset'].forEach(function (p) {
            n.style.removeProperty(p);
          });
        });
      });
    }
    a.addEventListener('mouseenter', function () {
      document.body.classList.add('ftc-menu-injected-hover');
      clearNativeFocus();
      li.classList.add('focused');
      // 原生 Menu 在 mouseover 之后还会把焦点挪回它认识的第一项，补一帧。
      requestAnimationFrame(clearNativeFocus);
    });
    a.addEventListener('mousemove', clearNativeFocus);
    a.addEventListener('mouseleave', function () {
      document.body.classList.remove('ftc-menu-injected-hover');
      li.classList.remove('focused');
    });
    a.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      document.body.classList.remove('ftc-menu-injected-hover');
      var mc = ul.closest('.monaco-menu-container');
      if (mc) mc.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true
      }));
      run();
    }, true);
    return li;
  }

  // 桌面 VS Code 把语言相关的运行入口放在编辑区右上角 Editor actions，
  // 不是塞在标签页里。这里复用同一组原生 toolbar DOM，并跟随当前活动文件切换。
  function patchEditorActions() {
    var group = document.querySelector('.editor-group-container.active');
    var ul = group && group.querySelector('.editor-actions ul.actions-container[aria-label="Editor actions"]');
    var existing = document.querySelectorAll('[' + TAB_ATTR + ']');

    function drop(li) {
      if (li && li.parentNode) li.parentNode.removeChild(li);
    }

    var tab = group && group.querySelector('.tabs-container .tab.active');
    var label = tab && tab.querySelector('.label-name');
    var desc = tab && tab.querySelector('.label-description');
    // Untitled 文件输入内容后，.label-name 会变成第一行代码；真正的文件名在
    // .label-description / data-resource-name 上。别再用第一行判断语言。
    var name = label ? (label.textContent || '').trim() : '';
    var resource = tab ? (tab.getAttribute('data-resource-name') || '').trim() : '';
    var detail = desc ? (desc.textContent || '').trim() : '';
    var fileNames = [name, resource, detail];
    var runnable = !!tab && fileNames.some(function (s) {
      return /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i.test(s) || /^Untitled-\d+$/.test(s);
    });

    // 非 JS/TS 文件、没有Editor actions、或者切到别的编辑器组时，清掉旧按钮。
    if (!runnable || !ul) {
      Array.prototype.forEach.call(existing, function (node) { drop(node.closest('li') || node); });
      return;
    }
    Array.prototype.forEach.call(existing, function (node) {
      var li = node.closest('li') || node;
      if (!ul.contains(li)) drop(li);
    });
    if (ul.querySelector('[' + TAB_ATTR + ']')) return;

    var li = document.createElement('li');
    li.className = 'action-item';
    li.setAttribute('role', 'presentation');
    li.setAttribute(TAB_ATTR, 'run');
    var a = document.createElement('a');
    a.className = 'action-label codicon codicon-play ftc-wc-tab-run';
    a.setAttribute('role', 'button');
    a.setAttribute('tabindex', '0');
    a.setAttribute('aria-label', 'Run in WebContainer');
    a.title = '用 WebContainer 运行当前文件';
    a.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      run();
    }, true);
    li.appendChild(a);
    ul.insertBefore(li, ul.firstChild);
  }

  function patchFileMenu(ul) {
    var labels = labelsOf(ul);
    if (labels.indexOf('New Text File') < 0 || labels.indexOf('Save As...') < 0) return;
    if (labels.indexOf('Check for Extension Updates') >= 0 || labels.indexOf('Help') >= 0) return;
    if (ul.querySelector('[' + ITEM_ATTR + ']')) return;
    var ref = Array.prototype.find.call(ul.querySelectorAll('li.action-item'), function (li) {
      var a = li.querySelector('.action-label');
      return a && (a.textContent || '').trim() === 'Add Folder to Workspace...';
    }) || ul.querySelector('li.action-item');
    if (!ref) return;
    // 原生菜单在 Open Recent 与 Add Folder 之间已有分隔线，不要重复插。
    Array.prototype.forEach.call(ul.querySelectorAll('[' + SEP_ATTR + '="wc"]'), function (e) {
      if (e.parentNode) e.parentNode.removeChild(e);
    });
    ul.insertBefore(makeMenuItem(ul), ref);
  }

  function activeFileName() {
    var tab = document.querySelector('.tabs-container .tab.active .label-name') ||
      document.querySelector('.tab.active .label-name');
    return tab ? (tab.textContent || '').trim() : '';
  }

  function visibleCode() {
    return Array.prototype.map.call(document.querySelectorAll('.monaco-editor .view-line'), function (l) {
      return (l.textContent || '').replace(/\u00a0/g, ' ');
    }).join('\n');
  }

  async function readActiveCode() {
    var m = await getCommands();
    var saved = '';
    try { saved = await navigator.clipboard.readText(); } catch (e) { /* 无权限就算了 */ }
    try {
      await m.commands.executeCommand('editor.action.selectAll');
      await m.commands.executeCommand('editor.action.clipboardCopyAction');
      await wait(180);
      var text = await navigator.clipboard.readText();
      try { await m.commands.executeCommand('cursorRight'); } catch (e) { /* 折叠选区 */ }
      try { if (saved) await navigator.clipboard.writeText(saved); } catch (e) { /* 恢复失败无所谓 */ }
      return text;
    } catch (e) {
      // 剪贴板不可用时退化为读取当前可见行，并在输出里如实说明
      log('[提示] 剪贴板不可用，读取的是当前可见行：' + (e && e.message || e) + '\n');
      return visibleCode();
    }
  }

  function inferExt(name, code) {
    var m = /\.([cm]?[jt]sx?)$/.exec(name || '');
    if (m) return m[1];
    if (/\b(interface|enum)\s+\w+|:\s*(number|string|boolean|unknown)\b/.test(code)) return 'ts';
    return 'js';
  }

  function boot() {
    if (wc) return Promise.resolve(wc);
    if (bootPromise) return bootPromise;
    // SDK 只读取 WEBCONTAINER_API_IFRAME_URL 的 origin，所以iframe路径用站点根 /headless。
    // Cloudflare Worker / 本地服务器会把 /headless 和 /__wc/* 反向代理并缓存。
    globalThis.WEBCONTAINER_API_IFRAME_URL = location.origin;
    log('正在启动 WebContainer（首次需从同源代理拉取 Node 运行时，可能十几秒）…\n');
    bootPromise = import('/vendor/webcontainer/dist/index.js')
      .then(function (m) { return m.WebContainer.boot({ coep: 'credentialless' }); })
      .then(function (instance) {
        wc = instance;
        if (!serverHook) {
          serverHook = true;
          wc.on('server-ready', function (port, url) {
            log('\n✓ HTTP 服务就绪（端口 ' + port + '）：');
            var a = document.createElement('a');
            a.href = url;
            a.target = '_blank';
            a.rel = 'noopener';
            a.textContent = url + ' ↗';
            outEl().appendChild(a);
            log('\n');
          });
        }
        log('✓ 运行时就绪：' + (wc.workdir || '/') + '\n');
        return wc;
      })
      .catch(function (e) {
        bootPromise = null;
        throw e;
      });
    return bootPromise;
  }

  function spawnAndWait(cmd, args) {
    return wc.spawn(cmd, args).then(function (proc) {
      currentProcess = proc;
      setStopEnabled(true);
      proc.output.pipeTo(new WritableStream({ write: function (chunk) { log(chunk); } }));
      return proc.exit.then(function (code) {
        if (currentProcess === proc) { currentProcess = null; setStopEnabled(false); }
        return code;
      });
    });
  }

  async function run() {
    var panel = ensurePanel();
    showPanel();
    setStopEnabled(false);
    try {
      var code = await readActiveCode();
      if (!code || !code.trim()) { log('当前编辑器没有代码。\n', true); return; }
      var name = activeFileName();
      var ext = inferExt(name, code);
      var isEsm = /\bimport\s+[^;]*\bfrom\b|\bexport\s+(default|const|function|class)\b/.test(code);
      var file = 'index.' + ext;
      var pkg = {
        name: 'ftc-webcontainer-runner',
        version: '1.0.0',
        private: true,
        type: isEsm ? 'module' : 'commonjs'
      };

      log('────────────────────────────────\n', true);
      log('$ ' + name + '  →  ' + file + '   [' + (isEsm ? 'ESM' : 'CJS') + ']\n');
      var instance = await boot();
      await instance.mount({
        'package.json': { file: { contents: JSON.stringify(pkg, null, 2) } },
        [file]: { file: { contents: code } }
      });

      if (ext === 'tsx' || ext === 'jsx') {
        log('[提示] JSX 需要额外编译，当前原型只支持 js / mjs / cjs / ts / mts / cts。\n');
      }

      var exit = await spawnAndWait('node', [file]);
      if (exit !== 0 && /^(ts|mts|cts)$/.test(ext)) {
        log('\nnode 直接运行 TS 失败，回退到 tsx…\n');
        var i = await spawnAndWait('npm', ['install', 'tsx']);
        if (i === 0) exit = await spawnAndWait('npx', ['tsx', file]);
      }
      log('\n[进程退出码: ' + exit + ']\n');
      window.__ftcWcLastExit = exit;
      window.__ftcWcLastOutput = outEl().textContent;
    } catch (e) {
      log('\n✗ 运行失败：' + (e && e.message || e) + '\n');
      window.__ftcWcLastError = String(e && e.message || e);
    }
  }

  function stop() {
    try { if (currentProcess) currentProcess.kill(); } catch (e) { /* 已退出 */ }
    currentProcess = null;
    setStopEnabled(false);
    if (wc) {
      try { wc.teardown(); } catch (e) { /* 已卸载 */ }
      wc = null;
      bootPromise = null;
      serverHook = false;
      log('\n运行时已卸载。\n');
    }
  }

  function patchAll() {
    ensureStatusButton();
    patchEditorActions();
    var uls = document.querySelectorAll('.monaco-menu-container .actions-container');
    Array.prototype.forEach.call(uls, patchFileMenu);
  }

  function start() {
    patchAll();
    setInterval(patchAll, 500);
    if (document.body) new MutationObserver(patchAll).observe(document.body, { childList: true, subtree: true });
    // workbench.web.main.internal.js 只对外暴露 commands.executeCommand，
    // 没有 registerCommand，所以入口走状态栏 / 菜单 / Ctrl+Alt+R。
    // 测试与调试可直接调用 window.FTCWebContainer.run()。
    window.addEventListener('keydown', function (e) {
      if (e.ctrlKey && e.altKey && (e.key || '').toLowerCase() === 'r') {
        e.preventDefault();
        e.stopPropagation();
        run();
      }
    }, true);
    window.FTCWebContainer = { run: run, stop: stop, status: function () { return wc ? 'ready' : 'stopped'; } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
