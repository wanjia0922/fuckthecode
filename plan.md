# WebContainer 终端增强计划

目标：把终端从"文件操作 + npm/node"扩展成接近真实 shell 的体验，支持更多标准命令和命令组合。

实现位置：`app/webcontainer-terminal.js`（`extraFsCommand` / `execute` / `spawnArgs`）。所有命令基于 WebContainer fs API 实现，不依赖容器内是否预装 coreutils。

---

## 一、常用命令

- [x] 文件类：`cp`（含 -r）、`head`、`tail`、`wc`、`grep`、`find`、`stat`、`du`
- [x] 文本类：`echo`、`sort`、`uniq`、`basename`、`dirname`、`seq`
- [x] 信息类：`date`、`whoami`、`uname`、`history`、`env`
- [x] 接入 `COMMANDS` 数组（Tab 补全）与 `help` 文本
- [x] 构建注入 `web/` + 浏览器回归验证以上命令（`verify-shell-commands.cjs` 18/18 PASS）

## 二、shell 能力

- [x] 通配符展开：`*` `?`（命令参数里的 glob 按当前 cwd 匹配，引号内不展开）
- [x] 管道 `|`：上游输出作为下游 stdin（`cat a | grep x | head -5`，`verify-shell-pipeline.cjs`）
- [x] 重定向 `>` / `>>`：命令输出写入文件（覆盖 / 追加）

## 三、收尾

- [x] 升级 `SW_SALT` 触发缓存刷新（`v87-shell-pipeline`）
- [x] 跑全套回归无破坏（终端 API 13、tree 14、工作区同步 16、编辑器 13、假超时 4、v1 迁移 5、依赖 12、Vite 12）
- [x] 提交代码并更新工作日志

---

## 验收标准

- 每个命令输出格式贴近 GNU coreutils，错误有明确提示，不抛异常到终端。
- 管道/重定向只作用于文本类命令，不影响 dev server 等长驻进程。
- 全套现有回归（终端 API、tree、依赖、Vite 预览等）保持 PASS。

---

# 新计划：Python / Rust / Go 在 Web 本地运行（复用现有终端体验）

## 背景与核心约束（先认清现实）

- WebContainer 是 Node + WASI 环境，**跑不了 CPython，也没有 rustc/cargo**。现有 `wc.spawn` 只能执行容器内 PATH 里的命令。
- 因此 Python 和 Rust 的运行时必须作为**独立 WASM 引擎**接进来，终端只负责：同一套 xterm、提示符、命令分发、输入输出、Tab 补全、Ctrl+C。
- 已验证：浏览器内跑真编译器可行（crabrix.com/playground 把 rustc 编译到 wasm32-wasip1 在 Worker 里编译执行），但代价是 44.7 MiB 工具链下载 + 自实现依赖解析。见 Rust 路径 C。
- "本地运行"的定义：运行时资产全部由本站点静态托管，浏览器内执行，**无后端、无远程执行**（首次下载静态资产除外）。
- 复用边界：`webcontainer-terminal.js` 的 `executeSimple()` 加命令分支；新增桥接模块接 stdio；不碰 `web/vscode/out/**`（构建会被覆盖），全部走 `app/*.js` 注入 + SW precache。

## 一、Python via Pyodide

