// Pyodide 运行在独立 module Worker 里，避免卡住编辑器 UI。
// Web 扩展宿主 Worker 用 new Worker(url, {type:'module'}) 启动它。
import { loadPyodide } from './pyodide.mjs';

let py = null;
let loading = null;
let currentId = null; // 当前执行请求 id，stdout/stderr 带上它回传
let interruptBuffer = null;
try { interruptBuffer = new Int32Array(new SharedArrayBuffer(4)); } catch (e) {}

const BASE = self.location.href.replace(/\/python-worker\.js.*$/, '/');

function post(msg) { self.postMessage(msg); }
function emit(text) {
  if (text == null) return;
  post({ type: 'chunk', id: currentId, text: String(text) });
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
    py.globals.set('_argv', cmd.argv);
    const setup = 'import sys\nsys.argv = ["' + name.replace(/"/g, '\\"') + '"] + list(_argv)\n';
    await py.runPythonAsync(setup + 'exec(open(' + JSON.stringify(name) + ', encoding="utf-8").read(), {"__name__": "__main__"})');
    py.globals.delete('_argv');
    return;
  }
  if (cmd.code) await py.runPythonAsync(cmd.code);
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'ping') { post({ type: 'pong', loaded: !!py }); return; }
    if (m.type === 'load') { await load(); return; }
    if (m.type === 'setFiles') {
      await load();
      for (const [path, text] of Object.entries(m.files || {})) {
        const full = path.charAt(0) === '/' ? path : '/' + path;
        const dir = full.substring(0, full.lastIndexOf('/')) || '/';
        if (!py.FS.analyzePath(dir).exists) py.FS.mkdirTree(dir);
        py.FS.writeFile(full, String(text), { encoding: 'utf8' });
      }
      post({ type: 'filesSet', id: m.id, count: Object.keys(m.files || {}).length });
      return;
    }
    if (m.type === 'run') {
      await load();
      currentId = m.id;
      try { await runLine(m.line || m.code || ''); }
      finally { currentId = null; }
      post({ type: 'done', id: m.id, ok: true });
      return;
    }
    if (m.type === 'interrupt') { if (interruptBuffer) interruptBuffer[0] = 2; return; }
  } catch (err) {
    currentId = null;
    post({ type: 'done', id: m.id, ok: false, error: String((err && err.message) || err) });
  }
};
