// 带 COOP/COEP 头的静态服务器。
// VS Code Web 的扩展宿主（web worker）需要跨域隔离才能加载 tsserver 等语言服务。
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { handleWcRequest, isWcPath } from '../wc-proxy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', 'web');
// Windows 会把 8748-8847 划为 TCP 排除端口（Hyper-V/WSL 动态保留），
// 8765 落在其中，普通进程监听会报 EACCES。默认改用 30080。
// 换端口必须同时用 FTC_BASE_URL 重建产物，因为资源 URL 是构建时写死的。
const PORT = Number(process.env.PORT || 30080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.wasm': 'application/wasm'
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = decodeURIComponent(url.pathname);

    if (isWcPath(path)) {
      const origin = 'http://' + (req.headers.host || '127.0.0.1:' + PORT);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const proxyReq = new Request(new URL(req.url, origin), {
        method: req.method,
        headers: req.headers,
        body,
        duplex: body ? 'half' : undefined
      });
      const proxied = await handleWcRequest(proxyReq, origin);
      res.writeHead(proxied.status, Object.fromEntries(proxied.headers));
      res.end(Buffer.from(await proxied.arrayBuffer()));
      return;
    }

    if (path === '/') path = '/index.html';
    // 防目录穿越
    const full = normalize(join(ROOT, path));
    if (!full.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }

    const st = await stat(full).catch(() => null);
    if (!st || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }

    const body = await readFile(full);
    res.writeHead(200, {
      'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      // 跨域隔离：VS Code web 扩展宿主必需
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'no-cache'
    });
    res.end(body);
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`FuckTheCode: http://127.0.0.1:${PORT}/`);
  console.log('COOP/COEP 已启用（扩展宿主必需）');
});
