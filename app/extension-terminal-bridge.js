/* Web 扩展 ↔ 顶层终端桥接 + 浏览器内语言运行时宿主。
 *
 * Web 扩展跑在独立 Worker，拿不到顶层 window。这里在顶层开 BroadcastChannel，
 * 扩展侧发请求，复用现有终端的 run/write/stream。
 *
 * 另外：实测 Web 扩展宿主 Worker 里嵌套创建 module worker 加载 Pyodide 会崩
 * （emscripten importScripts 冲突）。因此语言运行时 worker 统一由顶层 window
 * 创建（同源 /pyodide/python-worker.js 已验证可行），扩展只做命令入口与声明。
 *
 * 协议：请求 { __ftc, id, type, ... } → 响应 { __ftc, id, ok, value }。
 * 流式命令用 call()：扩展/终端回 callChunk{text} / callDone{ok,value}。
 */
(function () {
  'use strict';

  var CHANNEL = 'ftc-terminal-bridge';
  var MAGIC = '__ftc_ext_term__';
  var bc = null;
  var callSeq = 0;
  var calls = new Map(); // id -> { onChunk, resolve, reject, timer }

  function send(msg) {
    if (!bc) return;
    try { bc.postMessage(Object.assign({ __ftc: MAGIC }, msg)); } catch (e) {}
  }
  function ok(id, value) { send({ id: id, ok: true, value: value }); }
  function fail(id, message) { send({ id: id, ok: false, error: String(message || '') }); }
  function terminal() { return window.FTCTerminal; }

  // ---- 语言运行时（顶层 module worker）----
  var pyWorker = null;
  var pyLoading = null;
  var pyRunActive = null; // { id, onChunk }

  // MoonBit / WASI wasm 运行时（同一个 worker 也做浏览器内 .mbt 编译）
  var wasmWorker = null;
  var wasmRuns = new Map();

  function wasmEnsure() {
    if (wasmWorker) return Promise.resolve(wasmWorker);
    return new Promise(function (resolve, reject) {
      try { wasmWorker = new Worker('/moonbit/moonbit-worker.js', { type: 'module' }); }
      catch (e) { reject(e); return; }
      wasmWorker.onmessage = function (e) {
        var m = e.data || {};
        if (m.type === 'chunk') {
          var active = wasmRuns.get(m.id);
          if (active) active.onChunk(m.text);
        } else if (m.type === 'done') {
          var run = wasmRuns.get(m.id);
          if (run) {
            wasmRuns.delete(m.id);
            clearTimeout(run.timer);
            if (m.ok === false) run.reject(new Error(m.error || 'MoonBit 运行失败'));
            else run.resolve('');
          }
        }
      };
      wasmWorker.onerror = function (e) { reject(new Error('wasm worker error: ' + (e.message || 'unknown'))); };
      resolve(wasmWorker);
    });
  }

  function wasmSubmit(type, payload, onChunk, transfer, timeoutMs) {
    return wasmEnsure().then(function (w) {
      return new Promise(function (resolve, reject) {
        var id = 'wasmsys-' + (++callSeq) + '-' + Date.now();
        var timer = setTimeout(function () {
          if (wasmRuns.has(id)) {
            wasmRuns.delete(id);
            reject(new Error(type + ' timeout'));
          }
        }, timeoutMs || 120000);
        wasmRuns.set(id, { onChunk: onChunk, resolve: resolve, reject: reject, timer: timer });
        var msg = Object.assign({ type: type, id: id }, payload || {});
        try { w.postMessage(msg, transfer || []); }
        catch (e) { wasmRuns.delete(id); clearTimeout(timer); reject(e); }
      });
    });
  }

  function wasmRun(payload, onChunk) {
    return wasmSubmit('run', {
      wasm: payload.wasm, args: payload.args || [], files: payload.files || {}
    }, onChunk, payload.wasm ? [payload.wasm] : [], 120000);
  }

  // 直接运行 .mbt 源码：浏览器内编译成 JS 再执行，无需外部 moonc。
  function moonbitSourceRun(payload, onChunk) {
    return wasmSubmit('sourceRun', {
      files: (payload && payload.files) || [],
      entry: payload && payload.entry
    }, onChunk, [], 180000);
  }

  function pyEnsure() {
    if (pyWorker) return Promise.resolve(pyWorker);
    if (pyLoading) return pyLoading;
    pyLoading = new Promise(function (resolve, reject) {
      try {
        pyWorker = new Worker('/pyodide/python-worker.js', { type: 'module' });
      } catch (e) { reject(e); return; }
      var readyTimer = setTimeout(function () {
        reject(new Error('pyodide worker load timeout'));
      }, 120000);
      pyWorker.onmessage = function (e) {
        var m = e.data || {};
        if (m.type === 'ready') {
          clearTimeout(readyTimer);
          report('pyodide-ready:' + m.version);
          resolve(pyWorker);
        } else if (m.type === 'chunk') {
          if (pyRunActive && pyRunActive.id === m.id) pyRunActive.onChunk(m.text);
        } else if (m.type === 'done') {
          if (pyRunActive && pyRunActive.id === m.id) {
            var run = pyRunActive; pyRunActive = null;
            if (m.ok === false) run.reject(new Error(m.error || 'python error'));
            else run.resolve('');
          }
        } else if (m.type === 'error') {
          report('pyodide-error:' + m.error);
        }
      };
      pyWorker.onerror = function (e) {
        clearTimeout(readyTimer);
        reject(new Error('pyodide worker error: ' + (e.message || 'unknown')));
      };
      pyWorker.postMessage({ type: 'load' });
    });
    return pyLoading;
  }

  function pyRun(line, files, onChunk) {
    return pyEnsure().then(function (w) {
      return new Promise(function (resolve, reject) {
        var filesId = 'files-' + (++callSeq);
        var filesTimer = setTimeout(function () { doRun(w, line, onChunk, resolve, reject); }, 8000);
        var handler = function (e) {
          if (e.data && e.data.type === 'filesSet' && e.data.id === filesId) {
            clearTimeout(filesTimer);
            w.removeEventListener('message', handler);
            doRun(w, line, onChunk, resolve, reject);
          }
        };
        w.addEventListener('message', handler);
        w.postMessage({ type: 'setFiles', id: filesId, files: files || {} });
      });
    });
  }

  function doRun(w, line, onChunk, resolve, reject) {
    var id = 'pyrun-' + (++callSeq) + '-' + Date.now();
    pyRunActive = { id: id, onChunk: onChunk, resolve: resolve, reject: reject };
    var guard = setTimeout(function () {
      if (pyRunActive && pyRunActive.id === id) {
        pyRunActive = null;
        reject(new Error('python run timeout'));
      }
    }, 180000);
    var origResolve = pyRunActive.resolve;
    pyRunActive.resolve = function (v) { clearTimeout(guard); origResolve(v); };
    w.postMessage({ type: 'run', id: id, line: line });
  }

  function report(value) { send({ id: 'top-' + (++callSeq), type: 'report', ok: true, value: value }); }

  function handle(m) {
    var id = m.id;
    var t;

    if (m.type === 'callChunk' || m.type === 'callDone') {
      var c = calls.get(id);
      if (!c) return;
      if (m.type === 'callChunk') {
        if (c.onChunk) { try { c.onChunk(String(m.text == null ? '' : m.text)); } catch (e) {} }
      } else {
        calls.delete(id);
        clearTimeout(c.timer);
        if (m.ok === false) c.reject(new Error(m.error || 'extension error'));
        else c.resolve(m.value);
      }
      return;
    }

    if (m.type === 'report') {
      if (!window.__FTCExtensionReports) window.__FTCExtensionReports = [];
      window.__FTCExtensionReports.push({
        id: id, ok: m.ok !== false, value: m.value, error: m.error || '', at: Date.now()
      });
      return;
    }

    t = terminal();
    if (m.type === 'ping') {
      ok(id, {
        ready: !!(t && t.ready), busy: !!(t && t.busy), cwd: t ? t.cwd : '',
        commands: t ? t.commands : []
      });
      return;
    }

    if (!t) { fail(id, 'terminal not ready'); return; }

    if (m.type === 'runCapture') {
      var capture = t.runAndCapture;
      if (typeof capture !== 'function') { fail(id, 'runAndCapture unavailable'); return; }
      Promise.resolve().then(function () { return capture(String(m.command == null ? '' : m.command)); })
        .then(function (v) { ok(id, v == null ? '' : String(v)); },
              function (e) { fail(id, (e && e.message) || e); });
      return;
    }
    if (m.type === 'run') {
      Promise.resolve().then(function () { return t.run(String(m.command == null ? '' : m.command)); })
        .then(function (v) { ok(id, v == null ? '' : String(v)); },
              function (e) { fail(id, (e && e.message) || e); });
      return;
    }
    if (m.type === 'write' || m.type === 'stream') {
      try {
        var fn = m.type === 'write' ? t.write : t.stream;
        fn(String(m.text == null ? '' : m.text));
        ok(id, true);
      } catch (e) { fail(id, (e && e.message) || e); }
      return;
    }
    fail(id, 'unknown type: ' + m.type);
  }

  function start() {
    if (bc || typeof BroadcastChannel === 'undefined') return;
    bc = new BroadcastChannel(CHANNEL);
    bc.onmessage = function (e) {
      var m = e.data;
      if (!m || m.__ftc !== MAGIC || !m.id) return;
      try { handle(m); } catch (err) { fail(m.id, (err && err.message) || err); }
    };
    window.__FTCExtensionTerminalBridge = {
      channel: CHANNEL,
      magic: MAGIC,
      report: report,
      call: function (type, payload, onChunk, timeoutMs) {
        // 语言命令由顶层运行时直接执行（扩展 Worker 无法稳定嵌套 module worker）。
        if (type === 'pythonRun') {
          return pyRun(payload && payload.line, payload && payload.files, onChunk || function () {});
        }
        if (type === 'moonbitRun') {
          return wasmRun(payload || {}, onChunk || function () {});
        }
        if (type === 'moonbitSourceRun') {
          return moonbitSourceRun(payload || {}, onChunk || function () {});
        }
        return new Promise(function (resolve, reject) {
          var cid = 'call-' + (++callSeq) + '-' + Date.now();
          var timer = setTimeout(function () {
            calls.delete(cid);
            reject(new Error('timeout waiting for ' + type));
          }, timeoutMs || 120000);
          calls.set(cid, { onChunk: onChunk, resolve: resolve, reject: reject, timer: timer });
          send(Object.assign({ id: cid, type: type }, payload || {}));
        });
      }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
