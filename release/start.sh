#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1

echo
echo "============================================"
echo "  FuckTheCode 本地版"
echo "============================================"
echo

if command -v node >/dev/null 2>&1; then
  echo "[1/1] 检测到 Node.js，使用 Node 服务器启动..."
  echo
  exec node server.mjs
fi

if command -v python3 >/dev/null 2>&1; then
  echo "[1/1] 未检测到 Node.js，回退到 Python 服务器..."
  echo
  exec python3 server.py
fi

if command -v python >/dev/null 2>&1; then
  echo "[1/1] 未检测到 Node.js，回退到 Python 服务器..."
  echo
  exec python server.py
fi

echo "[错误] 未找到 Node.js 或 Python3。"
echo
echo "本程序需要一个运行时来启动本地服务器。请安装以下任意一个："
echo "  - Node.js 18+:  https://nodejs.org/"
echo "  - Python 3.8+:  https://www.python.org/downloads/"
echo
exit 1
