import { handleWcRequest, isWcPath } from './wc-proxy.js';
import oversizedAssets from './web/oversized-assets.json';

// 超过 Workers Static Assets 25 MiB 上限的文件在构建时预压缩为 .gz，
// 这里拦截原路径、从 assets 读 .gz 并解压返回。对浏览器和 SW 透明。
const OVERSIZED = new Set(oversizedAssets);

async function serveOversized(request, env, pathname) {
  const gzUrl = new URL(request.url);
  gzUrl.pathname = pathname + '.gz';
  const gzRes = await env.ASSETS.fetch(new Request(gzUrl, request));
  if (!gzRes.ok) return gzRes;
  const headers = new Headers(gzRes.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.set('Content-Type', guessType(pathname));
  const stream = gzRes.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream, { status: gzRes.status, headers });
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
        return await serveOversized(request, env, url.pathname);
      } catch (e) {
        return new Response('Decompress error: ' + (e && e.message || e), { status: 500 });
      }
    }
    return env.ASSETS.fetch(request);
  }
};