- [ ] **资产本地化**：`scripts/fetch-pyodide.mjs` 固化版本（v0.27.x）并下载 core 到 `web/pyodide/`：`pyodide.mjs` / `pyodide.asm.wasm` / `python_stdlib.zip` / `pyodide-lock.json`（约 12MB）。不依赖 jsDelivr——国内慢且跨源加载在 COEP credentialless 下不稳。
- [ ] **按需加载**：不进 SW precache（12MB 会拖慢安装、吃配额）；首次执行 python 时 fetch + Cache Storage 缓存，后续命中缓存。
- [ ] **Worker 运行**：`app/pyodide-worker.js` 在 Worker 里 `loadPyodide()`，避免初始化/长任务卡住编辑器和 UI；`app/python-bridge.js` 主线程做协议（ready / exec / stdin / stdout / stderr / interrupt）。
- [ ] **文件打通**：执行前把 cwd 下工作区文件经 `inst.fs.readFile` 注入 Pyodide MEMFS（`pyodide.FS.writeFile`）；`setStdout/setStderr` 接到终端 `write()`；运行后支持把产物写回 WebContainer fs（phase 2）。
- [ ] **命令接入**：`python <file>`、`python -c <code>`、`python`（REPL）、`pip install <pkg>`（映射 `micropip.install`）。进 `COMMANDS` + `help` + Tab 补全，参数解析复用 `spawnArgs`。
- [ ] **REPL**：提示符 `>>>` / 续行 `...`，Ctrl+C 退出 REPL 回 shell，Ctrl+D 传 EOF；输入交给 `runPython`，异常按 Python traceback 输出。
- [ ] **中断**：Ctrl+C → `worker.terminate()` 重建，打断死循环/长任务（同步 `runPython` 无其他中断手段）。
- [ ] **限制说明**：micropip 只能装 wasm 兼容 wheel（纯 Python 或已编译包如 numpy）；不支持 C 扩展源码编译、不联网装原生包。

## 二、Rust via WASM（已按 crabrix.com/playground 调研修正）

调研结论：Crabrix 把源码构建的 rustc 编译到 `wasm32-wasip1`，在浏览器 Worker 里**真编译源码、真执行**，源码不发服务端。工具链首次 Check/Run 才下载 ~44.7 MiB（rustc ~22.4 MiB + sysroot ~22.3 MiB，SHA-256 + 设备缓存）；程序 64 MiB 内存 / 1 MiB 输出 / 30s 上限；Cargo 是自实现 sparse-index resolver，限 16 crates，无 native linking / host proc-macro；首次解释编译慢，重复走本地产物缓存。**这推翻了"浏览器内 rustc 不可行"的旧判断**——可行，但代价明确。

- [ ] **PoC 优先**：验证 WebContainer 能否 `spawn` 工作区里的 `wasm32-wasip1` 二进制（加可执行位）。成立则路径 A，成本最低。
- [ ] **路径 A（最省，预编译执行）**：预编译 `.wasm` 放进工作区，走 `wc.spawn` 当命令跑——进程管理、cwd、stdio、Ctrl+C 全复用现有终端，零新增引擎。配套 `rust-build` 提示本地 `cargo build --target wasm32-wasip1` 命令。
- [ ] **路径 B（确定可行兜底）**：`app/wasi-worker.js` 用 `@bjorn3/browser_wasi_shim` 在 Worker 里跑 wasm32-wasip1，stdio 转发到终端；工作区文件通过 preopen 映射。命令 `rust-run <file.wasm> [args]`。
- [ ] **路径 C（对标 Crabrix，浏览器内真编译）**：本地自托管 wasm 版 rustc + sysroot，复用现有 `oversized-assets.json` 的 `.gz` 解压通道绕过 25MiB 资产上限；`app/rustc-worker.js` 里 rustc.wasm → `.wasm` → WASI shim 执行，编译诊断与运行输出全部接终端 stdio。首次按用户操作下载 + SHA-256 + Cache Storage，不 precache。依赖解析先只做 std-only，Cargo 多 crate 缓做。**成本最高，仅在 A/B 满足不了"本地真编译"诉求时启用；可作为独立 Phase 单列。**
- [ ] **命令接入**：`rust-run` / `rust-build` / `rustc`（路径 C）进 `COMMANDS` + help + Tab 补全。

## 三、Go via WASM（调研结论：只能预编译跑，浏览器内真编译不现实）

调研结论：Go 官方只有两条 wasm 路——`GOOS=js GOARCH=wasm`（浏览器，必须配 `wasm_exec.js` 胶水，靠 syscall/js 桥接）和 `GOOS=wasip1 GOARCH=wasm`（Go 1.21+，给 wasmtime/wazero 这类 WASI 宿主跑）。**没有 crabrix 那种把 go 编译器本身搬进浏览器的成熟方案**：唯一相关项目 `static-go-playground`（yeicor）是 2022 年停更的实验品，仅支持 Go 1.13–1.18，无维护。另一个 "Go Playground WASM" 跑的是 Goscript（Rust 写的类 Go 脚本语言），不是真 Go。官方 Go Playground 是服务端编译。结论：Go 走"本地真编译"的投入产出比极差，不做。

