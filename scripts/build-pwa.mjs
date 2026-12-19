import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const APP = join(ROOT, 'app');
const WEB = join(ROOT, 'web');
const VSCODE = join(WEB, 'vscode');
const ICONS = join(ROOT, 'icons');

function die(msg) {
  console.error('[build] ERROR:', msg);
  process.exit(1);
}

function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, base, out);
    else if (!name.endsWith('.ftc-original')) out.push(relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}

function hashFiles(files, base) {
  const h = createHash('sha256');
  for (const f of files.sort()) {
    h.update(f);
    try { h.update(readFileSync(join(base, f))); } catch (e) { /* 跳过不可读文件 */ }
  }
  return h.digest('hex').slice(0, 12);
}

function decodeHtmlAttr(s) {
  return s.replace(/&quot;/g, '"').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function encodeHtmlAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');
}

// 从已注入的 index.html 中剥离本脚本的修改，用于生成干净备份
function stripInjection(html) {
  // 移除补丁脚本块
  html = html.replace(/<script>\s*\(function \(\) \{\s*var meta = document\.getElementById\('vscode-workbench-web-configuration'\);[\s\S]*?\}\)\(\);\s*<\/script>\s*/g, '');
  // 从 data-settings 中移除 additionalBuiltinExtensions 里 path 以 __FTC_BASE__ 开头的项
  const re = /(<meta\s+id="vscode-workbench-web-configuration"[^>]*?data-settings=")([^"]*)(")/i;
  const m = html.match(re);
  if (m) {
    try {
      const cfg = JSON.parse(decodeHtmlAttr(m[2]));
      if (Array.isArray(cfg.additionalBuiltinExtensions)) {
        cfg.additionalBuiltinExtensions = cfg.additionalBuiltinExtensions.filter(
          u => !(u && typeof u.path === 'string' && u.path.startsWith('__FTC_BASE__'))
        );
        if (!cfg.additionalBuiltinExtensions.length) delete cfg.additionalBuiltinExtensions;
        html = html.replace(re, m[1] + encodeHtmlAttr(JSON.stringify(cfg)) + m[3]);
      }
    } catch (e) { /* 保持原样 */ }
  }
  return html;
}

console.log('[build] 目标目录:', WEB);

// 用户放置 web 扩展的目录（相对 web/ 根，最终 URL 为 ./extensions/<name>）
const EXTENSIONS = join(ROOT, 'extensions');

/**
 * 扫描 web 扩展：只认带 browser 入口的扩展，这正是 web extension host 唯一能跑的类型。
 * 只扫一层和两层深度（publisher.name 目录布局），避免误扫 node_modules。
 */
function scanWebExtensions() {
  if (!existsSync(EXTENSIONS)) return [];
  const found = [];
  const candidates = [];
  for (const name of readdirSync(EXTENSIONS)) {
    const p = join(EXTENSIONS, name);
    if (!statSync(p).isDirectory()) continue;
    // 支持两种布局：extensions/<ext>/package.json 和 extensions/<publisher>/<ext>/package.json
    if (existsSync(join(p, 'package.json'))) candidates.push({ dir: name, base: '' });
    else {
      for (const sub of readdirSync(p)) {
        const sp = join(p, sub);
        if (statSync(sp).isDirectory() && existsSync(join(sp, 'package.json'))) {
          candidates.push({ dir: sub, base: name + '/' });
        }
      }
    }
  }
  for (const c of candidates) {
    let pkg;
    try { pkg = JSON.parse(readFileSync(join(EXTENSIONS, c.base, c.dir, 'package.json'), 'utf8')); }
    catch (e) { console.warn(`[build] 跳过 ${c.base}${c.dir}: package.json 解析失败`); continue; }

    const browser = pkg.browser;
    const hasMain = !!pkg.main;
    if (!browser) {
      // 纯声明式扩展（主题/语法/片段）没有 main 也能在 web 跑
      const declarativeOnly = !hasMain && !pkg.contributes?.localizations
        && !pkg.contributes?.debuggers && !pkg.contributes?.terminal
        && !!pkg.contributes;
      if (!declarativeOnly) {
        console.warn(`[build] 跳过 ${pkg.name}: 无 browser 入口且非纯声明式扩展（web 宿主无法运行）`);
        continue;
      }
    } else {
      const entry = join(EXTENSIONS, c.base, c.dir, browser.endsWith('.js') ? browser : browser + '.js');
      if (!existsSync(entry)) {
        console.warn(`[build] 跳过 ${pkg.name}: browser 入口文件不存在: ${entry}`);
        continue;
      }
    }
    found.push({
      id: `${pkg.publisher || 'local'}.${pkg.name}`,
      folder: `${c.base}${c.dir}`,
      browser: browser || null
    });
  }
  return found;
}

// 1. 检查 VS Code Web 产物
if (!existsSync(join(VSCODE, 'index.html'))) {
  die('缺少 web/vscode/index.html。\n' +
      '  先编译 VS Code Web 并把产物放入 web/vscode/：\n' +
      '  git clone https://github.com/microsoft/vscode.git\n' +
      '  cd vscode && pnpm install && pnpm run compile-web\n' +
      '  将 out-web/ 下所有文件复制到 ' + VSCODE);
}

// 2. 清理并重建外壳（保留 web/vscode）
// 本地静态服务器 / wrangler dev 可能占用 web/ 下的文件（Windows 文件锁），
// 删不掉时不能让整个构建崩掉：后面的 cpSync / copyFileSync 会直接覆盖同名文件。
// 否则「开着本地服务执行 npm run deploy」会直接失败。
mkdirSync(WEB, { recursive: true });
for (const name of readdirSync(WEB)) {
  if (name === 'vscode') continue;
  const p = join(WEB, name);
  try {
    if (statSync(p).isDirectory()) rmSync(p, { recursive: true, force: true });
    else rmSync(p, { force: true });
  } catch (e) {
    console.warn(`[build] 清理 ${name} 失败（可能被占用，改为直接覆盖）: ${e.code || e.message}`);
  }
}

for (const name of readdirSync(APP)) {
  const src = join(APP, name);
  const dst = join(WEB, name);
  if (statSync(src).isDirectory()) cpSync(src, dst, { recursive: true });
  else copyFileSync(src, dst);
}

mkdirSync(join(WEB, 'icons'), { recursive: true });
for (const name of readdirSync(ICONS)) {
  if (name.endsWith('.png')) copyFileSync(join(ICONS, name), join(WEB, 'icons', name));
}

// 3. 复制 web 扩展并注册到 workbench，让纯静态模式下插件可用
const webExtensions = scanWebExtensions();
console.log(`[build] 检测到 ${webExtensions.length} 个 web 扩展`);

