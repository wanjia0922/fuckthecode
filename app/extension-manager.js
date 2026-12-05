/* FuckTheCode 用户扩展安装器（纯浏览器端，无后端）
 *
 * 纯静态 web-standalone 产物里 VS Code 原生的 gallery 安装服务与
 * "Install from VSIX" 命令不可用，因此本项目自己实现安装链路：
 *
 *   线上市场 Open VSX REST API  ->  VSIX 下载
 *   本地 .vsix 文件             ->  File.arrayBuffer()
 *        |                            |
 *        +----------> 浏览器内解包 ZIP (DecompressionStream deflate-raw)
 *                     -> 校验 package.json / browser 入口
 *                     -> 解析 package.nls.json（把 %xxx% 占位符换成真实文案）
 *                     -> 文件写入 Cache Storage (ftc-user-ext-v1)
 *                        虚拟同源路径 /__ftc_ext__/<publisher.name>/...
 *                     -> 清单写入 localStorage (ftc.installedExtensions)
 *                     -> build-pwa.mjs 注入的启动脚本读取清单，
 *                        合并进 workbench 的 additionalBuiltinExtensions
 *                     -> WebWorker 扩展宿主加载并运行
 *
 * 关键点：扩展文件不是服务器上的真实文件，而是由 Service Worker 从
 * Cache Storage 提供的同源虚拟资源，因此离线也能用，且不受 COEP 跨源限制。
 * 扩展图标同样映射到这个同源虚拟路径，避免跨源 CDN 图片被 COEP 拦截。
 */
