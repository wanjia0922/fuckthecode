import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve, relative, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const WEB = join(ROOT, 'web');
const DEST = join(WEB, 'vscode');

const CACHE = process.env.FTC_BUILD_CACHE || join(tmpdir(), 'ftc-build');
const TARBALL = join(CACHE, 'vscode-web.tar.gz');
const EXTRACT = join(CACHE, 'vscode-web-out');
const API = 'https://update.code.visualstudio.com/api/update/web-standalone/stable/latest';

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`失败: ${cmd} (${r.status})`);
}

function sha256(file) {
  const r = spawnSync(process.execPath, ['-e',
    `const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync(process.argv[1])).digest('hex'))`, file],
    { encoding: 'utf8' });
  return r.stdout.trim();
}

function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, base, out);
    else out.push(relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}

function htmlAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');
}

// 纯 JS 解压 tar.gz，避免 Windows 下外部 tar 的路径转义问题
function untarGz(tarball, dest, strip = 1) {
  const buf = zlib.gunzipSync(readFileSync(tarball));
  let pos = 0;
  // GNU longname：type 'L' 的 payload 是下一条记录的真实长文件名。
  // 官方包里有 155 个这种条目（TypeScript lib.*.d.ts、诊断消息、worker 等），
  // 不处理会把文件名截断成 100 字节内的残片 → 资源 404 / 标准库缺失。
  let longName = null;
  mkdirSync(dest, { recursive: true });
  while (pos + 512 <= buf.length) {
    const header = buf.subarray(pos, pos + 512);
    // 全零块表示结束
    if (header.every(b => b === 0)) break;
    let name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    if (prefix) name = prefix + '/' + name;
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr || '0', 8) || 0;
    const type = String.fromCharCode(header[156]);
    pos += 512;
    const data = buf.subarray(pos, pos + size);
    pos += Math.ceil(size / 512) * 512;

    if (type === 'L') {
      longName = data.toString('utf8').replace(/\0.*$/, '');
      continue;
    }
    // pax 扩展头：本项目包未使用，跳过（若出现则解析 path=）
    if (type === 'x' || type === 'g') {
      const m = /path=([^\n]+)/.exec(data.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }

    const effectiveName = longName || name;
    longName = null;
    const parts = effectiveName.split('/').filter(Boolean);
    if (strip) parts.splice(0, strip);
    if (!parts.length) continue;
    // 防目录穿越
    const target = normalize(join(dest, ...parts));
    if (!target.startsWith(dest)) continue;

    if (type === '5' || effectiveName.endsWith('/')) {
      mkdirSync(target, { recursive: true });
    } else if (type === '0' || type === '' || type === '7') {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
    // 跳过符号链接等其他类型
  }
}

console.log('===== 1/4 获取 VS Code Web 预编译产物信息 =====');
mkdirSync(CACHE, { recursive: true });
const infoRaw = spawnSync(process.execPath, ['-e',
  `fetch(${JSON.stringify(API)}).then(r=>r.text()).then(t=>process.stdout.write(t)).catch(e=>{console.error(e);process.exit(1)})`],
  { encoding: 'utf8' });
if (infoRaw.status !== 0) throw new Error('无法获取构建信息');
const info = JSON.parse(infoRaw.stdout);
console.log(`版本: ${info.productVersion}`);
console.log(`commit: ${info.version}`);

console.log('\n===== 2/4 下载并检查缓存 =====');
let needDownload = true;
if (existsSync(TARBALL)) {
  const actual = sha256(TARBALL);
  console.log('本地 sha256:', actual);
  if (actual === info.sha256hash) {
    console.log('缓存校验通过，跳过下载');
    needDownload = false;
  } else {
    console.log('缓存版本不匹配，重新下载');
  }
}
if (needDownload) {
  run('curl', ['-fL', '--retry', '3', '-o', TARBALL, info.url]);
  const actual = sha256(TARBALL);
  if (actual !== info.sha256hash) throw new Error(`校验失败: ${actual} != ${info.sha256hash}`);
  console.log('校验通过');
}

console.log('\n===== 3/4 解压并渲染入口 =====');
const stampFile = join(EXTRACT, '.version');
// 解压器逻辑变更时自动让缓存失效（longname 修复后旧产物文件名是错的）
const STAMP = info.version + '|untar-v2-longname';
if (!existsSync(stampFile) || readFileSync(stampFile, 'utf8') !== STAMP) {
  if (existsSync(EXTRACT)) rmSync(EXTRACT, { recursive: true, force: true });
  mkdirSync(EXTRACT, { recursive: true });
  console.log('解压中（约 200MB）…');
  untarGz(TARBALL, EXTRACT, 1);
  writeFileSync(stampFile, STAMP, 'utf8');
} else {
  console.log('复用已解压产物');
}

// 渲染 workbench.html 模板，生成可直接静态托管的 index.html
const templatePath = join(EXTRACT, 'out', 'vs', 'code', 'browser', 'workbench', 'workbench.html');
if (!existsSync(templatePath)) throw new Error('找不到 workbench.html 模板');
let html = readFileSync(templatePath, 'utf8');

// 扫描内置 web 扩展
const extRoot = join(EXTRACT, 'extensions');
const builtins = [];
if (existsSync(extRoot)) {
  for (const name of readdirSync(extRoot)) {
    const pkgPath = join(EXTRACT, 'extensions', name, 'package.json');
    if (!existsSync(pkgPath)) continue;
    let pkg;
    try { pkg = JSON.parse(readFileSync(pkgPath, 'utf8')); } catch (e) { continue; }
    // 只注册真正的 web 扩展（有 browser 入口，或纯声明式无 main）
    // 有 main 但无 browser 的是 Node 扩展，web 宿主加载会报错
    const isWeb = !!pkg.browser || (!pkg.main && !!pkg.contributes);
    if (!isWeb) continue;
    // browser 入口文件必须真实存在
    if (pkg.browser) {
      const entry = join(EXTRACT, 'extensions', name, pkg.browser.endsWith('.js') ? pkg.browser : pkg.browser + '.js');
      if (!existsSync(entry)) continue;
    }
    // 用独立前缀，避免被 build-pwa 的 stripInjection 误清理
    builtins.push({ scheme: '__FTC_SCHEME__', authority: '__FTC_HOST__', path: '__FTC_BUILTIN_BASE__/extensions/' + name });
  }
}
console.log(`内置 web 扩展: ${builtins.length} 个`);

// 插件市场：从 config.json 的 galleries 数组读取，按顺序做故障转移。
// 主源写进 extensionsGallery（VS Code 原生只支持单个），备源交给 SW 在请求层回退。
//
// 重要：productConfiguration.extensionsGallery 是「整个对象覆盖」VS Code 内置 product.json
// 的默认配置。只给 serviceUrl / itemUrl 会把 resourceUrlTemplate 等端点全部抹掉：
// 扩展列表能查出来（extensionquery 只用 serviceUrl），但安装时 getExtensionGalleryManifest()
// 里 `e.resourceUrlTemplate && t.push({type:"ExtensionResourceUriTemplate"})` 不成立，
// 没有下载/资源地址，于是「能搜到、装不上」。微软源必须以官方默认值为底补齐。
const MS_GALLERY_DEFAULTS = {
  nlsBaseUrl: 'https://www.vscode-unpkg.net/_lp/',
  serviceUrl: 'https://marketplace.visualstudio.com/_apis/public/gallery',
  itemUrl: 'https://marketplace.visualstudio.com/items',
  publisherUrl: 'https://marketplace.visualstudio.com/publishers',
  resourceUrlTemplate: 'https://{publisher}.vscode-unpkg.net/{publisher}/{name}/{version}/{path}',
  extensionUrlTemplate: 'https://www.vscode-unpkg.net/_gallery/{publisher}/{name}/latest',
  controlUrl: 'https://main.vscode-cdn.net/extensions/marketplace.json',
  mcpUrl: 'https://main.vscode-cdn.net/mcp/servers.json'
};

// VS Code 内置 linkProtectionTrustedDomains。我们的 productConfiguration 同样会覆盖它，
// 只写自己的域名会让扩展主页 / GitHub 登录等链接被链接保护拦下，所以合并默认清单。
const DEFAULT_TRUSTED_DOMAINS = [
  'https://*.visualstudio.com', 'https://*.microsoft.com', 'https://aka.ms',
  'https://*.gallerycdn.vsassets.io', 'https://*.github.com',
  'https://login.microsoftonline.com', 'https://*.vscode.dev', 'https://*.github.dev',
  'https://gh.io', 'https://portal.azure.com', 'https://raw.githubusercontent.com',
  'https://private-user-images.githubusercontent.com', 'https://avatars.githubusercontent.com',
  'https://auth.openai.com', 'https://logic-apis-centralus.consent.azure-apim.net'
];

const configFile = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
let galleries = Array.isArray(configFile.galleries) ? configFile.galleries.slice() : [];

// 环境变量 FTC_GALLERY 可覆盖：openvsx / microsoft / none / 完整 URL
const ENV_GALLERY = (process.env.FTC_GALLERY || '').toLowerCase();
if (ENV_GALLERY === 'none') {
  galleries = [];
} else if (ENV_GALLERY === 'openvsx') {
  galleries = [{
    id: 'openvsx', name: 'Open VSX',
    serviceUrl: 'https://open-vsx.org/vscode/gallery',
    itemUrl: 'https://open-vsx.org/vscode/item',
    resourceUrlTemplate: 'https://open-vsx.org/vscode/unpkg/{publisher}/{name}/{version}/{path}',
    extensionUrlTemplate: 'https://open-vsx.org/vscode/gallery/{publisher}/{name}/latest'
  }];
} else if (ENV_GALLERY === 'microsoft') {
  galleries = [{ id: 'microsoft', name: 'Microsoft Marketplace', ...MS_GALLERY_DEFAULTS }];
} else if (ENV_GALLERY.startsWith('http')) {
  const g = ENV_GALLERY.replace(/\/$/, '');
  galleries = [{
    id: 'custom', name: 'Custom Gallery',
    serviceUrl: g + '/vscode/gallery', itemUrl: g + '/vscode/item',
    resourceUrlTemplate: g + '/vscode/unpkg/{publisher}/{name}/{version}/{path}',
    extensionUrlTemplate: g + '/vscode/gallery/{publisher}/{name}/latest'
  }];
}

// 补默认值：微软官方源强制补齐内置下载/资源端点，避免旧配置只写 serviceUrl 导致装不上扩展。
for (const g of galleries) {
  g.serviceUrl = (g.serviceUrl || '').replace(/\/$/, '');
  g.itemUrl = g.itemUrl || g.serviceUrl.replace('/gallery', '/item');
  if (/marketplace\.visualstudio\.com/.test(g.serviceUrl)) {
    for (const [k, v] of Object.entries(MS_GALLERY_DEFAULTS)) {
      if (!g[k]) g[k] = v;
    }
  }
}
const primary = galleries[0] || null;
console.log(`插件市场主源: ${primary ? (primary.name || primary.id || primary.serviceUrl) : '禁用'}`);
if (galleries.length > 1) {
  console.log(`故障转移备源: ${galleries.slice(1).map(g => g.name || g.id || g.serviceUrl).join(' → ')}`);
}
if (primary && !primary.resourceUrlTemplate) {
  console.warn('[警告] 主源缺少 resourceUrlTemplate，扩展将只能列出、无法安装');
}

const config = {
  additionalBuiltinExtensions: builtins,
  productConfiguration: {
    enableTelemetry: false,
    ...(primary ? { extensionsGallery: primary } : {}),
    linkProtectionTrustedDomains: [...new Set([
      ...DEFAULT_TRUSTED_DOMAINS,
      'https://*.vscode-unpkg.net', 'https://www.vscode-unpkg.net',
      'https://main.vscode-cdn.net', 'https://*.vscode-cdn.net',
      'https://open-vsx.org', 'https://marketplace.visualstudio.com',
      ...galleries.map(g => { try { return new URL(g.serviceUrl).origin; } catch (e) { return ''; } }).filter(Boolean)
    ])]
  }
};

// 把完整市场列表写到独立文件，供 SW 读取做回退
writeFileSync(join(EXTRACT, 'galleries.json'), JSON.stringify(galleries, null, 2), 'utf8');

// 关键：资源 URL 必须在构建时确定。浏览器解析到 <script src> 就立即请求，
// 运行时补丁来不及执行。因此这里写死完整 URL。
// FTC_BASE_URL 环境变量可指定完整部署 URL（默认 http://127.0.0.1:PORT/vscode）。
const BASE_URL = (process.env.FTC_BASE_URL || '').replace(/\/$/, '');
if (!BASE_URL) throw new Error('必须设置 FTC_BASE_URL，例如 http://127.0.0.1:30080/vscode');
console.log(`资源基准 URL: ${BASE_URL}`);

const u = new URL(BASE_URL);
const ERROR_BASE_PATH = u.pathname.replace(/\/$/, '');
const SAME_ORIGIN_BASE = u.origin + ERROR_BASE_PATH;

// 扩展宿主 iframe 的 URL 来源（见 workbench 里 _getWebWorkerExtensionHostIframeSrc）：
//   - 非 COI：同源 iframe，地址由 asBrowserUri 生成
//   - COI   ：productConfiguration.webEndpointUrlTemplate + '/out/...' 拼出 iframe 地址
// 默认值是 https://{{uuid}}.vscode-cdn.net/{{quality}}/{{commit}}，本地静态部署不可达，
// 会导致 iframe 加载失败 → blob worker 里 await import(workerUrl) 被 CSP 拦下
// → "Failed to fetch dynamically imported module" + LocalWebWorker Code 81。
// 这里覆盖为同源 base：既保证 URL 可拼（末尾不能带 query，否则 /out/... 会落进查询串），
// 也让 iframe CSP 的 script-src 'self' 允许加载同源的 extensionHostWorkerMain.js。
// 不带 {{uuid}} 时 iframe 的 hostname 不以 v-- 开头，会走同源校验分支（parentOrigin
// 与 window.origin 相同，校验通过）。
config.productConfiguration.commit = info.version;
config.productConfiguration.quality = 'stable';
config.productConfiguration.webEndpointUrlTemplate = SAME_ORIGIN_BASE;
config.productConfiguration.webEndpointUrl = SAME_ORIGIN_BASE;
config.productConfiguration.webviewContentExternalBaseUrlTemplate =
  SAME_ORIGIN_BASE + '/out/vs/workbench/contrib/webview/browser/pre/';
console.log('已覆盖扩展宿主 iframe / webview 端点为同源地址: ' + SAME_ORIGIN_BASE);

const replacements = {
  WORKBENCH_WEB_CONFIGURATION: htmlAttr(JSON.stringify(config)),
  WORKBENCH_WEB_BASE_URL: htmlAttr(BASE_URL),
  WORKBENCH_AUTH_SESSION: 'undefined',
  WORKBENCH_SCRIPT_NONCE: '',
  // 模板用 <script type="module"> 加载 NLS，必须是 .js（.json 的 MIME 类型会被拒绝）
  WORKBENCH_NLS_FALLBACK_URL: htmlAttr(BASE_URL + '/out/nls.messages.js'),
  WORKBENCH_NLS_URL: htmlAttr(BASE_URL + '/out/nls.messages.js'),
  WORKBENCH_MAIN: ''
};
html = html.replace(/\{\{([^}]+)\}\}/g, (_, key) => replacements[key] !== undefined ? replacements[key] : 'undefined');

