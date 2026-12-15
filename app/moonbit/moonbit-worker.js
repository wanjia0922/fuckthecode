// MoonBit / WASI wasm 运行在独立 module Worker。
// 支持任意 wasi_snapshot_preview1 wasm（MoonBit --target wasm、Go wasip1、Rust wasip1）。
import { WASI, File, OpenFile, ConsoleStdout, PreopenDirectory } from './wasi-shim/index.js';

const encoder = new TextEncoder();
let currentId = null;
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

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'run') {
      currentId = m.id;
      await runWasm(m.wasm, m.args, m.files);
      post({ type: 'done', id: m.id, ok: true });
      currentId = null;
    }
  } catch (err) {
    post({ type: 'done', id: m.id, ok: false, error: String((err && err.message) || err) });
    currentId = null;
  }
};
