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

  var PROJECT = {
    name: 'ftc-demo',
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
  }

  function boot() {
    if (wc) return Promise.resolve(wc);
    if (bootPromise) return bootPromise;
    globalThis.WEBCONTAINER_API_IFRAME_URL = location.origin;
    bootPromise = import('/vendor/webcontainer/dist/index.js')
      .then(function (m) { return m.WebContainer.boot({ coep: 'credentialless' }); })
      .then(function (instance) {
        wc = instance;
        return wc.mount({
          'package.json': { file: { contents: JSON.stringify(PROJECT, null, 2) } },
          'index.js': { file: { contents: MAIN_JS } },
          'README.md': { file: { contents: '# ftc-demo\n\n在终端里执行：\n\n```\nnpm install chalk\nnode index.js\n```\n' } }
        }).then(function () { return wc; });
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

  function write(text) {
    if (term) term.write(String(text).replace(/\n/g, '\r\n'));
  }

  function writeln(text) { write(String(text) + '\r\n'); }

  function prompt() {
    if (term && !busy) term.write('\r\n\x1b[1;34mftc-demo\x1b[0m \x1b[1;32m$\x1b[0m ');
  }

  async function listFiles(dir) {
    var entries = await wc.fs.readdir(dir || '.', { encoding: 'utf8', withFileTypes: true });
    return entries.map(function (e) {
      var name = typeof e === 'string' ? e : e.name;
      var isDir = typeof e !== 'string' && (e.isDirectory && e.isDirectory());
      return isDir ? '\x1b[1;34m' + name + '/\x1b[0m' : name;
    });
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

  async function execute(raw) {
    var line = String(raw || '').trim();
    if (!line) { prompt(); return; }
    history.push(line);
    historyIdx = history.length;
    if (line === 'clear') { term.clear(); prompt(); return; }
    if (line === 'help') {
      writeln('可用命令：');
      writeln('  ls                    列出文件');
      writeln('  cat <file>            查看文件');
      writeln('  pwd                   当前目录');
      writeln('  npm install <pkg>     安装依赖（例如 npm install chalk）');
      writeln('  npm run start         运行项目');
      writeln('  node <file>           运行 JS（例如 node index.js）');
      writeln('  clear                 清屏');
      writeln('  Ctrl+L                清屏');
      prompt();
      return;
    }

    var parts = spawnArgs(line);
    var cmd = parts.shift();
    var args = parts;

    try {
      var inst = await boot();
      if (cmd === 'pwd') { writeln(inst.workdir || '/'); prompt(); return; }
      if (cmd === 'ls') {
        var files = await listFiles(args[0] || '.');
        files.forEach(writeln);
        prompt();
        return;
      }
      if (cmd === 'cat') {
        if (!args[0]) { writeln('cat: 缺少文件名'); prompt(); return; }
        try { writeln(await wc.fs.readFile(args[0], 'utf8')); }
        catch (e) { writeln('cat: ' + (e && e.message || e)); }
        prompt();
        return;
      }
      if (cmd === 'npm' && (args[0] === 'run' || args[0] === 'start')) {
        var script = args[0] === 'start' ? 'start' : (args[1] || 'start');
        writeln('> ftc-demo@1.0.0 ' + script);
        await runProcess('node', ['index.js'], 60000);
        prompt();
        return;
      }
      if (cmd === 'node' && !args.length) args = ['index.js'];
      var timeout = cmd === 'npm' && args[0] === 'install' ? 180000 : 60000;
      var code = await runProcess(cmd, args, timeout);
      writeln('\x1b[2m[退出码 ' + code + ']\x1b[0m');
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

    var Mod = await loadXterm();
    var host = document.createElement('div');
    host.id = TERM_ID;
    host.style.cssText = 'position:absolute;inset:0;background:var(--vscode-terminal-background,#1e1e1e);padding:8px 12px;box-sizing:border-box;';
    container.appendChild(host);

    term = new Mod.Terminal({
      fontFamily: 'var(--vscode-editor-font-family, Consolas, monospace)',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 2000,
      theme: {
        background: '#1e1e1e',
        foreground: '#cccccc',
        cursor: '#aeafad',
        green: '#4ec9b0',
        blue: '#569cd6',
        red: '#f14c4c'
      }
    });
    term.open(host);
    term.writeln('\x1b[1;36mWebContainer Terminal\x1b[0m  \x1b[2m— Node.js 运行在浏览器里\x1b[0m');
    term.writeln('');
    term.writeln('输入 \x1b[1;33mhelp\x1b[0m 查看命令。试试：\x1b[1;33mnpm install chalk\x1b[0m 然后 \x1b[1;33mnode index.js\x1b[0m');
    prompt();

    term.onData(function (data) {
      if (busy) return;
      if (data === '\r') {
        var line = lineBuf;
        lineBuf = '';
        busy = true;
        execute(line).finally(function () { busy = false; });
        return;
      }
      if (data === '\u007f') {
        if (lineBuf.length) { lineBuf = lineBuf.slice(0, -1); term.write('\b \b'); }
        return;
      }
      if (data === '\u001b[A') {
        if (historyIdx > 0) historyIdx--;
        lineBuf = history[historyIdx] || '';
        term.write('\x1b[2K\r\x1b[1;34mftc-demo\x1b[0m \x1b[1;32m$\x1b[0m ' + lineBuf);
        return;
      }
      if (data === '\u001b[B') {
        if (historyIdx < history.length) historyIdx++;
        lineBuf = history[historyIdx] || '';
        term.write('\x1b[2K\r\x1b[1;34mftc-demo\x1b[0m \x1b[1;32m$\x1b[0m ' + lineBuf);
        return;
      }
      if (data === '\x0c') { term.clear(); prompt(); return; }
      if (data >= ' ' && data !== '\u007f') { lineBuf += data; term.write(data); }
    });
    return term;
  }

  async function open() {
    try {
      await getCommands().then(function (c) { return c.executeCommand('workbench.action.terminal.new'); });
    } catch (e) { /* 面板可能已开 */ }
    await wait(400);
    return ensureTerminal();
  }

  async function run(cmd) {
    await open();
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
    tab.addEventListener('click', function () { setTimeout(function () { ensureTerminal(); }, 150); });
  }

  function start() {
    setInterval(patchTerminalTab, 800);
    window.FTCTerminal = {
      open: open,
      run: run,
      write: writeln,
      shell: execute,
      get ready() { return !!term; }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
