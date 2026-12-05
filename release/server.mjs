// 零依赖静态服务器（只用 Node 内置模块），供 GitHub Releases 本地包使用。
// 必须带 COOP/COEP：VS Code Web 的扩展宿主（web worker）需要 crossOriginIsolated
// 才能加载 tsserver 等语言服务。python -m http.server 不带这些头，会导致语法提示失效。
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, 'web');
// 产物里的资源 URL 在构建时写死为 http://127.0.0.1:30080/vscode，
// 改端口会导致 404。启动器已固定用 30080，此处不再允许覆盖。
const PORT = 30080;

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

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const full = normalize(join(ROOT, path));
    if (!full.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }

    const st = await stat(full).catch(() => null);
    if (!st || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }

    const body = await readFile(full);
    res.writeHead(200, {
      'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'no-cache'
    });
    res.end(body);
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n端口 ${PORT} 已被占用。请先关闭占用该端口的程序，再重新运行。`);
    console.error('查看占用（Windows）: netstat -ano | findstr :30080');
    console.error('查看占用（macOS/Linux）: lsof -i :30080\n');
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('\nFuckTheCode 本地版已启动');
  console.log(`  地址: http://127.0.0.1:${PORT}/`);
  console.log('  COOP/COEP 已启用（扩展宿主 / tsserver 必需）');
  console.log('  停止: 按 Ctrl+C\n');
});
