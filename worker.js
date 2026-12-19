import { handleWcRequest, isWcPath } from './wc-proxy.js';
import oversizedAssets from './web/oversized-assets.json';

// 超过 Workers Static Assets 25 MiB 上限的文件在构建时预压缩为 .ftc.gz；
// 压缩后仍超限的再切成 .ftc.gz.partN。这里拦截原路径、拼接并解压返回，
// 对浏览器和 SW 透明。映射表兼容旧的字符串条目与新的 { path, parts }。
const OVERSIZED = new Map();
for (const item of oversizedAssets) {
  if (typeof item === 'string') OVERSIZED.set(item, 0);
  else if (item && item.path) OVERSIZED.set(item.path, item.parts || 0);
}

async function serveOversized(request, env, pathname, parts) {
  const headers = new Headers();
  headers.set('Content-Type', guessType(pathname));

  if (!parts) {
    const gzUrl = new URL(request.url);
    gzUrl.pathname = pathname + '.ftc.gz';
    const gzRes = await env.ASSETS.fetch(new Request(gzUrl, request));
    if (!gzRes.ok) return gzRes;
    for (const h of ['content-type', 'etag', 'last-modified']) {
      const v = gzRes.headers.get(h);
      if (v) headers.set(h, v);
    }
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(
      gzRes.body.pipeThrough(new DecompressionStream('gzip')),
      { status: gzRes.status, headers }
    );
  }

  // 分片：并发拉取后按序拼接成一个 gzip 流，再解压。
  const chunks = await Promise.all(
    Array.from({ length: parts }, async (_, i) => {
      const partUrl = new URL(request.url);
      partUrl.pathname = pathname + '.ftc.gz.part' + i;
      const r = await env.ASSETS.fetch(new Request(partUrl, request));
      if (!r.ok) throw new Error('oversized part ' + i + ' missing: ' + r.status);
      return r.arrayBuffer();
    })
  );
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(new Uint8Array(c), off);
    off += c.byteLength;
  }
  const stream = new Blob([merged]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream, { status: 200, headers });
}

function guessType(p) {
  if (/\.js$/i.test(p)) return 'text/javascript; charset=utf-8';
  if (/\.css$/i.test(p)) return 'text/css; charset=utf-8';
  if (/\.json$/i.test(p)) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isWcPath(url.pathname)) {
      return handleWcRequest(request, url.origin);
    }
    if (OVERSIZED.has(url.pathname)) {
      try {
        return await serveOversized(request, env, url.pathname, OVERSIZED.get(url.pathname));
      } catch (e) {
        return new Response('Decompress error: ' + (e && e.message || e), { status: 500 });
      }
    }
    return env.ASSETS.fetch(request);
  }
};