const wbPath = join(VSCODE, 'index.html');
const backupPath = join(VSCODE, 'index.original.html');
// 首次构建保留原始模板，后续重建从它恢复，避免重复注入
if (!existsSync(backupPath)) {
  const current = readFileSync(wbPath, 'utf8');
  writeFileSync(backupPath, stripInjection(current), 'utf8');
}
let html = readFileSync(backupPath, 'utf8');
const configPlaceholder = '{{WORKBENCH_WEB_CONFIGURATION}}';

if (webExtensions.length) {
  const destRoot = join(WEB, 'extensions');
  mkdirSync(destRoot, { recursive: true });
  for (const ext of webExtensions) {
    cpSync(join(EXTENSIONS, ext.folder), join(destRoot, ext.folder), { recursive: true });
    console.log(`[build]   + ${ext.id}`);
  }

  // 用同源 URI 注册为 additionalBuiltinExtensions。
  // 这是 @vscode/test-web 采用的官方机制，纯静态部署同样有效。
  // 关键：URI 必须指向真实 origin，所以运行时用 location 填充，不能写死。
  const extPaths = webExtensions.map(ext => './extensions/' + ext.folder);

  // 直接改 data-settings 里的 JSON，避免依赖脚本执行顺序。
  const metaRe = /(<meta\s+id="vscode-workbench-web-configuration"[^>]*?data-settings=")([^"]*)(")/i;
  const m = html.match(metaRe);
  if (m) {
    let cfg = {};
    try { cfg = JSON.parse(decodeHtmlAttr(m[2])); } catch (e) { console.warn('[build] 原配置解析失败，使用空配置'); }
    // 用占位字符串，运行时脚本会替换成真实 origin
    cfg.additionalBuiltinExtensions = (cfg.additionalBuiltinExtensions || []).concat(
      extPaths.map(p => ({ scheme: '__FTC_SCHEME__', authority: '__FTC_HOST__', path: '__FTC_BASE__' + p.slice(1) }))
    );
    html = html.replace(metaRe, m[1] + encodeHtmlAttr(JSON.stringify(cfg)) + m[3]);
  } else if (html.includes(configPlaceholder)) {
    // 未渲染的模板占位符
    const cfg = { additionalBuiltinExtensions: extPaths.map(p => ({
      scheme: '__FTC_SCHEME__', authority: '__FTC_HOST__', path: '__FTC_BASE__' + p.slice(1)
    })) };
    html = html.replace(configPlaceholder, encodeHtmlAttr(JSON.stringify(cfg)));
  } else {
    console.warn('[build] 未找到 workbench 配置 meta，扩展可能无法注册');
  }
}

// 运行时启动补丁：无论有没有静态 web 扩展都要注入。
// 1) 替换 install-web 留下的 origin 占位符（内置 / 静态扩展）
// 2) 把「插件管理」页安装的扩展合并进 additionalBuiltinExtensions
// 必须放在 workbench.js（type=module，解析完后才执行）之前的同步脚本里。
const patchScript = `<script>
(function () {
  var meta = document.getElementById('vscode-workbench-web-configuration');
  if (!meta) return;
  var raw = (meta.getAttribute('data-settings') || '')
    .replace(/__FTC_SCHEME__/g, location.protocol.replace(':', ''))
    .replace(/__FTC_HOST__/g, location.host)
    // 内置扩展用 __FTC_BUILTIN_BASE__ 指向 /vscode；用户静态扩展在站点根。
    .replace(/__FTC_BASE__/g, '');

  // 用户安装的扩展：清单在 localStorage，文件由 Service Worker 从
  // Cache Storage 的同源虚拟路径 /__ftc_ext__/<id>/... 提供。
  try {
    var installed = JSON.parse(localStorage.getItem('ftc.installedExtensions') || '[]');
    if (installed.length) {
      var cfg = JSON.parse(raw);
      cfg.additionalBuiltinExtensions = (cfg.additionalBuiltinExtensions || []).concat(
        installed.map(function (e) {
          return {
            scheme: location.protocol.replace(':', ''),
            authority: location.host,
            path: '/__ftc_ext__/' + encodeURIComponent(e.id)
          };
        })
      );
      raw = JSON.stringify(cfg);
    }
  } catch (err) {
    console.warn('[FTC] 合并用户扩展失败', err);
  }
  meta.setAttribute('data-settings', raw);
})();
</script>\n`;

