/* WebContainer 驱动的交互式终端，挂载在 VS Code Web 原生 Terminal 视图里。
 *
 * VS Code Web 静态版没有 PTY 后端，原生 terminal 视图是空的。
 * 这里复用它的面板和标签，用 xterm.js 渲染，后端换成 WebContainer 的进程。
 *
 * 提供：
 *  - window.FTCTerminal.open()  打开 Terminal 面板并挂载终端
 *  - window.FTCTerminal.run(cmd) 执行一条命令（供编辑器运行按钮调用）
 *  - window.FTCTerminal.write(text) 写一行输出
 */
(function () {
  'use strict';

  var TERM_ID = 'ftc-wc-terminal';
  var TERM_CONTAINER_ID = 'terminal';
  var wc = null;
  var bootPromise = null;
  // 终端自己的当前目录，和容器 fs 的相对路径解析、spawn cwd、提示符共用一份状态。
  var cwd = '';
  var term = null;
  var xtermModule = null;
  var lineBuf = '';
  var history = [];
  var historyIdx = 0;
  var busy = false;
  // runAndCapture（运行按钮）期间为 true：输出照常实时写屏，但不落提示符，
  // 由调用方（webcontainer-bridge）在结束时统一落一个提示符，和 node 路径一致。
  var quietRun = false;
  var lastExitCode = 0;
  var disposed = false;
  var runningProcesses = []; // 长驻服务进程（npm run dev 等），供 Ctrl+C 终止
  var attachedProcess = null; // 当前占用终端的前台长驻进程；运行期间不接输入
  var activeSink = null; // 管道执行时捕获命令输出（数组），非 null 时不写终端、不落提示符

  var PROJECT = {
    name: 'workspace',
    version: '1.0.0',
    private: true,
    type: 'module',
    scripts: { start: 'node index.js' }
  };
  var MAIN_JS = [
    '// 最小 Node 项目：开箱即跑；npm install chalk 后可看彩色输出',
    'let chalk = null;',
    'try { chalk = (await import("chalk")).default; } catch { /* 未安装依赖时跳过 */ }',
    '',
    'const hello = "Hello from WebContainer!";',
    'console.log(chalk ? chalk.green(hello) : hello);',
    'console.log("Node", process.version);',
    'console.log("2 + 2 =", 2 + 2);'
  ].join('\n');

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function getCommands() {
    return import('/vscode/out/vs/workbench/workbench.web.main.internal.js')
      .then(function (m) { return m.commands; });
  }

  // 运行/同步前先把编辑器里未保存的改动落盘。不保存的话目录句柄里还是旧文件，
  // 新加的 print(...) 不会出现在输出里（用户点运行按钮前通常不会手按 Ctrl+S）。
  function saveAllEditors() {
    return getCommands().then(function (c) {
      return c.executeCommand('workbench.action.files.saveAll');
    }).catch(function () {}).then(function () { return wait(350); });
  }

  // 保存后把工作区最新内容差量写进容器（无工作区的测试场景直接忽略）。
  function syncWorkspaceFresh(inst) {
    return saveAllEditors().then(function () {
      var sync = window.FTCWorkspaceSync;
      if (!inst || !inst.fs || !sync || typeof sync.syncChanged !== 'function') return null;
      return sync.syncChanged(inst).catch(function () { return null; });
    });
  }

  function loadXterm() {
    if (xtermModule) return Promise.resolve(xtermModule);
    return import('/vscode/node_modules/@xterm/xterm/lib/xterm.mjs').then(function (m) {
      xtermModule = m;
      return m;
    });
  }

  function loadXtermCss() {
    if (document.getElementById('ftc-xterm-css')) return;
    var l = document.createElement('link');
    l.id = 'ftc-xterm-css';
    l.rel = 'stylesheet';
    l.href = '/vscode/node_modules/@xterm/xterm/css/xterm.css';
    document.head.appendChild(l);
    // bar 光标：缩短到接近字符高度、垂直居中，用高对比青色，并自带闪烁动画。
    // 闪烁不依赖 xterm 内部的 blink class 切换（VS Code 面板焦点变化会让它失效），
    // 可见性也不依赖焦点——避免为了显示光标去抢焦点而关掉设置/菜单。
    var cs = document.createElement('style');
    cs.id = 'ftc-xterm-css-tune';
    cs.textContent = [
      '#' + TERM_ID + ' .xterm-cursor.xterm-cursor-bar{',
      '  margin-top:3px !important;',
      '  height:calc(100% - 6px) !important;',
      '  box-shadow:inset 2px 0 0 var(--ftc-cursor-color,#5cf0ff) !important;',
      '  animation:ftc-cursor-blink 1.06s step-end infinite;',
      '}',
      '@keyframes ftc-cursor-blink{',
      '  0%,50%{opacity:1}',
      '  50.01%,100%{opacity:0}',
      '}'
    ].join('\n');
    document.head.appendChild(cs);
  }

  // 从 VS Code 当前主题读取 Terminal / Editor 的配色与字体。
  // 主题变量挂在 .monaco-editor 上（body 上没有）；等宽字体在 .view-lines 上
  // （.monaco-editor 容器的 font-family 是 UI 字体，不能用于终端）。
  function cssVar(el, name, fallback) {
    var v = el ? getComputedStyle(el).getPropertyValue(name).trim() : '';
    return v || fallback;
  }

  function readTheme() {
    // 必须限定在主编辑器区：打开 Chat / 辅助侧栏后，DOM 里会多出 chat 输入框
    // 自带的 .monaco-editor，且位置更靠前。用 document.querySelector 会命中它，
    // 读到 UI 字体栈（"Segoe WPC", "Segoe UI", sans-serif...）和 13px 字号，
    // 把终端改成比例字体 —— 字符宽度不等、间距看起来变大。
    var part = document.querySelector('.part.editor');
    var monaco = part ? part.querySelector('.monaco-editor') : null;
    var viewLines = part ? part.querySelector('.monaco-editor .view-lines') : null;
    var scope = monaco || document.body;
    var stack = 'Consolas, "Courier New", monospace';
    var fontSize = 14;
    if (viewLines) {
      var cs = getComputedStyle(viewLines);
      if (cs.fontFamily) stack = cs.fontFamily;
      var px = parseFloat(cs.fontSize);
      if (px > 0) fontSize = px;
    }
    // 终端只接受等宽字体栈：sans-serif 排在 monospace 前说明读到了 UI 字体，
    // 直接用默认等宽栈，避免比例字体把字符间距撑开。
    var iSans = stack.toLowerCase().indexOf('sans-serif');
    var iMono = stack.toLowerCase().indexOf('monospace');
    if (iSans >= 0 && (iMono < 0 || iSans < iMono)) stack = 'Consolas, "Courier New", monospace';
    var bg = cssVar(scope, '--vscode-terminal-background', '') ||
      cssVar(scope, '--vscode-editor-background', '#1e1e1e');
    var fg = cssVar(scope, '--vscode-terminal-foreground', '#cccccc');
    var selBg = cssVar(scope, '--vscode-terminal-selectionBackground', 'rgba(38,79,120,0.6)');
    // 光标必须与背景高对比。VS Code Web 的 --vscode-terminalCursor-* 不可靠
    // （深色主题下可能给出近黑的色值，选中高亮里才勉强看见），这里按背景亮度
    // 自己算：深色背景用亮青，浅色背景用深蓝，保证任何主题下都醒目。
    function isDark(color) {
      var m = /#([0-9a-f]{6})/i.exec(color) || /^#([0-9a-f]{3})$/i.exec(color);
      var r, g, b;
      if (m && m[1].length === 6) {
        var n = parseInt(m[1], 16); r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
      } else {
        var rgb = /(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color);
        if (rgb) { r = +rgb[1]; g = +rgb[2]; b = +rgb[3]; }
      }
      if (r === undefined) return true;
      return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
    }
    var cur = isDark(bg) ? '#5cf0ff' : '#0b6cff';
    // 失焦时 xterm 用 cursorAccent 画非活动光标，也要高对比，否则"没选中就看不见"。
    var curAccent = cur;
    return {
      fontFamily: stack,
      fontSize: fontSize,
      theme: {
        background: bg,
        foreground: fg,
        cursor: cur,
        cursorAccent: curAccent,
        selectionBackground: selBg,
        black: cssVar(scope, '--vscode-terminal-ansiBlack', '#000000'),
        red: cssVar(scope, '--vscode-terminal-ansiRed', '#cd3131'),
        green: cssVar(scope, '--vscode-terminal-ansiGreen', '#0dbc79'),
        yellow: cssVar(scope, '--vscode-terminal-ansiYellow', '#e5e510'),
        blue: cssVar(scope, '--vscode-terminal-ansiBlue', '#2472c8'),
        magenta: cssVar(scope, '--vscode-terminal-ansiMagenta', '#bc3fbc'),
        cyan: cssVar(scope, '--vscode-terminal-ansiCyan', '#11a8cd'),
        white: cssVar(scope, '--vscode-terminal-ansiWhite', '#e5e5e5'),
        brightBlack: cssVar(scope, '--vscode-terminal-ansiBrightBlack', '#666666'),
        brightRed: cssVar(scope, '--vscode-terminal-ansiBrightRed', '#f14c4c'),
        brightGreen: cssVar(scope, '--vscode-terminal-ansiBrightGreen', '#23d18b'),
        brightYellow: cssVar(scope, '--vscode-terminal-ansiBrightYellow', '#f5f543'),
        brightBlue: cssVar(scope, '--vscode-terminal-ansiBrightBlue', '#3b8eea'),
        brightMagenta: cssVar(scope, '--vscode-terminal-ansiBrightMagenta', '#d670d6'),
        brightCyan: cssVar(scope, '--vscode-terminal-ansiBrightCyan', '#29b8db'),
        brightWhite: cssVar(scope, '--vscode-terminal-ansiBrightWhite', '#e5e5e5')
      }
    };
  }

  // 主题/字体跟随：轮询当前主题快照，变化时更新 xterm 与输入框。
  var themeSig = '';
  function syncTheme() {
    if (!term) return;
    var t = readTheme();
    var sig = JSON.stringify(t);
    if (sig === themeSig) return;
    themeSig = sig;
    try { term.options.theme = t.theme; } catch (e) { /* 老版本无 options */ }
    try {
      term.options.fontFamily = t.fontFamily;
      term.options.fontSize = t.fontSize;
    } catch (e) { /* 老版本用 setOption */ }
    var host = document.getElementById(TERM_ID);
    if (host) {
      host.style.background = t.theme.background;
      host.style.setProperty('--ftc-cursor-color', t.theme.cursor);
    }
  }

  var serverHook = false;
  var portHook = false;
  var previewHook = false;
  function attachServerHook(instance) {
    if (serverHook) return;
    serverHook = true;
    // 终端里直接敲 npm run dev 也要有预览入口，不能依赖 bridge 的 run() 被调用过。
    instance.on('server-ready', function (port, url) { setServerHint(url, port); });
    // 文档里的 port 事件只用来在服务关闭时清掉内部预览地址；不往终端打印日志。
    if (!portHook) {
      portHook = true;
      instance.on('port', function (port, type, url) {
        if (type === 'close') clearServerHint();
      });
    }
    // boot 时开了 forwardPreviewErrors：预览页里的 console.error / 未捕获异常
    // 会转发到这里，不必再等用户截图才知道页面为什么白屏。
    if (!previewHook) {
      previewHook = true;
      instance.on('preview-message', function (msg) {
        if (!term || !msg) return;
        var text = msg.message || (msg.args && msg.args.join(' ')) || msg.type || 'preview error';
        writeln('\x1b[33m[preview:' + (msg.port || '?') + '] ' + String(text).slice(0, 500) + '\x1b[0m');
      });
    }
  }

  function boot() {
    if (wc) return Promise.resolve(wc);
    if (bootPromise) return bootPromise;
    globalThis.WEBCONTAINER_API_IFRAME_URL = location.origin;
    bootPromise = import('/vendor/webcontainer/dist/index.js')
      .then(function (m) {
        return m.WebContainer.boot({ coep: 'credentialless', forwardPreviewErrors: true });
      })
      .then(function (instance) {
        wc = instance;
        attachServerHook(instance);
        // 当前工作区有 package.json 时直接把真实项目挂进去，默认示例只作兜底。
        // 页面加载阶段 IDB 里的 .code-workspace 已经能读到，不必等用户敲 ftc-sync。
        var sync = window.FTCWorkspaceSync;
        var auto = (sync && typeof sync.autoSyncTo === 'function')
          ? sync.autoSyncTo(wc).catch(function () { return null; })
          : Promise.resolve(null);
        return auto.then(function (info) {
          // 上次装好的 node_modules 还留在本地工作区且依赖签名一致时，整棵挂回
          // 容器。省掉每次刷新页面都从 CDN 重下依赖。失败不影响项目文件挂载。
          if (sync && typeof sync.restoreDepsToWorkspace === 'function') {
            return sync.restoreDepsToWorkspace(wc).then(function (deps) {
              if (deps && deps.restored && window.__ftcDepsNotice) {
                window.__ftcDepsNotice(deps);
              }
              return info;
            }).catch(function () { return info; });
          }
          return info;
        }).then(function (info) {
          // 编辑器保存后由 workspace-sync 差量写入容器，点击运行时不必再全量扫描。
          if (sync && typeof sync.startLiveSync === 'function') sync.startLiveSync(wc);
          // boot 的 autoSyncTo 可能在 start() 的定时检查里已经完成，本次返回 null。
          // 用 autoSynced 判定，静态示例代码绝不能覆盖真实工作区 package.json。
          if (sync && ((info && sync.hasPackageJson && sync.hasPackageJson(info)) ||
              (sync.autoSynced && sync.hasPackageJson(sync.autoTree)))) {
            return wc;
          }
          return wc.mount({
            'package.json': { file: { contents: JSON.stringify(PROJECT, null, 2) } },
            'index.js': { file: { contents: MAIN_JS } },
            'README.md': { file: { contents: '# workspace\n\n在终端里执行：\n\n```\nnpm install chalk\nnode index.js\n```\n' } }
          }).then(function () { return wc; });
        });
      })
      .catch(function (e) { bootPromise = null; throw e; });
    return bootPromise;
  }

  function spawnArgs(input) {
    // 只做安全的 argv 拆分，支持引号，拒绝 shell 元字符（没有真实 shell 可用）。
    var out = [];
    var re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    var m;
    while ((m = re.exec(input))) out.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]));
    return out;
  }

  var atLineStart = true; // 终端光标是否在新行行首，避免下一段输出压在同一行

  // 跟随最新：xterm 默认只在"用户没上滚"时自动贴底，且 write 是异步 flush。
  // 用 write 回调在真正渲染后把视口贴到底，保证每行新输出/新提示符都在视线内。
  function followLatest() {
    if (!term) return;
    try { term.scrollToBottom(); } catch (e) {}
  }

  // 让 xterm 的 rows/cols 严格匹配容器可用区域。
  // 不 fit 的话 xterm 用构造时的默认行列数，行数多于可视区时最新一行
  // 会被 host 的 overflow:hidden 裁掉（底部只剩半行提示符）。
  // 行高/列宽直接从 DOM 反推，不依赖 xterm 内部实现。
  function fitToHost() {
    if (!term || !term.element || !term.element.isConnected) return;
    var host = document.getElementById(TERM_ID);
    if (!host) return;
    var cs = getComputedStyle(host);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    var availW = host.clientWidth - padX;
    var availH = host.clientHeight - padY;
    if (availW < 80 || availH < 40) return;
    var rowEl = host.querySelector('.xterm-rows > div');
    var screen = host.querySelector('.xterm-screen');
    var rowH = rowEl ? rowEl.getBoundingClientRect().height : 0;
    var colW = screen && term.cols ? screen.getBoundingClientRect().width / term.cols : 0;
    if (rowH < 4 || colW < 2) return;
    var cols = Math.max(20, Math.floor(availW / colW));
    var rows = Math.max(4, Math.floor(availH / rowH));
    if (cols !== term.cols || rows !== term.rows) {
      try { term.resize(cols, rows); } catch (e) { return; }
      // 只在尺寸真变化时才贴底，避免轮询打扰用户上滚查看历史。
      followLatest();
    }
  }

  function write(text) {
    var s = String(text);
    if (!s) return;
    // 管道捕获：把命令输出收集起来作为下游 stdin，不写终端。
    if (activeSink) { activeSink.push(s); return; }
    if (!term) return;
    // 调试/回归可选钩子：设置 window.__ftcCapture = [] 即可抓到原始输出，
    // 不设置时完全无开销、不影响正常终端行为。
    try { if (window.__ftcCapture && window.__ftcCapture.push) window.__ftcCapture.push(s); } catch (e) {}
    // 进程输出通常是分块的，只有块间换行会断开；跟踪末尾字符交给 writeln/prompt 补行。
    var data = s.replace(/\r?\n/g, '\r\n');
    try { term.write(data, followLatest); } catch (e) { term.write(data); }
    var m = /\r?\n$/.exec(s);
    atLineStart = !!m;
  }

  function writeln(text) {
    write(String(text));
    if (!atLineStart) write('\r\n');
  }

  function promptText() {
    return '\x1b[1;34m' + cwdName() + '\x1b[0m \x1b[1;32m$\x1b[0m ';
  }

  function prompt() {
    if (!term || attachedProcess || activeSink || quietRun) return;
    if (!atLineStart) write('\r\n');
    write(promptText());
    inputLine = '';
    cursorPos = 0;
  }

  // dev server 像真实 shell 的前台进程一样占住终端：期间不落提示符、不收输入，
  // Ctrl+C 才终止进程并归还命令行。进程自己退出时也自动归还。
  function releaseAttachedProcess(proc, restorePrompt) {
    if (!proc || attachedProcess !== proc) return;
    attachedProcess = null;
    inputLine = '';
    cursorPos = 0;
    clearServerHint();
    // 前台命令由 execute() 统一落提示符；长驻服务退出时这里自己落。
    if (restorePrompt !== false) prompt();
    try { if (term) term.focus(); } catch (e) {}
  }

  function attachServerProcess(proc, restorePrompt) {
    if (!proc) return;
    attachedProcess = proc;
    inputLine = '';
    cursorPos = 0;
    proc.exit.then(function () { releaseAttachedProcess(proc, restorePrompt); },
      function () { releaseAttachedProcess(proc, restorePrompt); });
  }

  // ---- 原生行编辑：输入直接由 xterm 渲染在终端行上，带真实光标 ----
  var inputLine = '';
  var cursorPos = 0;
  // xterm 在 Ctrl+C 时会先把选区清掉再走 onData，所以必须缓存最近一次选区文本。
  var lastSelectionText = '';
  var lastSelectionAt = 0;

  // 重绘当前输入行：回车首 → 提示符 → 缓冲内容 → 清到行尾 → 光标定位。
  function redrawLine() {
    if (!term) return;
    term.write('\r' + promptText() + inputLine + '\x1b[K');
    var back = inputLine.length - cursorPos;
    if (back > 0) term.write('\x1b[' + back + 'D');
    followLatest();
  }

  // 复制/粘贴：xterm 的选区独立于 DOM，需手动读写剪贴板。
  function copySelection() {
    if (!term || !term.getSelection) return false;
    var sel = term.getSelection();
    if (!sel) return false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(sel).catch(function () {});
    }
    return true;
  }

  // 复制优先：Ctrl+C 到达时 xterm 选区可能已被清空，用缓存文本写剪贴板，
  // 并消费掉缓存，避免之后的 Ctrl+C 被误判成复制。
  function copyRecentSelection() {
    if (Date.now() - lastSelectionAt > 1500 || !lastSelectionText) return false;
    var s = lastSelectionText;
    lastSelectionAt = 0;
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(s).catch(function () {});
    return true;
  }

  function pasteFromClipboard() {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      writeln('\x1b[33m剪贴板不可用，请用右键粘贴\x1b[0m');
      return;
    }
    navigator.clipboard.readText().then(function (text) {
      if (!text) return;
      // 多行粘贴：逐行当命令执行，避免一次性塞进 inputLine 破坏行编辑。
      var lines = String(text).split(/\r?\n/);
      if (lines.length === 1) {
        inputLine = inputLine.slice(0, cursorPos) + text + inputLine.slice(cursorPos);
        cursorPos += text.length;
        redrawLine();
        return;
      }
      for (var i = 0; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        write(lines[i] + '\r\n');
        busy = true;
        (function (cmd) {
          setTimeout(function () {
            run(cmd, true).catch(function (e) { writeln('\x1b[31m' + (e && e.message || e) + '\x1b[0m'); })
              .finally(function () { busy = false; });
          }, i * 30);
        })(lines[i]);
      }
    }).catch(function () {
      writeln('\x1b[33m读取剪贴板被拒绝，请检查站点权限\x1b[0m');
    });
  }

  function handleData(data) {
    if (!term) return;
    var s = String(data);
    // dev server 正在前台运行：和真实终端一样，键盘输入不再落到命令行。
    if (attachedProcess) {
      if (s === '\u0003') {
        if (copyRecentSelection()) return;
        if (copySelection()) return;
        write('^C\r\n');
        try { attachedProcess.kill(); } catch (e) {}
        // 进程 exit 回调会清掉 attachedProcess 并落新提示符。
      }
      return;
    }
    // 命令执行中：只响应 Ctrl+C，其余丢弃（原生 shell 也是排队/忽略）。
    if (busy) {
      if (s === '\u0003') {
        // 刚刚有选区：xterm 已处理复制并清了选区，别当成中断。
        if (copyRecentSelection()) return;
        if (copySelection()) return;
        var killed = false;
        if (runningProcesses.length) {
          runningProcesses.forEach(function (p) { try { p.kill(); } catch (e) {} });
          runningProcesses = [];
          clearServerHint();
          killed = true;
        }
        // 浏览器内语言运行时（Pyodide / MoonBit Worker）没有系统进程可 kill，
        // 走桥接中断：Pyodide 用 interruptBuffer 抛 KeyboardInterrupt，MoonBit 重建 Worker。
        var br = window.__FTCExtensionTerminalBridge;
        if (br && typeof br.abort === 'function') {
          try { if (br.abort()) killed = true; } catch (e) {}
        }
        try { term.write('^C\r\n'); } catch (e) {}
      }
      return;
    }
    // Enter：执行当前行
    if (s === '\r') {
      var line = inputLine;
      inputLine = ''; cursorPos = 0;
      write('\r\n');
      if (line.trim()) {
        // 必须走 run()：它内部的 await open() 让出 iframe 消息循环窗口，
        // 直接在 onData（键盘事件）里 await boot 会让 WebContainer 握手饿死。
        busy = true;
        // setTimeout 让整个执行脱离 KeyboardEvent 同步调用栈——
        // 在键盘事件里直接 await boot，WebContainer 的 iframe 握手会被饿死。
        setTimeout(function () {
          run(line, true).catch(function (e) { writeln('\x1b[31m' + (e && e.message || e) + '\x1b[0m'); })
            .finally(function () {
              busy = false;
              try { if (term) term.focus(); } catch (e) {}
            });
        }, 0);
      } else prompt();
      return;
    }
    // Ctrl+C：有选区就复制（不打断命令行）；没选区才放弃当前行。
    if (s === '\u0003') {
      if (copyRecentSelection()) return;
      if (copySelection()) return;
      if (runningProcesses.length) {
        runningProcesses.forEach(function (p) { try { p.kill(); } catch (e) {} });
        runningProcesses = [];
        clearServerHint();
        write('^C\r\n');
        prompt();
        return;
      }
      write('^C\r\n'); inputLine = ''; cursorPos = 0; prompt(); return;
    }
    // Ctrl+V：粘贴剪贴板内容到当前行
    if (s === '\u0016') { pasteFromClipboard(); return; }
    // Ctrl+L：清屏但保留当前行
    if (s === '\u000c') { term.clear(); redrawLine(); return; }
    // Ctrl+A / Ctrl+E：行首 / 行尾
    if (s === '\u0001') { cursorPos = 0; redrawLine(); return; }
    if (s === '\u0005') { cursorPos = inputLine.length; redrawLine(); return; }
    // Backspace / Delete
    if (s === '\u007f' || s === '\b') {
      if (cursorPos > 0) {
        inputLine = inputLine.slice(0, cursorPos - 1) + inputLine.slice(cursorPos);
        cursorPos--;
        redrawLine();
      }
      return;
    }
    if (s === '\u001b[3~') {
      if (cursorPos < inputLine.length) {
        inputLine = inputLine.slice(0, cursorPos) + inputLine.slice(cursorPos + 1);
        redrawLine();
      }
      return;
    }
    // 历史上下
    if (s === '\u001b[A') {
      if (history.length) {
        historyIdx = Math.max(0, historyIdx - 1);
        inputLine = history[historyIdx] || '';
        cursorPos = inputLine.length;
        redrawLine();
      }
      return;
    }
    if (s === '\u001b[B') {
      if (history.length) {
        historyIdx = Math.min(history.length, historyIdx + 1);
        inputLine = historyIdx < history.length ? history[historyIdx] : '';
        cursorPos = inputLine.length;
        redrawLine();
      }
      return;
    }
    // 光标左右 / Home / End
    if (s === '\u001b[D') { if (cursorPos > 0) { cursorPos--; redrawLine(); } return; }
    if (s === '\u001b[C') { if (cursorPos < inputLine.length) { cursorPos++; redrawLine(); } return; }
    if (s === '\u001b[H') { cursorPos = 0; redrawLine(); return; }
    if (s === '\u001b[F') { cursorPos = inputLine.length; redrawLine(); return; }
    // Tab：补全当前 token（文件名 / 目录名）
    if (s === '\t') { tabComplete(); return; }
    // 忽略其它控制字符与转义序列
    if (s.charAt(0) === '\x1b') return;
    if (/[\x00-\x1f]/.test(s)) return;
    // 可打印字符：插入到光标位置
    inputLine = inputLine.slice(0, cursorPos) + s + inputLine.slice(cursorPos);
    cursorPos += s.length;
    redrawLine();
  }

  async function listFiles(dir) {
    var entries = await wc.fs.readdir(dir || '.', { encoding: 'utf8', withFileTypes: true });
    return entries.map(function (e) {
      var name = typeof e === 'string' ? e : e.name;
      var isDir = typeof e !== 'string' && (e.isDirectory && e.isDirectory());
      return isDir ? '\x1b[1;34m' + name + '/\x1b[0m' : name;
    });
  }

  // 收集容器里的文本/源码文件交给语言扩展注入运行时 FS。
  // 对齐 Node 进程能看到的项目文件：从容器根遍历（不按 cwd 过滤），保留完整
  // 相对路径，运行时再按 cwd 切目录，这样脚本里的相对路径 / ../ 都能解析。
  async function collectSourceFiles(inst, dir, lang) {
    var ext;
    if (lang === 'moonbit') ext = /\.(mbt|json|moon\.mod)$/i;
    else if (lang === 'go') ext = /\.(go|json|txt|md|ya?ml|toml|mod|sum)$/i;
    else if (lang === 'rust') ext = /\.(rs|json|txt|md|ya?ml|toml)$/i;
    else ext = /\.(py|pyi|json|txt|csv|tsv|md|ya?ml|toml|ini|cfg|conf|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|vue|mbt|log|dat|env|sh|sql)$/i;
    var MAX_FILES = 400;
    var MAX_BYTES = 2 * 1024 * 1024;
    var out = {};
    var count = 0;
    async function walk(d, prefix) {
      var entries;
      try { entries = await inst.fs.readdir(d, { encoding: 'utf8', withFileTypes: true }); }
      catch (e) { return; }
      for (var i = 0; i < entries.length; i++) {
        if (count >= MAX_FILES) return;
        var e = entries[i];
        var name = typeof e === 'string' ? e : e.name;
        if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'build' ||
            name === '.vscode' || name === '.cache' || name.charAt(0) === '.') continue;
        var isDir = typeof e !== 'string' && e.isDirectory && e.isDirectory();
        var full = (d === '/' ? '' : d) + '/' + name;
        var rel = prefix ? prefix + '/' + name : name;
        if (isDir) { await walk(full, rel); continue; }
        if (!ext.test(name) && !/^(Makefile|Dockerfile|README|LICENSE)$/i.test(name)) continue;
        try {
          var text = await inst.fs.readFile(full, 'utf8');
          if (typeof text !== 'string') continue;
          if (text.length > MAX_BYTES) continue;
          out[rel] = text;
          count++;
        } catch (e2) {}
      }
    }
    await walk('/', '');
    return out;
  }

  // Tab 补全：补全光标所在 token 的文件名 / 目录名，模仿 bash 行为。
  function commonPrefix(list) {
    if (!list.length) return '';
    var p = list[0];
    for (var i = 1; i < list.length; i++) {
      var j = 0;
      while (j < p.length && j < list[i].length && p[j] === list[i][j]) j++;
      p = p.slice(0, j);
    }
    return p;
  }

  function applyCompletions(names, prefix, dir, start) {
    if (!names.length) return;
    if (names.length === 1) {
      var one = names[0].name + (names[0].dir ? '/' : ' ');
      inputLine = inputLine.slice(0, start) + dir + one + inputLine.slice(cursorPos);
      cursorPos = start + dir.length + one.length;
      redrawLine();
      return;
    }
    // 多个匹配：补到最长公共前缀，并另起一行列出候选（bash 风格）
    var cp = commonPrefix(names.map(function (n) { return n.name; }));
    if (cp.length > prefix.length) {
      inputLine = inputLine.slice(0, start) + dir + cp + inputLine.slice(cursorPos);
      cursorPos = start + dir.length + cp.length;
      redrawLine();
    }
    write('\r\n');
    writeln(names.map(function (n) { return n.dir ? '\x1b[1;34m' + n.name + '/\x1b[0m' : n.name; }).join('   '));
    redrawLine();
  }

  // Tab：第一个 token 补全命令，后面按当前 cwd 补全路径。
  async function tabComplete() {
    if (!wc || !term) return;
    var before = inputLine.slice(0, cursorPos);
    var m = /(^|\s)([^\s]*)$/.exec(before);
    if (!m) return;
    var token = m[2];
    var tokenStart = cursorPos - token.length;
    var isCommandToken = !m[1] && token.charAt(0) !== '/';
    if (isCommandToken) {
      var cmds = COMMANDS.filter(function (c) { return c.indexOf(token) === 0; })
        .map(function (c) { return { name: c, dir: false }; });
      applyCompletions(cmds, token, '', tokenStart);
      return;
    }
    var slash = token.lastIndexOf('/');
    var dir = slash >= 0 ? token.slice(0, slash + 1) : '';
    var prefix = slash >= 0 ? token.slice(slash + 1) : token;
    var entries;
    try {
      entries = await wc.fs.readdir(resolvePath(dir || '.'), { encoding: 'utf8', withFileTypes: true });
    } catch (e) { return; }
    var names = entries.map(function (e) { return typeof e === 'string' ? e : e.name; })
      .filter(function (n) { return n.indexOf(prefix) === 0; })
      .map(function (n) {
        var e = entries.find(function (x) { return (typeof x === 'string' ? x : x.name) === n; });
        var isDir = e && typeof e !== 'string' && e.isDirectory && e.isDirectory();
        return { name: n, dir: !!isDir };
      });
    applyCompletions(names, prefix, dir, tokenStart + dir.length);
  }

  // 只允许一个 dev server：再起一个会端口冲突，后启的实例根本访问不到。
  async function stopAttachedServer() {
    var proc = attachedProcess || runningProcesses[runningProcesses.length - 1];
    if (!proc) return;
    try { proc.kill(); } catch (e) {}
    try { await Promise.race([proc.exit, wait(1200)]); } catch (e) {}
    var i = runningProcesses.indexOf(proc);
    if (i >= 0) runningProcesses.splice(i, 1);
    releaseAttachedProcess(proc, false);
  }

  // 长驻服务（vite dev server 等）：启动进程、接好输出流就返回，
  // 不 await exit（否则命令行永久卡住、超时还会把 server 杀掉）。
  async function runProcessDetached(cmd, args) {
    if (!wc) throw new Error('运行时未就绪');
    await stopAttachedServer();
    var proc = await wc.spawn(cmd, args, {
      terminal: { cols: 100, rows: 30 },
      cwd: cwd || '/'
    });
    runningProcesses.push(proc);
    attachServerProcess(proc);
    proc.output.pipeTo(new WritableStream({
      write: function (chunk) { write(chunk); }
    })).catch(function () { /* ignore */ });
    proc.exit.then(function () {
      var i = runningProcesses.indexOf(proc);
      if (i >= 0) runningProcesses.splice(i, 1);
    });
    return proc;
  }

  async function runProcess(cmd, args, timeoutMs) {
    var proc = await wc.spawn(cmd, args, {
      terminal: { cols: 100, rows: 30 },
      cwd: cwd || '/'
    });
    // 前台进程同样占住终端：运行期间键盘输入不进命令行，退出后自动归还提示符。
    runningProcesses.push(proc);
    attachServerProcess(proc, false); // execute() 在 await 返回后统一落提示符
    proc.output.pipeTo(new WritableStream({
      write: function (chunk) { write(chunk); }
    })).catch(function () { /* ignore */ });
    try {
      return await Promise.race([
        proc.exit,
        new Promise(function (r) { setTimeout(function () { try { proc.kill(); } catch (e) {} r(-1); }, timeoutMs || 120000); })
      ]);
    } finally {
      var i = runningProcesses.indexOf(proc);
      if (i >= 0) runningProcesses.splice(i, 1);
    }
  }

  // 这些命令直接走官方 FileSystemAPI，不再靠假 shell：
  // https://webcontainers.io/api 文档中的 mkdir/readdir/readFile/writeFile/
  // rename/rm/watch 都在这里接上，help 列出的每条都能真跑。
  var fsWatchers = [];
  var COMMANDS = ['cd', 'ls', 'tree', 'cat', 'mkdir', 'touch', 'write', 'mv', 'rm',
    'cp', 'head', 'tail', 'wc', 'grep', 'find', 'echo', 'sort', 'uniq', 'stat', 'du',
    'basename', 'dirname', 'seq', 'date', 'whoami', 'uname', 'history', 'env',
    'watch', 'unwatch', 'pwd', 'ps', 'npm', 'node', 'npx',
    'ftc-sync', 'ftc-deps-save', 'ftc-deps-restore', 'ftc-deps-status',
    'ftc-preview', 'python', 'python3', 'pip', 'pip3', 'moon', 'moon-run', 'moon-build',
    'go', 'rustc', 'cargo', 'clear', 'help'];
  // 所有路径都从这里解析：绝对路径以 / 开头；其它相对当前 cwd。
  function resolvePath(value) {
    var p = String(value == null || value === '' ? '.' : value).trim();
    if (p === '~') p = '/';
    var parts = (p.charAt(0) === '/' ? p : (cwd ? cwd + '/' : '') + p).split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part || part === '.') continue;
      if (part === '..') { out.pop(); continue; }
      out.push(part);
    }
    return out.join('/');
  }
  function fsPath(value) { return resolvePath(value); }
  // 提示符显示完整容器路径，和 pwd 一致。只显示末级目录时，/src/t 和 /t
  // 都会变成 t，多层级里看不出自己在哪。
  function cwdName() {
    return cwd ? '/' + cwd : '/';
  }
  async function ensureParentDirs(inst, path) {
    var parts = fsPath(path).split('/').filter(Boolean);
    parts.pop();
    var cur = '';
    for (var i = 0; i < parts.length; i++) {
      cur += '/' + parts[i];
      try { await inst.fs.mkdir(cur); } catch (e) { /* 已存在 */ }
    }
  }
  async function fsCommand(inst, cmd, args) {
    var fs = inst.fs;
    if (cmd === 'cd') {
      var next = fsPath(args[0] || '/');
      try {
        await fs.readdir(next || '.', { encoding: 'utf8' });
      } catch (e) {
        writeln('\x1b[31mcd: 没有那个目录：' + (args[0] || '/') + '\x1b[0m');
        return true;
      }
      cwd = next;
      return true;
    }
    if (cmd === 'ls') {
      var names = await fs.readdir(fsPath(args[0] || '.'), { encoding: 'utf8' });
      writeln(names.length ? names.join('   ') : '(空目录)');
      return true;
    }
    if (cmd === 'tree') {
      // 选项：-a 显示隐藏；-L <n> 展开到第 n 层（默认只看一级）；-I <glob,glob> 排除；其余位置参数是路径。
      var showAll = false, maxDepth = 1, explicitDepth = false, ignore = [], pathArg = [];
      for (var ti = 0; ti < args.length; ti++) {
        var a = args[ti];
        if (a === '-a' || a === '--all') showAll = true;
        else if (a === '-L' || a === '--level') { maxDepth = parseInt(args[++ti], 10) || 0; explicitDepth = true; }
        else if (a === '-I' || a === '--ignore') { if (args[ti + 1]) ignore = String(args[++ti]).split(',').filter(Boolean); }
        else pathArg.push(a);
      }
      var root = fsPath(pathArg[0] || '.');
      try {
        await fs.readdir(root, { encoding: 'utf8' });
      } catch (e) {
        writeln('\x1b[31mtree: 没有那个目录：' + (pathArg[0] || '.') + '\x1b[0m');
        return true;
      }
      function ignored(name) {
        if (!showAll && /^\./.test(name)) return true;
        return ignore.some(function (g) {
          var re = new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
          return re.test(name);
        });
      }
      var dirs = 0, files = 0;
      writeln('\x1b[1;34m' + root + '\x1b[0m');
      async function walk(dir, prefix, depth) {
        var entries;
        try {
          entries = await fs.readdir(dir, { encoding: 'utf8', withFileTypes: true });
        } catch (e) { return; }
        var list = entries.map(function (e) {
          return typeof e === 'string' ? { name: e, dir: false } : { name: e.name, dir: !!e.isDirectory ? e.isDirectory() : !!e.dir };
        }).filter(function (e) { return !ignored(e.name); })
          .sort(function (x, y) { return x.name.localeCompare(y.name); });
        for (var i = 0; i < list.length; i++) {
          var e = list[i];
          var last = i === list.length - 1;
          var branch = prefix + (last ? '└── ' : '├── ');
          if (e.dir) { dirs++; writeln(branch + '\x1b[1;34m' + e.name + '\x1b[0m'); }
          else { files++; writeln(branch + e.name); }
          if (e.dir && (!maxDepth || depth + 1 < maxDepth)) {
            await walk((dir === '/' ? '' : dir) + '/' + e.name,
              prefix + (last ? '    ' : '│   '), depth + 1);
          }
        }
      }
      await walk(root, '', 0);
      writeln('\x1b[2m' + dirs + ' 个目录，' + files + ' 个文件' +
        (explicitDepth ? '（深度 ≤ ' + maxDepth + '）' : '') + '\x1b[0m');
      return true;
    }
    if (cmd === 'cat') {
      if (!args.length) { writeln('\x1b[31m用法：cat <file>\x1b[0m'); return true; }
      writeln(await fs.readFile(fsPath(args[0]), 'utf8'));
      return true;
    }
    if (cmd === 'mkdir') {
      if (!args.length) { writeln('\x1b[31m用法：mkdir <dir>\x1b[0m'); return true; }
      await fs.mkdir(fsPath(args[0]), { recursive: true });
      return true;
    }
    if (cmd === 'touch') {
      if (!args.length) { writeln('\x1b[31m用法：touch <file>\x1b[0m'); return true; }
      var target = fsPath(args[0]);
      await ensureParentDirs(inst, target);
      try { await fs.readFile(target); } catch (e) { await fs.writeFile(target, ''); }
      return true;
    }
    if (cmd === 'write') {
      if (args.length < 2) { writeln('\x1b[31m用法：write <file> <text>\x1b[0m'); return true; }
      var file = fsPath(args[0]);
      await ensureParentDirs(inst, file);
      await fs.writeFile(file, args.slice(1).join(' '));
      return true;
    }
    if (cmd === 'mv') {
      if (args.length < 2) { writeln('\x1b[31m用法：mv <from> <to>\x1b[0m'); return true; }
      var to = fsPath(args[1]);
      await ensureParentDirs(inst, to);
      await fs.rename(fsPath(args[0]), to);
      return true;
    }
    if (cmd === 'rm') {
      var recursive = args.some(function (a) { return /^-[rf]+$/.test(a); });
      var path = fsPath(args.filter(function (a) { return !/^-[rf]+$/.test(a); })[0]);
      if (!path || path === '/') { writeln('\x1b[31m用法：rm [-r] <path>\x1b[0m'); return true; }
      await fs.rm(path, { recursive: recursive });
      return true;
    }
    if (cmd === 'watch') {
      var path = fsPath(args[0] || '.');
      var watcher = fs.watch(path, { recursive: true }, function (event, filename) {
        writeln('\x1b[2m[watch] ' + event + ' ' + (filename || '') + '\x1b[0m');
      });
      fsWatchers.push({ path: path, watcher: watcher });
      writeln('已监听 ' + path + '（Ctrl+C 停止进程，watch 本身无需停止）');
      return true;
    }
    if (cmd === 'unwatch') {
      var path = fsPath(args[0] || '.');
      var kept = [];
      fsWatchers.forEach(function (w) {
        if (w.path !== path) { kept.push(w); return; }
        try { w.watcher.close(); } catch (e) {}
      });
      fsWatchers = kept;
      writeln('已停止监听 ' + path);
      return true;
    }
    if (await extraFsCommand(inst, cmd, args)) return true;
    return false;
  }

  // 扩展命令：全部基于 WebContainer fs API，不依赖容器里是否装了 coreutils。
  async function extraFsCommand(inst, cmd, args) {
    var fs = inst.fs;
    function usage(msg) { writeln('\x1b[31m' + msg + '\x1b[0m'); return true; }
    function num(v, dflt) { var n = parseInt(v, 10); return isNaN(n) ? dflt : n; }
    // path 必须是已解析路径（经 fsPath）；此处不再二次解析，否则 cwd 非空时会
    // 把 "SH/a.txt" 再前置成 "SH/SH/a.txt"。
    async function readText(path) { return fs.readFile(path, 'utf8'); }
    async function readLines(path) {
      var t = await readText(path);
      var lines = t.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      return lines;
    }
    function globToRe(g) {
      return new RegExp('^' + String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    }
    async function walkFiles(dir, out, base) {
      var entries;
      try { entries = await fs.readdir(dir, { encoding: 'utf8', withFileTypes: true }); }
      catch (e) { return; }
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        var name = typeof e === 'string' ? e : e.name;
        if (name === '.' || name === '..') continue;
        var full = (dir === '' || dir === '/' ? '' : dir) + '/' + name;
        var isDir = typeof e !== 'string' && e.isDirectory && e.isDirectory();
        if (isDir) await walkFiles(full, out, base);
        else out.push({ path: full, rel: base ? full.slice(base.length + 1) : full, dir: false });
      }
    }

    // cp [-r] <from> <to>
    if (cmd === 'cp') {
      var rec = args.some(function (a) { return a === '-r' || a === '-R' || a === '--recursive'; });
      var operands = args.filter(function (a) { return a.charAt(0) !== '-'; });
      if (operands.length < 2) return usage('用法：cp [-r] <from> <to>');
      var src = fsPath(operands[0]), dst = fsPath(operands[1]);
      async function copyEntry(s, d) {
        var isDir = false;
        try { await fs.readdir(s, { encoding: 'utf8' }); isDir = true; } catch (e) {}
        if (isDir) {
          if (!rec) { writeln('\x1b[33mcp: 略过目录 ' + s + '（用 -r 递归复制）\x1b[0m'); return; }
          await fs.mkdir(d, { recursive: true });
          var ents = await fs.readdir(s, { encoding: 'utf8', withFileTypes: true });
          for (var i = 0; i < ents.length; i++) {
            var nm = typeof ents[i] === 'string' ? ents[i] : ents[i].name;
            await copyEntry(s + '/' + nm, d + '/' + nm);
          }
        } else {
          await ensureParentDirs(inst, d);
          // WebContainer fs：不带 encoding 返回 Uint8Array，直接写入即二进制安全。
          var buf = await fs.readFile(s);
          await fs.writeFile(d, buf);
        }
      }
      try { await copyEntry(src, dst); }
      catch (e) { writeln('\x1b[31mcp: ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // head [-n N] <file> / tail [-n N] <file>
    if (cmd === 'head' || cmd === 'tail') {
      var n = 10, file = null;
      for (var i = 0; i < args.length; i++) {
        if (args[i] === '-n' && args[i + 1] != null) n = num(args[++i], 10);
        else if (/^-\d+$/.test(args[i])) n = num(args[i].slice(1), 10);
        else if (args[i].charAt(0) !== '-') file = args[i];
      }
      if (!file) return usage('用法：' + cmd + ' [-n N] <file>');
      try {
        var lines = await readLines(fsPath(file));
        var picked = cmd === 'head' ? lines.slice(0, n) : lines.slice(Math.max(0, lines.length - n));
        writeln(picked.join('\n'));
      } catch (e) { writeln('\x1b[31m' + cmd + ': ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // wc [-l|-w|-c] <file...>（多文件逐行输出并合计）
    if (cmd === 'wc') {
      var flag = args.find(function (a) { return a === '-l' || a === '-w' || a === '-c'; });
      var targets = args.filter(function (a) { return a.charAt(0) !== '-'; });
      if (!targets.length) return usage('用法：wc [-l|-w|-c] <file...>');
      var sumL = 0, sumW = 0, sumB = 0;
      try {
        for (var wi = 0; wi < targets.length; wi++) {
          var text = await readText(fsPath(targets[wi]));
          var lc = text.split('\n').length - (text.charAt(text.length - 1) === '\n' ? 1 : 0);
          var wc = text.trim() ? text.trim().split(/\s+/).length : 0;
          var bc = new TextEncoder().encode(text).length;
          sumL += lc; sumW += wc; sumB += bc;
          writeln((flag === '-l' ? lc : flag === '-w' ? wc : flag === '-c' ? bc : lc + ' ' + wc + ' ' + bc) + ' ' + targets[wi]);
        }
        if (targets.length > 1) {
          writeln((flag === '-l' ? sumL : flag === '-w' ? sumW : flag === '-c' ? sumB : sumL + ' ' + sumW + ' ' + sumB) + ' total');
        }
      } catch (e) { writeln('\x1b[31mwc: ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // grep [-i] [-n] [-r] [-v] <pattern> [file|dir]
    if (cmd === 'grep') {
      var ci = false, ln = false, rv = false, inv = false, pat = null, src2 = null;
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-i') ci = true;
        else if (a === '-n') ln = true;
        else if (a === '-r' || a === '-R') rv = true;
        else if (a === '-v') inv = true;
        else if (a.charAt(0) === '-') { /* 忽略未知选项 */ }
        else if (pat === null) pat = a;
        else src2 = a;
      }
      if (pat === null) return usage('用法：grep [-i] [-n] [-r] [-v] <pattern> [file|dir]');
      var re;
      try { re = new RegExp(pat, ci ? 'i' : ''); }
      catch (e) { return usage('grep: 无效的正则表达式：' + pat); }
      try {
        var files = [];
        if (src2) {
          var isDir = false;
          try { await fs.readdir(fsPath(src2), { encoding: 'utf8' }); isDir = true; } catch (e) {}
          if (isDir || rv) {
            var base2 = fsPath(src2);
            await walkFiles(base2, files, base2);
          } else files.push({ path: fsPath(src2), rel: src2 });
        } else {
          var cur = fsPath('.');
          await walkFiles(cur, files, cur);
        }
        var hits = 0;
        for (var f = 0; f < files.length; f++) {
          var lines;
          try { lines = await readLines(files[f].path); } catch (e) { continue; }
          for (var k = 0; k < lines.length; k++) {
            var match = re.test(lines[k]);
            if (inv ? !match : match) {
              hits++;
              var prefix = files.length > 1 ? files[f].rel + ':' : '';
              writeln(prefix + (ln ? (k + 1) + ':' : '') + lines[k]);
            }
          }
        }
        if (!hits && inv === false) { /* 无匹配，与真实 grep 一致静默退出 */ }
      } catch (e) { writeln('\x1b[31mgrep: ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // find [path] [-name glob] [-type f|d]
    if (cmd === 'find') {
      var root2 = '.', namePat = null, typeF = null;
      for (var i = 0; i < args.length; i++) {
        if (args[i] === '-name' && args[i + 1] != null) namePat = args[++i];
        else if (args[i] === '-type' && args[i + 1] != null) typeF = args[++i];
        else if (args[i].charAt(0) !== '-') root2 = args[i];
      }
      var base3 = fsPath(root2);
      var list = [];
      try { await walkFiles(base3, list, base3); }
      catch (e) { return usage('find: 无法读取 ' + root2); }
      var nameRe = namePat ? globToRe(namePat) : null;
      var out3 = list.filter(function (x) {
        if (typeF === 'f' && x.dir) return false;
        if (typeF === 'd' && !x.dir) return false;
        if (nameRe && !nameRe.test(x.rel.split('/').pop())) return false;
        return true;
      });
      writeln(out3.map(function (x) { return (root2 === '.' ? './' : root2 + '/') + x.rel; }).join('\n'));
      return true;
    }

    // echo [-n] <text...>
    if (cmd === 'echo') {
      var noNl = args[0] === '-n';
      var body = args.slice(noNl ? 1 : 0).join(' ');
      if (noNl) write(body); else writeln(body);
      return true;
    }

    // sort [-r] [-u] <file>
    if (cmd === 'sort') {
      var rev = args.indexOf('-r') >= 0, uniqOnly = args.indexOf('-u') >= 0;
      var f4 = args.find(function (a) { return a.charAt(0) !== '-'; });
      if (!f4) return usage('用法：sort [-r] [-u] <file>');
      try {
        var ls4 = await readLines(fsPath(f4));
        ls4.sort(function (a, b) { return a.localeCompare(b); });
        if (rev) ls4.reverse();
        if (uniqOnly) ls4 = ls4.filter(function (v, i, arr) { return i === 0 || v !== arr[i - 1]; });
        writeln(ls4.join('\n'));
      } catch (e) { writeln('\x1b[31msort: ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // uniq [-c] <file>
    if (cmd === 'uniq') {
      var cnt = args.indexOf('-c') >= 0;
      var f5 = args.find(function (a) { return a.charAt(0) !== '-'; });
      if (!f5) return usage('用法：uniq [-c] <file>');
      try {
        var ls5 = await readLines(fsPath(f5)), res5 = [];
        for (var i = 0; i < ls5.length; i++) {
          var c = 1;
          while (i + 1 < ls5.length && ls5[i + 1] === ls5[i]) { c++; i++; }
          res5.push((cnt ? String(c).padStart(7) + ' ' : '') + ls5[i]);
        }
        writeln(res5.join('\n'));
      } catch (e) { writeln('\x1b[31muniq: ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // stat <file|dir>
    if (cmd === 'stat') {
      var f6 = args.find(function (a) { return a.charAt(0) !== '-'; });
      if (!f6) return usage('用法：stat <path>');
      var p6 = fsPath(f6);
      try {
        var info6 = fs.stat ? await fs.stat(p6) : null;
        var size6 = info6 && info6.size != null ? info6.size : '?';
        var type6 = info6 && info6.isDirectory ? (info6.isDirectory() ? '目录' : '文件') : '?';
        writeln('  File: ' + f6);
        writeln('  Type: ' + type6);
        writeln('  Size: ' + size6);
      } catch (e) { writeln('\x1b[31mstat: ' + ((e && e.message) || e) + '\x1b[0m'); }
      return true;
    }

    // du [-h] [dir]
    if (cmd === 'du') {
      var human = args.indexOf('-h') >= 0;
      var d7 = args.find(function (a) { return a.charAt(0) !== '-'; }) || '.';
      var files7 = [];
      try { await walkFiles(fsPath(d7), files7, fsPath(d7)); }
      catch (e) { return usage('du: 无法读取 ' + d7); }
      var total7 = 0;
      for (var i = 0; i < files7.length; i++) {
        try {
          var b = await fs.readFile(files7[i].path);
          total7 += b.byteLength || b.length || 0;
        } catch (e) {}
      }
      var show7 = human ? (total7 / 1048576).toFixed(1) + 'M' : String(total7);
      writeln(show7 + '\t' + d7);
      return true;
    }

    // basename <path> / dirname <path>
    if (cmd === 'basename' || cmd === 'dirname') {
      var p8 = args[0];
      if (!p8) return usage('用法：' + cmd + ' <path>');
      var parts8 = String(p8).replace(/\/+$/, '').split('/');
      if (cmd === 'basename') writeln(parts8.pop() || '/');
      else writeln(parts8.slice(0, -1).join('/') || '/');
      return true;
    }

    // seq <n> / seq <a> <b> / seq <a> <step> <b>
    if (cmd === 'seq') {
      var ns = args.map(function (a) { return num(a, NaN); }).filter(function (n) { return !isNaN(n); });
      if (!ns.length) return usage('用法：seq <n> 或 seq <a> <b> 或 seq <a> <step> <b>');
      var start9 = ns.length === 1 ? 1 : ns[0];
      var step9 = ns.length === 3 ? ns[1] : 1;
      var end9 = ns.length === 1 ? ns[0] : ns[ns.length - 1];
      var seq9 = [];
      if (step9 === 0) return usage('seq: 步长不能为 0');
      for (var v = start9; step9 > 0 ? v <= end9 : v >= end9; v += step9) {
        seq9.push(v);
        if (seq9.length > 100000) break;
      }
      writeln(seq9.join('\n'));
      return true;
    }

    // date / whoami / uname / history / env
    if (cmd === 'date') {
      var d = new Date();
      writeln(d.toString());
      return true;
    }
    if (cmd === 'whoami') { writeln('user'); return true; }
    if (cmd === 'uname') {
      var a9 = args.indexOf('-a') >= 0;
      writeln(a9 ? 'Linux webcontainer 5.10.0 WebContainer x86_64 GNU/Linux' : 'Linux');
      return true;
    }
    if (cmd === 'history') {
      writeln(history.map(function (h, i) { return String(i + 1).padStart(4) + '  ' + h; }).join('\n'));
      return true;
    }
    if (cmd === 'env') {
      writeln('PWD=/' + cwd);
      writeln('HOME=/');
      writeln('SHELL=/bin/jsh');
      writeln('TERM=xterm-256color');
      return true;
    }
    return false;
  }

  // ---- shell 层：通配符展开、管道、重定向。全部基于现有 executeSimple ----
  // 按顶层分隔符拆行，忽略引号内的分隔符。
  function splitTopLevel(line, seps) {
    var out = [], cur = '', quote = null, depth = 0;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (quote) {
        cur += ch;
        if (ch === quote && line.charAt(i - 1) !== '\\') quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '\\' && i + 1 < line.length) { cur += ch + line.charAt(++i); continue; }
      if (seps.indexOf(ch) >= 0) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur);
    return out;
  }

  // 带引号标记的 tokenize：quoted=true 的 token 不做 glob 展开（引号内是字面量）。
  function spawnArgsDetailed(input) {
    var out = [], re = /"([^"]*)"|'([^']*)'|(\S+)/g, m;
    while ((m = re.exec(input))) {
      if (m[1] !== undefined) out.push({ text: m[1], quoted: true });
      else if (m[2] !== undefined) out.push({ text: m[2], quoted: true });
      else out.push({ text: m[3], quoted: false });
    }
    return out;
  }

  // 展开一个 glob token 为匹配路径列表（基于当前 cwd）。无通配符返回原样。
  async function expandGlobToken(inst, token) {
    if (!/[*?]/.test(token)) return [token];
    // 拆成目录部分 + 模式部分
    var slash = token.lastIndexOf('/');
    var dirPart = slash >= 0 ? token.slice(0, slash) : '';
    var pattern = slash >= 0 ? token.slice(slash + 1) : token;
    var re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    var targetDir = fsPath(dirPart || '.');
    var names;
    try { names = await inst.fs.readdir(targetDir, { encoding: 'utf8' }); }
    catch (e) { return [token]; }
    var matched = names.filter(function (n) { return n !== '.' && n !== '..' && re.test(n); })
      .sort().map(function (n) { return (dirPart ? dirPart + '/' : '') + n; });
    return matched.length ? matched : [token];
  }

  // shell 主入口。返回 true 表示已处理（含 shell 元字符），false 表示交给简单执行。
  async function runShell(line) {
    var inst = await boot();

    // 1) 通配符展开：只展开未加引号且含 glob 的参数（引号内是字面量，如 find -name "*.txt"）。
    var tokens = spawnArgsDetailed(line);
    var hadGlob = tokens.some(function (t) { return !t.quoted && /[*?]/.test(t.text); });
    if (hadGlob) {
      var expanded = [];
      for (var i = 0; i < tokens.length; i++) {
        if (!tokens[i].quoted && /[*?]/.test(tokens[i].text)) {
          var xs = await expandGlobToken(inst, tokens[i].text);
          expanded = expanded.concat(xs.map(function (x) { return { text: x, quoted: false }; }));
        } else {
          expanded.push(tokens[i]);
        }
      }
      line = expanded.map(function (t) { return t.quoted ? '"' + t.text.replace(/"/g, '\\"') + '"' : t.text; }).join(' ');
    }

    // 2) 重定向：只在整行末尾取 > 或 >>，且不在引号内。
    var redir = null; // { target, append }
    var gtPos = -1, gtLen = 0, append = false, quote = null;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (quote) { if (ch === quote && line.charAt(i - 1) !== '\\') quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '>') {
        if (line.charAt(i + 1) === '>') { gtPos = i; gtLen = 2; append = true; i++; }
        else { gtPos = i; gtLen = 1; append = false; }
      }
    }
    if (gtPos >= 0) {
      var target = line.slice(gtPos + gtLen).trim();
      if (!target) { writeln('\x1b[31mshell: 重定向缺少目标文件\x1b[0m'); prompt(); return true; }
      redir = { target: target, append: append };
      line = line.slice(0, gtPos).trim();
    }

    // 3) 管道：按顶层 | 拆分。
    var segments = splitTopLevel(line, ['|']).map(function (s) { return s.trim(); }).filter(Boolean);

    if (segments.length <= 1 && !redir) {
      // 只有 glob 展开、没有管道/重定向：执行展开后的命令（executeSimple 会落提示符）。
      if (hadGlob) { await executeSimple(line); return true; }
      return false; // 无 shell 操作，交回简单执行
    }

    // 4) 顺序执行每段，输出作为下一段 stdin（用隐藏临时文件承载）。
    var tmpFile = fsPath('.') ? fsPath('.') + '/.__ftc_pipe' : '.__ftc_pipe';
    var pipeIn = null; // 上一段输出文本
    var finalOut = '';
    for (var s = 0; s < segments.length; s++) {
      var seg = segments[s];
      // 把上一段输出写入临时文件，并作为本段最后一个参数注入。
      if (pipeIn !== null) {
        try { await inst.fs.writeFile(tmpFile, pipeIn, 'utf8'); }
        catch (e) { writeln('\x1b[31mshell: 无法写管道临时文件：' + e.message + '\x1b[0m'); break; }
        seg = seg + ' ' + tmpFile;
      }
      var sink = [];
      var prevSink = activeSink;
      activeSink = sink;
      try { await executeSimple(seg); }
      catch (e) { sink.push('\x1b[31mshell: ' + ((e && e.message) || e) + '\x1b[0m\r\n'); }
      activeSink = prevSink;
      var text = sink.join('');
      // 去掉 ANSI 与捕获里可能的提示符残片
      text = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\x1b\[[0-9;]*m/g, '');
      // 提取提示符之前的正文（提示符形如 " /path $ "）
      var pm = text.search(/\s\/[^\s]*\s\$\s?$/);
      if (pm >= 0) text = text.slice(0, pm);
      finalOut = text;
      pipeIn = text;
    }

    // 5) 输出结果：重定向写文件，否则打印到终端。
    if (redir) {
      var dest = fsPath(redir.target);
      try {
        var content = finalOut.replace(/\r\n/g, '\n').replace(/\n$/, '');
        if (redir.append) {
          var old = '';
          try { old = await inst.fs.readFile(dest, 'utf8'); } catch (e) {}
          content = old.replace(/\n$/, '') + '\n' + content;
        }
        await ensureParentDirs(inst, dest);
        await inst.fs.writeFile(dest, content, 'utf8');
      } catch (e) { writeln('\x1b[31mshell: 重定向失败：' + e.message + '\x1b[0m'); }
    } else {
      writeln(finalOut.replace(/\n$/, ''));
    }
    // 清理临时文件
    try { await inst.fs.rm(tmpFile); } catch (e) {}
    prompt();
    return true;
  }

  async function execute(raw) {
    // shell 元字符检测：管道 |、重定向 >、通配符 * ? 交给 runShell。
    var trimmed = String(raw || '').trim();
    if (/[|>]/.test(trimmed) || /[*?]/.test(trimmed)) {
      if (await runShell(trimmed)) return;
    }
    return executeSimple(raw);
  }

  async function executeSimple(raw) {
    var line = String(raw || '').trim();
    if (!line) { prompt(); return; }
    history.push(line);
    historyIdx = history.length;
    if (line === 'clear') { term.clear(); prompt(); return; }
    if (line === 'help') {
      writeln('可用命令（Tab 补全命令与路径）：');
      writeln('  ── shell 特性 ──');
      writeln('  管道 |            如 cat a.txt | grep apple | head -2');
      writeln('  重定向 > / >>     如 grep apple a.txt > out.txt（>> 追加）');
      writeln('  通配符 * ?        如 wc -l *.txt、cat /SH/*.txt');
      writeln('  cd [dir]              切换当前目录（支持 .. 和绝对路径）');
      writeln('  ls [dir]              列出目录');
      writeln('  tree [dir] [-L n] [-I glob] [-a]  查看目录树（默认仅一级，-L 展开更深）');
      writeln('  cat <file>            查看文件');
      writeln('  mkdir <dir>           创建目录（含父目录）');
      writeln('  touch <file>          创建空文件');
      writeln('  write <file> <text>   写入文本');
      writeln('  mv <from> <to>        重命名/移动');
      writeln('  rm [-r] <path>        删除文件或目录');
      writeln('  cp [-r] <from> <to>   复制文件/目录（-r 递归）');
      writeln('  head [-n N] <file>    显示前 N 行（默认 10）');
      writeln('  tail [-n N] <file>    显示后 N 行（默认 10）');
      writeln('  wc [-l|-w|-c] <file>  统计行/词/字节数');
      writeln('  grep [-inrv] <pat>    按正则搜索内容（-i 忽略大小写 -n 行号 -r 递归 -v 反选）');
      writeln('  find [dir] [-name g]  查找文件（-name glob / -type f|d）');
      writeln('  echo [-n] <text>      输出文本（-n 不换行）');
      writeln('  sort [-r] [-u] <file> 排序行（-r 倒序 -u 去重）');
      writeln('  uniq [-c] <file>      去重相邻行（-c 计次）');
      writeln('  stat <path>           查看文件信息');
      writeln('  du [-h] [dir]         统计目录大小（-h 人类可读）');
      writeln('  basename / dirname    取路径末段 / 目录部分');
      writeln('  seq <a> [b] [c]       生成数字序列');
      writeln('  date / whoami / uname / history / env  系统信息');
      writeln('  watch [dir]           监听容器内文件变化');
      writeln('  unwatch [dir]         停止监听');
      writeln('  pwd                   当前目录');
      writeln('  ps                    查看长驻进程');
      writeln('  npm install <pkg>     安装依赖（例如 npm install chalk）');
      writeln('  npm run start         运行工作区入口（package.json / index.js）');
      writeln('  node <file>           运行 JS（例如 node index.js）');
      writeln('  ftc-sync              从编辑器工作区重新同步文件到容器');
      writeln('  ftc-deps-save         把容器 node_modules 写回本地工作区（下次免安装）');
      writeln('  ftc-deps-restore      从本地工作区把 node_modules 挂回容器');
      writeln('  ftc-deps-status       查看依赖缓存状态');
      writeln('  ftc-preview           打开/刷新本地同源预览（绕开跨域预览 SW）');
      writeln('  python [file|-c code] 运行 Python（Pyodide，浏览器内）');
      writeln('  pip install <pkg>     安装 wasm 兼容的 Python 包');
      writeln('  moon <file.mbt>       直接编译并运行 MoonBit 源码（浏览器内）');
      writeln('  moon-run <file.mbt>   同上；也支持已编译的 .wasm');
      writeln('  moon-build            查看 MoonBit 编译/运行说明');
      writeln('  go run <file.go>      运行 Go（Yaegi，浏览器内解释执行）');
      writeln('  rustc <file.rs>       编译并运行 Rust（浏览器内 rustc 1.99.1）');
      writeln('  cargo run             同上（编译并运行 main.rs）');
      writeln('  clear                 清屏');
      writeln('  Ctrl+L                清屏');
      writeln('  Ctrl+C / 右键         复制选中文本（无选区则中断）');
      writeln('  Ctrl+V / 右键粘贴     粘贴到命令行');
      prompt();
      return;
    }
    if (line === 'ftc-preview') {
      var pb = window.FTCPreviewBridge;
      if (pb && pb.ready) {
        writeln('\x1b[32m✓ 本地同源预览：' + pb.previewUrl() + '\x1b[0m');
        openPreview(pb.previewUrl());
      } else if (serverHintUrl) {
        writeln('本地桥未就绪，回退到 WebContainer 预览地址。');
        openPreview(serverHintUrl);
      } else {
        writeln('还没有 dev server 地址。先运行 npm run dev。');
      }
      prompt();
      return;
    }

    var parts = spawnArgs(line);
    var cmd = parts.shift();
    var args = parts;

    try {
      var inst = await boot();
      if (cmd === 'pwd') { writeln('/' + cwd); prompt(); return; }
      if (cmd === 'ps') {
        writeln(runningProcesses.length ? ('长驻进程：' + runningProcesses.length) : '没有长驻进程');
        prompt();
        return;
      }
      if (await fsCommand(inst, cmd, args)) { prompt(); return; }
      if (cmd === 'ftc-sync') {
        var sync = window.FTCWorkspaceSync;
        if (!sync) { writeln('\x1b[31m工作区同步模块未加载\x1b[0m'); prompt(); return; }
        await saveAllEditors();
        var info = await sync.syncTo(inst);
        if (!info) { writeln('\x1b[33m没有打开的工作区文件夹\x1b[0m'); prompt(); return; }
        writeln('\x1b[32m✓ 已同步 ' + info.files + ' 个文件：' + info.roots.join(', ') + '\x1b[0m');
        var e = sync.detectEntry(info.tree);
        if (e) writeln('入口：' + e);
        prompt();
        return;
      }
      if (cmd === 'npm' && (args[0] === 'run' || args[0] === 'start')) {
        // 真跑 npm 脚本，不再自己模拟成 node <entry> —— 否则 vite/webpack
        // 这类 dev server 会被当成普通 JS 加载，.vue/.tsx 直接报错。
        // dev/start 通常是长驻服务：启动后不阻塞命令行，输出继续流式打印。
        await runProcessDetached(cmd, args);
        prompt();
        return;
      }
      if (cmd === 'ftc-deps-save' || cmd === 'ftc-deps-restore' || cmd === 'ftc-deps-status') {
        var dsync = window.FTCWorkspaceSync;
        if (!dsync || !dsync.saveDepsToWorkspace) {
          writeln('\x1b[31m工作区依赖同步模块未加载\x1b[0m'); prompt(); return;
        }
        if (cmd === 'ftc-deps-status') {
          var dinfo = await dsync.depsInfo();
          if (!dinfo) writeln('\x1b[33m没有打开的工作区文件夹\x1b[0m');
          else if (!dinfo.meta) writeln('\x1b[33m没有依赖缓存。执行一次 npm install 后会自动写入。\x1b[0m');
          else writeln('\x1b[32m✓ 依赖缓存：' + dinfo.root + '（' + dinfo.meta.files + ' 个文件 / ' +
            (dinfo.meta.bytes / 1048576).toFixed(1) + ' MB）' +
            (dinfo.fresh ? '，签名一致' : '\x1b[33m，依赖已变化，下次安装后更新\x1b[32m') + '\x1b[0m');
          prompt();
          return;
        }
        var force = args.indexOf('--force') >= 0;
        var started = Date.now();
        var lastReport = 0;
        var progress = function (s) {
          var now = Date.now();
          if (now - lastReport < 700) return;
          lastReport = now;
          var done = s.files || 0;
          var total = s.total || 0;
          write('\r\x1b[2K\x1b[2m  已处理 ' + done + (total ? '/' + total : '') + ' 个文件…\x1b[0m');
        };
        writeln(cmd === 'ftc-deps-save'
          ? '正在把容器 node_modules 写入本地工作区…'
          : '正在从本地工作区挂载 node_modules 到容器…');
        try {
          var dres = cmd === 'ftc-deps-save'
            ? await dsync.saveDepsToWorkspace(inst, { force: force, onProgress: progress })
            : await dsync.restoreDepsToWorkspace(inst, { force: force, onProgress: progress });
          if (cmd === 'ftc-deps-save') {
            writeln('\r\x1b[2K\x1b[32m✓ 已写入 ' + dres.root + '：' + dres.files + ' 个文件 / ' +
              (dres.bytes / 1048576).toFixed(1) + ' MB（' +
              ((Date.now() - started) / 1000).toFixed(1) + 's）\x1b[0m');
          } else if (dres.restored) {
            writeln('\r\x1b[2K\x1b[32m✓ 已从本地挂载 ' + dres.files + ' 个依赖文件，无需 npm install\x1b[0m');
          } else {
            writeln('\r\x1b[2K\x1b[33m' + ({
              'no-workspace': '没有打开的工作区文件夹',
              'no-cache': '本地没有依赖缓存，先执行 npm install',
              'stale': '依赖签名已变化，需要重新 npm install',
              'present': '容器里已有 node_modules，未重复挂载（--force 强制覆盖）',
              'empty-cache': '本地依赖缓存为空',
              'already': '本次会话已经恢复过依赖',
              'error': '恢复失败：' + dres.error
            }[dres.reason] || ('未恢复：' + dres.reason)) + '\x1b[0m');
          }
        } catch (de) {
          writeln('\r\x1b[2K\x1b[31m' + ((de && de.message) || de) + '\x1b[0m');
        }
        prompt();
        return;
      }
      // Python / MoonBit 走扩展桥：把命令与当前 cwd 下的源码文件交给对应
      // Web 扩展（Pyodide / WASI），输出经 onChunk 流式写回同一个终端。
      if (cmd === 'python' || cmd === 'python3' || cmd === 'pip' || cmd === 'pip3' ||
          cmd === 'moon' || cmd === 'moon-run' || cmd === 'moon-build' ||
          cmd === 'go' || cmd === 'rustc' || cmd === 'cargo') {
        var bridge = window.__FTCExtensionTerminalBridge;
        if (!bridge || typeof bridge.call !== 'function') {
          writeln('\x1b[31m' + cmd + '：语言扩展桥未加载\x1b[0m'); prompt(); return;
        }
        var lang = (cmd === 'python' || cmd === 'python3' || cmd === 'pip' || cmd === 'pip3') ? 'python'
          : (cmd === 'go') ? 'go'
          : (cmd === 'rustc' || cmd === 'cargo') ? 'rust'
          : 'moonbit';
        if (cmd === 'moon-build') {
          writeln('MoonBit 源码不需要预先编译。直接运行：');
          writeln('  \x1b[1;33mmoon main.mbt\x1b[0m  或  \x1b[1;33mmoon-run main.mbt\x1b[0m');
          writeln('也可以在本机编译 wasm 后用 \x1b[1;33mmoon-run file.wasm\x1b[0m 运行。');
          prompt(); return;
        }
        var payload;
        var callType = lang + 'Run';
        await syncWorkspaceFresh(inst);
        if (lang === 'python' || lang === 'go' || lang === 'rust') {
          payload = { line: line, files: await collectSourceFiles(inst, cwd, lang), cwd: cwd };
        } else {
          var moonArgs = args.slice();
          if (moonArgs[0] === 'run') moonArgs.shift();
          var target = moonArgs[0];
          // 走 wasm：外部预编译的 wasip1 产物，仍走 WASI shim。
          if (target && /\.wasm$/i.test(target)) {
            var wpath = fsPath(target);
            try {
              var wasmBytes = await inst.fs.readFile(wpath);
              if (typeof wasmBytes === 'string') wasmBytes = new TextEncoder().encode(wasmBytes);
              payload = {
                wasm: wasmBytes.buffer && wasmBytes.buffer instanceof ArrayBuffer
                  ? wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength)
                  : wasmBytes,
                args: moonArgs.slice(1), files: {}, cwd: cwd
              };
            } catch (we) {
              writeln('\x1b[31m读取 wasm 失败：' + ((we && we.message) || we) + '\x1b[0m'); prompt(); return;
            }
          } else {
            // 直接运行 .mbt：浏览器内编译 + 执行，不需要 moonc / wasm。
            var sources = [];
            var entryName = '';
            if (target) {
              entryName = target.replace(/^.*\//, '');
              try {
                sources.push({ name: entryName, content: String(await inst.fs.readFile(fsPath(target), 'utf8')) });
              } catch (se) {
                writeln('\x1b[31m读取源码失败：' + ((se && se.message) || se) + '\x1b[0m'); prompt(); return;
              }
            } else {
              var dirEntries = [];
              try {
                dirEntries = await inst.fs.readdir(fsPath('.'), { encoding: 'utf8', withFileTypes: true });
              } catch (de) {}
              var names = dirEntries.map(function (e) { return typeof e === 'string' ? e : e.name; })
                .filter(function (n) { return /\.mbt$/i.test(n); }).sort();
              if (!names.length) {
                writeln('\x1b[31m当前目录没有 .mbt 文件。用法：moon <file.mbt>\x1b[0m'); prompt(); return;
              }
              entryName = names.indexOf('main.mbt') >= 0 ? 'main.mbt' : names[0];
              // 浏览器内编译器按单文件包处理；只送入口文件，避免同目录下别的
              // .mbt（比如故意写坏的 broken.mbt）把入口一起拖编译失败。
              try {
                sources.push({ name: entryName, content: String(await inst.fs.readFile(fsPath(entryName), 'utf8')) });
              } catch (re) {}
            }
            payload = { files: sources, entry: entryName, cwd: cwd };
            callType = 'moonbitSourceRun';
          }
        }
        lastExitCode = 0;
        try {
          var extResult = await bridge.call(callType, payload, function (chunk) { write(chunk); }, 180000);
          if (extResult && extResult.error) {
            lastExitCode = 1;
            writeln(extResult.error);
          }
        } catch (ce) {
          var emsg = String((ce && ce.message) || ce);
          if (ce && ce.code === 'ABORTED') {
            lastExitCode = 130;
          } else if (emsg === '__MOONBIT_DIAGNOSED__') {
            // MoonBit 诊断已由 worker 按编译器原文输出，这里不再重复。
            lastExitCode = 1;
          } else if (/KeyboardInterrupt/.test(emsg)) {
            lastExitCode = 130;
            writeln(emsg);
          } else {
            lastExitCode = 1;
            writeln(emsg);
          }
        }
        prompt();
        return;
      }
      if (cmd === 'node' && !args.length) args = ['index.js'];
      var isInstall = cmd === 'npm' && (args[0] === 'install' || args[0] === 'i' || args[0] === 'add');
      // 首次 npm install 要从 npm 源拉几十 MB，无痕/冷启动下可能几分钟。
      // 180s 太短会把正常下载误判成超时并 kill 进程，装到一半留下残缺 node_modules。
      var timeout = isInstall ? 15 * 60 * 1000 : 60000;
      var exitCode = await runProcess(cmd, args, timeout);
      // 装完立刻把依赖写回本地工作区：下次刷新页面直接从本地挂回容器，
      // 不用再从 CDN 重下。失败只提示，不影响本次安装结果。
      if (exitCode === 0 && isInstall) {
        var sd = window.FTCWorkspaceSync;
        if (sd && sd.saveDepsToWorkspace) {
          try {
            var sr = await sd.saveDepsToWorkspace(inst, {
              onProgress: function (s) {
                write('\r\x1b[2K\x1b[2m  正在缓存依赖 ' + (s.files || 0) + ' 个文件…\x1b[0m');
              }
            });
            write('\r\x1b[2K');
            writeln('\x1b[2m✓ 依赖已缓存到本地工作区（' + sr.files + ' 个文件），下次启动免安装\x1b[0m');
          } catch (se) {
            write('\r\x1b[2K');
            writeln('\x1b[33m[提示] 依赖缓存跳过：' + ((se && se.message) || se) + '\x1b[0m');
          }
        }
      }
    } catch (e) {
      writeln('\x1b[31m' + (e && e.message || e) + '\x1b[0m');
    }
    prompt();
  }

  async function ensureTerminal() {
    loadXtermCss();
    var container = document.getElementById(TERM_CONTAINER_ID) ||
      document.querySelector('.panel .content .composite.panel');
    if (!container) return null;
    if (term && term.element && term.element.isConnected) return term;

    // #terminal 默认是 position:static，host 的 inset:0 会相对 .panel 定位，
    // 从面板顶边开始盖住 .composite-bar（Problems/Output/Terminal 标签栏）。
    // 把容器变成定位上下文，让 host 只在终端视图区域内铺开。
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';

    var Mod = await loadXterm();
    var t = readTheme();
    themeSig = JSON.stringify(t);
    var host = document.createElement('div');
    host.id = TERM_ID;
    // 背景用主题实色（xterm 画布自身也会画背景，两边一致才不会露边）。
    host.style.cssText = 'position:absolute;inset:0;background:' + t.theme.background +
      ';--ftc-cursor-color:' + t.theme.cursor +
      ';padding:6px 12px;box-sizing:border-box;overflow:hidden;';
    container.appendChild(host);
    // 点终端聚焦输入，但拖拽选中文本时不要抢焦点/清选区（否则无法复制）。
    var mouseDownAt = null;
    host.addEventListener('mousedown', function (ev) {
      mouseDownAt = { x: ev.clientX, y: ev.clientY };
    });
    host.addEventListener('mouseup', function (ev) {
      if (!mouseDownAt) return;
      var moved = Math.abs(ev.clientX - mouseDownAt.x) + Math.abs(ev.clientY - mouseDownAt.y);
      mouseDownAt = null;
      if (moved > 3) return; // 拖选文本：不动焦点，保留选区
      setTimeout(function () { try { if (term) term.focus(); } catch (e) {} }, 0);
    });
    // Ctrl+C 时浏览器 copy 事件会先清掉 xterm 选区，随后 \u0003 才到 onData。
    // 捕获阶段先把选区写进剪贴板并记时间戳，避免 handleData 误判成"无选区"清掉输入行。
    host.addEventListener('copy', function () {
      try {
        var sel = term && term.getSelection ? term.getSelection() : '';
        if (sel && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(sel).catch(function () {});
        }
      } catch (e) {}
    }, true);
    // 右键：有选区就复制（原生终端习惯），没选区交给系统菜单。
    host.addEventListener('contextmenu', function (ev) {
      if (!term || !term.hasSelection || !term.hasSelection()) return;
      ev.preventDefault();
      copySelection();
    });
    // 浏览器 paste 事件（Ctrl+Shift+V / 右键粘贴）：把文本送进行编辑。
    host.addEventListener('paste', function (ev) {
      var text = ev.clipboardData && ev.clipboardData.getData('text');
      if (!text) return;
      ev.preventDefault();
      inputLine = inputLine.slice(0, cursorPos) + text + inputLine.slice(cursorPos);
      cursorPos += text.length;
      redrawLine();
    });

    term = new Mod.Terminal({
      fontFamily: t.fontFamily,
      fontSize: t.fontSize,
      lineHeight: 1.35,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorInactiveStyle: 'bar',
      disableStdin: false,
      scrollback: 2000,
      theme: t.theme
    });
    term.open(host);
    fitToHost();
    // 原生行编辑：所有键盘输入经 onData，字符由 xterm 直接渲染在终端行上。
    term.onData(handleData);
    // Vite 的 Local/Network 地址可被点击。xterm 内置链接处理器只做 confirm + 新窗口，
    // 而且 localhost 指向用户本机；这里接管激活事件，改在编辑器里打开真实预览地址。
    if (term.registerLinkProvider) {
      term.registerLinkProvider({
        provideLinks: function (y, callback) {
          var line = term.buffer.active.getLine(y - 1);
          if (!line) { callback(null); return; }
          var text = line.translateToString(true);
          var links = [];
          var re = /https?:\/\/[^\s"'<>|,;)\]]+/g;
          var m;
          while ((m = re.exec(text))) {
            var raw = m[0].replace(/[.,;:!?]+$/, '');
            if (!raw) continue;
            (function (url) {
              links.push({
                text: url,
                range: {
                  start: { x: m.index + 1, y: y },
                  end: { x: m.index + url.length + 1, y: y }
                },
                activate: function () { activateAddress(url); }
              });
            })(raw);
          }
          callback(links.length ? links : null);
        }
      });
    }
    if (term.onSelectionChange) {
      term.onSelectionChange(function () {
        var s = term.getSelection ? term.getSelection() : '';
        if (s) { lastSelectionText = s; lastSelectionAt = Date.now(); }
      });
    }
    // 欢迎语只保留一行，不再叠第二行 help 提示：会跟 VS Code 原生 Terminal 标签栏重叠。
    writeln('==== Node.js in browser Terminal ====');
    prompt();
    // xterm 自带隐藏 textarea 接收键盘；聚焦它让用户输入直接落到终端行编辑。
    setTimeout(function () { try { term.focus(); } catch (e) {} }, 60);
    return term;
  }

  async function open() {
    try {
      await getCommands().then(function (c) { return c.executeCommand('workbench.action.terminal.new'); });
    } catch (e) { /* 面板可能已开 */ }
    await wait(400);
    return ensureTerminal();
  }

  async function run(cmd, fromPrompt) {
    if (fromPrompt) {
      // 已在终端行内输入。绝不能调 workbench.action.terminal.new（会抢焦点）。
      // 只需让出事件循环一帧——调用方已用 setTimeout 脱离键盘事件同步栈，
      // boot 的 iframe 握手因此不会被饿死。
      await wait(0);
    } else {
      await open();
    }
    if (cmd) {
      busy = true;
      try { await execute(cmd); } finally { busy = false; }
    }
  }

  function patchTerminalTab() {
    var tab = Array.prototype.find.call(
      document.querySelectorAll('.panel .composite-bar li.action-item'),
      function (li) {
        var a = li.querySelector('.action-label');
        return a && /Terminal/i.test(a.getAttribute('aria-label') || a.textContent || '');
      }
    );
    if (!tab || tab.dataset.ftcTerminalBound) return;
    tab.dataset.ftcTerminalBound = '1';
    tab.addEventListener('click', function () {
      setTimeout(function () {
        ensureTerminal().then(function () { if (term) { try { term.focus(); } catch (e) {} } });
      }, 150);
    });
  }

  var wasPanelVisible = false;

  // dev server 就绪地址只做内部回退：展示和点击统一走终端输出的本地地址，
  // 服务就绪后自动打开预览标签，不再往终端右上角塞角标。
  var serverHintUrl = '';
  var serverHintPort = 0;
  var previewOpenPromise = null;
  var previewRefreshTimer = null;
  var previewRefreshCount = 0;
  var lastAutoPreviewUrl = '';
  var autoSyncNoticeCount = 0;

  function portFromUrl(value) {
    var m = /^https?:\/\/[^/:]+:(\d+)/i.exec(String(value || ''));
    return m ? Number(m[1]) : 0;
  }
  // 预览一律走本地同源桥：官方 *.webcontainer-api.io 地址里的随机容器 ID
  // 既不友好又依赖跨域预览，终端和地址栏都不再展示它。
  function isPreviewAddress(value) {
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?/i.test(value)) return true;
    if (/^https?:\/\/[^/]*\.webcontainer-api\.io(?::\d+)?/i.test(value)) return true;
    // Vite 还会打印 Network: http://192.168.x.x:5173/。它和 Local 同一个端口，
    // 在容器里根本不可达，一起映射到本地预览桥。
    if (serverHintPort > 0 && portFromUrl(value) === serverHintPort) return true;
    return false;
  }
  function localBridgeUrl() {
    var pb = window.FTCPreviewBridge;
    return pb && pb.ready && pb.previewUrl ? pb.previewUrl() : '';
  }
  function friendlyAddress(url, port) {
    var p = Number(port) || portFromUrl(url);
    return p ? ('http://localhost:' + p + '/') : '';
  }

  // 工作区 URL 用 VS Code 自带的 Simple Browser 打开，和 Markdown Preview 一样
  // 是可切换的编辑器标签，而不是系统浏览器。localhost 是用户本机，官方域是
  // 跨域随机地址；两者都映射到本地预览桥。splitEditorRight 保证它像预览页那样在右侧。
  function resolvePreviewUrl(raw) {
    var value = String(raw || '').trim();
    value = value.replace(/[),.;\]>]+$/, '');
    if (!/^https?:\/\//i.test(value)) return '';
    // 本地同源预览（路径含 /__ftc_preview）不是用户本机的 localhost，
    // 别换成外部 WebContainer 预览域。长路径在 webview scope 内，短路径兼容旧链路。
    try {
      var parsed = new URL(value);
      if (parsed.origin === location.origin && parsed.pathname.indexOf('/__ftc_preview') >= 0) return value;
    } catch (e) {}
    var bridgeUrl = localBridgeUrl();
    if (bridgeUrl && isPreviewAddress(value)) return bridgeUrl;
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?/i.test(value) && serverHintUrl) {
      return serverHintUrl;
    }
    return value;
  }

  // 地址点击入口：本地桥没起来时先用 server-ready 的端口把它拉起来，
  // 避免点到 localhost（用户本机）或官方随机域。
  function activateAddress(rawUrl) {
    var url = String(rawUrl || '');
    var bridge = window.FTCPreviewBridge;
    var port = Number(serverHintPort) || portFromUrl(url);
    if (bridge && wc && port && isPreviewAddress(url) && !bridge.ready) {
      return bridge.start(wc, port).then(function (ok) {
        return openPreview(ok ? bridge.previewUrl() : resolvePreviewUrl(url));
      }).catch(function () { return openPreview(resolvePreviewUrl(url)); });
    }
    return openPreview(url);
  }

  function labelPreviewTab() {
    var tabs = document.querySelectorAll('.tabs-container .tab.active');
    for (var i = 0; i < tabs.length; i++) {
      var label = tabs[i].querySelector('.label-name');
      if (!label || (label.textContent || '').trim() !== 'Simple Browser') continue;
      label.textContent = '预览 Vite';
      label.setAttribute('aria-label', '预览 Vite');
      label.setAttribute('title', 'WebContainer 页面预览');
      tabs[i].setAttribute('data-ftc-preview', '1');
      return;
    }
  }

  function openPreview(rawUrl) {
    var url = resolvePreviewUrl(rawUrl);
    if (!url) return Promise.resolve(false);
    if (previewOpenPromise) return previewOpenPromise;
    previewOpenPromise = getCommands().then(function (c) {
      var groups = document.querySelectorAll('.editor-group-container').length;
      if (groups < 2) {
        return c.executeCommand('workbench.action.splitEditorRight').catch(function () {});
      }
      return c.executeCommand('workbench.action.focusSecondEditorGroup').catch(function () {});
    }).then(function () {
      return getCommands();
    }).then(function (c) {
      return c.executeCommand('simpleBrowser.show', url);
    }).then(function () {
      // splitEditorRight 会把当前编辑器（例如 main.js）也复制一份到右侧组。
      // 预览组只保留预览页，关掉被顺带复制过来的编辑器标签。
      return wait(150).then(function () {
        return getCommands().then(function (c) {
          return c.executeCommand('workbench.action.closeOtherEditors');
        });
      }).catch(function () {});
    }).then(function () {
      setTimeout(function () {
        labelPreviewTab();
        setTimeout(labelPreviewTab, 600);
      }, 120);
      return true;
    }).catch(function () { return false; })
      .then(function (r) { previewOpenPromise = null; return r; }, function (e) {
        previewOpenPromise = null;
        throw e;
      });
    return previewOpenPromise;
  }

  // dev server 就绪后优先走本地同源预览（stdio 代理），失败才回退到
  // WebContainer 的 server-ready URL。只在 URL 变化时开一次，避免重复事件狂开标签。
  function autoOpenPreview(url, port) {
    if (!url || url === lastAutoPreviewUrl) return;
    lastAutoPreviewUrl = url;
    var bridge = window.FTCPreviewBridge;
    if (bridge && port && wc) {
      bridge.start(wc, port).then(function (ok) {
        if (ok) openPreview(bridge.previewUrl());
        else openPreview(url);
      }).catch(function () { openPreview(url); });
    } else {
      setTimeout(function () { openPreview(url); }, 120);
    }
  }

  function setServerHint(url, port) {
    // server-ready 地址只做内部回退，不在终端右上角显示角标：
    // 用户要的是服务一就绪就自动打开预览标签，地址本身可从终端里的 Local/Network 链接点开。
    serverHintUrl = String(url || '');
    serverHintPort = Number(port) || portFromUrl(serverHintUrl);
    if (!url) return;
    autoOpenPreview(url, port);
  }
  function clearServerHint() {
    serverHintUrl = '';
    serverHintPort = 0;
    lastAutoPreviewUrl = '';
  }

  // 找到 Simple Browser 里真正承载预览的 iframe。
  // 实际层级是 workbench -> webview/pre/index.html -> fake.html -> __ftc_preview，
  // 只查两层会漏掉最后一层，刷新时会误走整页 webview reload，造成白屏闪烁。
  function findPreviewFrame() {
    var seen = [];
    function walk(root, depth) {
      if (!root || depth > 6 || !root.querySelectorAll) return null;
      var frames = root.querySelectorAll('iframe');
      for (var i = 0; i < frames.length; i++) {
        var frame = frames[i];
        if (seen.indexOf(frame) >= 0) continue;
        seen.push(frame);
        try {
          var win = frame.contentWindow;
          var href = win && win.location && win.location.href || '';
          if (href.indexOf('/__ftc_preview') >= 0) return frame;
          var inner = walk(frame.contentDocument, depth + 1);
          if (inner) return inner;
        } catch (e) { /* 跨源或已卸载：继续找其它分支 */ }
      }
      return null;
    }
    return walk(document, 0);
  }

  function reloadWebviewsFallback() {
    return getCommands().then(function (c) {
      return c.executeCommand('workbench.action.webview.reloadWebviewAction');
    }).then(function () { setTimeout(labelPreviewTab, 200); return true; })
      .catch(function () { return false; });
  }

  // 原位补丁：保留 iframe 文档，不 open/write/close，避免任何清空文档的闪烁。
  function copyAttrs(to, from) {
    var old = to.attributes, i;
    for (i = old.length - 1; i >= 0; i--) to.removeAttribute(old[i].name);
    for (i = 0; i < from.attributes.length; i++) {
      to.setAttribute(from.attributes[i].name, from.attributes[i].value);
    }
  }
  function elementChildren(parent) {
    var out = [];
    if (!parent) return out;
    for (var n = parent.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 1 && n.nodeName !== 'SCRIPT') out.push(n);
    }
    return out;
  }
  function mergeChildren(target, source, doc) {
    var a = elementChildren(target), b = elementChildren(source);
    var max = Math.max(a.length, b.length);
    for (var i = 0; i < max; i++) {
      var oldNode = a[i], newNode = b[i];
      if (!newNode) {
        if (oldNode && oldNode.parentNode) oldNode.parentNode.removeChild(oldNode);
        continue;
      }
      if (!oldNode || oldNode.nodeName !== newNode.nodeName) {
        var clone = doc.importNode(newNode, true);
        if (oldNode && oldNode.parentNode) oldNode.parentNode.replaceChild(clone, oldNode);
        else target.appendChild(clone);
        continue;
      }
      copyAttrs(oldNode, newNode);
      var ac = elementChildren(oldNode), bc = elementChildren(newNode);
      if (!ac.length && !bc.length) {
        if (oldNode.textContent !== newNode.textContent) oldNode.textContent = newNode.textContent;
      } else {
        mergeChildren(oldNode, newNode, doc);
      }
    }
  }
  // head 里常有 Vite 运行时注入的 <style data-vite-dev-id>，它不在 fetch 回来的
  // HTML 里。按索引同步 head 会把这些样式删掉，页面就变成无样式。这里只补缺失
  // 节点，不删除任何已有节点。
  function nodeKey(n) {
    return n.nodeName + '|' + String(n.outerHTML || '').slice(0, 400);
  }
  function mergeHeadPreserve(target, source, doc) {
    var existing = Object.create(null);
    for (var n = target.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 1) existing[nodeKey(n)] = n;
    }
    for (var s = source.firstChild; s; s = s.nextSibling) {
      if (s.nodeType !== 1 || s.nodeName === 'SCRIPT') continue;
      var key = nodeKey(s), old = existing[key];
      if (!old) {
        old = doc.importNode(s, true);
        target.appendChild(old);
        existing[key] = old;
        continue;
      }
      copyAttrs(old, s);
      if (!elementChildren(old).length && !elementChildren(s).length &&
          old.textContent !== s.textContent) {
        old.textContent = s.textContent;
      }
    }
  }
  function stampUrl(src, stamp) {
    var s = String(src || '').replace(/([?&])__ftc=\d+/g, '').replace(/[?&]$/, '');
    return s + (s.indexOf('?') >= 0 ? '&' : '?') + '__ftc=' + stamp;
  }
  function refreshScripts(doc, parsed, stamp) {
    var oldScripts = [].slice.call(doc.querySelectorAll('script'));
    oldScripts.forEach(function (s) {
      if (s.parentNode) s.parentNode.removeChild(s);
    });
    var scripts = [].slice.call(parsed.querySelectorAll('script'));
    scripts.forEach(function (s) {
      var raw = s.getAttribute('src') || '';
      // Vite 的 HMR client 在这个代理链路里连不上，重复执行只会堆积 WebSocket。
      if (raw.indexOf('/@vite/client') >= 0) return;
      var next = doc.createElement('script');
      copyAttrs(next, s);
      if (raw) next.setAttribute('src', stampUrl(raw, stamp));
      else next.textContent = s.textContent;
      var host = s.parentNode === parsed.head ? doc.head : doc.body;
      if (host) host.appendChild(next);
    });
  }
  function patchDocument(doc, html, stamp) {
    var Parser = doc.defaultView && doc.defaultView.DOMParser || DOMParser;
    var parsed = new Parser().parseFromString(html, 'text/html');
    if (parsed.head && doc.head) mergeHeadPreserve(doc.head, parsed.head, doc);
    if (parsed.body && doc.body) mergeChildren(doc.body, parsed.body, doc);
    refreshScripts(doc, parsed, stamp);
  }

  // 工作区文件变化同步进容器后，Vite 会更新，但预览页是 stdio 代理出来的静态
  // 快照，没有 HMR websocket。取回新 HTML 后只补差异节点，不重建 webview，也不
  // 清空 iframe 文档，避免白屏闪烁。
  function refreshPreview() {
    if (!document.querySelector('.tab[data-ftc-preview]')) return Promise.resolve(false);
    previewRefreshCount++;
    var frame = findPreviewFrame();
    if (!frame || !frame.contentDocument) return reloadWebviewsFallback();
    var url;
    try {
      var loc = frame.contentWindow.location;
      url = loc.pathname + loc.search;
    } catch (e) { return reloadWebviewsFallback(); }
    if (url.indexOf('/__ftc_preview') < 0) return reloadWebviewsFallback();
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('preview fetch ' + r.status);
      return r.text();
    }).then(function (html) {
      patchDocument(frame.contentDocument, html, Date.now());
      return true;
    }).catch(function () { return reloadWebviewsFallback(); });
  }
  function schedulePreviewRefresh() {
    if (previewRefreshTimer) clearTimeout(previewRefreshTimer);
    previewRefreshTimer = setTimeout(function () {
      previewRefreshTimer = null;
      refreshPreview();
    }, 80);
  }

  function focusTerminal() {
    if (term) { try { term.focus(); } catch (e) {} }
  }

  // 终端面板一出现就挂载；只在"面板由隐藏变可见"时聚焦一次。
  // 绝不定时抢焦点：VS Code 的设置页、菜单、命令面板都靠失焦自动关闭，
  // 任何周期性的 term.focus() 都会把它们直接关掉（用户反馈的"像是焦点被抢走"）。
  // 光标可见与闪烁完全由 CSS animation 保证，和终端是否持有焦点无关，
  // 所以无需为了显示光标去抢焦点。用户明确点终端区域、Terminal 标签或
  // 运行按钮时，才走各处的一次性 focus。
  // 覆盖所有打开方式：点 Terminal 标签、Ctrl+`、新建终端、运行按钮。
  function autoMountTerminal() {
    patchTerminalTab();
    var container = document.getElementById('terminal');
    var panel = document.querySelector('.panel');
    if (!container || !panel) { wasPanelVisible = false; return; }
    var r = panel.getBoundingClientRect();
    var visible = r.height > 20 && r.width > 20;
    if (!visible) { wasPanelVisible = false; return; }
    var host = document.getElementById(TERM_ID);
    var justOpened = !wasPanelVisible;
    wasPanelVisible = true;
    // 面板高度会被拖动/布局改变，定期把行列数贴回可视区，最新一行才不会被裁。
    fitToHost();
    if (!term || !term.element || !term.element.isConnected || !host || !host.isConnected) {
      ensureTerminal().then(function () { if (term && justOpened) focusTerminal(); });
    } else if (justOpened) {
      focusTerminal();
    }
  }

  function start() {
    // 页面加载即启动运行时，远早于用户打开终端/敲键盘。
    // 实测在用户交互上下文中 boot 的 iframe 握手会被饿死。
    boot().catch(function () { /* execute 时会重试 */ });
    setInterval(autoMountTerminal, 500);
    // 用户在页面打开后再选文件夹：URL / Explorer 根节点变了就自动 mount。
    // 不写死只扫一次，否则"先开页面再 Open Folder"仍然要手敲 ftc-sync。
    setInterval(function () {
      if (!wc) return;
      var sync = window.FTCWorkspaceSync;
      if (!sync || typeof sync.autoSyncTo !== 'function') return;
      sync.autoSyncTo(wc).then(function (info) {
        if (!info || !term || busy) return;
        autoSyncNoticeCount++;
        writeln('\x1b[2m✓ 已自动同步当前工作区：' + info.roots.join(', ') +
          '（' + info.files + ' 个文件）\x1b[0m');
        redrawLine();
      }).catch(function () { /* 授权失效等错误由 ftc-sync / 运行按钮提示 */ });
    }, 1500);
    // 保存后把编辑器内容差量写进容器。不 preventDefault：VS Code 必须先落盘，
    // 400ms 后再扫目录句柄，读到的才是最新内容。
    window.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key || '').toLowerCase() === 's') {
        setTimeout(function () {
          var sync = window.FTCWorkspaceSync;
          if (!wc || !sync || typeof sync.syncChanged !== 'function') return;
          sync.syncChanged(wc).catch(function (err) {
            writeln('\x1b[33m实时同步失败：' + ((err && err.message) || err) + '\x1b[0m');
          });
        }, 400);
      }
    }, true);
    // 用户切换明暗主题时 CSS 变量会变，定期同步终端配色与字体。
    setInterval(syncTheme, 600);
    window.FTCTerminal = {
      open: open,
      run: run,
      write: writeln,
      // 程序输出分块写入，不强行补换行（避免把程序的多行输出拆行）。
      stream: write,
      // 让出一次事件循环再进 boot：扩展 Worker / page.evaluate 直接调用时，
      // 同步 await WebContainer 握手会饿死 iframe 消息循环，首条命令永久挂起。
      shell: async function (cmd) {
        await wait(0);
        return execute(String(cmd == null ? '' : cmd));
      },
      // 供扩展/插件复用：运行一条命令并把输出完整返回（不丢给屏幕）。
      // 复用已有 __ftcCapture 钩子，执行期间临时接管输出，结束还原。
      runAndCapture: async function (cmd) {
        await wait(0);
        // 首次 WebContainer.boot() 可能要几十秒；先就绪再接管输出，
        // 避免 boot 期间的日志混进 capture 或被扩展 15s 超时误判。
        await boot();
        if (!term) { try { await open(); } catch (e) {} }
        var prev = window.__ftcCapture;
        var prevQuiet = quietRun;
        var prevBusy = busy;
        var buf = [];
        window.__ftcCapture = buf;
        quietRun = true;
        busy = true;
        lastExitCode = 0;
        try {
          await execute(String(cmd == null ? '' : cmd));
        } finally {
          quietRun = prevQuiet;
          busy = prevBusy;
          if (prev === undefined) { try { delete window.__ftcCapture; } catch (e) { window.__ftcCapture = undefined; } }
          else window.__ftcCapture = prev;
        }
        return buf.join('');
      },
      get lastExitCode() { return lastExitCode; },
      // 回归用：验证 Tab 补全命令与路径。
      complete: function () { return tabComplete(); },
      setLine: function (line, pos) {
        inputLine = String(line || '');
        cursorPos = pos == null ? inputLine.length : Math.max(0, Math.min(pos, inputLine.length));
        redrawLine();
      },
      // 运行按钮执行完程序后由桥接调用：落一个新提示符并把焦点交回终端。
      prompt: function () {
        prompt();
        try { if (term) term.focus(); } catch (e) {}
      },
      // SDK 只允许单例；桥接模块复用这里已启动的实例，避免第二次 boot 永久 pending。
      ensureRuntime: function () { return boot(); },
      setServerHint: setServerHint,
      // 运行按钮启动 dev server 时交给终端接管输入，行为与前台进程一致。
      attachServerProcess: attachServerProcess,
      get serverAttached() { return !!attachedProcess; },
      clearServerHint: clearServerHint,
      // 给回归用：直接触发终端链接相同的预览流程。
      openPreview: openPreview,
      refreshPreview: refreshPreview,
      schedulePreviewRefresh: schedulePreviewRefresh,
      get previewRefreshCount() { return previewRefreshCount; },
      previewTargetFor: function (value) { return resolvePreviewUrl(value); },
      get previewUrl() { return serverHintUrl; },
      get autoSyncNoticeCount() { return autoSyncNoticeCount; },
      // 调试/回归用：验证 Ctrl+C 复制时能可靠建立选区。
      selectAll: function () { if (term && term.selectAll) term.selectAll(); },
      clearSelection: function () { if (term && term.clearSelection) term.clearSelection(); },
      get selection() { return term && term.getSelection ? term.getSelection() : ''; },
      get instance() { return wc; },
      get cwd() { return cwd; },
      get promptLabel() { return promptText().replace(/\u001b\[[0-9;]*m/g, ''); },
      get commands() { return COMMANDS.slice(); },
      get watchCount() { return fsWatchers.length; },
      get ready() { return !!term; },
      get cols() { return term ? term.cols : 0; },
      get busy() { return busy; },
      get inputLine() { return inputLine; }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
