// WebContainer runtime reverse proxy.
// Shared by the local Node server and the Cloudflare Worker.
// Keeps the API client / iframe / wasm assets on one origin so the PWA
// Service Worker can actually cache them.

const PREFIX = '/__wc/';

const HOSTS = {
  w: 'https://w-credentialless-staticblitz.com',
  c: 'https://c.staticblitz.com',
  p: 'https://p.stackblitz.com',
  t: 'https://t.staticblitz.com',
  nr: 'https://nr.staticblitz.com',
  registry: 'https://registry.npmjs.org'
};

// Runtime root assets: full_bin_index.9d3f0376, iframe.9d3f0376.html,
// fetch.worker.9d3f0376.js, .localservice@preview.shared_worker.9d3f0376.js, etc.
const ROOT_ASSET = /^\/[A-Za-z0-9_.@-]+\.[0-9a-f]{8}(\.[a-z]+)?$/i;
// WebContainer 预览未连接时，no-server 页会弹一个点缀页把 preview SW 和
// WebContainer runtime 接起来。原站在 stackblitz.com，必须一起代理到本地同源。
const CONNECT_PATH = /^\/webcontainer\/connect\//i;

export function isWcPath(pathname) {
  return pathname === '/headless' || pathname.startsWith(PREFIX) ||
    CONNECT_PATH.test(pathname) || ROOT_ASSET.test(pathname) ||
    pathname.startsWith('/w/v19/');
}

function upstreamFor(url) {
  if (url.pathname === '/headless') {
    return 'https://stackblitz.com/headless' + url.search;
  }
  if (url.pathname.startsWith('/w/v19/')) {
    return 'https://t.staticblitz.com' + url.pathname + url.search;
  }
  if (CONNECT_PATH.test(url.pathname)) {
    return 'https://stackblitz.com' + url.pathname + url.search;
  }
  // headless 脚本会用相对根路径拉 full_bin_index.<version> 等运行时大文件。
  // 原 iframe 在 stackblitz.com 下这些请求落在 w-credentialless-staticblitz.com。
  if (ROOT_ASSET.test(url.pathname)) {
    // 预览连接链路的 localservice 资源（connect / relay / relay-webkit /
    // preview.shared_worker / no-server）全部由 local.webcontainer.io 提供。
    // w-credentialless-staticblitz.com 对这些路径一律返回 403 AccessDenied XML：
    // SharedWorker 拿不到 -> 预览 SW 收不到 connect-project；relay 页加载失败
    // -> connect 弹窗往 null 上 postMessage。实测这两个正是预览空白的根因。
    if (/^\/\.localservice@/i.test(url.pathname) ||
        /^\/relay(?:-webkit)?\.[0-9a-f]{8}\.html$/i.test(url.pathname)) {
      return 'https://local.webcontainer.io' + url.pathname + url.search;
    }
    return 'https://w-credentialless-staticblitz.com' + url.pathname + url.search;
  }
  const rest = url.pathname.slice(PREFIX.length);
  const slash = rest.indexOf('/');
  const key = slash < 0 ? rest : rest.slice(0, slash);
  const tail = slash < 0 ? '' : rest.slice(slash + 1);
  if (HOSTS[key]) return HOSTS[key] + '/' + tail + url.search;
  if (key === 'host' && tail) {
    const next = tail.indexOf('/');
    if (next > 0) {
      const host = tail.slice(0, next);
      const path = tail.slice(next + 1);
      if (/^[a-z0-9.-]+$/i.test(host)) return 'https://' + host + '/' + path + url.search;
    }
  }
  return null;
}

// no-server 页顶层带 COOP:same-origin，跨源 window.open 出来的 connect 弹窗
// 会被 Chromium 强制置 window.opener=null。官方 connect 脚本在 opener 上
// postMessage 直接抛错。这里注入一个尽力而为的 shim：opener 正常时完全不介入
// （if(window.opener)return），被切断时用 postMessage 的 event.source 兜底，
// 并在首条消息到达后把 window.opener 的 getter 指向真实对端，避免脚本崩溃。
// 注意：COOP 拆开的 browsing context group 无法靠脚本完全复原，能否完成握手
// 仍取决于预览页是否主动 postMessage；这里只消除崩溃、给握手留出机会。
const CONNECT_OPENER_SHIM = '<script>(function(){' +
  'if(window.opener)return;' +
  'var peer=null,q=[];' +
  'window.addEventListener("message",function(e){if(!peer&&e.source&&e.source!==window)peer=e.source;},true);' +
  'var fake={postMessage:function(d,t,tr){if(peer)peer.postMessage(d,t||"*",tr);else q.push([d,t,tr]);},closed:false};' +
  'window.addEventListener("message",function(){if(peer&&q.length){q.forEach(function(a){peer.postMessage(a[0],a[1]||"*",a[2]);});q=[];}},true);' +
  'try{Object.defineProperty(window,"opener",{configurable:true,get:function(){return peer||fake;}});}catch(e){}' +
  '})();<\/script>';

