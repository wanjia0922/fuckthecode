/* 把 WebContainer 的 Node.js 运行时接进当前 VS Code Web 编辑器。
 *
 * 形态：
 *  - File 菜单项 / 编辑器右侧运行按钮 / Ctrl+Alt+R
 *  - 打开的工作区文件夹 → workspace-sync.js 扫描 → WebContainer mount → 执行入口
 *  - 没有工作区时回退：当前编辑器内容 → 临时 VFS → node 执行
 *  - 输出走 VS Code 原生 Terminal 里的 WebContainer 终端
 *  - TS 优先用 Node 24 自带类型擦除，失败再回退到 npm + tsx
 *
 * 边界：
 *  - 工作区同步基于 File System Access API 的目录句柄；编辑后需保存再运行/刷新
 *  - 首次 boot 要从 StackBlitz CDN 拉运行时，需要联网
 *  - 不支持需要原生 .node 插件 / 真实 socket 的项目
 */
(function () {
  'use strict';

  var STYLE_ID = 'ftc-wc-style';
  var STATUS_ID = 'ftc-wc-run';
  var ITEM_ATTR = 'data-ftc-wc-run';
  var TAB_ATTR = 'data-ftc-wc-tab-run';
  var PANEL_TAB_ATTR = 'data-ftc-wc-panel-tab';
  var SEP_ATTR = 'data-ftc-wc-sep';

  var wc = null;
  var bootPromise = null;
  var currentProcess = null;
  var devServerProcess = null; // 全局唯一的 dev server，重复点运行不再起第二个
  var serverHook = false;
  var commandsPromise = null;
  var depsInstallPromise = null; // npm install / 缓存恢复的并发锁，防止重复装两次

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

  // 点运行前先把未保存的编辑器落盘。不保存的话工作区句柄里读到的还是旧文件，
  // 新加的 print(...) 不会被执行（用户不会在每次运行时先按 Ctrl+S）。
  async function saveAllEditors() {
    try {
      var c = await getCommands();
      await c.executeCommand('workbench.action.files.saveAll');
    } catch (e) { /* 没有编辑器/无权限时忽略 */ }
    await wait(350);
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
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

  // 输出统一走 VS Code 原生 Terminal 视图里的 WebContainer 终端。
  // 测试脚本仍读 __ftcWcLastOutput，保持兼容。
  var lastOutput = '';
  function termApi() { return window.FTCTerminal; }
  function out(text) {
    lastOutput += String(text);
    if (termApi()) termApi().write(text);
  }
  function log(text, replace) {
    // Node 24 给数字上色会写 ANSI 码；终端里保留颜色，但测试输出串里剥掉。
    var raw = String(text);
    var clean = raw.replace(/\u001b\[[0-9;]*m/g, '');
    if (replace) lastOutput = clean;
    else lastOutput += clean;
    if (termApi()) termApi().write(raw);
  }
  function showTerminal() {
    if (termApi()) termApi().open();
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
      return /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx|mbt|py|go|rs)$/i.test(s) || /^Untitled-\d+$/.test(s);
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
      await m.executeCommand('editor.action.selectAll');
      await m.executeCommand('editor.action.clipboardCopyAction');
      await wait(180);
      var text = await navigator.clipboard.readText();
      try { await m.executeCommand('cursorRight'); } catch (e) { /* 折叠选区 */ }
      try { if (saved) await navigator.clipboard.writeText(saved); } catch (e) { /* 恢复失败无所谓 */ }
      return text;
    } catch (e) {
      // 剪贴板不可用时退化为读取当前可见行，并在输出里如实说明
      log('[提示] 剪贴板不可用，读取的是当前可见行：' + (e && e.message || e) + '\n');
      return visibleCode();
    }
  }

  function inferExt(name, code) {
    var mb = /\.mbt$/i.exec(name || '');
    if (mb) return 'mbt';
    var m = /\.([cm]?[jt]sx?)$/.exec(name || '');
    if (m) return m[1];
    if (/\b(interface|enum)\s+\w+|:\s*(number|string|boolean|unknown)\b/.test(code)) return 'ts';
    return 'js';
  }

  function attach(instance) {
    wc = instance;
    if (!serverHook) {
      serverHook = true;
      wc.on('server-ready', function (port, url) {
        // 不往终端写"服务就绪"提示：vite 自己会清屏重绘并打印 Local/Network 地址，
        // 额外的日志是无用输出。只把地址记到内部并自动打开预览标签。
        var t = termApi();
        if (t && t.setServerHint) t.setServerHint(url, port);
      });
    }
    return wc;
  }

  function boot() {
    if (wc) return Promise.resolve(wc);
    if (bootPromise) return bootPromise;
    // WebContainer SDK 全局只允许一个实例。终端模块在页面加载时已 boot 一个，
    // 这里再 boot 会抛 "Only a single WebContainer instance can be booted"，
    // 且旧的 pending promise 永远不 settle。优先复用，绝不重复 boot。
    var t = window.FTCTerminal;
    if (t && typeof t.ensureRuntime === 'function') {
      log('正在启动 WebContainer（首次需从同源代理拉取 Node 运行时，可能十几秒）…\n');
      bootPromise = t.ensureRuntime().then(function (instance) {
        attach(instance);
        log('✓ 运行时就绪：' + (wc.workdir || '/') + '\n');
        return wc;
      }).catch(function (e) {
        bootPromise = null;
        throw e;
      });
      return bootPromise;
    }
    // 独立降级：终端模块未加载时仍可自行启动。
    globalThis.WEBCONTAINER_API_IFRAME_URL = location.origin;
    log('正在启动 WebContainer（首次需从同源代理拉取 Node 运行时，可能十几秒）…\n');
    bootPromise = import('/vendor/webcontainer/dist/index.js')
      .then(function (m) {
        return m.WebContainer.boot({ coep: 'credentialless', forwardPreviewErrors: true });
      })
      .then(function (instance) {
        attach(instance);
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
      proc.output.pipeTo(new WritableStream({
        write: function (chunk) {
          var raw = String(chunk);
          lastOutput += raw.replace(/\u001b\[[0-9;]*m/g, '');
          // 程序输出原样流式写入，不补行；行尾状态由终端的 stream() 维护。
          if (termApi() && termApi().stream) termApi().stream(raw);
          else if (termApi()) termApi().write(raw);
        }
      }));
      return proc.exit.then(function (code) {
        if (currentProcess === proc) { currentProcess = null; }
        return code;
      });
    });
  }

  // 工作区项目声明了依赖但容器里没装过时，先跑一次 npm install。
  // 不装的话 `npm run dev` 只会得到 "jsh: command not found: vite"，
  // 一键运行形同虚设。已装过（node_modules 存在）则跳过，避免每次 60 秒。
  //
  // 关键：容器 FS 是内存态，刷新页面后 node_modules 会消失。所以容器里没有
  // 依赖时，第一选择是从本地工作区缓存整棵挂回（亚秒级），而不是立刻 npm
  // install（要从 CDN 重下、卡几分钟）。只有缓存不可用才真正安装。
  async function installDepsIfNeeded(inst, tree) {
    var pkgNode = tree && tree['package.json'];
    var count = 0;
    if (pkgNode && pkgNode.file && pkgNode.file.contents) {
      try {
        var pkg = JSON.parse(pkgNode.file.contents);
        count = Object.keys(pkg.dependencies || {}).length +
          Object.keys(pkg.devDependencies || {}).length;
      } catch (e) { /* 坏 package.json 跳过 */ }
    }
    if (!count) return;
    // 并发锁：run() 可能被运行按钮和快捷键同时触发，两个 npm install 并行会
    // 互相抢 CDN 和容器 FS，表现为"卡很久"。同一时刻只跑一次，后来者复用。
    if (depsInstallPromise) return depsInstallPromise;
    depsInstallPromise = doInstallDeps(inst, count).then(function (r) {
      depsInstallPromise = null;
      return r;
    }, function (e) {
      depsInstallPromise = null;
      throw e;
    });
    return depsInstallPromise;
  }

  // 真正等到 npm install 结束：只有 proc.exit 才算装完。
  // 之前在 doInstallDeps 里用 240s 的 Promise.race 假超时，超时后进程还在后台装，
  // 代码却已经往下启动 dev server —— 依赖未就绪 → "jsh: command not found: vite"；
  // 等后台装完再点一次运行又秒好，这正是"报错后立刻可以运行"的根因。
  // 这里给一个足够长的兜底超时，超时则 kill 并返回 -1，绝不让半装状态流到下一步。
  function spawnInstallAndWait(cmd, args, timeoutMs) {
    return wc.spawn(cmd, args).then(function (proc) {
      currentProcess = proc;
      proc.output.pipeTo(new WritableStream({
        write: function (chunk) {
          var raw = String(chunk);
          lastOutput += raw.replace(/\u001b\[[0-9;]*m/g, '');
          if (termApi() && termApi().stream) termApi().stream(raw);
          else if (termApi()) termApi().write(raw);
        }
      })).catch(function () {});
      var startedAt = Date.now();
      var ticker = setInterval(function () {
        var t = termApi();
        if (t && t.stream) {
          var sec = Math.round((Date.now() - startedAt) / 1000);
          t.stream('\x1b[2m  …仍在下载/安装依赖 ' + sec + 's\x1b[0m\n');
        }
      }, 20000);
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () {
          clearInterval(ticker);
          try { proc.kill(); } catch (e) {}
          if (currentProcess === proc) currentProcess = null;
          resolve(-1);
        }, timeoutMs);
        proc.exit.then(function (code) {
          clearInterval(ticker);
          clearTimeout(timer);
          if (currentProcess === proc) currentProcess = null;
          resolve(code);
        }, function (e) {
          clearInterval(ticker);
          clearTimeout(timer);
          if (currentProcess === proc) currentProcess = null;
          reject(e);
        });
      });
    });
  }

  async function doInstallDeps(inst, count) {
    var sync = window.FTCWorkspaceSync;

    // 容器里已经有依赖时，不能直接 return：还要确认本地工作区缓存是健康的。
    // 以前只看容器有没有 node_modules，导致「vite 重启后 node_modules 没同步到
    // 工作区」——容器有依赖就跳过写回，磁盘上永远是僵尸 manifest。
    var hasDeps = false;
    try {
      var names = await inst.fs.readdir("node_modules", { encoding: "utf8" });
      hasDeps = !!(names && names.length);
    } catch (e) { /* 不存在，走安装或恢复 */ }

    // 统一写回逻辑：装完/恢复后都走这里，健康缓存会秒跳过。
    async function ensureCached() {
      if (!sync || !sync.saveDepsToWorkspace) return;
      try {
        var saved = await sync.saveDepsToWorkspace(inst, {
          onProgress: function (s) {
            log("\r\x1b[2K\x1b[2m  正在缓存依赖 " + (s.files || 0) + " 个文件…\x1b[0m", true);
          }
        });
        if (!saved.skipped) {
          log("\r\x1b[2K\x1b[2m✓ 依赖已缓存到本地工作区（" + saved.files + " 个文件），下次启动免安装\x1b[0m\n");
        }
      } catch (e) {
        log("\x1b[33m[提示] 依赖缓存跳过：" + ((e && e.message) || e) + "\x1b[0m\n");
      }
    }

    // 容器已有依赖：检查本地缓存是否真的健康（签名对 + node_modules 实体在）。
    // 僵尸 manifest 或缓存缺失就补写一次，让下次冷启动能命中。
    if (hasDeps) {
      if (sync && sync.depsInfo) {
        try {
          var info = await sync.depsInfo();
          if (!info || !info.fresh) await ensureCached();
        } catch (e) { /* depsInfo 失败，保守补写 */ await ensureCached(); }
      }
      return;
    }

    // 优先从本地工作区缓存恢复，免去重下。
    if (sync && sync.restoreDepsToWorkspace) {
      try {
        var r = await sync.restoreDepsToWorkspace(inst);
        if (r && r.restored) {
          log("\x1b[2m✓ 已从本地缓存恢复 " + r.files + " 个依赖文件，跳过 npm install\x1b[0m\n");
          return;
        }
        // empty-cache：restore 已清理僵尸 manifest，install 后会重新写回。
      } catch (e) { /* 缓存恢复失败，落到 npm install */ }
    }

    log("检测到 " + count + " 个依赖未安装，先执行 npm install…\n");
    log("\x1b[2m  首次需从 npm 源下载依赖，可能要几分钟，请勿关闭页面。\x1b[0m\n");
    // 15 分钟兜底：真正等安装结束才继续。绝不带着半装的 node_modules 去启动 dev server。
    var code = await spawnInstallAndWait("npm", ["install"], 15 * 60 * 1000);
    if (code !== 0) {
      throw new Error(code === -1
        ? "npm install 超时，已停止运行。请检查网络后重试。"
        : "npm install 失败（退出码 " + code + "），已停止运行，未启动 dev server。");
    }
    // 装完立刻写回本地工作区，下次刷新页面直接挂回容器，不再从 CDN 重下。
    await ensureCached();
  }

  async function run() {
    showTerminal();
    // 多次点运行按钮只会复用同一个 dev server：再 spawn 一个 vite 会端口冲突，
    // 后续实例根本访问不到。文件变化由实时同步 + 预览刷新接管，不需要重启。
    if (devServerProcess) {
      window.__ftcWcLastExit = 0;
      return;
    }
    try {
      // 先保存未落盘的编辑器改动，否则 scan/syncTo 读到的目录句柄还是旧内容。
      await saveAllEditors();
      // 先扫工作区（只读 IDB，不依赖 WC）。保留 readActiveCode 在前，让
      // showTerminal 的 open() 先完成 iframe 握手，避免 boot 竞争卡死。
      var sync = window.FTCWorkspaceSync;
      var info = null;
      if (sync && typeof sync.scan === 'function') {
        info = await sync.scan();
      }

      log('────────────────────────────────\n', true);

      // 工作区模式：挂载真实文件夹，按入口运行。
      if (info && Object.keys(info.tree || {}).length) {
        var plan = sync.detectRun ? sync.detectRun(info.tree) : null;
        log('✓ 已同步工作区：' + info.roots.join(', ') + '（' + info.files + ' 个文件）\n');
        if (!plan) {
          log('✗ 找不到可运行入口。需要 package.json 的 scripts.dev/start，或 index/main 文件。\n');
          window.__ftcWcLastError = 'no entry found';
          return;
        }
        var wcInst = await boot();
        await sync.syncTo(wcInst);
        await installDepsIfNeeded(wcInst, info.tree);
        log('$ ' + plan.label + '\n');
        var wexit = 0;
        if (plan.kind === 'moonbit' || plan.kind === 'python' || plan.kind === 'go' || plan.kind === 'rust') {
          // 浏览器内执行：MoonBit 用 moonpad 编译器，Python 用 Pyodide。
          // WebContainer 里没有 moon/python 可执行文件，命令由终端桥转到顶层 worker。
          var kindLabel = plan.kind === 'python' ? 'Python'
            : plan.kind === 'go' ? 'Go' : plan.kind === 'rust' ? 'Rust' : 'MoonBit';
          var mt = termApi();
          if (!mt || typeof mt.runAndCapture !== 'function') {
            log('✗ 终端桥未就绪，无法运行 ' + kindLabel + '。\n');
            window.__ftcWcLastError = 'terminal bridge unavailable';
            return;
          }
          // 终端捕获模式下输出仍会实时写屏（和 node 一样边跑边出），这里不再
          // 二次打印；只同步 lastOutput / 退出码。提示符由 finally 统一落。
          var mout = await mt.runAndCapture(plan.label);
          lastOutput += mout;
          window.__ftcWcLastExit = typeof mt.lastExitCode === 'number' ? mt.lastExitCode : 0;
          window.__ftcWcLastOutput = lastOutput;
          return;
        }
        if (plan.kind === 'server') {
          // 开发服务器是长驻进程，不等 exit。进程保持运行，server-ready
          // 事件会把可点击 URL 写进终端。
          // 和终端 runProcessDetached 保持一致：带 terminal 选项才有 TTY，
          // vite 才会实时输出 banner / Local URL，否则输出停在 "> vite"。
          currentProcess = await wcInst.spawn(plan.command, plan.args, { terminal: { cols: 100, rows: 30 } });
          devServerProcess = currentProcess;
          // 让 dev server 占住终端：期间不落提示符、键盘输入不进命令行。
          var termForServer = termApi();
          if (termForServer && termForServer.attachServerProcess)
            termForServer.attachServerProcess(currentProcess);
          currentProcess.output.pipeTo(new WritableStream({
            write: function (chunk) {
              var raw = String(chunk);
              lastOutput += raw.replace(/\u001b\[[0-9;]*m/g, '');
              if (termApi() && termApi().stream) termApi().stream(raw);
              else if (termApi()) termApi().write(raw);
            }
          }));
          var devProc = currentProcess;
          devProc.exit.then(function (code) {
            window.__ftcWcLastExit = code;
            if (devServerProcess === devProc) devServerProcess = null;
            var t = termApi();
            if (t && t.clearServerHint) t.clearServerHint();
          });
          // 开发服务器长驻，不等 exit；启动即视为成功，让 run() 返回并落提示符。
          window.__ftcWcLastExit = 0;
          await wait(1500);
        } else {
          wexit = await spawnAndWait(plan.command, plan.args);
          if (wexit !== 0 && /\.(ts|mts|cts)$/.test(plan.args[0])) {
            log('\nnode 直接运行 TS 失败，回退到 tsx…\n');
            var wi = await spawnAndWait('npm', ['install', 'tsx']);
            if (wi === 0) wexit = await spawnAndWait('npx', ['tsx', plan.args[0]]);
          }
        }
        window.__ftcWcLastExit = wexit;
        window.__ftcWcLastOutput = lastOutput;
        return;
      }

      // 回退：没有工作区文件夹，用当前编辑器内容走单文件模式。
      var code = await readActiveCode();
      if (!code || !code.trim()) { log('当前编辑器没有代码，也没有打开的工作区文件夹。\n', true); return; }
      var name = activeFileName();
      var ext = inferExt(name, code);
      if (ext === 'mbt') {
        var mbtName = /\.mbt$/i.test(name || '') ? name.replace(/^.*\//, '') : 'main.mbt';
        log('$ ' + name + '  →  ' + mbtName + '   [MoonBit 浏览器内编译]\n');
        var mbtInst = await boot();
        await mbtInst.mount({ [mbtName]: { file: { contents: code } } });
        var mbtTerm = termApi();
        if (!mbtTerm || typeof mbtTerm.runAndCapture !== 'function') {
          log('✗ 终端桥未就绪，无法运行 MoonBit。\n');
          window.__ftcWcLastError = 'terminal bridge unavailable';
          return;
        }
        var mbtOut = await mbtTerm.runAndCapture('moon-run ' + mbtName);
        lastOutput += mbtOut;
        window.__ftcWcLastExit = typeof mbtTerm.lastExitCode === 'number' ? mbtTerm.lastExitCode : 0;
        window.__ftcWcLastOutput = lastOutput;
        return;
      }
      var isEsm = /\bimport\s+[^;]*\bfrom\b|\bexport\s+(default|const|function|class)\b/.test(code);
      var file = 'index.' + ext;
      var pkg = {
        name: 'ftc-webcontainer-runner',
        version: '1.0.0',
        private: true,
        type: isEsm ? 'module' : 'commonjs'
      };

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
      window.__ftcWcLastExit = exit;
      window.__ftcWcLastOutput = lastOutput;
    } catch (e) {
      log('\n✗ 运行失败：' + (e && e.message || e) + '\n');
      window.__ftcWcLastError = String(e && e.message || e);
    } finally {
      // 程序输出完落一个新提示符并把焦点交回终端，和真实 shell 一致：
      // 点一次运行，终端就展开并停在可输入的提示符，不必再手动敲 Enter。
      var t = termApi();
      if (t && typeof t.prompt === 'function') t.prompt();
    }
  }

  function stop() {
    try { if (currentProcess) currentProcess.kill(); } catch (e) { /* 已退出 */ }
    currentProcess = null;
    devServerProcess = null;
    if (wc) {
      try { wc.teardown(); } catch (e) { /* 已卸载 */ }
      wc = null;
      bootPromise = null;
      serverHook = false;
      log('\n运行时已卸载。\n');
    }
  }

  function patchAll() {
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
    window.FTCWebContainer = {
      run: run, stop: stop,
      status: function () { return wc ? 'ready' : 'stopped'; },
      get devServerRunning() { return !!devServerProcess; }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
