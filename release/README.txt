FuckTheCode 本地版
==================

一个文件解压即用，把 VS Code Web 完整跑在本机浏览器里，不需要联网、不需要 Cloudflare 账号。

启动
----

Windows:
  双击 start.bat

macOS / Linux:
  在终端里执行：
    chmod +x start.sh
    ./start.sh

然后打开浏览器访问：

    http://127.0.0.1:30080/

停止服务：在启动窗口按 Ctrl+C。

运行环境
--------

需要以下任意一个（不用安装任何 npm 包）：

  - Node.js 18 或更高版本   https://nodejs.org/
  - Python 3.8 或更高版本   https://www.python.org/downloads/

启动器会优先用 Node.js，没有则自动回退到 Python。两者都不需要 npm install。

常见问题
--------

1. 提示「端口 30080 已被占用」
   先关掉占用端口的程序，再重新启动。
   Windows 查看占用:  netstat -ano | findstr :30080
   macOS/Linux:      lsof -i :30080

2. 为什么不能改端口？
   产物里的资源 URL 在构建时就写死为 http://127.0.0.1:30080/vscode。
   改端口会导致页面加载失败。如需其它端口，请从源码重新构建。

3. 扩展 / TS 智能提示不工作？
   本包启动器已带 COOP/COEP 头，正常不会出现该问题。
   如果自己换了别的静态服务器（如 python -m http.server），扩展宿主会加载失败。
   请始终用本包提供的 start.bat / start.sh 启动。

4. 首次打开要等多久？
   纯本地资源，通常几秒内打开。Service Worker 会缓存资源，之后重复访问更快。

5. 状态显示「检查本地资源中…」一直不消失？
   确认访问的是 http://127.0.0.1:30080/ 而不是别的地址；
   确认 web/ 目录与启动脚本在同一级。

包含内容
--------

  web/          完整 VS Code Web 静态产物（含 Patches：webview CSP、BuildIn 扩展分区、扩展宿主同源）
  server.mjs    Node 零依赖服务器
  server.py     Python 零依赖服务器（兜底）
  start.bat     Windows 启动器
  start.sh      macOS / Linux 启动器

版本信息见 VERSION 文件。