function rewriteText(text, origin, pathname) {
  const mapped = [
    ['https://w-credentialless-staticblitz.com', origin + PREFIX + 'w'],
    ['https://c.staticblitz.com', origin + PREFIX + 'c'],
    // connect 页从 local.webcontainer.io 拉脚本；同源化后走根资源代理，
    // 避免 COEP credentialless 下的跨源脚本加载失败。
    ['https://local.webcontainer.io', origin]
  ];
  let out = text;
  mapped.forEach(pair => { out = out.split(pair[0]).join(pair[1]); });
  // t.staticblitz.com lacks CORS headers and dies in the COEP-isolated page.
  // Route turbo through our origin instead. turboBaseUrl must stay a bare
  // origin, so /w/v19/* is proxied to t.staticblitz.com below.
  out = out.split('"turboBaseUrl":"https://t.staticblitz.com"')
    .join('"turboBaseUrl":"' + origin + '"');
  // Runtime creates an inner iframe on an appId subdomain of baseUrl. Our proxy
  // has no wildcard subdomains, so flatten it to the proxy origin.
  const innerOriginFn = "function _0x27409c(_0x219f89,_0x14bc24,_0x297b6e){let _0x197a77=new URL(_0x219f89);return _0x297b6e?_0x197a77['protocol']+'//'+_0x14bc24+'--'+_0x197a77['host']:_0x197a77['protocol']+'//'+_0x14bc24+'.'+_0x197a77['host'];}";
  out = out.split(innerOriginFn).join('function _0x27409c(u){return new URL(u).origin;}');
  // Any other staticblitz host discovered later gets a generic /__wc/host/<host>/ route.
  out = out.replace(/https:\/\/([a-z0-9-]+\.staticblitz\.com)/gi, (all, host) => {
    if (host === 'w-credentialless.staticblitz.com') return origin + PREFIX + 'w';
    if (host === 'c.staticblitz.com') return origin + PREFIX + 'c';
    // git.proxy / registryProxy / turboBaseUrl 必须是 origin，不能带 path。
    // 这些跨域请求交给 SW 按原域名缓存。
    if (host === 't.staticblitz.com' || host === 'nr.staticblitz.com') return all;
    return origin + PREFIX + 'host/' + host;
  });
  if (CONNECT_PATH.test(pathname || '')) {
    out = out.replace(/<head>/i, '<head>' + CONNECT_OPENER_SHIM);
  }
  return out;
}

function rewriteLocation(location, origin) {
  if (!location) return location;
  let out = location;
  Object.keys(HOSTS).forEach(key => {
    out = out.split(HOSTS[key]).join(origin + PREFIX + key);
  });
  return out;
}

function isTextType(type) {
  return /^(text\/|application\/(javascript|json|xml|typescript)|.*\+json|.*\+xml)/i.test(type || '');
}

function responseHeaders(res, origin, isHtml, isConnectHop) {
  const h = new Headers();
  const type = res.headers.get('content-type') || 'application/octet-stream';
  h.set('Content-Type', type);
  h.set('Cache-Control', isHtml ? 'public, max-age=86400' : 'public, max-age=31536000, immutable');
  h.set('Cross-Origin-Resource-Policy', 'cross-origin');
  // connect 弹窗由 webcontainer-api.io 域的 no-server 页跨源 window.open 打开。
  // 官方 stackblitz.com 的这个页面不带任何 COOP/COEP 头；我们原先统一加的
  // COOP:same-origin 会让 Chromium 切断 opener（window.opener=null），
  // 加 COEP:credentialless 又让"已隔离的预览页 -> 未隔离弹窗"被拆到不同
  // browsing context group。这一跳完全对齐官方：不加隔离头。
  if (!isConnectHop) {
    h.set('Cross-Origin-Embedder-Policy', 'credentialless');
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
  }
  h.set('X-FTC-WC-Proxy', '1');
  return h;
}

export async function handleWcRequest(request, origin) {
  const url = new URL(request.url);
  const upstream = upstreamFor(url);
  if (!upstream) return new Response('Not Found (FTC WC proxy)', { status: 404 });

  const headers = new Headers(request.headers);
  ['host', 'connection', 'content-length', 'accept-encoding', 'cf-connecting-ip',
    'cf-ipcountry', 'cf-ray', 'cf-visitor', 'x-forwarded-for', 'x-forwarded-proto',
    'sec-fetch-site'].forEach(k => headers.delete(k));
  headers.set('Origin', origin);
  headers.set('Referer', origin + '/');
  headers.set('Accept-Encoding', 'identity');

  let upstreamRes;
  try {
    upstreamRes = await fetch(upstream, {
      method: request.method === 'HEAD' ? 'GET' : request.method,
      headers,
      redirect: 'manual',
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer()
    });
  } catch (e) {
    return new Response('WebContainer proxy error: ' + (e && e.message || e), {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  const type = upstreamRes.headers.get('content-type') || '';
  const isHtml = /text\/html/i.test(type);
  // connect 弹窗 + 它内嵌的 relay iframe 属于同一条跨源握手链路。
  const isConnectHop = CONNECT_PATH.test(url.pathname) ||
    /^\/\.localservice@(?:connect|relay|relay-webkit)\./i.test(url.pathname) ||
    /^\/relay(?:-webkit)?\.[0-9a-f]{8}\.html$/i.test(url.pathname);
  const headersOut = responseHeaders(upstreamRes, origin, isHtml, isConnectHop);

  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    const loc = rewriteLocation(upstreamRes.headers.get('location'), origin);
    if (loc) headersOut.set('Location', loc);
    return new Response(null, { status: upstreamRes.status, headers: headersOut });
  }

  let body;
  if (isTextType(type)) {
    const text = await upstreamRes.text();
    body = request.method === 'HEAD' ? null : rewriteText(text, origin, url.pathname);
  } else {
    body = request.method === 'HEAD' ? null : await upstreamRes.arrayBuffer();
  }

  return new Response(body, {
    status: upstreamRes.status,
    headers: headersOut
  });
}
