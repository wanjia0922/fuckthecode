# WebContainer 接入调研：浏览器端跑小型项目

> 结论先行：**「写一个 VS Code Web 扩展，在扩展里 boot WebContainer」走不通**——浏览器扩展宿主是 WebWorker 沙箱，无法给顶层文档加 COOP/COEP 头，而 WebContainer 强制要求顶层文档跨域隔离。唯一现实路径是**改造编辑器 / 自建外壳**。Rust 只能跑到「执行预编译 wasm」这一层，浏览器内 `cargo build` 不成立。

## 0. 实测：Node.js 原型已跑通（2026-12-06）

本项目站点本已下发 `COOP: same-origin` + `COEP: credentialless`，**跨域隔离前置条件天然满足**，无需改头。做了独立实验台 `app/wc.html`（入口页 footer 有链接），实测结果：

| 验证项 | 结果 |
|---|---|
| `crossOriginIsolated` / SharedArrayBuffer | `true` / 可用 |
| `WebContainer.boot({ coep: 'credentialless' })` | ✅ 成功（Node **v24.22.2**，platform=linux） |
| 挂载文件 + `node index.js` | ✅ 输出正确，退出码 0 |
| `npm install lodash`（第三方包） | ✅ 4–6 秒完成，依赖解析与执行均正常 |
| HTTP Server + 端口预览 | ✅ server 启动、`server-ready` 事件拿到预览 URL（`local-credentialless.webcontainer-api.io`） |

运行时加载机制（从 `@webcontainer/api@1.6.4` 源码确认）：

- boot 时创建隐藏 iframe：`https://stackblitz.com/headless?version=1.6.4&coep=credentialless...`，带 `allow="cross-origin-isolated"`
- 通过 `postMessage` + Comlink 建立 RPC，运行时 wasm 由 `w-credentialless-staticblitz.com` 提供
- **国内连通性实测可用**：首次 boot 能正常下载运行时（约十几秒），npm 包走 StackBlitz CDN 也通
- 每页只能一个实例；`teardown()` 后可重新 boot

原型页面把 API 客户端代码复制到 `app/vendor/webcontainer/dist/`（124KB，纯 ESM），不依赖 npm 运行时安装；`@webcontainer/api` 仅作为 devDependency 便于更新 vendor 副本。运行时本身走 CDN，**商业营利性使用需 StackBlitz 授权**（原型/POC 免授权）。

预览细节：预览 URL 需要浏览器 opener 上下文 + Service Worker 拦截，直接 HTTP 客户端请求会 404/拿到 wrapper 页，必须在新标签里由浏览器打开。这是正常行为。

### 0.1 Rust / 其它语言：同源按需拉取 wasm（已跑通）

**已实测跑通**完整链路：

1. Rust 源码 → `wasm32-wasip1`：`cargo build --release --target wasm32-wasip1`（本机需 `rustup target add wasm32-wasip1`，国内用 `RUSTUP_DIST_SERVER=https://rsproxy.cn`）。最小 hello 程序编译后仅 **41 KB**。
2. wasm 文件放同源路径 `app/wasm/hello.wasm`（随构建复制到 `web/wasm/`）。
3. **宿主页面** `fetch('/wasm/hello.wasm')` → base64 → 通过 `wc.spawn('node', ['-e', ...])` 写入 WebContainer 文件系统。
4. WebContainer 内置的 `wasm` 命令（`/usr/local/bin/wasm`）执行：`wasm hello.wasm`。

实测输出：

```
Hello from Rust compiled to wasm32-wasip1!
sum(1..10) = 55
```

WebContainer 的 `wasm` 命令用法（`wasm --help` 实测）：

```bash
wasm example.wasm                    # 运行 WASI start 函数
wasm example.wasm -- arg1 arg2       # 传命令行参数
wasm example.wasm --invoke add 1 2   # 调用导出的函数
```