- [ ] **路径 A（推荐）**：外部 `GOOS=wasip1 GOARCH=wasm go build` 预编译 `.wasm`，放进工作区走 `wc.spawn`（同 Rust 路径 A）——进程/cwd/stdio/Ctrl+C 全复用终端。命令 `go-run <file.wasm> [args]`。
- [ ] **路径 B（兜底）**：WASI shim Worker 跑 wasip1 wasm（同 Rust 路径 B），stdio 转发，工作区文件 preopen 映射。
- [ ] **胶水版本坑**：若改走 `GOOS=js` 目标，`wasm_exec.js` 必须与编译它的 Go 版本严格一致，否则 `undefined symbol: runtime.wasmExit`；且无真实文件 I/O（os.Open 直接 panic），不适合终端。选 wasip1 避开。
- [ ] **体积**：标准 Go wasm hello-world ~2MB（含 runtime+GC），`net/http` 再涨几 MB；`-ldflags="-s -w"` 去符号，Brotli/gzip 传输压 60–70%。TinyGo 可压到几十 KB 但标准库不全、反射受限、Go 版本强绑定——默认标准 Go，体积敏感再换 TinyGo。
- [ ] **命令接入**：`go-run` / `go-build`（提示外部编译命令）进 `COMMANDS` + help + Tab 补全。

### 三-b、nanoGo 备选（浏览器内跑 Go 子集，非真编译器）

调研 `simonwaldherr.github.io/nanoGo`（仓库 `SimonWaldherr/nanoGo`，GPLv3，2026-09 仍活跃）：README 明说 **"an embeddable interpreter for a subset of Go"**——它自己实现的 Go 子集解释器（Go 写成，编译到 wasm + 配套 `wasm_exec.js`），**不是**把官方 go 编译器搬进浏览器，和 crabrix 的真 rustc 有本质区别。不是 Goscript，是独立实现。兼容文档明确："This is not a complete Go type checker"、"not a guarantee that every Go program compiles"；完整静态类型传播、命名容器类型、泛型命名类型、嵌入字段提升、完整接口装箱均不保证。

- 优势：浏览器内直接跑 `.go` 源码、多文件 VFS + go.mod、REPL、worker、step/call/output 预算与取消、host 能力默认拒绝需显式授权——**比预编译 wasm 更贴近"终端里写 Go 就跑"的体验**，且资产比 44.7 MiB 的 rustc 工具链小得多。
- 风险：Go 子集不全（真实项目可能跑不了）；GPLv3 许可需评估合规；自带编辑器 SDK 与我们终端是两套 UI，接入要做桥接而非复用。
- 决策：**列为可选项，不默认采用**。若用户要"浏览器内写 Go 立即跑"优先于"完整 Go 兼容"，再单独立项评估；默认仍走路径 A 预编译外部 wasm。

## 四、收尾

- [ ] 升级 `SW_SALT`，新增注入脚本与预缓存项；WASM/zip 走按需缓存而非 precache。
- [ ] 新增回归 `verify-python-runtime.cjs`、`verify-rust-wasm.cjs`、`verify-go-wasm.cjs`；全套现有回归保持 PASS。
- [ ] 更新 README 与工作日志，提交。

## 验收标准

- `python -c 'print("hi")'` 在终端输出 `hi`，不卡 UI。
- `python script.py` 能读到工作区文件并输出；REPL 交互 + Ctrl+C 可退出。
- `pip install` 能装一个纯 Python 包并 import 成功。
- `rust-run hello.wasm` 输出正确；Ctrl+C 可中断。
- `go-run hello.wasm` 输出正确；`GOOS=js` 的胶水版本坑有明确文档说明。
- 代码全部落在 `app/*.js` + `scripts/*.mjs` + `web/pyodide/`，不改动 `web/vscode/out/**`。
- 全套现有回归（终端 API、tree、依赖、Vite 预览等）保持 PASS。

---

# 补充调研：能否做成 VS Code 插件（Web Extension）

## 结论
能，三种语言都能做成 Web 扩展；但**"做成扩展"和"复用现有注入终端"是两条路，不能同时白拿**。现有终端是注入脚本（`app/*.js` 打进 workbench DOM 的 xterm），不在扩展宿主里，扩展无法直接调用它。