const startupRe = /(<script[^>]*>\s*const baseUrl = new URL\(document\.getElementById\('vscode-workbench-web-base-url'\))/;
if (startupRe.test(html)) {
  html = html.replace(startupRe, patchScript + '$1');
} else {
  // 兜底：插在 </head> 前，此时 meta 已解析，启动脚本尚未执行
  html = html.replace('</head>', patchScript + '</head>');
}

// 把内置扩展视图里被禁用的 Install 按钮桥接到项目安装器。
// web-standalone 在 Web 环境下把扩展标成 install-other-server，原生按钮
// disabled 且不发下载请求；桥接脚本按 data-extension-id 从 Open VSX 取 VSIX。
// workspace-save.js 往 File 子菜单补桌面端的工作区命令（另存为 / 复制工作区）。
// 同时让 workbench 页面自己注册 SW，避免用户直接打开 /vscode/index.html 时
// 漏掉 /__ftc_ext__/ 拦截（Cloudflare SPA fallback 会把不存在路径返回 HTML）。
html = html.replace(/<!-- FTC_GALLERY_BRIDGE_BEGIN -->[\s\S]*?<!-- FTC_GALLERY_BRIDGE_END -->\s*/g, '');
const bridgeTags = `<!-- FTC_GALLERY_BRIDGE_BEGIN -->
<script src="/extension-manager.js"></script>
<script src="/gallery-bridge.js"></script>
<script src="/workspace-bookmarks.js"></script>
<script src="/workspace-save.js"></script>
<script src="/open-folder-fix.js"></script>
<script src="/workspace-sync.js"></script>
<script src="/preview-bridge.js"></script>
<script src="/extension-terminal-bridge.js"></script>
<script src="/webcontainer-terminal.js"></script>
<script src="/webcontainer-bridge.js"></script>
<script>
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(function () {});
}
</script>
<!-- FTC_GALLERY_BRIDGE_END -->
`;
html = html.replace('</head>', bridgeTags + '</head>');

writeFileSync(wbPath, html, 'utf8');
console.log('[build] 已注入 workbench 启动补丁（静态扩展 + 用户安装扩展 + 扩展视图桥接）');

// 3b. 给 webview 自带的嵌套 SW 补离线文档兜底。
// 它注册在 /vscode/out/vs/workbench/contrib/webview/browser/pre/ 这个 scope，
// 会抢在站点根 SW 前面接管 markdown 预览 iframe 的导航请求；原版只有
// vscode-resource 处理逻辑，断网时直接走网络并失败。install 时把自包含的
// index.html 存到独立 cache，navigate 请求命中缓存即可离线渲染。
const webviewSwPath = join(VSCODE, 'out/vs/workbench/contrib/webview/browser/pre/service-worker.js');
if (existsSync(webviewSwPath)) {
  const webviewSwBackup = webviewSwPath + '.ftc-original';
  if (!existsSync(webviewSwBackup)) copyFileSync(webviewSwPath, webviewSwBackup);
  let webviewSw = readFileSync(webviewSwBackup, 'utf8');
  if (webviewSw.indexOf('FTC_WEBVIEW_OFFLINE_BEGIN') < 0) {
    webviewSw += [
      '',
      '// FTC_WEBVIEW_OFFLINE_BEGIN',
      '(function () {',
      '  var DOC_CACHE = "ftc-webview-doc-v2";',
      '  var docUrl = new URL("./index.html", sw.registration.scope).href;',
      '  var fakeUrl = new URL("./fake.html", sw.registration.scope).href;',
      '  var cachedDocs = {};',
      '  cachedDocs[new URL(docUrl).pathname] = docUrl;',
      '  cachedDocs[new URL(fakeUrl).pathname] = fakeUrl;',
      '  sw.addEventListener("install", function (e) {',
      '    e.waitUntil((async function () {',
      '      try {',
      '        var c = await caches.open(DOC_CACHE);',
      '        await Promise.all([docUrl, fakeUrl].map(async function (url) {',
      '          var res = await fetch(url, { cache: "no-store" });',
      '          if (res.ok) await c.put(url, res);',
      '        }));',
      '      } catch (err) {}',
      '    })());',
      '  });',
      '  sw.addEventListener("fetch", function (e) {',
      '    var u = new URL(e.request.url);',
      '    if (e.request.method !== "GET" || u.origin !== sw.origin) return;',
      // 只兜底外壳 / 内层容器两个静态文档，不能把它们互相串台。
      '    var url = cachedDocs[u.pathname];',
      '    if (!url) return;',
      '    e.respondWith((async function () {',
      '      var c = await caches.open(DOC_CACHE);',
      '      var hit = await c.match(url, { ignoreSearch: true });',
      '      if (hit) return hit;',
      '      try { return await fetch(e.request); } catch (err) { return Response.error(); }',
      '    })());',
      '  });',
      // 嵌套 SW 自己发出的 fetch 不会经过站点根 SW，扩展的 CSS/JS 会直接打网络。
      // 这里对同源扩展资源做一次跨 cache 查找，命中根 SW 的预缓存即可离线渲染。
      '  sw.addEventListener("fetch", function (e) {',
      '    var u = new URL(e.request.url);',
      '    if (e.request.method !== "GET" || u.origin !== sw.origin) return;',
      '    if (u.pathname.indexOf("/vscode/extensions/") !== 0) return;',
      '    e.respondWith((async function () {',
      '      var keys = await caches.keys();',
      '      for (var i = 0; i < keys.length; i++) {',
      '        var hit = await caches.match(e.request, { cacheName: keys[i], ignoreSearch: true });',
      '        if (hit) return hit;',
      '      }',
      '      try { return await fetch(e.request); } catch (err) { return Response.error(); }',
      '    })());',
      '  });',
      // Simple Browser 的内层 iframe 由这个嵌套 SW 控制，根 SW 收不到它的
      // /__ftc_preview/* 请求。把请求转给 webview shell，再由 shell 通过
      // window.parent 交给顶层 workbench 的 preview-bridge，避免落到静态服务器 404。
      '  sw.addEventListener("fetch", function (e) {',
      '    var u = new URL(e.request.url);',
      '    var previewAt = u.pathname.indexOf("/__ftc_preview");',
      '    if (e.request.method !== "GET" || previewAt < 0) return;',
      '    e.respondWith(new Promise(function (resolve) {',
      '      var ch = new MessageChannel();',
      '      var timer = setTimeout(function () { resolve(new Response("preview bridge timeout", { status: 504 })); }, 25000);',
      '      ch.port1.onmessage = function (ev) {',
      '        clearTimeout(timer);',
      '        var d = ev.data || {};',
      '        var bytes = new Uint8Array(0);',
      '        try { bytes = Uint8Array.from(atob(d.body || ""), function (c) { return c.charCodeAt(0); }); } catch (err) {}',
      '        var h = new Headers(d.headers || {});',
      '        ["content-encoding", "transfer-encoding", "content-length", "connection",',
      '          "content-security-policy", "x-frame-options"].forEach(function (k) { h.delete(k); });',
      '        h.set("Cross-Origin-Embedder-Policy", "credentialless");',
      '        h.set("Cross-Origin-Opener-Policy", "same-origin");',
      '        h.set("Cross-Origin-Resource-Policy", "same-origin");',
      '        h.set("X-FTC-Preview-Nested", "1");',
      '        resolve(new Response(bytes, { status: d.status || 200, headers: h }));',
      '      };',
      '      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {',
      '        var target = list.find(function (c) { return c.url && c.url.indexOf("/webview/browser/pre/index.html") >= 0; }) || list[0];',
      '        if (!target) { clearTimeout(timer); resolve(new Response("no webview client", { status: 503 })); return; }',
      '        var path = u.pathname.slice(previewAt + "/__ftc_preview".length) + u.search;',
      '        target.postMessage({ type: "ftc-preview-fetch", path: path }, [ch.port2]);',
      '      }).catch(function () { clearTimeout(timer); resolve(new Response("webview client lookup failed", { status: 503 })); });',
      '    }));',
      '  });',
      '})();',
      '// FTC_WEBVIEW_OFFLINE_END',
      ''
    ].join('\n');
    writeFileSync(webviewSwPath, webviewSw, 'utf8');
    console.log('[build] 已给 webview 嵌套 SW 加离线文档缓存');
  }
}

// 3c. Simple Browser 的 iframe 必须带 credentialless，并且允许弹窗。
// WebContainer 的 no-server 页在未自动连上时，会弹 /webcontainer/connect/<version>
// 把 preview SW 接到 runtime；sandbox 缺 allow-popups 时弹窗被浏览器直接拦掉，
// 页面就永远停在 "Unable to connect"。
// 扩展产物来自 install-web，可能随时被覆盖，所以每次构建都从备份重打补丁。
const SIMPLE_BROWSER_JS = join(VSCODE, 'extensions/simple-browser/media/index.js');
if (existsSync(SIMPLE_BROWSER_JS)) {
  const originalPath = SIMPLE_BROWSER_JS + '.ftc-original';
  if (!existsSync(originalPath)) copyFileSync(SIMPLE_BROWSER_JS, originalPath);
  let js = readFileSync(originalPath, 'utf8');
  const needle = 'a=document.querySelector("iframe"),';
  // credentialless / sandbox 都会让 Chromium 不为 iframe 文档启用根 SW；
  // 本地同源预览依赖 SW 拦截 /__ftc_preview，必须两者都去掉。
  const patched = 'a=document.querySelector("iframe");/* FTC_CREDENTIALLESS_IFRAME_V2 */a?.removeAttribute("credentialless");a?.removeAttribute("sandbox");var ';
  if (js.indexOf('FTC_CREDENTIALLESS_IFRAME_V2') < 0 && js.indexOf(needle) >= 0) {
    js = js.replace(needle, patched);
    writeFileSync(SIMPLE_BROWSER_JS, js, 'utf8');
    console.log('[build] 已给 Simple Browser 预览 iframe 加 credentialless + allow-popups');
  }
}

// 3d. Simple Browser 外层 webview 的 sandbox 也必须允许弹窗。
// 预览 iframe 自己加了 allow-popups 还不够：sandbox 是整条祖先链取交集，
// 外层 webview / active-frame 没有 allow-popups 时，no-server 页的
// "Connect to Project" 弹窗仍会被 Chromium 拦掉，预览永远连不上。
function patchAllowPopups(file, replacements, label) {
  if (!existsSync(file)) return;
  const originalPath = file + '.ftc-original';
  if (!existsSync(originalPath)) copyFileSync(file, originalPath);
  let js = readFileSync(originalPath, 'utf8');
  let patched = js;
  for (const [needle, replacement] of replacements) {
    if (patched.includes(needle)) patched = patched.replace(needle, replacement);
  }
  if (patched !== js) {
    writeFileSync(file, patched, 'utf8');
    console.log('[build] 已给 ' + label + ' 加 allow-popups');
  }
}

patchAllowPopups(join(VSCODE, 'out/vs/workbench/workbench.web.main.internal.js'), [
  ['i.sandbox.add("allow-scripts","allow-same-origin","allow-forms","allow-pointer-lock","allow-downloads")',
   'i.sandbox.add("allow-scripts","allow-same-origin","allow-forms","allow-pointer-lock","allow-downloads","allow-popups","allow-popups-to-escape-sandbox")']
], 'webview iframe');
const webviewIndexHtml = join(VSCODE, 'out/vs/workbench/contrib/webview/browser/pre/index.html');
patchAllowPopups(webviewIndexHtml, [
  ["const sandboxRules = new Set(['allow-same-origin', 'allow-pointer-lock']);",
   "const sandboxRules = new Set(['allow-same-origin', 'allow-pointer-lock', 'allow-popups', 'allow-popups-to-escape-sandbox']);"],
  // 嵌套 SW 只控制 webview 这一层，拿不到顶层 workbench 客户端；预览请求先转给
  // shell，再由 shell 把 MessagePort 交给父页面里的 preview-bridge。
  ["perfMark('scriptStart');",
   "perfMark('scriptStart');\n" +
   "\t\tfunction __ftcRelayPreview(d, port) {\n" +
   "\t\t  if (!d || d.type !== 'ftc-preview-fetch' || !port) return;\n" +
   "\t\t  try { window.parent.postMessage({ type: 'ftc-preview-relay', path: d.path }, location.origin, [port]); } catch (err) {}\n" +
   "\t\t}\n" +
   "\t\twindow.addEventListener('message', function (ev) { __ftcRelayPreview(ev.data, ev.ports && ev.ports[0]); });\n" +
   "\t\tnavigator.serviceWorker.addEventListener('message', function (ev) { __ftcRelayPreview(ev.data, ev.ports && ev.ports[0]); });"]
], 'webview active frame');

// 这个 HTML 的 CSP 用 sha256 锁定唯一的内联 module 脚本。上面改了脚本内容
// 却不更新 hash，浏览器会整段拒绝执行 —— webview shell 空白、Simple Browser
// 连 URL 输入框都渲染不出来，预览页自然一片黑。每次改完都必须重算。
function refreshWebviewCspHash(file) {
  if (!existsSync(file)) return;
  let html = readFileSync(file, 'utf8');
  const m = html.match(/(<script async type="module">)([\s\S]*?)(<\/script>)/);
  if (!m) return;
  const hash = createHash('sha256').update(m[2]).digest('base64');
  const next = html.replace(/sha256-[^'\s]+/, 'sha256-' + hash);
  if (next !== html) {
    writeFileSync(file, next, 'utf8');
    console.log('[build] 已更新 webview CSP 内联脚本哈希');
  }
}
refreshWebviewCspHash(webviewIndexHtml);

// 嵌套 SW 的 clients.matchAll 可能只会给到内层 fake.html，而不是外层 shell。
// fake.html 没有 CSP，补一段无副作用的中继：收到预览请求就继续交给父窗口。
const webviewFakeHtml = join(VSCODE, 'out/vs/workbench/contrib/webview/browser/pre/fake.html');
if (existsSync(webviewFakeHtml)) {
  const fakeBackup = webviewFakeHtml + '.ftc-original';
  if (!existsSync(fakeBackup)) copyFileSync(webviewFakeHtml, fakeBackup);
  let fake = readFileSync(fakeBackup, 'utf8');
  if (fake.indexOf('FTC_PREVIEW_RELAY') < 0) {
    fake = fake.replace('</body>', [
      '<script>// FTC_PREVIEW_RELAY',
      "window.addEventListener('message', function (ev) {",
      "  var d = ev.data;",
      "  if (!d || d.type !== 'ftc-preview-fetch' || !ev.ports || !ev.ports[0]) return;",
      "  try { window.parent.postMessage({ type: 'ftc-preview-fetch', path: d.path }, location.origin, [ev.ports[0]]); } catch (err) {}",
      '});',
      '</script>',
      '</body>'
    ].join('\n'));
    writeFileSync(webviewFakeHtml, fake, 'utf8');
    console.log('[build] 已给 webview fake.html 加预览请求中继');
  }
}

// 4. 复制配置
copyFileSync(join(ROOT, 'config.json'), join(WEB, 'config.json'));

// 5. 生成 Service Worker
const shellFiles = walk(WEB, WEB).filter(f => !f.startsWith('vscode/'));
const extFiles = existsSync(join(WEB, 'extensions')) ? walk(join(WEB, 'extensions'), WEB) : [];
const vscodeFiles = walk(VSCODE, WEB);
// 盐值变更会强制生成新缓存版本，用于 SW 逻辑升级后让浏览器更新
const SW_SALT = 'v98-go-rust';
// 产物清单也参与版本：VS Code 产物更新（含长文件名修复）后必须让浏览器换缓存，
// 否则离线用户会一直用旧缓存里文件名被截断的资源。
const version = createHash('sha256')
  .update(hashFiles(shellFiles, WEB))
  .update(vscodeFiles.slice().sort().join('\n'))
  .update(SW_SALT)
  .digest('hex').slice(0, 8);
const cacheName = `ftc-${version}`;

console.log(`[build] 外壳文件 ${shellFiles.length} 个，VS Code Web 资源 ${vscodeFiles.length} 个，插件资源 ${extFiles.length} 个`);
console.log('[build] 缓存版本:', cacheName);

// 预缓存清单：外壳 + 所有 web 插件资源 + 全部主题文件。
// 主题是按需加载的，不预缓存的话离线切主题会失败。
// 主题 JSON/字体都很小（总共几百 KB），全量预缓存没负担。
const extPrecache = extFiles.map(f => './' + f);
const themePrecache = vscodeFiles.filter(f => {
  const lower = f.toLowerCase();
  // 主题配色、图标主题、字体，全部预缓存
  return (lower.includes('/themes/') || lower.includes('/fileicons/') || lower.includes('/icons/'))
    && /\.(json|woff2?|ttf|svg|css)$/i.test(f);
}).map(f => './' + f);
console.log(`[build] 主题相关预缓存 ${themePrecache.length} 个`);

// 扩展宿主 + JS/TS 语言服务：离线也要能跑 IntelliSense / 诊断 / 跳转。
// tsserver.web.js、lib.*.d.ts、诊断消息等都在浏览器 worker 里按需加载，
// 不预缓存的话断网后语言服务会缺文件。
const langserverPrecache = vscodeFiles.filter(f =>
  /typescript-language-features\/dist\/browser\//.test(f) && /\.(js|json|d\.ts)$/.test(f)
).map(f => './' + f);
// 扩展宿主 iframe 的 URL 带随机 salt / vscodeWebWorkerExtHostId，
// 靠 SW 的 ignoreSearch 命中这里不带 query 的缓存条目。
const extHostPrecache = [
  './vscode/out/vs/workbench/services/extensions/worker/webWorkerExtensionHostIframe.html',
  './vscode/out/vs/workbench/api/worker/extensionHostWorkerMain.js',
  './vscode/out/vs/workbench/services/textMate/browser/backgroundTokenization/worker/textMateTokenizationWorker.workerMain.js'
].filter(f => existsSync(join(WEB, f.slice(2))));
// Markdown / Mermaid 预览用的是 webview iframe，文档 URL 带一堆随机 query
// （id、parentId、origin、mountId…）。导航兜底只认 /vscode/index.html，
// 断网时会把 workbench HTML 塞进 iframe，预览一直转圈显示「重新联机」。
// 这个 HTML 是自包含的（44KB，内联 JS/CSS），预缓存后按路径名匹配即可离线渲染。
const webviewPrecache = [
  './vscode/out/vs/workbench/contrib/webview/browser/pre/index.html',
  './vscode/out/vs/workbench/contrib/webview/browser/pre/fake.html',
  './vscode/out/vs/workbench/contrib/webview/browser/pre/service-worker.js'
].filter(f => existsSync(join(WEB, f.slice(2))));
// 递归收集 ESM 相对 import，只缓存真正会执行的模块（mermaid 全目录 19MB，不能全收）。
function moduleGraph(entry, base) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const rel = stack.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const full = join(base, rel);
    if (!existsSync(full)) continue;
    const src = readFileSync(full, 'utf8');
    for (const m of src.matchAll(/from\s*["']([^"']+)["']|import\s*["']([^"']+)["']/g)) {
      const spec = m[1] || m[2];
      if (!spec.startsWith('.')) continue;
      stack.push(relative(base, resolve(dirname(full), spec)).replace(/\\/g, '/'));
    }
  }
  return [...seen].map(f => './vscode/extensions/mermaid-markdown-features/webview-out/' + f);
}

// Markdown 预览的渲染资源：首次断网前不用先联网打开一次预览。
// 只收真正参与预览的 media/ 与 browser dist。
const markdownPrecache = vscodeFiles.filter(f =>
  /^vscode\/extensions\/markdown-language-features\/(media\/|dist\/browser\/)/.test(f)
  || /^vscode\/extensions\/markdown-math\/(notebook-out\/katex[.]min[.]css|preview-styles\/index[.]css)$/.test(f)
).map(f => './' + f);
const mermaidEntry = 'vscode/extensions/mermaid-markdown-features/webview-out/markdown-preview.js';
const mermaidPrecache = existsSync(join(WEB, mermaidEntry))
  ? moduleGraph('markdown-preview.js', join(WEB, 'vscode/extensions/mermaid-markdown-features/webview-out'))
  : [];
console.log(`[build] 语言服务预缓存 ${langserverPrecache.length} 个，扩展宿主 ${extHostPrecache.length} 个，webview ${webviewPrecache.length} 个，Markdown ${markdownPrecache.length} 个`);

const PRECACHE = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './config.json',
  './manifest.webmanifest',
  // 插件管理页：线上市场搜索 / 本地 VSIX 上传 / 已安装管理
  './extensions.html',
  './extensions.css',
  './extensions.js',
  './extension-manager.js',
  './gallery-bridge.js',
  './workspace-save.js',
  './workspace-bookmarks.js',
  './open-folder-fix.js',
  './workspace-sync.js',
  './preview-bridge.js',
  './extension-terminal-bridge.js',
  './webcontainer-bridge.js',
  './webcontainer-terminal.js',
  './vscode/node_modules/@xterm/xterm/lib/xterm.mjs',
  './vscode/node_modules/@xterm/xterm/css/xterm.css',
  ...walk(join(WEB, 'vendor', 'webcontainer'), WEB).map(f => './' + f),
  './icons/vscode.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vscode/index.html',
  ...extPrecache,
  ...themePrecache,
  ...langserverPrecache,
  ...extHostPrecache,
  ...webviewPrecache,
  ...markdownPrecache,
  ...mermaidPrecache
].filter((f, i, a) => a.indexOf(f) === i); // 去重