// 扩展 URI 需要 origin，用占位符运行时填（只改 data-settings，不影响资源加载）
const patch = `<script>
(function () {
  var metaCfg = document.getElementById('vscode-workbench-web-configuration');
  if (!metaCfg) return;
  metaCfg.setAttribute('data-settings', metaCfg.getAttribute('data-settings')
    .replace(/__FTC_HOST__/g, location.host)
    .replace(/__FTC_SCHEME__/g, location.protocol.replace(':', ''))
    .replace(/__FTC_BUILTIN_BASE__/g, '${ERROR_BASE_PATH}'));
})();
</script>\n`;
html = html.replace('</head>', patch + '</head>');
writeFileSync(join(EXTRACT, 'index.html'), html, 'utf8');

// 生成 workbench 入口文件。静态产物只有 workbench.web.main.internal.js/css，
// @vscode/test-web 会在运行时包装出 workbench.js/css，这里做同样的事。
const wbDir = join(EXTRACT, 'out', 'vs', 'code', 'browser', 'workbench');
mkdirSync(wbDir, { recursive: true });
run(process.execPath, [
  join(__dirname, 'make-workbench-entry.mjs'),
  join(wbDir, 'workbench.js'),
  BASE_URL + '/out/vs/workbench/workbench.web.main.internal.js'
]);
writeFileSync(join(wbDir, 'workbench.css'),
  `@import url(${JSON.stringify(BASE_URL + '/out/vs/workbench/workbench.web.main.internal.css')});\n`, 'utf8');