## Web 扩展能力边界（官方文档，2026-03 审批）
- 跑在 Browser WebWorker：完整 VS Code API 可用；无 Node API（`process`/`os`/`path`，可 webpack polyfill）；**不能开子进程、不能运行可执行文件**。
- 工作区是虚拟 FS，文件走 `vscode.workspace.fs`；网络资源走 Fetch，需 CORS。
- 浏览器运行时只执行 JavaScript + WebAssembly；其他语言必须交叉编译到 WASM。
- 可用 `Worker` API 起 worker 跑语言服务器（JSON/CSS/HTML 官方 LSP 已是此形态）。
- 启用规则：有 `browser` 入口；提供 debugger / terminal 贡献点也必须声明 `browser` 入口。

## 分语言可行性
- **Python（最成熟）**：Pyodide 已有两个 VS Code 扩展先例（`AmilMohanan.pyodide-jupyter-kernel`、`h-arnold/pydodideForVsCodeWeb`），形态为 Jupyter Kernel / Web Worker 执行，支持 `mount()` 读工作区文件、micropip。可做 Notebook provider，或用 `window.createTerminal({ pty })` 伪终端复刻现有终端体验。
- **Rust（分两块）**：语言服务 rust-analyzer 是本地平台二进制，**不是 Web 扩展**（无官方 WASM 版 LSP）；执行侧要么预编译 wasm32-wasip1 + WASI shim，要么 rustc.wasm 浏览器内真编译（≈ 再造 crabrix，44.7MiB 工具链 + 自实现 Cargo，单独立项）。
- **Go（受限）**：wasip1 wasm + WASI shim 可跑；nanoGo 可跑 Go 子集（GPLv3）；浏览器内真编译无成熟方案。

## 终端体验怎么落地
- Web 扩展里用 `vscode.window.createTerminal({ pty: new Pseudoterminal() })` 造伪终端，`pty.write()` 接 WASM 引擎 stdout，`onDidReceiveInput` 接 stdin——纯 JS、不需要进程，Web 扩展可用。这是"扩展形态的同类终端体验"，不是同一份代码。
- 文件 IO 从 WebContainer fs / `FileSystemDirectoryHandle` 换成 `vscode.workspace.fs`。
- WASM 引擎放进扩展起的 Worker，主线程只做 UI 桥接。

## 两条路线取舍
- **路线 A（留现架构）**：WASM 引擎继续接进现有注入终端。体验最连贯、改动最小，但不是插件、不能上架、依赖 SW 注入 hack。
- **路线 B（真扩展）**：标准命令/设置/Notebook/Webview/LSP，可在 vscode.dev / github.dev / 桌面运行并上架 Marketplace；代价是重写桥接、虚拟 FS 适配、注入 hack 全废。
- **建议**：Python 直接走 B（Notebook + 伪终端，先例充分）；Rust / Go 先用 A 验证 wasm 执行链路，确认体验后再评估是否包成 B。Rust 真编译（路径 C）无论哪条路线都是独立大工程。

---

# 补充调研：终端能否做成给其他插件复用的形式（运行命令 + 输出）

## 现状盘点（已核对代码与产物）
- `window.FTCTerminal` 已暴露 `run(cmd)` / `shell(cmd)`（运行）与 `write(text)` / `stream(text)`（输出），另含 `ensureRuntime()` / `instance` / `cwd` 等。
- 注入脚本通过 `import('workbench.web.main.internal.js').commands` 拿 API，但该导出**只有 `executeCommand`**；内部虽有 `registerCommand` 实现（`commandService`），未对外导出。→ 注入脚本无法注册自己的 VS Code 命令。
- 现有终端跑在顶层 window 的 DOM（自己 new 的 xterm），不在扩展宿主 Worker 里。

## 关键约束（决定方案形态）
- Web 扩展跑在独立 WebWorker，**拿不到顶层 window**，因此不能直接访问 `window.FTCTerminal`。
- VS Code 官方"扩展暴露 API 给其他扩展"的唯一标准方式：扩展 A 在 `activate()` 里 `return` 一个 API 对象，扩展 B 用 `vscode.extensions.getExtension(id).activate()` 拿到。这个是扩展宿主内部机制，**顶层注入脚本和运行在 Worker 里的扩展不共享 JS 上下文，走不通**。
- 因此：想让"其他插件"复用，只有两条真实可行的通道 —— 把终端搬进扩展宿主，或用跨上下文消息桥。