// 读取市场列表（install-web 生成），供 SW 做故障转移
const galleriesPath = join(WEB, 'vscode', 'galleries.json');
const galleries = existsSync(galleriesPath)
  ? JSON.parse(readFileSync(galleriesPath, 'utf8'))
  : [];
console.log(`[build] SW 市场源: ${galleries.map(g => g.id || g.serviceUrl).join(' → ') || '无'}`);

const sw = `/* 由 scripts/build-pwa.mjs 生成，勿手改。版本 ${version} */
const CACHE = '${cacheName}';
// 用户安装的扩展文件存在独立的 Cache Storage，不随 SW 版本升级被清理。
const USER_EXT_CACHE = 'ftc-user-ext-v1';
// WebContainer 运行时（stackblitz / staticblitz）独立缓存，跨 SW 版本保留
const WC_RUNTIME_CACHE = 'ftc-wc-runtime-v2';
const USER_EXT_PREFIX = '/__ftc_ext__/';
// 容器内 dev server 的本地同源预览：由宿主页面通过 stdio 代理提供响应
const PREVIEW_MARK = '/__ftc_preview';
const PRECACHE = ${JSON.stringify(PRECACHE, null, 2)};

// 插件市场故障转移链：按顺序尝试，前一个失败就用下一个
const GALLERIES = ${JSON.stringify(galleries, null, 2)};
const PRIMARY_SERVICE = GALLERIES.length ? GALLERIES[0].serviceUrl.replace(/\\/$/, '') : '';

// 不同源的远程 code-server 不拦截，交给浏览器默认行为
function isSameOrigin(url) {
  return new URL(url, self.location.href).origin === self.location.origin;
}

// 分批预缓存。线上 953 个资源如果一次性 cache.addAll，并发排队会让
// install 卡住几十秒，SW 一直停在 installing、页面无人接管，用户扩展的
// /__ftc_ext__/ 虚拟路径也就没人拦截（Cloudflare 的 SPA fallback 会把
// 它返回成 index.html）。所以先激活接管，再后台慢慢缓存。
async function precache() {
  const cache = await caches.open(CACHE);
  for (let i = 0; i < PRECACHE.length; i += 40) {
    const batch = PRECACHE.slice(i, i + 40);
    await Promise.allSettled(batch.map(async u => {
      const url = new URL(u, self.location.href).href;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      try {
        const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
        if (res.ok) await cache.put(url, res);
      } catch (e) { /* 单个资源失败不影响其它资源 */ }
      finally { clearTimeout(timer); }
    }));
  }
  console.log('[FTC SW] 预缓存完成:', PRECACHE.length);
}

self.addEventListener('install', event => {
  // 只等 skipWaiting：install 立即结束，SW 马上 activate 并 claim 页面。
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // 先接管页面，让 fetch 拦截（尤其 /__ftc_ext__/）立即生效
    await self.clients.claim();
    const keys = await caches.keys();
    // ftc-user-ext-v1 存的是用户安装的扩展，必须跨 SW 版本保留
    await Promise.all(keys.filter(k => k !== CACHE && k !== USER_EXT_CACHE && k !== WC_RUNTIME_CACHE && !/^ftc-wc-runtime-/.test(k)).map(k => caches.delete(k)));
    try { await precache(); } catch (err) { console.warn('[FTC SW] 预缓存失败:', err); }
  })());
});

// Stale-while-revalidate：命中缓存立即返回，后台更新。
// 首次访问过的资源（含 web 插件文件）离线可用，联网时又能逐步拿到新版。
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);

  // 插件市场故障转移：拦截发往主源的 POST 查询，失败时依次尝试备源。
  // VS Code 原生只支持单个 gallery，这里在请求层实现多源回退。
  if (req.method === 'POST' && PRIMARY_SERVICE
      && url.href.startsWith(PRIMARY_SERVICE)
      && url.pathname.endsWith('/extensionquery')) {
    event.respondWith((async () => {
      const body = await req.text();
      for (let i = 0; i < GALLERIES.length; i++) {
        const g = GALLERIES[i];
        try {
          const res = await fetch(g.serviceUrl + '/extensionquery', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json;api-version=7.2-preview.1' },
            body: body
          });
          if (res.ok) {
            console.log('[FTC SW] gallery 命中:', g.id || g.serviceUrl, res.status);
            return res;
          }
          console.warn('[FTC SW] gallery 失败:', g.id || g.serviceUrl, res.status);
        } catch (e) {
          console.warn('[FTC SW] gallery 异常:', g.id || g.serviceUrl, e.message);
        }
      }
      // 所有源都失败，返回空结果（格式符合 gallery API，VS Code 不会崩）
      return new Response(JSON.stringify({ results: [{ extensions: [], resultMetadata: [] }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    })());
    return;
  }

  if (req.method !== 'GET') return;

  // 容器内 dev server 的本地同源预览。
  // 预览域 *.webcontainer-api.io 自带 COOP:same-origin，跨源 connect 弹窗的
  // opener 会被 Chromium 切断，预览 SW 连不上 runtime。这里把请求转给 workbench
  // 页面，由 preview-bridge.js 通过容器内 stdio 代理取回响应。页面落在本地同源，
  // 不需要任何跨域握手，也不受 COOP 影响。
  // 兼容短路径和 webview scope 内的长路径；长路径才能让 Simple Browser 的
  // 内层 iframe 被嵌套 SW 接管，短路径保留给顶层 fetch / 手动打开。
  const previewAt = url.pathname.indexOf(PREVIEW_MARK);
  if (previewAt >= 0) {
    event.respondWith(new Promise((resolve) => {
      const ch = new MessageChannel();
      let settled = false;
      const finish = (r) => { if (!settled) { settled = true; resolve(r); } };
      const timer = setTimeout(() => finish(new Response('preview bridge timeout', { status: 504 })), 25000);
      ch.port1.onmessage = (ev) => {
        clearTimeout(timer);
        const d = ev.data || {};
        let bytes = new Uint8Array(0);
        try {
          const bin = atob(d.body || '');
          bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
        } catch (e) {}
        const h = new Headers(d.headers || {});
        ['content-encoding', 'transfer-encoding', 'content-length', 'connection',
          'content-security-policy', 'x-frame-options'].forEach(k => h.delete(k));
        // 顶层 workbench 是 COEP:credentialless / COOP:same-origin 的跨源隔离页面。
        // 之前直接透传 dev server 响应头（没有 COEP），Chromium 会拒绝把它作为
        // 嵌套文档加载，导航落到 chrome-error://chromewebdata/ 并报
        // ERR_BLOCKED_BY_RESPONSE。这里强制补齐隔离头，保持浏览上下文组一致。
        h.set('Cross-Origin-Embedder-Policy', 'credentialless');
        h.set('Cross-Origin-Opener-Policy', 'same-origin');
        h.set('Cross-Origin-Resource-Policy', 'same-origin');
        h.set('X-FTC-Preview-Root', '1');
        finish(new Response(bytes, { status: d.status || 200, headers: h }));
      };
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
        // 必须精确找顶层 workbench：webview shell 的 URL 也含 /vscode/，
        // 误选它会导致消息发给没有 preview-bridge 的 iframe，请求 504。
        const target = list.find(c => c.url && new URL(c.url).pathname.replace(/\\/$/, '') === new URL('./vscode/index.html', self.location.href).pathname.replace(/\\/$/, '')) || list[0];
        if (!target) {
          clearTimeout(timer);
          finish(new Response('no workbench client', { status: 503 }));
          return;
        }
        const path = url.pathname.slice(previewAt + PREVIEW_MARK.length) + url.search;
        target.postMessage({ type: 'ftc-preview-fetch', path: path || '/' }, [ch.port2]);
      }).catch(() => {
        clearTimeout(timer);
        finish(new Response('client lookup failed', { status: 503 }));
      });
    }));
    return;
  }

  // webview iframe 文档（Markdown 预览等）：query 里带 id / parentId / mountId，
  // 每次打开都不同。下面的导航兜底会把 /vscode/index.html 塞进 iframe，
  // 断网时预览一直显示「让我们将你重新联机!」。这里按 pathname 命中预缓存的
  // 自包含 webview HTML，query 不参与匹配。
  if (/\\/webview\\/browser\\/pre\\/index[.]html$/i.test(url.pathname)) {
    event.respondWith((async () => {
      const key = new URL(url.pathname, self.location.href).href;
      const hit = await caches.match(key, { ignoreSearch: true })
        || await caches.match(url.pathname, { ignoreSearch: true });
      if (hit) return hit;
      try { return await fetch(req); } catch (e) { return Response.error(); }
    })());
    return;
  }

  // 用户安装的扩展：文件由「插件管理」页写进 ftc-user-ext-v1，
  // 这里用同源虚拟路径 /__ftc_ext__/... 提供给 WebWorker 扩展宿主。
  // 必须放在静态资源策略之前——服务器上并不存在这些真实文件。
  if (url.pathname.indexOf(USER_EXT_PREFIX) === 0) {
    event.respondWith((async () => {
      const c = await caches.open(USER_EXT_CACHE);
      let hit = await c.match(url.href, { ignoreSearch: true });
      if (!hit) hit = await c.match(url.pathname, { ignoreSearch: true });
      if (hit) return hit;
      // package.nls.json 是可选的本地化文件，缺失时返回空对象，
      // 避免 VS Code 反复报 "Unexpected token '<'"（SPA fallback HTML）
      if (/package\.nls(\.\w+)?\.json$/i.test(url.pathname)) {
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('Not Found (FTC user extension)', { status: 404 });
    })());
    return;
  }

  // /w/v19/* 是 turbo 代理路径，不缓存也不走导航兜底。
  if (url.pathname.startsWith('/w/v19/')) return;

  // WebContainer 运行时：iframe / wasm / js / npm 代理全部走同源 /__wc/*。
  // 旧版本还会缓存第三方直连请求，保留兼容。
  const h = url.hostname;
  // 根路径运行时资源也要缓存：iframe.9d3f0376.html / fetch.worker.9d3f0376.js /
  // full_bin_index.9d3f0376 等，白名单精确匹配，避免误伤 VS Code 自己的 hash 资源。
  const isWcRootAsset = /^\\/(full_bin_index|bin_index|npm_index|yarn_index|iframe(-webkit)?|fetch\\.worker|\\.localservice@[^\\/]+)\\.([0-9a-f]{8})(\\.[a-z]+)?$/i.test(url.pathname);
  // /headless 必须由 SW 从 Cache API 提供：实测 fetch 转发或不拦截都会
  // 破坏 iframe 的跨源隔离握手，boot 永久 pending。配置改写靠 SW_SALT 升级刷新。
  const isWcRuntime = url.pathname === '/headless' || url.pathname.startsWith('/__wc/') || isWcRootAsset ||
    h === 'stackblitz.com' || h === 'w-credentialless-staticblitz.com' ||
    h.endsWith('.staticblitz.com') || h === 'registry.npmjs.org';
  if (req.method === 'GET' && isWcRuntime) {
    event.respondWith((async () => {
      const cache = await caches.open(WC_RUNTIME_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        const fallback = await cache.match(req, { ignoreSearch: true });
        if (fallback) return fallback;
        throw e;
      }
    })());
    return;
  }

  // 远程 code-server 是不同源，不拦截；同源请求才走离线缓存
  if (!isSameOrigin(url)) return;

  // 导航请求：网络优先，断网才回退缓存。
  // 重要：联网时不能用 caches.match 的缓存 HTML 直接作为导航响应——实测会让
  // VS Code Web 的扩展宿主 / tsserver 语言服务失效（缓存响应虽然头与内容一致，
  // 但由 SW 从 Cache API 提供时 Chrome 的跨源隔离上下文不同，tsserver 不出诊断）。
  // 网络优先既保证联网 PWA 的 IntelliSense 可用，断网时又仍能打开页面。
  if (req.mode === 'navigate') {
    const vscodePath = new URL('./vscode/', self.location.href).pathname;
    const target = url.pathname.startsWith(vscodePath) ? './vscode/index.html' : './index.html';
    event.respondWith(
      fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(target, copy));
        }
        return res;
      }).catch(async () => {
        // 先按请求 URL 精确回退（插件管理页等已预缓存的页面可离线打开），
        // 再回退到入口文档。
        const exact = await caches.match(req, { ignoreSearch: true });
        if (exact) return exact;
        return (await caches.match(target)) || Response.error();
      })
    );
    return;
  }

  // 静态资源：stale-while-revalidate（精确匹配，按请求 URL 缓存）
  event.respondWith(
    caches.match(req).then(async hit => {
      // 之前可能误缓存了 Cloudflare SPA fallback 的 HTML，视为无效命中
      if (hit) {
        const hct = (hit.headers.get('content-type') || '').toLowerCase();
        if (hct.indexOf('text/html') >= 0 && !url.pathname.toLowerCase().endsWith('.html')) hit = null;
      }
      const network = fetch(req).then(async res => {
        // package.nls.json 是可选本地化文件：本地服务器返回 404，Cloudflare
        // SPA fallback 返回 index.html，两者都会让 VS Code 反复打日志 / 报解析错。
        // 统一兜成 {}；真实存在的本地化文件（200 + json）仍正常返回并缓存。
        // 用 [.] / 字符类写法，避免模板字符串把正则里的反斜杠吞掉。
        if (/package[.]nls([.][a-z0-9_-]+)?[.]json$/i.test(url.pathname)) {
          const nct = (res.headers.get('content-type') || '').toLowerCase();
          if (!res.ok || nct.indexOf('text/html') >= 0) {
            return new Response('{}', {
              status: 200, headers: { 'Content-Type': 'application/json' }
            });
          }
        }
        if (res.ok && res.type === 'basic') {
          // Cloudflare 的 not_found_handling: single-page-application 会把
          // 不存在的路径返回 index.html（200 text/html），本地服务器则是 404。
          // VS Code 会把这些 HTML 当 package.nls.json / JS 解析，报
          // "Unexpected token '<'"。对非 .html 资源转成 404，恢复本地行为。
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (ct.indexOf('text/html') >= 0 && !/\\.html?$/i.test(url.pathname)) {
            // package.nls.json 是可选本地化文件，缺失时返回空对象，
            // 避免 VS Code 反复报 "Unexpected token '<'"
            if (/package\.nls(\.\w+)?\.json$/i.test(url.pathname)) {
              return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            return new Response('Not Found (SPA fallback)', { status: 404 });
          }
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => {
        // 可选本地化文件离线时也要兜成 {}，否则 VS Code 反复报 ERR_FAILED。
        if (/package[.]nls([.][a-z0-9_-]+)?[.]json$/i.test(url.pathname)) {
          return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return hit || Response.error();
      });
      return hit || network;
    })
  );
});
`;

