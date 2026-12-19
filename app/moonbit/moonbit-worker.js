// MoonBit / WASI wasm 运行在独立 module Worker。
// 支持任意 wasi_snapshot_preview1 wasm（MoonBit --target wasm、Go wasip1、Rust wasip1）。
import { WASI, File, OpenFile, ConsoleStdout, PreopenDirectory } from './wasi-shim/index.js';

const encoder = new TextEncoder();
let currentId = null;
let compilerPromise = null;
function post(m) { self.postMessage(m); }
function emit(kind, text) {
  if (text == null) return;
  post({ type: 'chunk', id: currentId, stream: kind, text: String(text) });
}

function makeGuestFiles(files) {
  const entries = [];
  for (const [path, text] of Object.entries(files || {})) {
    const parts = path.split('/').filter(Boolean);
    let dir = entries;
    for (let i = 0; i < parts.length - 1; i++) {
      let found = dir.find(e => Array.isArray(e) && e[0] === parts[i] && Array.isArray(e[1]));
      if (!found) { found = [parts[i], []]; dir.push(found); }
      dir = found[1];
    }
    dir.push([parts[parts.length - 1], new File(encoder.encode(String(text)))]);
  }
  return entries;
}

async function runWasm(wasmBytes, args, files) {
  const guest = makeGuestFiles(files);
  const fds = [
    new OpenFile(new File(new Uint8Array(0))), // stdin
    ConsoleStdout.lineBuffered(t => emit('stdout', t)),
    ConsoleStdout.lineBuffered(t => emit('stderr', t)),
    new PreopenDirectory('.', guest)
  ];
  const wasi = new WASI(args || ['main.wasm'], [], fds);
  const module = await WebAssembly.compile(wasmBytes);
  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
  try {
    wasi.start(instance);
  } catch (e) {
    // WASIProcExit(0) 是正常退出，其他视为错误
    if (e && e.name === 'WASIProcExit' && e.code === 0) return;
    throw e;
  }
}

// 浏览器内 MoonBit 编译器：官方 moonpad 打包出的单文件 IIFE，首次运行时才加载。
// 编译 .mbt → JS 并直接执行，println 输出经 chunk 回传终端。
function getCompiler() {
  if (!compilerPromise) {
    compilerPromise = import('./moonpad-compiler.js').then(() => {
      if (!self.MoonCompiler || typeof self.MoonCompiler.run !== 'function') {
        throw new Error('MoonBit 编译器资产未加载');
      }
      return self.MoonCompiler;
    }).catch(err => { compilerPromise = null; throw err; });
  }
  return compilerPromise;
}

async function runSource(files, entry) {
  const compiler = await getCompiler();
  const list = Array.isArray(files) ? files.filter(f => f && f.content != null) : [];
  if (!list.length) throw new Error('没有可运行的 .mbt 源文件');
  // 单文件就是入口本身；多文件时按传入顺序拼成一个包，入口放最后。
  const ordered = entry ? list.slice().sort((a, b) => (a.name === entry ? 1 : 0) - (b.name === entry ? 1 : 0)) : list;
  const code = ordered.map(f => '// file: ' + f.name + '\n' + String(f.content)).join('\n\n');
  const result = await compiler.run(code, entry || (ordered[0] && ordered[0].name) || 'main.mbt');
  const diagnostics = (result && result.diagnostics) || [];
  if (diagnostics.length) {
    emit('stderr', diagnostics.map(d => d.message || d.raw || String(d)).join('\n') + '\n');
  }
  if (!result || result.kind !== 'success') {
    // 诊断已经按编译器的原始格式打到 stderr；有诊断时不要再重复打一遍 message。
    if (diagnostics.length) throw new Error('__MOONBIT_DIAGNOSED__');
    throw new Error((result && result.message) || 'MoonBit 编译失败');
  }
  if (result.output) emit('stdout', String(result.output).replace(/\n$/, '') + '\n');
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'run') {
      currentId = m.id;
      await runWasm(m.wasm, m.args, m.files);
      post({ type: 'done', id: m.id, ok: true });
      currentId = null;
    } else if (m.type === 'sourceRun') {
      currentId = m.id;
      await runSource(m.files, m.entry);
      post({ type: 'done', id: m.id, ok: true });
      currentId = null;
    } else if (m.type === 'sourceCheck') {
      const compiler = await getCompiler();
      const res = await compiler.check(String(m.code || ''), m.filename || 'main.mbt');
      post({ type: 'checkResult', id: m.id, ok: true, value: res });
    }
  } catch (err) {
    if (m.type === 'sourceCheck') post({ type: 'checkResult', id: m.id, ok: false, error: String((err && err.message) || err) });
    else post({ type: 'done', id: m.id, ok: false, error: String((err && err.message) || err) });
    currentId = null;
  }
};