## 三种复用形式（从轻到重）

- **形式 1 · 消息桥（改动最小，推荐先做 PoC）**：顶层注入脚本开 `BroadcastChannel('ftc-terminal')`（或 `postMessage` + `MessageChannel`），监听 `{type:'run'|'write', id, payload}`；扩展侧用同源 Worker 的 `BroadcastChannel` 发请求，终端执行后用 `{type:'output', id, chunk}` 回传。现有 `run`/`write` 几乎不用改，加一层协议即可。**待验证**：扩展宿主 Worker 与顶层 window 是否同源可达 `BroadcastChannel`；若不可达，此路废，只能走形式 2。
- **形式 2 · 做成真 Web 扩展 + export API（标准、可上架）**：新建扩展，`activate()` 返回 `{ run(cmd), write(text), onDidOutput(cb) }`；其他扩展 `getExtension(id).activate()` 拿 API。终端逻辑要搬进 Worker（WebContainer 在 Worker boot、文件走 `vscode.workspace.fs`、UI 用 Pseudoterminal / Webview），即上一节路线 B。**这是唯一符合"VS Code 插件复用插件"标准语义的形式。**
- **形式 3 · 纯 SDK（不算 VS Code 插件复用）**：把 `window.FTCTerminal` 抽成独立 npm/JS 模块，供本仓库注入脚本之间复用。其他 VS Code 扩展依然拿不到。成本低但解决不了用户诉求，不推荐。

## 输出能力要补的口子
- 现有 `write`/`stream` 只写自己的 xterm DOM，其他插件拿不到。无论哪种形式，都要新增**可订阅输出**：如 `runAndCapture(cmd) → Promise<string>`（一次性收全量）和 `onOutput(listener)`（流式回传，接 `write`/`stream` 的同一份数据）。
- 运行侧要处理并发与 busy：扩展触发的命令走与手动输入同一条 `execute()` 分发，复用 busy 锁与 Ctrl+C 语义，避免两套执行路径。

## 建议
- 先做形式 1 的 `BroadcastChannel` 同源 PoC：通过则最小改动就能让 Worker 侧插件复用现有终端的运行与输出。
- 要真正上架 Marketplace / 给第三方扩展用，走形式 2，与 Python/Rust/Go 的扩展化合并成一个"WebContainer 语言与终端"扩展统一规划。
- 无论哪条路，都先补 `runAndCapture` / `onOutput`，这是"输出可复用"的前提。

---

# 补充调研：MoonBit（排在 Python 之后实现）

## 调研结论（官方文档 + 实测产物数据）
- MoonBit 是 **Wasm-first 语言**，官方定位"针对极小 Wasm 输出优化，性能媲美 Rust"；编译器冷启动编译 4000 包 <7s，产物最小 253 字节（fib），实测最小导出函数 wasm 93–102 字节。
- 多后端：`wasm`（传统线性内存）、`wasm-gc`、`js`、`native`。命令 `moon build --target wasm|wasm-gc|js`、`moon run src/main`。
- **官方在线 IDE `try.moonbitlang.com` 完全在浏览器内编译执行**，原话："compiles MoonBit to javascript and executes it—all within your browser"、"does not rely on any server"。和 crabrix 的 rustc.wasm 同类思路，但 MoonBit 天然为 wasm/js 设计，产物极小、编译极快。
- wasm 版工具链存在：`moonc` / `moonfmt` / `mooninfo` 被编译成 wasm + node 引导脚本（`moonbitlang.cn/blog/moonbit-wasm-toolchain`）；运行时 `moonrun` 是官方 wasm 运行时。
- 已有 VS Code 官方扩展（MoonBit Language）+ 包仓库 mooncakes.io；社区有 `moonbit-community/wasip1`（WASI Preview 1 实现，可给 wasm 产物用）。

