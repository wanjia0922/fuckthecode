# 零依赖静态服务器（只用 Python 标准库），供没有 Node.js 的机器使用。
# 必须带 COOP/COEP：VS Code Web 的扩展宿主需要 crossOriginIsolated。
import os
import sys
from http.server import HTTPServer, SimpleHTTPRequestHandler
from functools import partial

PORT = 30080
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'web')

MIME_OVERRIDES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
    '.wasm': 'application/wasm',
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def guess_type(self, path):
        ext = os.path.splitext(path)[1].lower()
        return MIME_OVERRIDES.get(ext, super().guess_type(path))

    def log_message(self, fmt, *args):
        pass  # 静默，避免刷屏


if __name__ == '__main__':
    try:
        server = HTTPServer(('127.0.0.1', PORT), Handler)
    except OSError as e:
        print(f'\n端口 {PORT} 已被占用或无法监听: {e}', file=sys.stderr)
        print('请先关闭占用该端口的程序（Windows: netstat -ano | findstr :30080）', file=sys.stderr)
        sys.exit(1)
    print('\nFuckTheCode 本地版已启动（Python 模式）', flush=True)
    print(f'  地址: http://127.0.0.1:{PORT}/', flush=True)
    print('  COOP/COEP 已启用（扩展宿主 / tsserver 必需）', flush=True)
    print('  停止: 按 Ctrl+C\n', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止。')
        server.server_close()