**关键架构发现（用户要求的设计）**：wasm 不能在 WebContainer 沙箱内 `fetch('http://127.0.0.1:30080/...')`——沙箱里 `127.0.0.1` 指向容器自己，跨不到宿主机，实测 `fetch failed`。正确形态必须由**宿主页面（编辑器主线程）同源 fetch，再注入容器 VFS**。这正好实现「编辑器只加载必须代码、运行时按需拉取」：

- 初始产物**不含**任何语言运行时 wasm，只有编辑器外壳和一个轻量拉取器
- 用户实际运行某语言时，才从同源域名 `/wasm/<lang>.wasm` 拉取
- 同源拉取可复用站点的缓存策略、离线 SW 缓存，且不受 CORS 与第三方 CDN 可用性影响
- 其它语言（Go / Python / C / PHP）同理：预编译成 `wasm32-wasip1`，放同源路径，统一走这条注入链路

实验台里已做成「示例 4：Rust → wasm32-wasip1（同源按需拉取）」，点运行即可看到完整流程。

**仍未成立**：浏览器内 `cargo build` / `rustc` 编译（WASI 不支持 spawn 外部进程、缺 linker），只支持跑预编译好的 wasm。

### 0.2 编辑器内集成（2026-12-07，分支 `feature/webcontainer-node-runtime`）

独立实验台已接进当前 VS Code Web 编辑器，入口有四个：JS/TS 编辑器标签上的运行按钮、状态栏 `Run TS/JS`、File 菜单 `Run in WebContainer...`、`Ctrl+Alt+R`；调试也可直接调 `window.FTCWebContainer.run()`。

实现要点：

- 当前编辑器代码通过 `editor.action.selectAll` + `editor.action.clipboardCopyAction` + `navigator.clipboard.readText()` 读取，剪贴板不可用时退化为读取可见行。
- 从活动标签名 / 代码特征推断 `js / mjs / cjs / ts / mts / cts`，挂载 `package.json` 与 `index.<ext>` 到 WebContainer VFS。
- JS 直接 `node index.js`；TS 优先用 Node 24 自带类型擦除 `node index.ts`，失败才 `npm install tsx` + `npx tsx` 回退。
- 输出复用 VS Code 底部面板：新增 `WebContainer` 标签与 `Terminal / Output` 并列，点运行按钮自动激活该标签并展开面板；用主题变量渲染，剥掉 ANSI 颜色码；`server-ready` 事件生成可点预览链接；停止会 kill 进程并 `teardown()`。
- PWA 缓存：SW 新增独立 `ftc-wc-runtime-v2` 缓存，缓存 SDK 客户端、npm registry 与容器依赖响应，跨 SW 版本保留。
- 验证：`scripts/verify-webcontainer-editor.cjs` 10/10 PASS（JS + TS 真实执行，退出码 0）。

当前边界：

- WebContainer 的 VFS 与 VS Code 工作区仍是两套文件系统，只同步「当前编辑器内容」，不是桌面端那种整个项目打开。
- 读编辑器内容依赖剪贴板读权限；首次 boot 需联网从 StackBlitz CDN 拉 Node 运行时。
- **运行时 iframe / wasm 仍会走 stackblitz.com / staticblitz.com**：它们由跨域 iframe 自己的 client 发起，本站 Service Worker 控制不到，无法直接写进本站 Cache Storage。缓存得住的是 SDK 客户端、npm registry 与容器依赖。要做到「运行时也完全本地缓存」，必须加一层同源反向代理（本地服务器或 Cloudflare Worker），把 `/headless` 与 staticblitz 资源代理到本站域下；实测纯 SW 代理 iframe 会让 WebContainer boot 卡住，已撤回。
- JSX / TSX 暂不支持；原生 `.node` 插件、真实 socket、多端口服务仍不可用。

完整桌面端等价需要 `FileSystemProvider` 把 VFS 暴露成工作区（见第 4、5 节），这是下一步。

## 1. WebContainer 的硬约束

WebContainer 是 StackBlitz 的浏览器内运行时：Wasm 内核 + 虚拟文件系统（独立 Worker）+ 每进程一个 Worker + Service Worker 拦截 `localhost:<port>`。