## 对接入方案的影响
MoonBit 比 Rust/Go 更适合浏览器，两条路都成立：
- **路径 A（最省，外部预编译）**：本地 `moon build --target wasm`（或 wasm-gc）产出极小 `.wasm`，放进工作区走 `wc.spawn`（同 Rust/Go 路径 A）；或 WASI shim Worker 跑。命令 `moon-run <file.wasm>`。产物 KiB 级，比 Go 的 ~2MB 小几个数量级。
- **路径 B（浏览器内真编译，对标官方 IDE）**：本地自托管 wasm 版 moonc + stdlib，Worker 里编译 `.mbt` → JS/wasm 执行。资产比 rustc 工具链（44.7MiB）小得多且编译快，但编译器 wasm 资产的来源/许可/版本耦合需单独评估；这是最接近"写 .mbt 立即跑"的形态。
- **路径 C（JS 后端直出）**：把 MoonBit 编译到 JS 后在浏览器 `eval`/import 执行——官方 tour 就是这个模式，产物小、启动快，但文件 IO/stdio 需要桥接。

## 实现顺序（用户明确要求）
1. 先完成 Python / Pyodide 接入（见「一、Python via Pyodide」）。
2. Python 验证通过后，再实现 MoonBit；默认走路径 A（预编译 wasm/wasm-gc + WASI shim），路径 B 作为后续增强评估。
3. 命令接入：`moon-run` / `moon-build`（提示外部编译命令）进 `COMMANDS` + help + Tab 补全；与 python 命令同一套 stdio / cwd / Ctrl+C 语义。

## 前置决策（取决于插件 PoC）
- 若插件路线（形式 2）成立：Python + MoonBit 都做成 Web 扩展，路径 A 的 wasm 放扩展虚拟 FS，用 `vscode.workspace.fs` 读工作区。
- 若不成立：按路线 A 直接接入现有注入终端，MoonBit 复用 python 那套 Worker + stdio 桥。

---

# PoC 结论与最终路线（2026-12-16 实测）

## PoC 结果：插件路线成立
新增 `extensions/ftc-runtime-poc`（Web 扩展）+ `app/extension-terminal-bridge.js`（顶层 BroadcastChannel 服务）+ `FTCTerminal.runAndCapture()`，回归 `verify-extension-terminal-poc.cjs` **5/5 PASS**，实测证明：
1. Web 扩展宿主 Worker 能激活并注册命令（`additionalBuiltinExtensions` 机制现成可用）。
2. 扩展 Worker 通过**同源 BroadcastChannel** 能 ping 到顶层 `window.FTCTerminal`（ready=true，42 个命令），拿到 cwd / commands。
3. 扩展 Worker 能命令终端运行命令并**拿回完整输出**（`runCapture` → `echo FTC_POC_OK` 成功回传）。
4. `BroadcastChannel` 未触发页面致命错误，`registerCommand` 在 Web 扩展里正常。

**结论**："其他语言能否用插件形式" —— **能**。采用**形式 1 消息桥**作为正式方案：语言做成 Web 扩展，经 BroadcastChannel 复用现有注入终端的运行/输出，终端零重写。这比形式 2（终端整体搬进 Worker）成本低得多，且已验证可行。形式 2 仅在上架 Marketplace / 第三方扩展场景再评估。

## 正式接入顺序（用户要求，自主推进不再询问）
1. **Python / Pyodide 插件**：新建 Web 扩展 `extensions/ftc-python`，Worker 里跑 Pyodide，stdio 经 BroadcastChannel 桥接终端；命令 `python` / `pip` / REPL 用现有 `COMMANDS` + help + Tab 补全。资产本地化（web/pyodide/）、首次按需加载 + Cache Storage。
2. **MoonBit 插件**：Python 通过后，新建 `extensions/ftc-moonbit`，默认路径 A（预编译 wasm/wasm-gc + WASI shim Worker），命令 `moon-run` / `moon-build`；复用同一套桥接协议。
3. 每步补回归（`verify-python.cjs` / `verify-moonbit.cjs`），跑全套现有回归保持 PASS，升级 SW_SALT，最后提交。

