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
  var term = null;
  var xtermModule = null;
  var lineBuf = '';
  var history = [];
  var historyIdx = 0;
  var busy = false;
  var disposed = false;
  var runningProcesses = []; // 长驻服务进程（npm run dev 等），供 Ctrl+C 终止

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
    // 文档里的 port 事件：服务端口开/关都要能看到，close 时同步清掉预览角标。
    if (!portHook) {
      portHook = true;
      instance.on('port', function (port, type, url) {
        if (!term) return;
        writeln('\x1b[2m[port] ' + port + ' ' + type + (url ? ' ' + url : '') + '\x1b[0m');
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
    if (!term) return;
    var s = String(text);
    if (!s) return;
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
    return '\x1b[1;34mworkspace\x1b[0m \x1b[1;32m$\x1b[0m ';
  }

  function prompt() {
    if (!term) return;
    if (!atLineStart) write('\r\n');
    write(promptText());
    inputLine = '';
    cursorPos = 0;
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
    // 命令执行中：只响应 Ctrl+C，其余丢弃（原生 shell 也是排队/忽略）。
    if (busy) {
      if (s === '\u0003') {
        // 刚刚有选区：xterm 已处理复制并清了选区，别当成中断。
        if (copyRecentSelection()) return;
        if (copySelection()) return;
        if (runningProcesses.length) {
          runningProcesses.forEach(function (p) { try { p.kill(); } catch (e) {} });
          runningProcesses = [];
          clearServerHint();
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

  async function tabComplete() {
    if (!wc || !term) return;
    var before = inputLine.slice(0, cursorPos);
    var m = /(^|\s)([^\s]*)$/.exec(before);
    var token = m ? m[2] : '';
    var slash = token.lastIndexOf('/');
    var dir = slash >= 0 ? token.slice(0, slash + 1) : '';
    var prefix = slash >= 0 ? token.slice(slash + 1) : token;
    var entries;
    try {
      entries = await wc.fs.readdir(dir || '.', { encoding: 'utf8', withFileTypes: true });
    } catch (e) { return; }
    var names = entries.map(function (e) { return typeof e === 'string' ? e : e.name; })
      .filter(function (n) { return n.indexOf(prefix) === 0; })
      .map(function (n) {
        var e = entries.find(function (x) { return (typeof x === 'string' ? x : x.name) === n; });
        var isDir = e && typeof e !== 'string' && e.isDirectory && e.isDirectory();
        return { name: n, dir: !!isDir };
      });
    if (!names.length) return;
    if (names.length === 1) {
      var one = names[0].name + (names[0].dir ? '/' : ' ');
      inputLine = inputLine.slice(0, cursorPos - prefix.length) + dir + one + inputLine.slice(cursorPos);
      cursorPos = cursorPos - prefix.length + dir.length + one.length;
      redrawLine();
      return;
    }
    // 多个匹配：补到最长公共前缀，并另起一行列出候选（bash 风格）
    var cp = commonPrefix(names.map(function (n) { return n.name; }));
    if (cp.length > prefix.length) {
      inputLine = inputLine.slice(0, cursorPos - prefix.length) + dir + cp + inputLine.slice(cursorPos);
      cursorPos = cursorPos - prefix.length + dir.length + cp.length;
      redrawLine();
    }
    write('\r\n');
    writeln(names.map(function (n) { return n.dir ? '\x1b[1;34m' + n.name + '/\x1b[0m' : n.name; }).join('   '));
    redrawLine();
  }

  // 长驻服务（vite dev server 等）：启动进程、接好输出流就返回，
  // 不 await exit（否则命令行永久卡住、超时还会把 server 杀掉）。
  async function runProcessDetached(cmd, args) {
    if (!wc) throw new Error('运行时未就绪');
    var proc = await wc.spawn(cmd, args, { terminal: { cols: 100, rows: 30 } });
    runningProcesses.push(proc);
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
    var proc = await wc.spawn(cmd, args, { terminal: { cols: 100, rows: 30 } });
    proc.output.pipeTo(new WritableStream({
      write: function (chunk) { write(chunk); }
    })).catch(function () { /* ignore */ });
    return Promise.race([
      proc.exit,
      new Promise(function (r) { setTimeout(function () { try { proc.kill(); } catch (e) {} r(-1); }, timeoutMs || 120000); })
    ]);
  }

  // 这些命令直接走官方 FileSystemAPI，不再靠假 shell：
  // https://webcontainers.io/api 文档中的 mkdir/readdir/readFile/writeFile/
  // rename/rm/watch 都在这里接上，help 列出的每条都能真跑。
  var fsWatchers = [];
  function fsPath(value) {
    var p = String(value || '.').trim();
    if (p === '~' || p === '/' || p === '.') return '/';
    return p.replace(/^~/, '').replace(/^\/+/, '');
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
    if (cmd === 'ls') {
      var names = await fs.readdir(fsPath(args[0] || '.'), { encoding: 'utf8' });
      writeln(names.length ? names.join('   ') : '(空目录)');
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
    return false;
  }

  async function execute(raw) {
    var line = String(raw || '').trim();
    if (!line) { prompt(); return; }
    history.push(line);
    historyIdx = history.length;
    if (line === 'clear') { term.clear(); prompt(); return; }
    if (line === 'help') {
      writeln('可用命令：');
      writeln('  ls [dir]              列出目录');
      writeln('  cat <file>            查看文件');
      writeln('  mkdir <dir>           创建目录（含父目录）');
      writeln('  touch <file>          创建空文件');
      writeln('  write <file> <text>   写入文本');
      writeln('  mv <from> <to>        重命名/移动');
      writeln('  rm [-r] <path>        删除文件或目录');
      writeln('  watch [dir]           监听容器内文件变化');
      writeln('  unwatch [dir]         停止监听');
      writeln('  pwd                   当前目录');
      writeln('  ps                    查看长驻进程');
      writeln('  npm install <pkg>     安装依赖（例如 npm install chalk）');
      writeln('  npm run start         运行工作区入口（package.json / index.js）');
      writeln('  node <file>           运行 JS（例如 node index.js）');
      writeln('  ftc-sync              从编辑器工作区重新同步文件到容器');
      writeln('  ftc-preview           打开/刷新本地同源预览（绕开跨域预览 SW）');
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
      if (cmd === 'pwd') { writeln(inst.workdir || '/'); prompt(); return; }
      if (cmd === 'ps') {
        writeln(runningProcesses.length ? ('长驻进程：' + runningProcesses.length) : '没有长驻进程');
        prompt();
        return;
      }
      if (await fsCommand(inst, cmd, args)) { prompt(); return; }
      if (cmd === 'ftc-sync') {
        var sync = window.FTCWorkspaceSync;
        if (!sync) { writeln('\x1b[31m工作区同步模块未加载\x1b[0m'); prompt(); return; }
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
      if (cmd === 'node' && !args.length) args = ['index.js'];
      var timeout = cmd === 'npm' && args[0] === 'install' ? 180000 : 60000;
      await runProcess(cmd, args, timeout);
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
                activate: function () { openPreview(url); }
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
    // 不写大标题：会跟 VS Code 原生 Terminal 标签栏重叠。
    writeln('\x1b[2mWebContainer · Node.js in browser Terminal\x1b[0m');
    writeln('输入 \x1b[1;33mhelp\x1b[0m 查看命令。试试：\x1b[1;33mnpm install chalk\x1b[0m 然后 \x1b[1;33mnode index.js\x1b[0m');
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

  // dev server 就绪地址：vite 会用 \x1b[1;1H\x1b[0J 清屏重绘，写进 xterm 的
  // "✓ HTTP 服务就绪" 那行会被擦掉，用户只看到指向本机的 localhost:5173。
  // 用终端容器里的固定 badge 持久展示真正可访问的 webcontainer-api.io 地址。
  var serverHint = null;
  var serverHintUrl = '';
  var previewOpenPromise = null;
  var lastAutoPreviewUrl = '';
  var autoSyncNoticeCount = 0;

  // 工作区 URL 用 VS Code 自带的 Simple Browser 打开，和 Markdown Preview 一样
  // 是可切换的编辑器标签，而不是系统浏览器。localhost 是用户本机，必须换成
  // WebContainer 的 server-ready 地址；splitEditorRight 保证它像预览页那样在右侧。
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
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?/i.test(value) && serverHintUrl) {
      return serverHintUrl;
    }
    return value;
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
    // server-ready 可能在终端面板还没挂载时触发；地址必须无条件记下来，
    // 否则用户点 Vite 的 localhost 链接时拿不到真实 WebContainer URL。
    serverHintUrl = String(url || '');
    var host = document.getElementById(TERM_ID);
    if (!host || !url) {
      autoOpenPreview(url, port);
      return;
    }
    if (!serverHint || !serverHint.isConnected) {
      serverHint = document.createElement('div');
      serverHint.id = 'ftc-server-hint';
      serverHint.style.cssText = [
        'position:absolute;right:12px;top:6px;z-index:6;max-width:62%;',
        'padding:2px 8px;border-radius:3px;white-space:nowrap;',
        'overflow:hidden;text-overflow:ellipsis;pointer-events:auto;',
        'font:12px/18px var(--vscode-ui-font,"Segoe UI",sans-serif);',
        'background:var(--vscode-badge-background,rgba(90,90,90,.75));',
        'color:var(--vscode-badge-foreground,#fff);'
      ].join('');
      host.appendChild(serverHint);
    }
    serverHint.textContent = '';
    var label = document.createElement('span');
    label.textContent = '预览 ';
    var a = document.createElement('a');
    a.href = url;
    a.title = '在编辑器中打开预览（Simple Browser）';
    a.textContent = url;
    a.addEventListener('click', function (ev) {
      ev.preventDefault();
      openPreview(url);
    });
    a.style.cssText = 'color:inherit;text-decoration:underline;';
    serverHint.appendChild(label);
    serverHint.appendChild(a);
    // 和 Markdown Preview 一样：服务就绪就把页面打开成编辑器标签，不用先找角标。
    autoOpenPreview(url, port);
  }
  function clearServerHint() {
    if (serverHint && serverHint.parentNode) serverHint.parentNode.removeChild(serverHint);
    serverHint = null;
    serverHintUrl = '';
    lastAutoPreviewUrl = '';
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
      shell: execute,
      // 运行按钮执行完程序后由桥接调用：落一个新提示符并把焦点交回终端。
      prompt: function () {
        prompt();
        try { if (term) term.focus(); } catch (e) {}
      },
      // SDK 只允许单例；桥接模块复用这里已启动的实例，避免第二次 boot 永久 pending。
      ensureRuntime: function () { return boot(); },
      setServerHint: setServerHint,
      clearServerHint: clearServerHint,
      // 给回归用：直接触发终端链接相同的预览流程。
      openPreview: openPreview,
      get previewUrl() { return serverHintUrl; },
      get autoSyncNoticeCount() { return autoSyncNoticeCount; },
      // 调试/回归用：验证 Ctrl+C 复制时能可靠建立选区。
      selectAll: function () { if (term && term.selectAll) term.selectAll(); },
      clearSelection: function () { if (term && term.clearSelection) term.clearSelection(); },
      get selection() { return term && term.getSelection ? term.getSelection() : ''; },
      get instance() { return wc; },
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