核心约束是**同步 I/O 桥**：Node 的 `readFileSync` / `require()` / `execSync` 依赖 `SharedArrayBuffer` + `Atomics.wait()` 在 Worker 里真正挂起线程。而：

- `Atomics.wait` **禁止在主线程调用** → 用户代码必须跑在 Worker
- `SharedArrayBuffer` 只在页面 **cross-origin isolated** 时可用 → 必须下发响应头：

```yaml
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp   # 或 credentialless（boot 时传 coep:'credentialless'）
```

关键限定：

- **必须作用在顶层文档**，页面加载后无法补加
- `coep: 'none'` 仅 Chromium Origin Trial，且将移除
- 浏览器矩阵：Chrome/Edge 全支持；Firefox 支持 require-corp + credentialless；Safari 只支持 require-corp
- **一个页面同时只能有一个 WebContainer 实例**
- `require-corp` 会让所有跨源子资源（字体、CDN 脚本、第三方 iframe）都必须带 CORP 头，否则静默被拦。实战中通常**按路径条件化下发隔离头**，只有打开运行时的页面 reload 一次带隔离头

许可：`@webcontainer/api` 包 MIT，但**运行时闭源**。商业营利性生产使用需授权，原型/POC 免授权。

## 2. Node / Rust 的真实能力边界

| 能力 | 现状 |
|---|---|
| Node 工具链（Vite/Webpack/npm install） | 可直接跑，StackBlitz 直接 vendor Node 官方 `lib/`，自己实现 20–30 个 `internalBinding` |
| 原生插件（`.node`，sharp/pngquant） | **不可用**，只能依赖 WASM 或 JS 替代 |
| 网络 | 只模拟 HTTP/预览用虚拟 TCP；底层 TCP/UDP 未真正模拟，原生 `curl` 会 socket hang up；出站 HTTP 受 CORS |
| 进程 | Worker 即进程（带 PID），`spawnSync` 通过 SAB 同步桥实现，约 1 MiB SAB/进程 |
| 内存 | 实测堆约 394 MB，tsserver 单进程 53–57 MB；建议堆 < 1.5 GB |
| Rust | WASI 已集成，终端可用 `wasm` 命令跑 `wasm32-wasip1` 模块（预编译产物） |
| **Rust 编译本身** | 浏览器内跑 `rustc` 可行，但**无法完成链接**——WASI 不支持 spawn 外部进程，rustc 不内置 linker。需预置 sysroot 且性能低，**不适合产品基线** |

一句话：**跑 Node 项目基本成立；Rust 只支持「跑预编译 wasm」，不支持浏览器内 `cargo build`**。

## 3. 方案 A：插件方案（不可行）

VS Code Web 扩展的运行时契约：

- 入口是 `package.json` 的 `browser` 字段，跑在扩展宿主 WebWorker
- **不支持 import/require 其它模块**，`importScripts` 也不可用，必须打包成单文件
- `process`、`os`、`path`、`setImmediate` 等 Node 全局不可用
- **无法创建子进程或运行可执行文件**，只能 `new Worker()`
- 文件读写必须走 `vscode.workspace.fs`；网络必须走 `fetch` 且受 CORS

三个独立致命障碍：

1. **跨域隔离无法由扩展打开**——COOP/COEP 必须随顶层文档响应头下发，扩展在 Worker 沙箱里没有任何 API 能给宿主文档加响应头
2. **文件系统不对接**——WebContainer 的 `mount()` 要同步可读文件树，扩展侧只有异步 `workspace.fs`，需自建双向同步
3. **实例所有权两难**——WebContainer 必须由主线程 boot（主线程 orchestrate + 用户代码在 Worker），扩展的 WebWorker 里 boot 会撞上 Atomics/SAB 硬限制；且每页只能一个实例

**结论**：插件方案不是工程量问题，是浏览器安全模型不允许。

## 4. 方案 B：改造编辑器

三种形态：