(function (global) {
  'use strict';

  var CACHE_NAME = 'ftc-user-ext-v1';
  var STORE_KEY = 'ftc.installedExtensions';
  var PREFIX = '/__ftc_ext__/';

  var DEFAULT_MARKET = {
    name: 'Open VSX',
    searchUrl: 'https://open-vsx.org/api/-/search',
    apiBase: 'https://open-vsx.org/api',
    itemUrlTemplate: 'https://open-vsx.org/extension/{namespace}/{name}',
    // 微软官方市场 CDN 对自定义域名有 Origin 白名单，浏览器无法直连下载 VSIX。
    // 因此线上安装走 Open VSX（CORS: Access-Control-Allow-Origin: *），
    // 微软官方市场仅用于 VS Code 内置扩展视图的浏览 / 详情。
    note: 'Open VSX REST API，支持浏览器直连下载 VSIX'
  };
  var market = Object.assign({}, DEFAULT_MARKET);

  function configure(cfg) {
    if (cfg && cfg.extensionMarketplace) {
      market = Object.assign({}, DEFAULT_MARKET, cfg.extensionMarketplace);
    }
  }
  function getMarket() { return Object.assign({}, market); }

  // ---------------------------------------------------------------- 工具

  function u16(dv, o) { return dv.getUint16(o, true); }
  function u32(dv, o) { return dv.getUint32(o, true); }
  var decoder = new TextDecoder('utf-8');

  function mimeOf(path) {
    var e = path.split('.').pop().toLowerCase();
    var map = {
      js: 'text/javascript; charset=utf-8', cjs: 'text/javascript; charset=utf-8',
      mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
      css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8',
      svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      gif: 'image/gif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
      ttf: 'font/ttf', md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8',
      ts: 'text/plain; charset=utf-8', map: 'application/json; charset=utf-8',
      wasm: 'application/wasm', xml: 'application/xml', yaml: 'text/plain; charset=utf-8',
      yml: 'text/plain; charset=utf-8'
    };
    return map[e] || 'application/octet-stream';
  }

  function virtualUrl(id, rel) {
    var seg = rel.split('/').map(encodeURIComponent).join('/');
    return new URL(PREFIX + encodeURIComponent(id) + '/' + seg, location.origin).href;
  }
  function virtualBase(id) {
    return new URL(PREFIX + encodeURIComponent(id), location.origin).href;
  }

  // --------------------------------------------- package.nls.json 本地化解析
  // VS Code 扩展的 package.json 常把 displayName / description 写成
  // "%some.key%" 占位符，真实文案在 package.nls.json（或 package.nls.en.json）。
  // 直接把占位符写进清单会显示成 "%gitlens.displayName%"，所以这里解析。

  function readNls(files) {
    var names = ['package.nls.json', 'package.nls.en.json'];
    for (var i = 0; i < names.length; i++) {
      var b = files.get(names[i]);
      if (!b) continue;
      try {
        var o = JSON.parse(decoder.decode(b));
        return (o && typeof o === 'object') ? o : {};
      } catch (e) { return {}; }
    }
    return {};
  }

  function isPlaceholder(v) {
    return typeof v === 'string' && /^%[^%]+%$/.test(v.trim());
  }

  // "%key%" -> nls[key]；不是占位符时原样返回；未命中返回空串。
  function resolveNls(value, nls) {
    if (typeof value !== 'string') return '';
    var m = /^%([^%]+)%$/.exec(value.trim());
    if (!m) return value;
    var v = nls && nls[m[1]];
    return typeof v === 'string' ? v : '';
  }

  // 取值优先级：解析后的 package.json 文案 > 市场元数据 > 最后回退值。
  function pickText(pkgValue, nls, fallback, last) {
    var v = resolveNls(pkgValue, nls);
    if (v && !isPlaceholder(v)) return v;
    if (fallback && !isPlaceholder(fallback)) return fallback;
    return last || '';
  }

  // package.json 的 icon 是 VSIX 内相对路径；映射成同源虚拟 URL，
  // 由 SW 从 Cache Storage 提供，离线可用且不受 COEP 跨源限制。
  function localIconUrl(id, pkg, files) {
    var rel = typeof pkg.icon === 'string'
      ? pkg.icon.replace(/^\.\//, '').replace(/\\/g, '/') : '';
    if (!rel) return null;
    var candidates = [rel, rel.replace(/^\//, '')];
    for (var i = 0; i < candidates.length; i++) {
      if (files.has(candidates[i])) return virtualUrl(id, candidates[i]);
    }
    return null;
  }

  // ------------------------------------------------------- ZIP / VSIX 解包

  function findEOCD(dv, len) {
    var min = Math.max(0, len - 65557);
    for (var i = len - 22; i >= min; i--) {
      if (u32(dv, i) === 0x06054b50) return i;
    }
    throw new Error('不是有效的 VSIX / ZIP 文件（找不到 EOCD）');
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持 DecompressionStream，请使用 Chrome / Edge 103+ 安装插件');
    }
    var ds;
    try { ds = new DecompressionStream('deflate-raw'); }
    catch (e) {
      throw new Error('当前浏览器不支持 raw deflate 解压（需要 Chrome / Edge 103+）: ' + e.message);
    }
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }

  async function unzipVsix(arrayBuffer) {
    var buf = arrayBuffer;
    var dv = new DataView(buf);
    var eocd = findEOCD(dv, buf.byteLength);
    var count = u16(dv, eocd + 10);
    var cdOffset = u32(dv, eocd + 16);
    if (cdOffset === 0xffffffff || count === 0xffff) {
      throw new Error('暂不支持 ZIP64 格式的 VSIX');
    }

    var raw = new Map();
    var p = cdOffset;
    for (var i = 0; i < count; i++) {
      if (p + 46 > buf.byteLength || u32(dv, p) !== 0x02014b50) {
        throw new Error('VSIX 中央目录损坏（偏移 ' + p + '）');
      }
      var method = u16(dv, p + 10);
      var compSize = u32(dv, p + 20);
      var nameLen = u16(dv, p + 28);
      var extraLen = u16(dv, p + 30);
      var commentLen = u16(dv, p + 32);
      var localOff = u32(dv, p + 42);
      var name = decoder.decode(new Uint8Array(buf, p + 46, nameLen)).replace(/\\/g, '/');
      p += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/')) continue;
      var lNameLen = u16(dv, localOff + 26);
      var lExtraLen = u16(dv, localOff + 28);
      var dataOff = localOff + 30 + lNameLen + lExtraLen;
      if (dataOff + compSize > buf.byteLength) {
        throw new Error('VSIX 数据段越界: ' + name);
      }
      var data = new Uint8Array(buf, dataOff, compSize);
      var content;
      if (method === 0) content = data.slice();
      else if (method === 8) content = await inflateRaw(data);
      else throw new Error('VSIX 使用了不支持的压缩方式 (method=' + method + '): ' + name);
      raw.set(name, content);
    }

    // 标准 VSIX 内容都在 extension/ 下；兼容少数把内容放在根目录的包。
    var names = Array.from(raw.keys());
    var prefix = '';
    if (names.some(function (n) { return n.indexOf('extension/') === 0; })) prefix = 'extension/';
    else if (raw.has('package.json')) prefix = '';
    else {
      var first = names.length ? names[0].split('/')[0] : '';
      if (first && names.every(function (n) { return n.indexOf(first + '/') === 0; })) prefix = first + '/';
      else throw new Error('VSIX 中找不到 extension/package.json');
    }

    var files = new Map();
    raw.forEach(function (bytes, name) {
      if (name.indexOf(prefix) !== 0) return;               // 忽略 vsixmanifest / [Content_Types].xml
      var rel = name.slice(prefix.length);
      if (!rel || rel.startsWith('/') || rel.indexOf('..') >= 0) return; // 防目录穿越
      files.set(rel, bytes);
    });
    if (!files.has('package.json')) throw new Error('VSIX 中缺少 extension/package.json');
    return files;
  }

  // ------------------------------------------------------------ 兼容性判定

  function isWebReady(pkg, files) {
    var browser = pkg.browser;
    if (browser) {
      var entry = typeof browser === 'string' ? browser : (browser.main || '');
      if (entry) {
        var p = entry.replace(/^\.\//, '');
        var candidates = [p, p + '.js', p.replace(/\.js$/, '') + '.js', p + '/index.js'];
        if (candidates.some(function (c) { return files.has(c); })) {
          return { ok: true, reason: 'browser 入口: ' + entry };
        }
        return { ok: false, reason: 'browser 入口文件不存在: ' + entry };
      }
    }
    if (!pkg.main && pkg.contributes) {
      return { ok: true, reason: '纯声明式扩展（主题 / 语法 / 片段）' };
    }
    return {
      ok: false,
      reason: '只有 Node 扩展入口（main），浏览器 WebWorker 宿主无法运行；可安装但不会生效'
    };
  }

  // ------------------------------------------------------------- 持久化

  function readManifest() {
    try {
      var a = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function writeManifest(list) {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  }

  async function writeFiles(id, files) {
    var cache = await caches.open(CACHE_NAME);
    var entries = Array.from(files.entries());
    for (var i = 0; i < entries.length; i++) {
      var rel = entries[i][0], bytes = entries[i][1];
      var res = new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': mimeOf(rel),
          'X-Ftc-User-Ext': id
        }
      });
      await cache.put(virtualUrl(id, rel), res);
    }
  }

  async function removeFiles(id) {
    var cache = await caches.open(CACHE_NAME);
    var keys = await cache.keys();
    var base = virtualBase(id) + '/';
    await Promise.all(keys.filter(function (k) {
      return k.url.indexOf(base) === 0;
    }).map(function (k) { return cache.delete(k); }));
  }

  // ------------------------------------------------------------- 安装 API

  async function installFromBuffer(arrayBuffer, meta) {
    meta = meta || {};
    var files = await unzipVsix(arrayBuffer);
    var pkg;
    try { pkg = JSON.parse(decoder.decode(files.get('package.json'))); }
    catch (e) { throw new Error('package.json 解析失败: ' + e.message); }

    var publisher = pkg.publisher || meta.publisher || 'local';
    if (!pkg.name) throw new Error('package.json 缺少 name 字段');
    var id = publisher + '.' + pkg.name;
    var web = isWebReady(pkg, files);
    var nls = readNls(files);

    await removeFiles(id);                     // 覆盖安装：先清旧文件
    await writeFiles(id, files);

    var displayName = pickText(pkg.displayName, nls, meta.displayName, pkg.name);
    var description = pickText(pkg.description, nls, meta.description, '');
    var icon = localIconUrl(id, pkg, files) || meta.icon || null;

    var list = readManifest().filter(function (e) { return e.id !== id; });
    list.push({
      id: id,
      publisher: publisher,
      name: pkg.name,
      displayName: displayName,
      description: description,
      version: pkg.version || meta.version || '',
      browser: typeof pkg.browser === 'string' ? pkg.browser
        : (pkg.browser && pkg.browser.main) || null,
      webReady: web.ok,
      webReason: web.reason,
      source: meta.source || 'local',
      icon: icon,
      iconFallback: meta.icon || null,
      fileCount: files.size,
      installedAt: Date.now()
    });
    writeManifest(list);
    return { id: id, packageJSON: pkg, webReady: web.ok, webReason: web.reason, fileCount: files.size };
  }

  async function installFromFile(file) {
    if (!file) throw new Error('未选择文件');
    if (!/\.vsix$/i.test(file.name)) throw new Error('请选择 .vsix 文件（当前: ' + file.name + '）');
    var buf = await file.arrayBuffer();
    return installFromBuffer(buf, { source: 'local:' + file.name });
  }

  function normalizeItem(e) {
    var ns = e.namespace || (e.publisher && e.publisher.name) || 'unknown';
    var ver = e.version || '';
    var download = e.files && e.files.download;
    if (!download && ver) {
      download = market.apiBase + '/' + encodeURIComponent(ns) + '/' + encodeURIComponent(e.name) +
        '/' + encodeURIComponent(ver) + '/file/' +
        encodeURIComponent(ns) + '.' + encodeURIComponent(e.name) + '-' + encodeURIComponent(ver) + '.vsix';
    }
    return {
      id: ns + '.' + e.name,
      namespace: ns,
      name: e.name,
      displayName: e.displayName || e.name,
      description: e.description || '',
      version: ver,
      publisherName: (e.publisher && (e.publisher.displayName || e.publisher.name)) || ns,
      download: download,
      icon: (e.files && e.files.icon) || null,
      url: market.itemUrlTemplate.replace('{namespace}', ns).replace('{name}', e.name)
    };
  }

  async function search(query, size) {
    var url = new URL(market.searchUrl);
    url.searchParams.set('query', query || '');
    url.searchParams.set('size', String(size || 20));
    var res;
    try {
      res = await fetch(url.href, { headers: { Accept: 'application/json' } });
    } catch (e) {
      throw new Error('无法连接插件市场（' + new URL(market.searchUrl).origin + '）: ' + e.message);
    }
    if (!res.ok) throw new Error('插件市场返回 HTTP ' + res.status);
    var data = await res.json();
    return (data.extensions || []).map(normalizeItem);
  }

  async function installFromMarket(item) {
    if (!item.download) throw new Error('该扩展没有提供 VSIX 下载地址');
    var res;
    try { res = await fetch(item.download); }
    catch (e) { throw new Error('VSIX 下载失败（CORS / 网络）: ' + e.message); }
    if (!res.ok) throw new Error('VSIX 下载失败 HTTP ' + res.status);
    var buf = await res.arrayBuffer();
    if (buf.byteLength < 100) throw new Error('下载内容过小，不是有效的 VSIX');
    return installFromBuffer(buf, {
      publisher: item.namespace,
      source: 'market:' + market.name,
      icon: item.icon,
      displayName: item.displayName,
      description: item.description,
      version: item.version
    });
  }

  // 旧版安装器把未解析的 "%xxx%" 占位符和跨源市场图标写进了清单。
  // 这里从 Cache Storage 里已存的 package.json / package.nls.json 重新解析并回写，
  // 用户无需卸载重装就能看到正确名称与本地同源图标。
  async function repairMetadata() {
    var list = readManifest();
    if (!list.length) return 0;
    var cache;
    try { cache = await caches.open(CACHE_NAME); } catch (e) { return 0; }
    var changed = 0, dirty = false;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      try {
        var pr = await cache.match(virtualUrl(e.id, 'package.json'));
        if (!pr) continue;
        var pkg = await pr.json();
        var nr = await cache.match(virtualUrl(e.id, 'package.nls.json')) ||
                 await cache.match(virtualUrl(e.id, 'package.nls.en.json'));
        var nls = {};
        if (nr) { try { nls = (await nr.json()) || {}; } catch (err) { nls = {}; } }

        var dn = pickText(pkg.displayName, nls, e.displayName, pkg.name);
        var ds = pickText(pkg.description, nls, e.description, '');
        var rel = typeof pkg.icon === 'string'
          ? pkg.icon.replace(/^\.\//, '').replace(/\\/g, '/') : '';
        var li = null;
        if (rel && await cache.match(virtualUrl(e.id, rel))) li = virtualUrl(e.id, rel);

        if (e.displayName !== dn) { e.displayName = dn; dirty = true; }
        if (e.description !== ds) { e.description = ds; dirty = true; }
        if (li) {
          if (e.icon && /^https?:\/\//.test(e.icon) && !e.iconFallback) {
            e.iconFallback = e.icon; dirty = true;
          }
          if (e.icon !== li) { e.icon = li; dirty = true; }
        }
        changed++;
      } catch (err) { /* 单个扩展数据损坏不影响其它 */ }
    }
    if (dirty) writeManifest(list);
    return changed;
  }

  function list() { return readManifest(); }

  async function uninstall(id) {
    await removeFiles(id);
    writeManifest(readManifest().filter(function (e) { return e.id !== id; }));
  }

  // 供 workbench 启动脚本使用（当前启动脚本直接读 localStorage，这里保留等价 API）
  function descriptors() {
    return readManifest().map(function (e) {
      return {
        scheme: location.protocol.replace(':', ''),
        authority: location.host,
        path: PREFIX + encodeURIComponent(e.id)
      };
    });
  }

  global.FTCExt = {
    CACHE_NAME: CACHE_NAME,
    STORE_KEY: STORE_KEY,
    PREFIX: PREFIX,
    configure: configure,
    getMarket: getMarket,
    search: search,
    installFromMarket: installFromMarket,
    installFromFile: installFromFile,
    installFromBuffer: installFromBuffer,
    repairMetadata: repairMetadata,
    list: list,
    uninstall: uninstall,
    descriptors: descriptors
  };
})(window);
