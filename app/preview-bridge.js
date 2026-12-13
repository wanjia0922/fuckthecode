/* 本地同源预览桥。
 *
 * WebContainer 的 server-ready URL 指向 *.webcontainer-api.io，那个域自带
 * COOP:same-origin；跨源 window.open 出来的 /webcontainer/connect 弹窗会被
 * Chromium 强制置 window.opener=null，预览 SW 永远连不上 runtime，页面停在
 * /.localservice@no-server。代理层改不动预览域的响应头。
 *
 * 这条链路完全绕开它：容器内起一个 Node 脚本，用 http 模块把请求转发给
 * dev server，响应经 stdout 以 JSON 行回传；宿主页面通过 proc.input/output
 * 与它全双工通信。sw.js 拦截 /__ftc_preview/* ，用 MessageChannel 问宿主，
 * 宿主把容器里的响应交回去。页面因此落在本地同源，没有跨域握手。
 *
 * PTY 会把 stdin 回显到 stdout，所以响应帧统一带 r:1，请求帧不带，解析时
 * 只认响应帧，echo 出来的请求 JSON 会被忽略。
 */
(function () {
  'use strict';

  // Simple Browser 的内层 iframe 由 webview 的嵌套 SW（scope 在
  // /vscode/out/.../webview/pre/ 下）控制。预览 URL 必须落在这个 scope 内，
  // 否则 iframe 导航既不经过根 SW 也不经过嵌套 SW，直接打静态服务器 404。
  var BASE = '/vscode/out/vs/workbench/contrib/webview/browser/pre/__ftc_preview';
  // 相对 workdir 写入：绝对路径 '/.ftc-*' 在 WebContainer 的 fs 里写完后
  // node 解析不到（实测 MODULE_NOT_FOUND），相对文件名最稳。
  var BRIDGE_FILE = 'ftc-preview-bridge.mjs';
  var REQ_TIMEOUT = 20000;

  // 容器内转发脚本。注意这里是"生成代码的字符串"，'\\n' 会变成生成代码里的 '\n'。
  var BRIDGE_SRC = [
    "import http from 'node:http';",
    "import readline from 'node:readline';",
    "const port = Number(process.argv[2] || 5173);",
    "const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });",
    "function send(o){ process.stdout.write(JSON.stringify(o) + '\\n'); }",
    // Vite/HTML 里全是 /src/main.js、/@vite/client 这类根绝对路径。页面落在
    // /__ftc_preview/index.html 后，这些路径会打到宿主静态服务器并 404，
    // 必须改写到桥接前缀，由 SW 再还原成容器内的真实路径。
    "function rewriteAbsolute(text){",
    "  return text",
    "    .replace(/([\"'`])\\/(?!\\/)(?!__ftc_preview\\/)/g, '$1" + BASE + "/')",
    "    .replace(/url\\(\\/(?!\\/)(?!__ftc_preview\\/)/g, 'url(" + BASE + "/')",
    "    .replace(/(src|href)=(\\/)(?!\\/)(?!__ftc_preview\\/)/g, '$1=" + BASE + "/');",
    "}",
    "rl.on('line', (line) => {",
    "  let q; try { q = JSON.parse(line); } catch (e) { return; }",
    "  const h = Object.assign({}, q.headers || {});",
    "  delete h['accept-encoding'];",
    "  const upstreamPath = q.path || '/';",
    "  const r = http.request({ host: '127.0.0.1', port, path: upstreamPath, method: q.method || 'GET', headers: h }, (res) => {",
    "    const chunks = [];",
    "    res.on('data', c => chunks.push(c));",
    "    res.on('end', () => {",
    "      const hs = {};",
    "      for (const k of Object.keys(res.headers)) {",
    "        const v = res.headers[k];",
    "        hs[k] = Array.isArray(v) ? v.join(', ') : String(v);",
    "      }",
    "      delete hs['content-length']; delete hs['transfer-encoding'];",
    "      delete hs['connection']; delete hs['content-encoding'];",
    "      let body = Buffer.concat(chunks);",
    "      const ct0 = String(hs['content-type'] || '');",
    "      if (/html|javascript|css|json|svg/i.test(ct0)) {",
    "        body = Buffer.from(rewriteAbsolute(body.toString('utf8')), 'utf8');",
    "      }",
    "      send({ r: 1, id: q.id, status: res.statusCode || 200, headers: hs, body: body.toString('base64') });",
    "    });",
    "  });",
    "  r.on('error', (e) => send({ r: 1, id: q.id, status: 502, headers: { 'content-type': 'text/plain' }, body: Buffer.from('upstream: ' + e.message).toString('base64') }));",
    "  r.end();",
    "});",
    "// stdin 是 PTY，EOF 后事件循环会空掉导致进程退出；保活等待后续请求。",
    "setInterval(()=>{},1000);"
  ].join('\n');

  var wc = null;
  var proc = null;
  var writer = null;
  var devPort = 0;
  var seq = 1;
  var pending = Object.create(null);
  var buf = '';
  var starting = null;
  var ready = false;

  function clearPending() {
    Object.keys(pending).forEach(function (id) {
      clearTimeout(pending[id].timer);
      pending[id].reject(new Error('preview bridge restarted'));
      delete pending[id];
    });
  }

  function start(instance, port) {
    if (ready && devPort === Number(port)) return Promise.resolve(true);
    if (starting) return starting;
    if (!instance || !instance.fs || !instance.spawn) return Promise.resolve(false);
    wc = instance;
    devPort = Number(port) || 5173;

    starting = (async function () {
      clearPending();
      try { if (proc && proc.kill) proc.kill(); } catch (e) {}
      await wc.fs.writeFile(BRIDGE_FILE, BRIDGE_SRC);
      // 回读确认文件真的落到 node 能看到的位置，避免 spawn 后 MODULE_NOT_FOUND
      // 变成难以定位的 20 秒超时。
      var back = await wc.fs.readFile(BRIDGE_FILE, 'utf8');
      if (!back || back.indexOf('http.request') < 0) {
        throw new Error('bridge 文件写入校验失败');
      }
      // 必须带 terminal：否则 stdin 立即 EOF，容器内 readline 关闭后进程退出。
      proc = await wc.spawn('node', [BRIDGE_FILE, String(devPort)],
        { terminal: { cols: 100, rows: 30 } });
      writer = proc.input.getWriter();
      buf = '';
      proc.output.pipeTo(new WritableStream({
        write: function (chunk) {
          buf += String(chunk);
          var lines = buf.split('\n');
          buf = lines.pop();
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i].replace(/\r$/, '');
            if (!line) continue;
            var msg;
            try { msg = JSON.parse(line); } catch (e) {
              console.warn('[FTC preview bridge] 非 JSON 输出:', line.slice(0, 160));
              continue;
            }
            if (!msg || msg.r !== 1) continue; // 忽略 PTY 回显的请求帧
            var p = pending[msg.id];
            if (p) {
              delete pending[msg.id];
              clearTimeout(p.timer);
              p.resolve(msg);
            }
          }
        }
      })).catch(function () {});
      if (proc.exit && proc.exit.then) {
        proc.exit.then(function (code) {
          ready = false;
          writer = null;
          console.warn('[FTC preview bridge] 容器内转发进程退出，code=' + code);
        });
      }
      ready = true;
      return true;
    })().catch(function () {
      ready = false;
      writer = null;
      return false;
    }).then(function (v) { starting = null; return v; });
    return starting;
  }

  function fetchViaBridge(path) {
    return new Promise(function (resolve, reject) {
      if (!writer) { reject(new Error('bridge not ready')); return; }
      var id = seq++;
      var timer = setTimeout(function () {
        delete pending[id];
        reject(new Error('preview bridge timeout'));
      }, REQ_TIMEOUT);
      pending[id] = { resolve: resolve, reject: reject, timer: timer };
      writer.write(JSON.stringify({ id: id, path: path || '/', method: 'GET' }) + '\n')
        .catch(function (e) {
          clearTimeout(timer);
          delete pending[id];
          reject(e);
        });
    });
  }

  function bytesOf(b64) {
    try {
      var bin = atob(b64 || '');
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return arr;
    } catch (e) { return new Uint8Array(0); }
  }

  // sw.js 把 /__ftc_preview/* 的请求通过 MessageChannel 转过来。
  if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || d.type !== 'ftc-preview-fetch' || !ev.ports || !ev.ports[0]) return;
      var reply = ev.ports[0];
      fetchViaBridge(d.path || '/').then(function (msg) {
        reply.postMessage({
          status: msg.status || 200,
          headers: msg.headers || {},
          body: msg.body || ''
        });
      }).catch(function (e) {
        var text = 'preview bridge: ' + (e && e.message || e);
        reply.postMessage({
          status: 502,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
          body: btoa(text)
        });
      });
    });
  }

  // Simple Browser 的内层 iframe 被 webview 嵌套 SW 接管，根 SW 收不到它的
  // 预览请求。webview shell 把 MessagePort 转发到顶层，这里与 SW 路径共用
  // 同一个 stdio 代理，返回格式保持一致。
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'ftc-preview-relay' || !ev.ports || !ev.ports[0]) return;
    if (ev.origin !== location.origin) return;
    var reply = ev.ports[0];
    fetchViaBridge(d.path || '/').then(function (msg) {
      reply.postMessage({
        status: msg.status || 200,
        headers: msg.headers || {},
        body: msg.body || ''
      });
    }).catch(function (e) {
      var text = 'preview bridge: ' + (e && e.message || e);
      reply.postMessage({
        status: 502,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: btoa(text)
      });
    });
  });

  window.FTCPreviewBridge = {
    start: start,
    fetch: fetchViaBridge,
    bytesOf: bytesOf,
    base: BASE,
    previewUrl: function () { return location.origin + BASE + '/index.html'; },
    get ready() { return ready; },
    get port() { return devPort; }
  };
})();
