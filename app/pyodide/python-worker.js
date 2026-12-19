// Pyodide 运行在独立 module Worker 里，避免卡住编辑器 UI。
// Web 扩展宿主 Worker 用 new Worker(url, {type:'module'}) 启动它。
import { loadPyodide } from './pyodide.mjs';

let py = null;
let loading = null;
let currentId = null; // 当前执行请求 id，stdout/stderr 带上它回传
let pendingCwd = ''; // 容器当前目录（相对根），对齐 Node 进程的 process.cwd()
let interruptBuffer = null;
try { interruptBuffer = new Int32Array(new SharedArrayBuffer(4)); } catch (e) {}

const BASE = self.location.href.replace(/\/python-worker\.js.*$/, '/');

function post(msg) { self.postMessage(msg); }
function emit(text) {
  if (text == null) return;
  post({ type: 'chunk', id: currentId, text: String(text) });
}

// Pyodide 默认的 stdout 回调是「按行批处理」并丢掉换行符，直接接 emit 会把
// 多行 print 粘成一行。这里用 raw 逐字符接收并缓冲，遇到换行或短暂空闲就
// 冲出去：换行完整保留，print(..., end="") / 进度输出也能实时看到。
let _outBuf = '';
let _errBuf = '';
let _flushTimer = null;
function flushStreams() {
  if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
  if (_outBuf) { const s = _outBuf; _outBuf = ''; emit(s); }
  if (_errBuf) { const s = _errBuf; _errBuf = ''; emit(s); }
}
function pushCode(kind, code) {
  let ch;
  try { ch = String.fromCodePoint(code); } catch (e) { ch = String.fromCharCode(code); }
  if (kind === 'stderr') _errBuf += ch; else _outBuf += ch;
  if (code === 10) flushStreams();
  else if (!_flushTimer) _flushTimer = setTimeout(flushStreams, 12);
}

function load() {
  if (py) return Promise.resolve(py);
  if (loading) return loading;
  loading = loadPyodide({
    indexURL: BASE,
    lockFileURL: BASE + 'pyodide-lock.json',
    stdout: emit,
    stderr: emit
  }).then((p) => {
    py = p;
    // loadPyodide 会把传入的 stdout 强行包成「按行批处理」，丢掉换行符。
    // 加载完成后改用 raw 字符流，自己缓冲并按换行/空闲冲刷，保留原始换行和
    // 未换行的实时输出（与原生 python 的 stdout 行为一致）。
    try {
      p.setStdout({ raw: function (code) { pushCode('stdout', code); } });
      p.setStderr({ raw: function (code) { pushCode('stderr', code); } });
    } catch (e) {}
    // setFiles 把工作区文件写到 FS 根 "/"，而 Pyodide 默认 cwd 是 /home/pyodide。
    // 不切到 "/" 的话，脚本里 open("data.txt") 这类相对路径会找不到同目录文件。
    try { p.FS.chdir('/'); } catch (e) {}
    if (interruptBuffer) { try { py.setInterruptBuffer(interruptBuffer); } catch (e) {} }
    post({ type: 'ready', version: py.version });
    return p;
  }).catch((e) => {
    post({ type: 'error', error: String((e && e.message) || e) });
    throw e;
  });
  return loading;
}