writeFileSync(join(WEB, 'sw.js'), sw, 'utf8');

// 5b. 一次性缓存失效脚本：源码升级后，浏览器里可能还留着旧 SW 版本和旧
// Cache Storage（旧 webcontainer-*.js 带 bug）。让页面加载时自动注销所有 SW、
// 删掉旧缓存并重载一次，用户只需刷新一次即可拿到新代码，无需手动 DevTools。
// 保留用户安装的扩展缓存（ftc-user-ext-*）与 WebContainer 运行时缓存
// （ftc-wc-runtime-*），它们跨版本有效。TOKEN 用 SW 版本号，清理过一次即跳过。
const cacheBustTag = `<!-- FTC_CACHE_BUST_BEGIN -->
<script>
(function () {
  var TOKEN = '${cacheName}', KEY = 'ftc-cache-bust-version';
  try { if (localStorage.getItem(KEY) === TOKEN) return; } catch (e) { return; }
  var jobs = [];
  if (window.caches) jobs.push(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) {
      return k.indexOf('ftc-user-ext') !== 0 && k.indexOf('ftc-wc-runtime') !== 0;
    }).map(function (k) { return caches.delete(k); }));
  }).catch(function () {}));
  // 不能 unregister 后立刻 reload：重载后的页面可能在 SW claim 之前就发请求，
  // /__ftc_ext__/ 虚拟路径和在线市场代理都会绕过 SW 直接打服务器。
  // 改为原地 update()，等新 SW 接管（或 10s 兜底）再重载。
  if ('serviceWorker' in navigator) jobs.push((async function () {
    var regs = await navigator.serviceWorker.getRegistrations().catch(function () { return []; });
    if (!regs.length) {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {});
    } else {
      await Promise.all(regs.map(function (r) { return r.update().catch(function () {}); }));
    }
    if (navigator.serviceWorker.controller) return;
    await new Promise(function (resolve) {
      var done = false;
      function finish() { if (!done) { done = true; resolve(); } }
      navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
      setTimeout(finish, 10000);
    });
  })().catch(function () {}));
  Promise.all(jobs).then(function () {
    try { localStorage.setItem(KEY, TOKEN); } catch (e) {}
    location.reload();
  });
})();
</script>
<!-- FTC_CACHE_BUST_END -->
`;
// 两个入口都要带缓存失效脚本。以前只有 workbench 页有：从 / 首次进入时
// localStorage 还没有 token，点「离线」跳到 /vscode/index.html 才失效缓存并
// 注销 SW，重载后 workbench 资源在 SW 接管前就加载完，断网时缺主 bundle。
for (const htmlPath of [join(WEB, 'index.html'), join(WEB, 'extensions.html'), wbPath]) {
  let pageHtml = readFileSync(htmlPath, 'utf8');
  pageHtml = pageHtml.replace(/<!-- FTC_CACHE_BUST_BEGIN -->[\s\S]*?<!-- FTC_CACHE_BUST_END -->\s*/g, '');
  pageHtml = pageHtml.replace('</head>', cacheBustTag + '</head>');
  writeFileSync(htmlPath, pageHtml, 'utf8');
}

