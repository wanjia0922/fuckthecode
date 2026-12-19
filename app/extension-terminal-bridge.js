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

  // Go / Rust 运行时 worker：协议相同（load→run，chunk/done），统一按语言管理。
  var langWorkers = {
    go:   { worker: null, loading: null, active: null, url: '/go/go-worker.js' },
    rust: { worker: null, loading: null, active: null, url: '/rust/rust-worker.js' }
  };

  function langEnsure(lang) {
    var st = langWorkers[lang];
    if (!st) return Promise.reject(new Error('unsupported language: ' + lang));
    if (st.worker) return Promise.resolve(st.worker);
    if (st.loading) return st.loading;
    st.loading = new Promise(function (resolve, reject) {
      var w;
      try { w = new Worker(st.url, { type: 'module' }); }
      catch (e) { st.loading = null; reject(e); return; }
      var readyTimer = setTimeout(function () {
        st.loading = null; reject(new Error(lang + ' worker load timeout'));
      }, 300000);
      w.onmessage = function (e) {
        var m = e.data || {};
        if (m.type === 'ready') {
          clearTimeout(readyTimer);
          st.worker = w;
          st.loading = null;
          report(lang + '-ready:' + (m.runtime || ''));
          resolve(w);
        } else if (m.type === 'chunk') {
          if (st.active && st.active.id === m.id) st.active.onChunk(m.text);
        } else if (m.type === 'done') {
          if (st.active && st.active.id === m.id) {
            var run = st.active; st.active = null;
            clearTimeout(run.timer);
            if (m.ok === false) {
              var err = new Error(m.error || (lang + ' error'));
              if (typeof m.exitCode === 'number') err.exitCode = m.exitCode;
              run.reject(err);
            } else run.resolve('');
          }
        } else if (m.type === 'error') {
          report(lang + '-error:' + (m.error || ''));
        }
      };
      w.onerror = function (e) {
        clearTimeout(readyTimer);
        st.loading = null; st.worker = null;
        reject(new Error(lang + ' worker error: ' + (e.message || 'unknown')));
      };
      w.postMessage({ type: 'load' });
    });
    return st.loading;
  }

  function langRun(lang, payload, onChunk) {
    return langEnsure(lang).then(function (w) {
      return new Promise(function (resolve, reject) {
        var st = langWorkers[lang];
        var id = lang + '-' + (++callSeq) + '-' + Date.now();
        var timer = setTimeout(function () {
          if (st.active && st.active.id === id) {
            st.active = null;
            try { w.terminate(); } catch (e) {}
            st.worker = null;
            var e2 = new Error(lang + ' run timeout'); e2.code = 'ABORTED'; reject(e2);
          }
        }, 300000);
        st.active = { id: id, onChunk: onChunk || function () {}, resolve: resolve, reject: reject, timer: timer };
        w.postMessage({
          type: 'setFiles', id: id, files: payload && payload.files ? payload.files : {}
        });
        // setFiles 确认后再 run：两个 worker 都在收到 setFiles 后回 filesSet。
        var sent = false;
        var sendRun = function () {
          if (sent || !st.active || st.active.id !== id) return;
          sent = true;
          w.removeEventListener('message', onFiles);
          w.postMessage({
            type: 'run', id: id,
            line: payload && payload.line ? payload.line : '',
            files: payload && payload.files ? payload.files : {},
            cwd: payload && payload.cwd ? payload.cwd : ''
          });
        };
        var onFiles = function (e) {
          var m = e.data || {};
          if (m.type === 'filesSet' && m.id === id) sendRun();
        };
        w.addEventListener('message', onFiles);
        // 兜底：worker 若未回 filesSet，8s 后仍发 run。
        setTimeout(sendRun, 8000);
      });
    });
  }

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
        } else if (m.type === 'done' || m.type === 'checkResult') {
          var run = wasmRuns.get(m.id);
          if (run) {
            wasmRuns.delete(m.id);
            clearTimeout(run.timer);
            if (m.ok === false) run.reject(new Error(m.error || 'MoonBit 运行失败'));
            else run.resolve(m.type === 'checkResult' ? m.value : '');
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

  // 只取 MoonBit 编译器诊断（moonpad 0.2.0 的 runSingleFile().diagnostics）。
  function moonbitCheck(payload) {
    return wasmSubmit('sourceCheck', {
      code: (payload && payload.code) || '',
      filename: (payload && payload.filename) || 'main.mbt'
    }, null, [], 120000);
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

  function pyRun(line, files, onChunk, cwd) {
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
        w.postMessage({ type: 'setFiles', id: filesId, files: files || {}, cwd: cwd || '' });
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

  // Ctrl+C 中断当前语言运行时，对齐终端里 kill 掉 node 进程的行为。
  function pyHardAbort(target) {
    if (!target || pyRunActive !== target) return;
    pyRunActive = null;
    try { if (pyWorker) pyWorker.terminate(); } catch (e) {}
    pyWorker = null;
    pyLoading = null;
    var err = new Error('ABORTED'); err.code = 'ABORTED';
    target.reject(err);
  }
  function abortActive() {
    var did = false;
    if (pyRunActive && pyWorker) {
      var target = pyRunActive;
      try { pyWorker.postMessage({ type: 'interrupt' }); did = true; } catch (e) {}
      // 阻塞在 C 层（time.sleep / 死循环卡在原生调用）时 interruptBuffer 可能
      // 迟迟不生效：兜底 700ms 后直接终止 Worker，下次运行自动重建。
      setTimeout(function () { pyHardAbort(target); }, 700);
    }
    // Go / Rust：浏览器内解释/编译不可协作中断，直接终止 worker 重建。
    ['go', 'rust'].forEach(function (lang) {
      var st = langWorkers[lang];
      if (st && st.worker && st.active) {
        var run = st.active; st.active = null;
        clearTimeout(run.timer);
        try { st.worker.postMessage({ type: 'abort' }); st.worker.terminate(); } catch (e) {}
        st.worker = null;
        var err = new Error('ABORTED'); err.code = 'ABORTED';
        run.reject(err);
        did = true;
      }
    });
    if (wasmWorker && wasmRuns.size) {
      // 浏览器内编译器无法中途打断，直接终止 Worker；下次运行会重建。
      var list = Array.from(wasmRuns.values());
      wasmRuns.clear();
      try { wasmWorker.terminate(); } catch (e) {}
      wasmWorker = null;
      list.forEach(function (r) {
        clearTimeout(r.timer);
        var err = new Error('ABORTED'); err.code = 'ABORTED';
        r.reject(err);
      });
      did = true;
    }
    return did;
  }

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

    if (m.type === 'moonbitCheck') {
      moonbitCheck({ code: m.code || '', filename: m.filename || 'main.mbt' })
        .then(function (v) { ok(id, v); },
              function (e) { fail(id, (e && e.message) || e); });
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
      abort: abortActive,
      call: function (type, payload, onChunk, timeoutMs) {
        // 语言命令由顶层运行时直接执行（扩展 Worker 无法稳定嵌套 module worker）。
        if (type === 'pythonRun') {
          return pyRun(payload && payload.line, payload && payload.files, onChunk || function () {},
            payload && payload.cwd);
        }
        if (type === 'goRun') {
          return langRun('go', payload || {}, onChunk || function () {});
        }
        if (type === 'rustRun') {
          return langRun('rust', payload || {}, onChunk || function () {});
        }
        if (type === 'moonbitRun') {
          return wasmRun(payload || {}, onChunk || function () {});
        }
        if (type === 'moonbitSourceRun') {
          return moonbitSourceRun(payload || {}, onChunk || function () {});
        }
        if (type === 'moonbitCheck') {
          return moonbitCheck(payload || {});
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