| 形态 | 做法 | 可行性 |
|---|---|---|
| B1. fork code-server / OpenVSCode Server | 服务端中间件加 COOP/COEP + WebContainer 扩展走自建消息通道 | 技术可行，但 code-server 官方**没有扩展与父页面通信机制**，需给主线程↔扩展宿主加通道，属于显著 patch |
| **B2. 同域 iframe 隔离嵌入（推荐）** | code-server 作为 iframe 嵌入，同一子域、仅该路由下发隔离头 | **最推荐**：编辑器 Worker 随文档进入隔离态；iframe 内跨源资源都要带 CORP；需处理 X-Frame-Options |
| B3. 自建外壳 | Monaco + LSP 做编辑器，页面自己 boot WebContainer | 控制力最强，但等于重做 IDE |

落地细节：

1. **隔离头按路径下发**，不要整站 global 加，用 `coep: 'credentialless'` 放宽跨源资源
2. **预览 iframe 放独立源**（StackBlitz 用 `*.staticblitz.com`），SW 返回预览响应要带 CORP + COEP
3. **文件系统桥接**：推荐 WebContainer 作为唯一事实源，IDE 侧用 `FileSystemProvider` 把 VFS 暴露给工作区，而不是反向推送（避免双向 diff 一致性问题）
4. **终端**：没有真 pty，用 `spawn` 输出流 + xterm.js 做假终端，或接受终端不可用（vscode.dev 官方现状）
5. **Worker/SAB 预算**：每进程 1 Worker + ~1 MiB SAB，提前规划 stack 数量；主线程绝不跑用户代码
6. **许可合规**：营利生产需 StackBlitz 商业授权；替代是 `userland.run`（AGPL-3.0，可跑真实 riscv64 ELF 与 wasm32-wasip1，但模拟执行慢很多）

## 5. 两方案对照

| 维度 | 插件方案 | 改造编辑器 |
|---|---|---|
| 跨域隔离 | ❌ 无法加头 | ✅ 服务端/反代控制 |
| SAB / Atomics | ❌ Worker 沙箱无隔离态 | ✅ 主线程 orchestrate |
| 文件系统 | ⚠️ 只能异步 fs，需自建桥 | ✅ FileSystemProvider 暴露 VFS |
| 改动面 | 小，但做不成 | 大：fork + 通道 + 头 + 终端 + 文件桥 |
| Node 项目 | — | ✅ 主流工具链可用 |
| Rust 项目 | — | ⚠️ 只能跑预编译 wasm |

**推荐路线**：B2（同域 iframe + 仅该路由 COOP/COEP + credentialless）+ 自建消息通道 + `FileSystemProvider` 桥接 + 假终端。

**必须在产品里说清的裁剪**：依赖原生插件、真实 socket、多端口/并发 HTTP 的 Node 项目会失败；Rust 只支持「编译后跑 wasm」，不支持浏览器内 `cargo build`。

## 参考来源

- [WebContainers 官方：Configuring Headers](https://webcontainers.io/guides/configuring-headers)
- [WebContainers 官方：Commercial Usage](https://webcontainers.io/enterprise)
- [WebContainer 架构逆向笔记](https://github.com/maitrungduc1410/vivari/blob/master/research.md)
- [VS Code 官方：Web 扩展](https://vscode.js.cn/api/extension-guides/web-extensions)
- [VS Code 官方：网页版限制](https://vscode.js.cn/docs/remote/vscode-web)
- [浏览器支持与安全要求](https://deepwiki.com/stackblitz/webcontainer-docs/2.5-browser-support-and-security-requirements)
- [code-server #6575：iframe 内与父页面通信](https://github.com/coder/code-server/discussions/6575)
- [ADR：Embed code-server in iframe](https://github.com/Alshival-Ai/neural-labs/blob/main/wiki/adr/0010-embedded-vscode.md)
- [userland.run vs WebContainers](https://userland.run/compare/webcontainers)
- [Integrating WASI into WebContainers](https://besthub.dev/articles/integrating-wasi-into-webcontainers-enabling-multi-language-execution-in-the-browser-9223ce381847)