## 接入完成状态（2026-12-16）
- [x] **Python / Pyodide 已接入**：`app/pyodide/`（pyodide@314.0.8）+ `extensions/ftc-python` + `python-worker.js`；命令 python/-c/script.py/pip；回归 `verify-python.cjs` 6/6。
- [x] **MoonBit / WASI 已接入**：`app/moonbit/`（browser_wasi_shim@0.4.2）+ `extensions/ftc-moonbit` + `moonbit-worker.js`；命令 moon-run（任意 wasip1 wasm）/moon-build 提示；回归 `verify-moonbit.cjs` 4/4。
- [x] **MoonBit 源码直接运行（路径 C，2026-12-16）**：`app/moonbit/moonpad-compiler.js`（`@moonbit/moonpad-monaco@0.2.0` 打包，19MB，含 moonc JS 后端 + core 标准库）由 `scripts/build-moonbit-compiler.mjs` 生成；`moon <file.mbt>` / `moon-run <file.mbt>` 在浏览器内编译执行，不需要本机 moonc 或预编译 wasm。终端无参数时自动找 `main.mbt`（否则第一个 .mbt），多文件按序合并；`moon-run <file.wasm>` 保留 WASI 路径。运行按钮识别工作区 `main.mbt`/`src/main.mbt`，单文件编辑器 `.mbt` 也走直接运行；`verify-moonbit.cjs` 扩到 8/8。
- [x] 插件 PoC `verify-extension-terminal-poc.cjs` 5/5；全套现有回归保持 PASS；`SW_SALT` v90。
- [x] 缓存失效脚本同时注入入口页 / 插件管理页 / workbench：等 SW update + claim 后再 reload，修掉冷启动下离线缺主 bundle 和用户扩展虚拟路径 404。

## 桥接协议（已定型，供两个语言扩展复用）
请求 `{ __ftc:'__ftc_ext_term__', id, type, ... }` → 响应 `{ __ftc, id, ok, value }`。
type: `ping` / `run` / `runCapture` / `write` / `stream` / `report`。扩展主动 `report` 落 `window.__FTCExtensionReports` 供回归读取。
流式命令用顶层 `bridge.call(type, payload, onChunk)`：扩展回 `callChunk{text}` / `callDone{ok,value}`。语言命令 `pythonRun` / `moonbitRun` 用这条通路，stdout/stderr 逐块写回终端。

## 分发约束（用户补充，2026-12-16）
插件要能**远程托管下载**或**本地导入浏览器**。架构据此分层：
- **扩展 bundle**：标准 VSIX 结构（`browser` 入口），走现有 `extensions/` 本地扫描 + `additionalBuiltinExtensions` 注册，也能从远程 gallery 下载 VSIX 安装。bundle 只含消息协议代码，体积小。
- **运行时资产**（Pyodide wasm/zip 13MB、MoonBit wasm）：不进扩展 bundle，由宿主站点同源托管（`web/pyodide/`、`web/moonbit/`），扩展用运行时配置的 assetBase URL `fetch` 加载。这样远程安装的扩展也能用宿主资产，且资产按需缓存不 precache。
- **Worker**：扩展在自身 Worker 里 `new Worker(assetBase + 'python-worker.js', {type:'module'})` 起语言运行时，同源可达。

---

# MoonBit Web 扩展：按官网 moonpad-monaco 0.2.0 实现（2026-12-18）

- [x] 官方 `source.moonbit` TextMate 语法 + 语言配置，经 `contributes.grammars/languages` 由 workbench 原生加载
- [x] 编译器诊断（`DiagnosticCollection`）：扩展经 BroadcastChannel `moonbitCheck` → 顶层桥 → `moonbit-worker.js` → `MoonCompiler.check()`，保存时与 `FTC MoonBit: Check diagnostics` 触发
- [x] 运行命令 `FTC MoonBit: Run current file` 复用现有终端 `moon <file>` 链路并回刷诊断
- [x] 重建 `app/moonbit/moonpad-compiler.js`（18.0MB），`SW_SALT` 升级 `v91-moonbit-web-ext`
- [x] 新增回归 `verify-moonbit-extension.cjs` 10/10 PASS，现有 MoonBit / Python / 终端回归全 PASS

说明：官网 0.2.0 已移除独立 LSP Worker，仅提供 TextMate 高亮、编译器诊断与值追踪；本实现对齐该形态，不做闭源 `@moonbit/analyzer` LSP 桥。