// 6. Cloudflare Workers Static Assets 单文件上限 25 MiB。
// 新版 VS Code 有两个 main bundle 略超（25.1 MiB），预压缩成 .gz 后
// 由 Worker 按映射表拦截原路径、解压返回。浏览器 / SW 看到的响应不变。
const ASSET_LIMIT = 25 * 1024 * 1024;
const PART_LIMIT = 24 * 1024 * 1024;
const oversized = [];
const ignored = [];
for (const f of walk(WEB, WEB)) {
  // 用 .ftc.gz 专用后缀：原始资产本身可能是 .tar.gz / .wasm.gz，
  // 不能按 .gz 后缀跳过，否则会漏掉 sysroot.tar.gz 这类已压缩资源。
  if (f.includes('.ftc.gz') || f.endsWith('.ftc-original')) continue;
  const abs = join(WEB, f);
  let size;
  try { size = statSync(abs).size; } catch (e) { continue; }
  if (size <= ASSET_LIMIT) continue;
  const gzPath = abs + '.ftc.gz';
  const compressed = gzipSync(readFileSync(abs), { level: 9 });
  writeFileSync(gzPath, compressed);
  const webPath = f.split('\\').join('/');
  const entry = { path: '/' + webPath };
  // gz 仍超限时切分片：Workers Static Assets 单文件上限 25 MiB，
  // 高压缩率差的资源（如已压缩的 tar.gz）只能靠分片绕过。
  if (compressed.length > ASSET_LIMIT) {
    const parts = Math.ceil(compressed.length / PART_LIMIT);
    for (let i = 0; i < parts; i++) {
      writeFileSync(gzPath + '.part' + i, compressed.subarray(i * PART_LIMIT, (i + 1) * PART_LIMIT));
    }
    entry.parts = parts;
    rmSync(gzPath, { force: true });
    console.log(`[build] 超限资源分片: ${f} (${(size / 1024 / 1024).toFixed(1)} MB -> ${parts} 片 × ≤24 MB)`);
  } else {
    console.log(`[build] 超限资源预压缩: ${f} (${(size / 1024 / 1024).toFixed(1)} MB -> ${(compressed.length / 1024 / 1024).toFixed(1)} MB)`);
  }
  oversized.push(entry);
  ignored.push(webPath);
}
writeFileSync(join(WEB, 'oversized-assets.json'), JSON.stringify(oversized), 'utf8');
// 原文件保留在本地 web/（本地服务 / SW 预缓存照常用），但 Wrangler 不上传，
// 否则单文件超 25 MiB 会直接报错。Worker 从 .gz / .gz.partN 拼接解压返回。
//
// 各 patch 步骤的 .ftc-original 备份同样不能上传：其中一个 workbench main
// 备份有 25.6 MiB，会直接触发 "Asset too large" 让 wrangler deploy 失败。
// walk() 默认过滤 .ftc-original，这里单独用 readdirSync 递归收集。
function walkAll(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkAll(p, base, out);
    else out.push(relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}
for (const f of walkAll(WEB, WEB)) {
  if (f.endsWith('.ftc-original')) ignored.push(f);
}
writeFileSync(join(WEB, '.assetsignore'), Array.from(new Set(ignored)).join('\n') + '\n', 'utf8');

// 7. 统计
const totalSize = vscodeFiles.reduce((sum, f) => {
  try { return sum + statSync(join(WEB, f)).size; } catch (e) { return sum; }
}, 0);
console.log(`[build] VS Code Web 产物大小: ${(totalSize / 1024 / 1024).toFixed(1)} MB`);
console.log('[build] 完成。静态托管 web/ 目录即可。');
console.log('[build] 本地预览: npx serve web --listen 8080 （需 HTTPS 或 localhost 才能注册 SW）');
