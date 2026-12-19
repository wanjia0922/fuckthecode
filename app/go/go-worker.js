// Go 运行在独立 module Worker：Yaegi (wasip1/wasm) 解释执行 .go 源码。
// 复用项目已有的 browser_wasi_shim（与 MoonBit WASI 共用），无需 @runno/wasi。
// 协议与 python-worker / moonbit-worker 一致：load → run，chunk/done 回传。
import { WASI, WASIProcExit, File, OpenFile, ConsoleStdout, PreopenDirectory } from '../moonbit/wasi-shim/index.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const YAEGI_URL = new URL('./yaegi.wasm', import.meta.url);

let wasmBytes = null;   // Uint8Array
let wasmModule = null;  // WebAssembly.Module
let loading = null;
let currentId = null;

function post(m) { self.postMessage(m); }
function emit(text) {
  if (text == null || text === '') return;
  post({ type: 'chunk', id: currentId, text: String(text) });
}
function loadBytes(url) {
  return fetch(url).then(r => {
    if (!r.ok) throw new Error('yaegi.wasm 加载失败: HTTP ' + r.status);
    return r.arrayBuffer();
  }).then(b => new Uint8Array(b));
}

function load() {
  if (wasmModule) return Promise.resolve(wasmModule);
  if (loading) return loading;
  loading = loadBytes(YAEGI_URL.href).then(async (bytes) => {
    wasmBytes = bytes;
    try {
      wasmModule = await WebAssembly.compile(bytes);
    } catch (e) {
      // 某些浏览器 compile(BufferSource) 不稳，回退 instantiate 路径
      wasmModule = null;
    }
    post({ type: 'ready', runtime: 'yaegi-0.16.1 (wasip1)' });
    return wasmModule;
  }).catch(err => {
    loading = null;
    post({ type: 'error', error: String((err && err.message) || err) });
    throw err;
  });
  return loading;
}

// 把工作区文件转成 WASI 预打开目录树（本地 import 用）。
function makeGuestFiles(files, cwd) {
  const entries = [];
  const roots = Object.entries(files || {});
  for (const [rawPath, text] of roots) {
    const parts = String(rawPath).split('/').filter(Boolean);
    if (!parts.length) continue;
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

function wasiFd(guest, args, stdinBytes) {
  return [
    new OpenFile(new File(stdinBytes || new Uint8Array(0))),
    ConsoleStdout.lineBuffered(t => emit(t)),
    ConsoleStdout.lineBuffered(t => emit(t)),
    new PreopenDirectory('.', guest)
  ];
}

async function execute(line, files, cwd) {
  const mod = await load();
  if (!mod) throw new Error('Go 运行时不可用');
  // 解析 `go run main.go a b` / `main.go`，取入口文件。
  const tokens = String(line || '').trim().split(/\s+/).filter(Boolean);
  if (tokens[0] === 'go' || tokens[0] === 'go.exe') tokens.shift();
  if (tokens[0] === 'run') tokens.shift();
  let entry = tokens.shift() || 'main.go';
  // 入口源码从 stdin 喂给 yaegi（run <path> 在 WASI 下找不到 GOPATH）。
  // 路径可能是 cwd 相对或包内相对，取最后一段匹配。
  let key = String(entry).replace(/^\/+/, '');
  if (cwd) {
    const cwdKey = String(cwd).replace(/^\/+/, '').replace(/\/$/, '');
    if (cwdKey && key.indexOf(cwdKey + '/') === 0) key = key.slice(cwdKey.length + 1);
  }
  const base = key.split('/').pop();
  let source = (files && files[key]) || (files && files[base]);
  if (source == null) {
    // 兜底：唯一的 .go 文件就是入口
    const gos = Object.keys(files || {}).filter(k => /\.go$/i.test(k));
    if (gos.length === 1) source = files[gos[0]];
  }
  if (source == null) throw new Error('找不到 Go 源文件：' + entry);
  const guest = makeGuestFiles(files, cwd);
  const args = ['yaegi'];
  const wasi = new WASI(args, [], wasiFd(guest, args, encoder.encode(String(source))));
  const instance = await WebAssembly.instantiate(mod, { wasi_snapshot_preview1: wasi.wasiImport });
  try {
    wasi.start(instance);
  } catch (e) {
    if (e instanceof WASIProcExit) {
      if (e.code !== 0) { const err = new Error('exit status ' + e.code); err.exitCode = e.code; throw err; }
    } else {
      throw e;
    }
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
    }
  } catch (err) {
    const ec = err && typeof err.exitCode === 'number' ? err.exitCode : 1;
    post({ type: 'done', id: m.id, ok: false, exitCode: ec, error: String((err && err.message) || err) });
    currentId = null;
  }
};
