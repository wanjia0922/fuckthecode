// Rust 运行在独立 module Worker：code-playpad 实验性浏览器 rustc 1.99.1。
// 资产同源部署：toolchain/（rustc.wasm.gz + sysroot.tar.gz）+ linker/（lld.js + lld.wasm）。
// code-playpad 的 runtime 模块用静态 import 会在 worker 里拉入 DOM 依赖而失败，
// 改用动态 import（已验证可行）。协议与 python/go worker 一致：load → run，chunk/done。
var rustRuntime = null;
var configureRust = null;
var currentId = null;
var loading = null;
var ready = false;

function post(m) { try { self.postMessage(m); } catch (e) {} }
function fatal(msg) { post({ type: 'error', error: String(msg) }); }
function emit(text) {
  if (text == null || text === '') return;
  post({ type: 'chunk', id: currentId, text: String(text) });
}
self.addEventListener('unhandledrejection', function (e) {
  fatal('worker rejection: ' + String((e.reason && e.reason.message) || e.reason));
});

function base() {
  // configureRust 要求 http/https 绝对地址，用 worker 自身 location 推导。
  return self.location.origin + new URL('./', self.location.href).pathname;
}

async function initModules() {
  if (rustRuntime) return;
  try {
    const rt = await import('./cp-dist/rust-B0yO6akb.js');
    const cfg = await import('./cp-dist/config-BsEqMpRg.js');
    rustRuntime = rt.rustRuntime;
    configureRust = cfg.t;
    const b = base();
    configureRust({ indexURL: b + 'toolchain/', linkerURL: b + 'linker/', timeoutMs: 180000 });
  } catch (e) {
    fatal('init: ' + String((e && e.message) || e));
    throw e;
  }
}

function load() {
  if (ready) return Promise.resolve();
  if (loading) return loading;
  loading = initModules().then(() => rustRuntime.load((p) => {
    post({ type: 'progress', message: (p && (p.message || p.stage)) || '' });
  })).then(() => {
    ready = true;
    post({ type: 'ready', runtime: 'rustc 1.99.1 (code-playpad experimental)' });
  }).catch(err => {
    loading = null;
    fatal('load: ' + String((err && err.message) || err));
    throw err;
  });
  return loading;
}

async function execute(line, files, cwd) {
  await load();
  const tokens = String(line || '').trim().split(/\s+/).filter(Boolean);
  if (tokens[0] === 'cargo') {
    while (tokens.length && ['cargo', 'run', 'build', '--release'].indexOf(tokens[0]) >= 0) tokens.shift();
  } else {
    if (tokens[0] === 'rustc') tokens.shift();
  }
  let entry = tokens.shift() || 'main.rs';
  const baseName = String(entry).replace(/^\/+/, '').split('/').pop() || 'main.rs';
  let source = (files && files[entry]) || (files && files[baseName]);
  if (source == null && files) {
    const rs = Object.keys(files).filter(k => /\.rs$/i.test(k));
    if (rs.length === 1) source = files[rs[0]];
  }
  if (source == null) throw new Error('找不到 Rust 源文件：' + entry);

  const extra = {};
  for (const [k, v] of Object.entries(files || {})) {
    if (k !== entry && k !== baseName && /\.rs$/i.test(k)) extra[k] = v;
  }
  const extraKeys = Object.keys(extra);
  const result = await rustRuntime.run(String(source), {
    entry: baseName,
    // code-playpad 把 code 写到 entry 路径；files 只放其他源文件，避免同名冲突。
    files: extraKeys.length ? extra : undefined,
    timeoutMs: 180000,
    onProgress: (p) => {
      if (p && (p.stage === 'run' || p.message)) post({ type: 'progress', message: String(p.message || p.stage) });
    }
  });
  // code-playpad 的 run() 在 result 里返回完整 stdout/stderr；这里一次性回传，
  // 不依赖 onOutput 流式回调（在某些构建下不会触发）。
  if (result && result.stdout) emit(result.stdout);
  if (result && !result.failed && result.stderr) emit(result.stderr);
  if (result && result.failed) {
    // 编译错误文本放进 error，交给终端统一打印，避免与 stdout 重复。
    const err = new Error(result.stderr || result.hint || 'Rust 运行失败');
    err.exitCode = 1;
    throw err;
  }
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'load') {
      await load();
    } else if (m.type === 'setFiles') {
      await load();
      post({ type: 'filesSet', id: m.id, count: Object.keys(m.files || {}).length });
    } else if (m.type === 'run') {
      currentId = m.id;
      await execute(m.line || m.code || '', m.files || {}, m.cwd || '');
      post({ type: 'done', id: m.id, ok: true, exitCode: 0 });
      currentId = null;
    } else if (m.type === 'abort') {
      if (rustRuntime && rustRuntime.stop) rustRuntime.stop();
    }
  } catch (err) {
    const ec = err && typeof err.exitCode === 'number' ? err.exitCode : 1;
    post({ type: 'done', id: m.id, ok: false, exitCode: ec, error: String((err && err.message) || err) });
    currentId = null;
  }
};