console.log('已生成 workbench.js / workbench.css');

// webview iframe 的同源放行补丁。
// 官方把 webview 放在 https://<parentOriginHash>.vscode-cdn.net/...，pre/index.html
// 会校验 location.hostname === parentOriginHash（或其子域）。我们把
// webviewContentExternalBaseUrlTemplate 覆盖成同源地址后 hostname 永远不匹配，
// 脚本抛 "Expected '<hash>' as hostname or subdomain!"，webview 永远无法 signalReady
// —— 扩展详情页 / Markdown 预览等全部空白，表现为「插件打不开、装不上」。
// 放宽条件：同源 iframe（location.origin === 父页面 origin）也放行；跨源时仍走原 hash 校验。
//
// 【关键】pre/index.html 的 CSP 用 'sha256-...' 白名单锁定内联引导脚本：
//   default-src 'none'; script-src 'sha256-<base64>' 'self'; ...
// 一旦改了内联脚本内容就必须同步重算 hash，否则浏览器以
// "Executing inline script violates CSP" 拒绝执行整段引导脚本 —— 所有 webview
// （Markdown 预览、扩展详情页）依旧空白。这里每次构建都重算并写回，幂等。
const prePath = join(EXTRACT, 'out', 'vs', 'workbench', 'contrib', 'webview', 'browser', 'pre', 'index.html');
if (existsSync(prePath)) {
  let preHtml = readFileSync(prePath, 'utf8');
  const needle = "if (hostname === parentOriginHash || hostname.startsWith(parentOriginHash + '.')) {";
  const patched = "if (hostname === parentOriginHash || hostname.startsWith(parentOriginHash + '.') || location.origin === parentOrigin) {";
  let doWrite = false;
  if (preHtml.includes(needle)) {
    preHtml = preHtml.replace(needle, patched);
    doWrite = true;
  } else if (preHtml.includes(patched)) {
    doWrite = true; // 补丁已存在，仍需保证 CSP hash 与当前脚本一致
  } else {
    console.warn('[警告] webview 校验代码格式变化，未打补丁；原始 CSP hash 保持有效');
  }

  if (doWrite) {
    // 【v17b】给 webview 内容 CSP 补 connect-src。Cloudflare 往 fake.html
    // 注入的 beacon 会向同源 /cdn-cgi/rum? 上报；markdown 预览等扩展自带的
    // 内容 CSP 往往只有 default-src 'none'、没有 connect-src，上报被拦下会
    // 在控制台刷 "violates CSP"。toContentHtml() 会原样保留扩展自带 CSP，
    // 因此在这里统一改写，一处覆盖所有 webview（改内联脚本后 hash 由下方重算）。
    const cspSetter = "csp.setAttribute('content', newCsp);";
    if (!preHtml.includes('patchedCsp') && preHtml.includes(cspSetter)) {
      preHtml = preHtml.replace(cspSetter, [
        '\t\t\t\t\t\t// FTC: 放行 Cloudflare beacon 的同源上报（/cdn-cgi/rum?）',
        '\t\t\t\t\t\tlet patchedCsp = newCsp;',
        '\t\t\t\t\t\tif (/connect-src\\s/.test(patchedCsp)) {',
        '\t\t\t\t\t\t\tpatchedCsp = patchedCsp.replace(/connect-src\\s+([^;]+)/, function (all, cur) {',
        '\t\t\t\t\t\t\t\treturn cur.indexOf("\'self\'") >= 0 ? all : \'connect-src \' + cur.trim() + " \'self\'";',
        '\t\t\t\t\t\t\t});',
        '\t\t\t\t\t\t} else {',
        '\t\t\t\t\t\t\tpatchedCsp = patchedCsp.replace(/\\s*;?\\s*$/, \'\') +',
        '\t\t\t\t\t\t\t\t"; connect-src \'self\' https://static.cloudflareinsights.com https://cloudflareinsights.com";',
        '\t\t\t\t\t\t}',
        '\t\t\t\t\t\tcsp.setAttribute(\'content\', patchedCsp);'
      ].join('\n'));
      console.log('已为 webview 内容 CSP 放行 Cloudflare beacon 同源上报');
    }
    const inline = /<script async type="module">([\s\S]*?)<\/script>/.exec(preHtml);
    if (inline) {
      const hash = crypto.createHash('sha256').update(inline[1], 'utf8').digest('base64');
      const cspRe = /(script-src\s+'sha256-)[^']+(')/;
      if (cspRe.test(preHtml)) {
        preHtml = preHtml.replace(cspRe, (all, a, b) => a + hash + b);
        // beacon 放行不在这里做：Cloudflare 会往「所有」HTML 注入脚本，
        // 统一在 4/4 复制前对全部带 CSP 的 iframe HTML 处理（见下方）。
        console.log('已同步 webview CSP sha256:', hash);
      } else {
        console.warn('[警告] 未找到 CSP script-src sha256，webview 可能被 CSP 拦截');
      }
    } else {
      console.warn('[警告] 未找到内联 module 脚本，无法重算 CSP hash');
    }
    writeFileSync(prePath, preHtml, 'utf8');
    console.log('已为 webview pre/index.html 打上同源放行补丁并校验 CSP');
  }
}

// Cloudflare Web Analytics 会往「所有」HTML 注入 beacon.min.js（外部 module
// script），并把统计上报到同源 /cdn-cgi/rum?。实测两个坑：
//   1) script-src 没有外部 host source → 脚本加载失败（用户最初看到的报错）；
//   2) connect-src 没有 'self' → 上报被 default-src 'none' 拦下
//      （线上验证抓到 "Connecting to '.../cdn-cgi/rum?' violates CSP"）。
// 带 CSP meta 的 iframe HTML 不止 pre/index.html，还有 taskProgress.html、
// webWorkerExtensionHostIframe.html 等，逐个漏补会一直冒新报错，因此统一遍历。
function allowCloudflareBeacon(html) {
  const re = /(<meta[^>]*http-equiv=["']Content-Security-Policy["'][^>]*content=")([\s\S]*?)(")/i;
  const m = re.exec(html);
  if (!m) return html;
  const BEACON = 'https://static.cloudflareinsights.com';
  let csp = m[2];
  // 放行外部 beacon 脚本
  csp = csp.replace(/script-src\s+([^;]+)/, (all, cur) =>
    cur.indexOf(BEACON) >= 0 ? all : 'script-src ' + cur.trim() + ' ' + BEACON);
  // 放行上报：beacon 打到同源 /cdn-cgi/rum?，必须有 'self'
  if (/connect-src\s/.test(csp)) {
    csp = csp.replace(/connect-src\s+([^;]+)/, (all, cur) =>
      cur.indexOf("'self'") >= 0 ? all : 'connect-src ' + cur.trim() + " 'self'");
  } else {
    csp = csp.replace(/(default-src\s+[^;]+;)/,
      "$1 connect-src 'self' " + BEACON + ' https://cloudflareinsights.com;');
  }
  return html.replace(re, (all, a, b, c) => a + csp + c);
}

let beaconPatched = 0;
for (const rel of walk(EXTRACT)) {
  if (!/\.html$/i.test(rel)) continue;
  const file = join(EXTRACT, rel);
  const h = readFileSync(file, 'utf8');
  if (!/http-equiv=["']Content-Security-Policy["']/i.test(h)) continue;
  const out = allowCloudflareBeacon(h);
  if (out !== h) { writeFileSync(file, out, 'utf8'); beaconPatched++; }
}
console.log(`已为 ${beaconPatched} 个带 CSP 的 HTML 放行 Cloudflare beacon（含同源 /cdn-cgi/rum? 上报）`);

console.log('\n===== 4/4 复制到项目 =====');
mkdirSync(WEB, { recursive: true });
// 删掉旧的注入备份，让 build-pwa 从本次新产物重建备份
const oldBackup = join(DEST, 'index.original.html');
if (existsSync(oldBackup)) rmSync(oldBackup, { force: true });
// 直接覆盖复制，不删大目录（某些环境 trash 大目录会失败）
cpSync(EXTRACT, DEST, { recursive: true });
// 差集清理：删掉上一次解压残留的截断文件名文件，避免被 SW 当成有效资源缓存
const srcFiles = new Set(walk(EXTRACT));
let stale = 0;
for (const f of walk(DEST)) {
  if (!srcFiles.has(f)) {
    try { rmSync(join(DEST, f), { force: true }); stale++; } catch (e) { /* ignore */ }
  }
}
if (stale) console.log(`已清理 ${stale} 个旧构建残留文件（文件名截断修复）`);
const files = walk(DEST);
console.log(`已复制 ${files.length} 个文件到 ${DEST}`);
console.log('入口:', join(DEST, 'index.html'));