// 解析 line -> 执行动作。支持 python script.py [args]、python -c、pip install。
function parseCommand(line) {
  const s = String(line || '').trim();
  const m = s.match(/^(python3?|pip3?)\s*([\s\S]*)$/i);
  if (!m) return { kind: 'code', code: s };
  const exe = m[1].toLowerCase();
  const rest = m[2].trim();
  if (exe.indexOf('pip') === 0) return { kind: 'pip', code: rest };
  if (!rest) return { kind: 'code', code: '' };
  if (rest === '-c' || rest.indexOf('-c ') === 0) {
    let code = rest.replace(/^-c\s*/, '').trim();
    // 去掉包裹的引号（spawnArgs/手输都可能保留）
    if ((code.charAt(0) === "'" && code.slice(-1) === "'") ||
        (code.charAt(0) === '"' && code.slice(-1) === '"')) {
      code = code.slice(1, -1);
    }
    return { kind: 'code', code: code };
  }
  const parts = rest.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  const script = parts[0];
  const argv = parts.slice(1).map(x => x.replace(/^["']|["']$/g, ''));
  return { kind: 'script', script: script, argv: argv };
}

// 去掉 Pyodide 内部求值帧（_pyodide/_base、<exec>、<string>），让 traceback
// 只剩用户脚本的栈帧，和原生 CPython 输出一致。
function cleanTraceback(message) {
  const s = String(message == null ? '' : message);
  const idx = s.indexOf('Traceback (most recent call last):');
  if (idx < 0) return s;
  const pre = s.slice(0, idx);
  const lines = s.slice(idx).split('\n');
  const out = [lines[0]];
  let i = 1;
  while (i < lines.length) {
    const m = /^\s*File "(.*?)", line (\d+)/.exec(lines[i]);
    if (m) {
      const block = [lines[i]];
      i++;
      while (i < lines.length && !/^\s*File "/.test(lines[i]) && /^\s+/.test(lines[i])) {
        block.push(lines[i]);
        i++;
      }
      const file = m[1];
      // 只保留用户代码帧：Pyodide 的求值包装帧与标准库内部帧都不是用户写的。
      // 注意不要过滤 <string>：python -c 的用户帧文件名就是 <string>。
      const internal = file.indexOf('/lib/python') >= 0 ||
        file === '<exec>' || file.indexOf('pyodide') >= 0;
      if (!internal) for (let k = 0; k < block.length; k++) out.push(block[k]);
    } else {
      out.push(lines[i]);
      i++;
    }
  }
  return pre + out.join('\n');
}

async function runLine(line) {
  const cmd = parseCommand(line);
  if (cmd.kind === 'pip') {
    try {
      await py.loadPackage('micropip');
      emit('注意：micropip 只能安装 wasm 兼容的纯 Python wheel。\n');
      const pkgs = cmd.code.replace(/^install\s+/i, '').trim();
      const pyCode = 'import asyncio, micropip\nasyncio.get_event_loop().run_until_complete(micropip.install(' +
        JSON.stringify(pkgs.split(/\s+/)) + '))\nprint("✓ 已安装:", ' + JSON.stringify(pkgs) + ')';
      await py.runPythonAsync(pyCode);
    } catch (e) { emit('pip 安装失败：' + ((e && e.message) || e) + '\n'); }
    return;
  }
  if (cmd.kind === 'script') {
    let name = cmd.script;
    if (!py.FS.analyzePath(name).exists && py.FS.analyzePath('/' + name).exists) name = '/' + name;
    const cwdNow = (py.FS.cwd && py.FS.cwd()) || '/';
    const absName = name.charAt(0) === '/' ? name
      : ((cwdNow === '/' ? '' : cwdNow) + '/' + name);
    py.globals.set('_argv', cmd.argv);
    py.globals.set('_ftc_file', name);
    py.globals.set('_ftc_abs', absName);
    const setup = 'import sys, os\n' +
      'sys.argv = [' + JSON.stringify(String(cmd.script)) + '] + list(_argv)\n' +
      'if os.getcwd() not in sys.path: sys.path.insert(0, os.getcwd())\n';
    const body = 'exec(compile(open(_ftc_file, encoding="utf-8").read(), _ftc_abs, "exec"), ' +
      '{"__name__": "__main__", "__file__": _ftc_abs})';
    try {
      await py.runPythonAsync(setup + body);
    } catch (e) {
      throw new Error(cleanTraceback((e && e.message) || e));
    } finally {
      py.globals.delete('_argv');
      py.globals.delete('_ftc_file');
      py.globals.delete('_ftc_abs');
    }
    return;
  }
  if (cmd.code) {
    try {
      await py.runPythonAsync(cmd.code);
    } catch (e) {
      throw new Error(cleanTraceback((e && e.message) || e));
    }
  }
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'ping') { post({ type: 'pong', loaded: !!py }); return; }
    if (m.type === 'load') { await load(); return; }
    if (m.type === 'setFiles') {
      await load();
      if (typeof m.cwd === 'string') {
        pendingCwd = m.cwd.replace(/^\/+/, '').replace(/\/+$/, '');
      }
      for (const [path, text] of Object.entries(m.files || {})) {
        const full = path.charAt(0) === '/' ? path : '/' + path;
        const dir = full.substring(0, full.lastIndexOf('/')) || '/';
        if (!py.FS.analyzePath(dir).exists) py.FS.mkdirTree(dir);
        py.FS.writeFile(full, String(text), { encoding: 'utf8' });
      }
      // 切到容器当前目录：脚本里的相对路径、os.getcwd() 与 Node 进程一致。
      const target = pendingCwd ? '/' + pendingCwd : '/';
      try {
        if (!py.FS.analyzePath(target).exists) py.FS.mkdirTree(target);
        py.FS.chdir(target);
      } catch (e) { try { py.FS.chdir('/'); } catch (e2) {} }
      post({ type: 'filesSet', id: m.id, count: Object.keys(m.files || {}).length });
      return;
    }
    if (m.type === 'run') {
      await load();
      currentId = m.id;
      try { await runLine(m.line || m.code || ''); }
      finally {
        currentId = m.id; // 保证残余缓冲归到本次请求
        flushStreams();
        currentId = null;
      }
      post({ type: 'done', id: m.id, ok: true });
      return;
    }
    if (m.type === 'interrupt') { if (interruptBuffer) interruptBuffer[0] = 2; return; }
  } catch (err) {
    try { flushStreams(); } catch (e2) {}
    currentId = null;
    post({ type: 'done', id: m.id, ok: false, error: String((err && err.message) || err) });
  }
};
