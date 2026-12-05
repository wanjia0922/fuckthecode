# FuckTheCode

一个 PWA 入口，两种工作模式：

- **配置了远程地址** → 走 code-server，完整服务端能力（终端、编译、插件宿主）
- **没配置** → 走本地 VS Code Web，纯浏览器运行，Service Worker 缓存后离线可用，**web 插件照常加载，JS/TS 有完整 IntelliSense**

静态产物可直接 `npm run deploy` 一键发布到 Cloudflare Workers。

## 目录结构

```
fuckTheCode/
├── config.json              # 默认配置（远程地址、离线入口、galleries、extensionMarketplace）
├── wrangler.json            # Cloudflare Workers Static Assets 配置
├── deploy.config.json       # 部署域名（留空则自动探测 workers.dev）
├── .env.example             # Cloudflare API Token 模板
├── package.json             # npm scripts + wrangler 依赖
├── app/                     # PWA 外壳源码（别直接改 web/，会被构建覆盖）
│   ├── _headers             # Cloudflare 响应头（COOP/COEP），构建时复制到 web/
│   ├── .assetsignore        # 不上传的文件
│   ├── extensions.html      # 插件管理页（线上市场 / 本地 VSIX / 已安装）
│   ├── extensions.css/.js   # 插件管理页样式与交互
│   ├── extension-manager.js # 浏览器端 VSIX 解包 / 存储 / 注册核心
│   └── gallery-bridge.js   # 接管内置扩展视图的 Install 按钮
├── icons/                   # 图标源文件
├── extensions/              # 放 web 扩展（有 browser 入口的 VS Code 插件）
├── web/                     # 构建产物，整个目录丢到静态托管
│   ├── index.html           # 模式选择入口
│   ├── extensions.html      # 插件管理页（构建时复制）
│   ├── sw.js                # 生成的 Service Worker
│   ├── _headers             # 由 app/ 复制，Workers 自动解析
│   ├── vscode/              # VS Code Web 静态产物（约 199MB）
│   └── extensions/          # 构建时从 extensions/ 复制过来
├── scripts/
│   ├── build-all.mjs           # 一键构建（下载产物 + 打包 PWA）
│   ├── install-web.mjs         # 下载/校验/解压/渲染 VS Code Web 产物
│   ├── build-pwa.mjs           # 打包外壳、生成 SW、注册 web 扩展
│   ├── deploy.mjs              # 一键发布到 Cloudflare
│   ├── make-workbench-entry.mjs# 生成 workbench 启动入口（调用 create()）
│   ├── make-icons.mjs          # 生成图标
│   ├── serve.mjs               # 带 COOP/COEP 的本地静态服务器（必须用）
│   ├── verify-extension-install.cjs # 线上市场 + 本地 VSIX + workbench 加载端到端验证
│   ├── verify-gallery-bridge.cjs    # 内置扩展视图 Install 按钮桥接验证
│   ├── verify-extension-ui.cjs      # 插件管理页名称/图标 + 单按钮/BuildIn 分区（含搜索态/分隔线/底色）验证
│   └── verify-*.cjs/mjs        # 其他验证脚本（需 playwright）
└── server/                  # 可选：自建 code-server
```

## 快速开始

### 下载本地部署包（最省事）

不想装 Node、不想构建、不想部署 Cloudflare？直接下载 GitHub Releases 里的本地包：

1. 打开 https://github.com/wanjia0922/fuckthecode/releases
2. 下载 `fuckthecode-local-v<版本>.zip`（Windows）或 `.tar.gz`（macOS/Linux）
3. 解压后：
   - **Windows**：双击 `start.bat`
   - **macOS/Linux**：`chmod +x start.sh && ./start.sh`
4. 浏览器打开 http://127.0.0.1:30080/

包里已含完整 VS Code Web 产物和全部补丁，解压即用。需要一个运行时（Node.js 18+ 或 Python 3.8+，二选一，无需 npm install）。详见包内 `README.txt`。

### 一键构建

```bash
node scripts/build-all.mjs
```

自动完成：从微软 CDN 下载官方预编译的 VS Code Web 静态产物（约 68MB，带 SHA256 校验）→ 解压并渲染入口（内置 80 个 web 扩展）→ 复制到 `web/vscode/` → 打包 PWA 外壳。产物缓存在系统临时目录，重复构建不重新下载。

**不用 clone 源码、不用编译。** 微软发布的 `web-standalone` 产物和自编译结果功能一致，省掉几小时构建时间。国内 GitHub 只有 ~20KB/s，微软 CDN 有 ~3MB/s。

当前产物版本：**VS Code 1.149.0**，commit `fd90a6deb021003d28f232fd2199a70348aa3d28`。

### 端口与部署地址（重要）

两件事必须一致，否则资源 404：

1. `scripts/serve.mjs` 监听的端口
2. 构建时写进产物里的 `FTC_BASE_URL`（浏览器解析到 `<script src>` 就立即请求，运行时补丁来不及）

默认都是 **30080**：

```bash
node scripts/build-all.mjs          # 基准 http://127.0.0.1:30080/vscode
node scripts/serve.mjs              # 监听 127.0.0.1:30080
```

换端口/域名：

```bash
PORT=40080 node scripts/build-all.mjs
PORT=40080 node scripts/serve.mjs
# 或
FTC_BASE_URL=https://your.domain/vscode node scripts/build-all.mjs
```

> **为什么不是 8765**：Windows 会把 8748–8847 划为 TCP 排除端口（Hyper-V / WSL 动态保留），普通进程监听 8765 会报 `EACCES: permission denied`。30080 不在排除范围内。用 `netsh interface ipv4 show excludedportrange protocol=tcp` 可查本机范围。

### 本地启动（必须用 serve.mjs）

```bash
node scripts/serve.mjs
```

打开 http://127.0.0.1:30080/ 。入口页默认停在模式选择页，点「离线模式」进 VS Code Web。

**绝对不要用 `python -m http.server` 或普通静态托管直接跑。** VS Code Web 的扩展宿主和 tsserver 语言服务需要 `crossOriginIsolated`，`serve.mjs` 提供这些头：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
Cross-Origin-Resource-Policy: same-origin
```

缺了这些头，`crossOriginIsolated` 为 false，扩展宿主 iframe 加载失败，报 `Failed to fetch dynamically imported module` + `LocalWebWorker Code: 81`，**JS/TS 语法提示、补全、跳转全部失效**。用 Nginx/Caddy 部署时也要配同样的头。

部署必须 HTTPS 或 localhost，否则 Service Worker 不注册、File System Access API 也用不了。

### 插件市场（多源 + 故障转移）

VS Code 原生 `extensionsGallery` **只支持单个源**。本项目在 Service Worker 层扩展成多源：主源写进 VS Code 配置，SW 拦截 `extensionquery`（POST）请求，主源失败自动尝试备源。

`config.json` 里的 `galleries` 数组按顺序定义优先级，默认**微软优先，Open VSX 兜底**。调整顺序、增删源、改成自建市场，直接编辑数组后重新构建。

```bash
FTC_GALLERY=openvsx    node scripts/build-all.mjs   # 只用 Open VSX
FTC_GALLERY=microsoft  node scripts/build-all.mjs   # 只用微软
FTC_GALLERY=https://your.gallery.com node scripts/build-all.mjs
FTC_GALLERY=none       node scripts/build-all.mjs   # 禁用市场
```

实测：微软正常时列表从微软加载；阻断微软后 SW 自动回退 Open VSX，列表照常显示；全部失败返回空结果，VS Code 不崩。

主题文件（含所有深色/浅色主题）做了全量预缓存（813 个文件），断网后切内置主题也能用；从市场新装的主题会在联网时进运行时缓存。

### 线上插件市场安装 + 本地 VSIX 上传

> 入口页点「插件管理」，或直接访问 `/extensions.html`。

纯静态 `web-standalone` 产物里，VS Code 原生的 gallery 安装服务和 `Install from VSIX` 命令**不可用**（实测点 Install 一直卡在 Installing、连下载请求都不发，命令面板也搜不到该命令）；微软官方市场 CDN 又只对 `vscode.dev` / `github.dev` / localhost 放行 CORS，自建域名直连下载 VSIX 会被拦。所以本项目自己实现了完整安装链路，不依赖任何后端：

| 步骤 | 实现 |
|---|---|
| 线上市场 | Open VSX REST API `/-/search?query=...`（CORS `*`），拿 `files.download` 直连下载 VSIX |
| 本地来源 | `<input type="file" accept=".vsix">` / 拖拽，读 `File.arrayBuffer()` |
| 解包 | 浏览器内解析 ZIP + `DecompressionStream('deflate-raw')`，无需第三方库 |
| 校验 | 读 `extension/package.json`，判断 `browser` 入口 / 纯声明式扩展，标记 Web 兼容性 |
| 存储 | 扩展文件写入 Cache Storage `ftc-user-ext-v1`，虚拟同源路径 `/__ftc_ext__/<id>/...` |
| 清单 | `localStorage['ftc.installedExtensions']` 存 id / 版本 / 来源 / 兼容性 |
| 注册 | `build-pwa.mjs` 注入的同步启动脚本把清单合并进 `additionalBuiltinExtensions` |
| 提供 | Service Worker 拦截 `/__ftc_ext__/` 从 Cache 返回，WebWorker 扩展宿主加载并运行 |

**使用流程**：插件管理页 → 线上市场搜索点「安装」，或切到「本地 VSIX 上传」选/拖 `.vsix` → 回到入口页**重新打开 VS Code Web**（扩展在启动时注册，必须重开）→ 命令面板即可运行新扩展贡献的命令。已安装面板可卸载。

市场源在 `config.json` 的 `extensionMarketplace` 配置：

```json
{
  "name": "Open VSX",
  "searchUrl": "https://open-vsx.org/api/-/search",
  "apiBase": "https://open-vsx.org/api",
  "itemUrlTemplate": "https://open-vsx.org/extension/{namespace}/{name}"
}
```

微软官方市场仍是 VS Code 内置扩展视图的**浏览主源**（`galleries` 第一项），Open VSX 为故障转移备源；实际下载安装走 `extensionMarketplace`，两者职责分开。

**Web 扩展代码格式（重要）**：VS Code 1.149 的 WebWorker 扩展宿主是 CommonJS 风格，提供 `require` / `exports`，**没有 AMD 的 `define()`**。入口必须写成 `const vscode = require('vscode'); exports.activate = ...`；写成 `define([...])` 会报 `define is not a function`——命令虽出现在面板里，执行即报 `Command ... resulted in an error`。项目自带的 `extensions/hello-world` 已按此格式修正。

**COEP 用 `credentialless` 而非 `require-corp`**：`require-corp` 会拦掉跨源市场图标 / VSIX 资源（`ERR_BLOCKED_BY_RESPONSE.NotSameOriginAfterDefaultedToSameOriginByCoep`）；`credentialless` 保住 `crossOriginIsolated: true`，同时允许 Open VSX 的 CORS 直连。`app/_headers`、`scripts/serve.mjs` 均已按此配置，SW 升级时会保留 `ftc-user-ext-v1`，不会清掉用户已安装的插件。

用户安装的扩展存在浏览器本地，离线也能加载；清除站点数据会一并移除。

### 内置扩展视图里的 Install 按钮也能用

`web-standalone` 在 Web 环境下把扩展标成 `install-other-server`，Install 按钮带 `disabled` / `aria-disabled="true"`，点击**不会发起任何下载请求**——这是产物本身的限制，换 `extensionsGallery` 配置也改不了；微软市场 CDN 又只对 `vscode.dev` / `github.dev` / localhost 放行 CORS，自建域名无法逐文件下载。

`app/gallery-bridge.js` 在 workbench 页面层接管这个按钮：

1. 移除 `disabled`，按 `.monaco-list-row[data-extension-id]` 拿到扩展 id
2. 用 Open VSX REST `https://open-vsx.org/api/{publisher}/{name}` 精确取详情与 `files.download`（CORS `*`）
3. 下载 VSIX 交给 `FTCExt` 解包 / 存储 / 注册
4. 弹出「已安装 …，重新打开 VS Code Web 后生效」，并提供重新打开按钮

所以**内置扩展视图里点 Install 现在真的会下载并安装**，与插件管理页走同一套链路。限制：微软专有扩展（如 `ms-python.python`）在 Open VSX 没有对应条目，会提示去插件管理页搜索同类插件或上传本地 `.vsix`；只有 `main` 的 Node 扩展能安装但不会在 Web 宿主里运行。

#### 一行只保留一个 Install 按钮（v13 修复）

VS Code 每一行会同时渲染 **1 个正常 `.install` 按钮 + 3 个 `.install-other-server` 变体**（还有 installing / 下拉），它们的 `aria-label` 都是 `"Install"`。早期版本把**所有**变体的 `disabled` / `aria-disabled` 清掉，导致原本隐藏的变体全部显示出来（8 行冒出 32 个按钮）。现在 `patch()` 按行处理：

- 只保留 1 个主按钮并打 `data-ftc-bridge`，其余变体打 `data-ftc-dup`，由注入的 CSS `display:none !important` 隐藏；
- 状态切换幂等（`data-ftc-state`），避免 `MutationObserver` 自触发死循环；
- `verify-gallery-bridge.cjs` 与 `verify-extension-ui.cjs` 都固化了「每行可见 Install 按钮严格为 1」的回归检查。

#### 为什么 Installed 分区里看不到装好的插件

项目安装器把扩展注册为 **`additionalBuiltinExtensions`（内置扩展）**，不是 VS Code 原生用户扩展存储，所以内置扩展视图的 `Installed` 分区计数恒为 0——这是机制限制，不是安装失败。为免困惑，现在提供三处即时反馈：

- 扩展视图顶部注入 **「BuildIn」可折叠分区**，与下面 `Installed` / `Popular` / `Recommended` 完全同款：原生 `pane-header`（28px、折叠箭头）+ 右侧蓝色圆形计数徽章，下面用原生 `monaco-list-row` / `extension-list-item` 列表行逐行展示每个已安装扩展（图标、名称、版本、描述、发布者 id、`管理` 按钮）；
- 已安装扩展在市场列表里的按钮变成绿色 **「Installed ✓」**；
- 安装完成的 toast 明确说明这一点，并指向「插件管理 → 已安装」。

真实安装清单以 **`插件管理 → 已安装`** 为准；重新打开 VS Code Web 后扩展由启动脚本注入并运行。

#### BuildIn 分区（v14）

用户反馈 v13 的蓝色说明框与原生扩展视图不协调，因此改成 VS Code 原生风格的分区：

- 标题按反馈固定为 **`BuildIn`**，右侧用原生 `count-badge-wrapper > monaco-count-badge` 显示插件数量（蓝色圆形数字，与 `Installed 0` 一致）；可点击折叠 / 展开；
- 每一行复刻原生扩展行 DOM 骨架（`.icon-container` → `.details` → `.header-container` / `.description` / `.footer`），由注入 CSS 把虚拟列表的绝对定位改成普通文档流（行高 72px）；
- 按反馈**底部不再显示「Web 可用 / 可能无法运行」标记**（顺带解决了它把 `publisher-container` 撑到 49px、溢出 footer 造成的文字挤压，现为 24px）；
- 分区插在搜索框之后、原生 SplitView 之前，不侵入 VS Code 绝对定位的 pane 布局；`data-sig` 幂等，避免 `MutationObserver` 自触发。

#### BuildIn 视觉收尾（v15 + v16）

用户连续反馈「图标不需要，换了主题之后，数字底色没有了」，以及「搜索的时候 BuildIn 栏不用显示 / BuildIn 栏目后下面需要有分隔线 / 栏目底色要也要和下面保持一致」。

- **v15**：去掉标题左侧多余的 `.icon codicon`（原生分区该图标本身 `display:none`，多出来会让标题不对齐）；计数徽章不再只靠 inline `var(--vscode-badge-background)`，改由注入 CSS 用 `background-color: var(..., #4d4d4d) !important` 搭配 `color` / `border` 兜底 —— 模拟主题变量失效后底色仍为 `rgb(77,77,77)`，不会消失；
- **v16 · 搜索态隐藏**：VS Code 扩展搜索框是 Monaco editor（**不是 `<input>`**），输入文字落在 `.suggest-input-container .view-lines` 的 `textContent` 里（未搜索 `""`、输入 `"gitlens"`、清空回 `""`）。`isSearching()` 读这个信号，搜索态把 BuildIn 分区设为 `display:none`，清空搜索后自动恢复（原生 `Installed` / `Popular` 此时也换回普通分区）；
- **v16 · 底部分隔线（v18 已被取代）**：当时给 `#ftc-builtin-pane` 补 `border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, ...)`（实测 `1px rgb(240,241,242)`）作为与 `Installed` 的边界，并删掉 header 上重复的 `border-top`。深色主题下这条整宽线明显比其它栏目亮，v18 已彻底移除，改为复刻原生 `.pane-header::before` 机制；
- **v16 · 底色一致**：实测 `BuildIn` / `Installed` / `Popular` 三个 `.pane-header` 计算值均为 `rgb(250,250,253)`，但静态 `var()` 在换主题时可能跟不上原生。`syncNativeHeaderBg()` 每次 patch 读取下方原生 `.pane-header` 的 computed `backgroundColor` 写到 BuildIn header，任何主题下强制一致；
- 验证脚本 `verify-extension-ui.cjs` 相应重排：搜索态检查按钮与「搜索隐藏」→ 清空搜索 → 检查「恢复 / 分隔线 / 底色」，避免隐藏后原有 BuildIn 断言误判。

#### Markdown 预览空白 / beacon 报错 / BuildIn 视觉对齐（v17）

用户反馈「markdown 文本预览没显示，加载 `beacon.min.js` 失败」，以及深色主题下 **BuildIn 展开箭头缩进**、**展开后列表区域底色**与原生分区不一致。

**根因：`pre/index.html` 的 CSP sha256 锁死了内联引导脚本。** webview 外层 iframe 用

```
default-src 'none'; script-src 'sha256-97WXP4i2DCe9NvOvmdswZ6mW9H6FFmvxaldj0ljQcrs=' 'self'; ...
```

白名单锁定内联 module 脚本。早期为让 webview 在同源地址下工作打过「同源放行补丁」（条件加上 `|| location.origin === parentOrigin`），**改了脚本内容却没同步 hash** → 浏览器以 `Executing inline script violates CSP` 拒绝执行整段引导脚本 → 所有 webview 空白（Markdown 预览、扩展详情页都是）。本地无 Cloudflare 注入也 100% 复现，证明与网络无关。

**beacon 是噪音不是根因。** Cloudflare Web Analytics 自动往每个 HTML 注入 `static.cloudflareinsights.com/beacon.min.js`（带 SRI），被 `pre/index.html` 的严格 CSP 拦下，控制台报「加载这个文件失败了」——用户看到的就是这条。主文档 `index.html` 无 CSP meta，不受影响。

修复（`install-web.mjs`）：

- 打完同源放行补丁后**重算内联脚本 SHA-256 并写回 CSP meta**（每次构建幂等），最终 hash `xnNB22P4beRGSc5XlWJ1VmYioaHY9j9dsnfMcqDwYTg=` 与脚本内容一致；
- **所有带 CSP meta 的 iframe HTML 统一放行**，不止 `pre/index.html`，还有 `taskProgress.html`、`webWorkerExtensionHostIframe.html`：`script-src` 加 `https://static.cloudflareinsights.com`，`connect-src` 必须含 `'self'`；
- **`connect-src 'self'` 是关键**：Cloudflare RUM beacon 上报到**同源** `/cdn-cgi/rum?`，不是 `cloudflareinsights.com`。第一次只放行官方域名，线上验证抓到 `Connecting to '.../cdn-cgi/rum?' violates CSP`；
- **webview 内容 CSP 也要改**：`fake.html` 同样被注入 beacon，而 `pre/index.html` 的 `toContentHtml()` 会原样保留扩展自带的内容 CSP（markdown 预览只有 `default-src 'none'`、无 `connect-src`）→ 上报仍被拦。patch `toContentHtml()` 给内容 CSP 补 `connect-src 'self' ...`，一处覆盖所有 webview；该 patch 改了内联脚本，hash 由构建脚本自动重算；
- 线上实测 Markdown 预览标题 / 加粗 / 列表全部渲染，CSP 相关 console 报错归零。

**BuildIn 视觉对齐（`gallery-bridge.js`）**：深色主题实测 BuildIn twisty 在 `x=53`、标题 `x=73`，原生在 `x=59` / `x=77`；展开后 BuildIn 行区域透出 sidebar 的 `rgb(255,255,255)`，而原生 `.pane` 有实底色（浅色 `rgb(250,250,253)` / 深色 `rgb(24,24,24)`）。

- twisty `margin-right` 从 `4px` 对齐为原生的 `2px`；`margin-left` 用**运行时位置差逐像素补偿** —— `syncNativeStyles()` 量原生 twisty 的 `getBoundingClientRect().left`，补偿值收敛后不再写 DOM（不触发 `MutationObserver` 自循环）。不写死 px，任意主题 / 缩放 / VS Code 版本都不会再错位；
- 整块 `#ftc-builtin-pane` 底色运行时从原生 `.pane` 的 computed 实色同步，header 另用原生 `.pane-header` 实色，body / row 透明 → 展开后列表区域与原生完全一致；
- 同步放在 DOM 重建**之后**执行，且主题切换时（清单签名不变）也重新执行；`SW_SALT` 最终升到 `v18-native-divider-pseudo`。注意 `build-pwa.mjs` 的版本哈希只用 VS Code **文件名列表**、不算内容，改 CSP / 内联脚本内容不会换缓存版本 —— 每轮产物内容变更都必须手动升 `SW_SALT`，否则线上浏览器一直用旧缓存。

验证脚本新增 `checkAlign()`：默认主题 + `Ctrl+K Ctrl+T` 切 `Dark Modern` 后各量一轮（twisty / title x、整块底色、行区域有效底色、header 底色），并覆盖 CSP hash 一致性、beacon 域名放行、Markdown 预览真实渲染、控制台无 CSP 报错。注意主题选择器必须用 `Ctrl+K Ctrl+T` 直开内置列表；经命令面板中转会触发 "Searching for themes..." 异步市场搜索，列表未加载就回车会落空。

> BuildIn 里的扩展是项目安装器注册的 `additionalBuiltinExtensions`，`Installed` 计数恒为 0、`@builtin` 也搜不到它们，原生扩展详情页没有对应的数据行可点；按反馈内建插件不做详情页。

#### BuildIn 底部分隔线改用原生机制（v18）

用户反馈深色主题下「BuildIn 底部分隔线和其他栏目不一样」。实测原生分区**根本不用 border**，而是每个 `.pane-header::before` 画一条线：`content:''; position:absolute; top:0; left:4px; right:4px; height:1px; background:var(--vscode-sideBarSectionHeader-border)`，并且**第一个分区的 `::before` 是 `display:none`**（折叠态下 Installed 上方无线，Popular / Recommended 上方有线）。深色主题实测线色 `rgb(43,43,43)`、浅色 `rgb(240,241,242)`。

v16 给整块 `#ftc-builtin-pane` 补的 `border-top` + `border-bottom` 是**整宽**的（没有 4px 内缩），又和原生 header 的线叠在一起形成双线，深色主题下明显更亮更粗 —— 这就是「不一样」的根源。

修复：

- 彻底去掉 pane 的上下 border；BuildIn header 的 `::before` 按原生规则设为 `display:none`（它是视图里第一个分区，上方无线）；
- 运行时 `syncNativeStyles()` 给**紧邻 BuildIn 的第一个原生 header** 加 `.ftc-first-after-buildin`，用 `!important` 让它自己的 `::before` 显示。线由原生元素按原生样式绘制，颜色 / 粗细 / 4px 内缩 100% 一致，也不会再叠双线；
- 只在归属变化时改 class，避免每轮同步反复重绘。

验证脚本抽出 `measureDivider()` / `checkDivider()`，默认主题与 `Dark Modern` 各验一轮：pane 无 border、BuildIn 顶部线隐藏、下方线由原生伪元素绘制、线与其它分区的 `height` / `backgroundColor` / `left` / `right` 完全一致。本地与线上均 **52/52 PASS**。

#### 名称与图标显示（v13 修复）

VS Code 扩展的 `package.json` 常把 `displayName` / `description` 写成 `%some.key%` **NLS 占位符**（真实文案在 `package.nls.json`），早期安装器直接把占位符写进清单，于是 GitLens 显示成 `%gitlens.displayName%`；已安装列表的图标则是一个 `visibility:hidden` 的空方块。现在：

- 解包时解析 `package.nls.json`（回退 `package.nls.en.json`），把 `%key%` 换成真实文案，未命中时回退到市场元数据 / `name`；
- `package.json` 的 `icon` 相对路径映射成同源虚拟 URL `/__ftc_ext__/<id>/images/...`，由 SW 从 Cache Storage 提供（离线可用、不受 COEP 跨源限制），实测 `naturalWidth=128`；
- 图标加载失败时依次回退到市场图标、首字母占位块，绝不留空白；
- **`FTCExt.repairMetadata()`** 在页面初始化时从 Cache Storage 里已存的 `package.json` / `package.nls.json` 重新解析并回写清单——**用户之前装好的插件无需卸载重装**，刷新一次就能看到正确名称与图标；
- SW 对任意 404 / SPA fallback HTML 形态的可选 `package.nls*.json` 统一返回 `200 {}`（用 `[.]` 字符类正则，避免模板字符串吞掉反斜杠），控制台不再刷 404 噪音。

## 一键发布到 Cloudflare（Workers Static Assets）

纯静态托管，**静态资源请求免费且不限量**，不消耗 Worker 脚本额度。官方推荐新项目用 Workers 而非 Pages。

### 一次性准备

```bash
npm install                 # 安装 wrangler（已写入 devDependencies）
```

认证二选一：

- **API Token（推荐，可脚本化）**：把 `.env.example` 复制为 `.env`，填 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`。Token 模板选 "Edit Cloudflare Workers"；Account ID 在 Dashboard 右侧栏，或 `npm run cf:whoami`。
- **浏览器登录**：`npm run cf:login`。
- **设备授权登录（本机必须用它）**：`npm run cf:login:device`。wrangler 的 OAuth 回调端口写死为 **8976**，而 Windows 把 `8948–9047` 划为 TCP 排除端口，普通 `wrangler login` 会直接报 `EACCES: permission denied ::1:8976`；`--callback-port` 只改本地监听端口、不改授权页跳转地址（源码明确提示），所以也绕不过去。`--device` 走设备授权流，完全不需要本地回调服务器：终端给出网址 + 验证码，在浏览器打开确认即可。登录后凭证写在 `~/.wrangler/config/default.toml`，`deploy.mjs` 会复用其中的 OAuth token 调 API 自动探测域名，且不会把空的 API Token 环境变量传给 `wrangler deploy`（避免覆盖 OAuth 凭证）。

### 当前线上部署

| 项 | 值 |
|---|---|
| 自定义域名 | `https://vs.toolcode.site/` |
| VS Code Web | `https://vs.toolcode.site/vscode/index.html` |
| 插件管理 | `https://vs.toolcode.site/extensions.html` |
| Worker | `fuckthecode` |
| Zone | `toolcode.site`（NS 托管在 Cloudflare） |
| 绑定 | `wrangler.json` 的 `routes` → `custom_domain: true` |
| 当前版本 | `a54420f7-07d9-413d-b123-03137cc1004e`（v18） |

配置自定义域名：域名的 Zone 必须在同一 Cloudflare 账号且 NS 指向 Cloudflare；在 `wrangler.json` 加 `routes: [{ "pattern": "vs.toolcode.site", "custom_domain": true }]`，把 `deploy.config.json` 的 `baseUrl` 填成完整 https 地址，再 `npm run deploy`。wrangler 自动创建 DNS 记录并签发证书（输出会显示 `vs.toolcode.site (custom domain)`），证书首次生效可能要几分钟。

> 配了 `routes` 后 `workers.dev` 路由会被禁用，这是有意的：产物资源 URL 写死为自定义域名，从 `workers.dev` 访问会因 `CORP: same-origin` / `COEP: credentialless` 全部加载失败。**只通过自定义域名访问**。

### 发布

```bash
npm run deploy
```

脚本自动完成：

1. **确定最终域名**：读 `deploy.config.json` 的 `baseUrl`；留空则通过 Cloudflare API 探测 `https://<worker-name>.<subdomain>.workers.dev` 并写回配置（没有 `.env` 时改用 wrangler 本地 OAuth 凭证调 API）。用自定义域名就手动填 `baseUrl`。
2. **用 `FTC_BASE_URL=<域名>/vscode` 重新构建产物**（资源 URL 写死，换域名必须重建）。
3. **校验**：`web/_headers` 含 COOP/COEP、产物 URL 与部署域名一致。
4. **`wrangler deploy`** 上传 `web/`（2681 个文件、约 199MB）；增量部署只上传变更文件。

输出：

```
入口页     : https://vs.toolcode.site/
VS Code Web: https://vs.toolcode.site/vscode/index.html
```

### GitHub Actions 自动构建部署（推荐）

代码与构建统一走 GitHub：**本地只改源码并 push，需要上线时手动触发流水线生成产物并更新 Cloudflare**。`web/`（约 198MB 构建产物）已在 `.gitignore` 排除，绝不入库。

**首次配置（一次性）**

1. 把仓库推到 GitHub，默认分支 `main`。
2. 仓库 **Settings → Environments → 新建名为 `CLOUDFLARE_ACCOUNT_ID` 的 Environment → Environment secrets → Add secret**，添加两个：

   | Secret | 值 | 来源 |
   |---|---|---|
   | `CLOUDFLARE_API_TOKEN` | Cloudflare API Token | Dashboard → My Profile → API Tokens → Create Token，模板 **Edit Cloudflare Workers**（权限 `Account > Workers Scripts > Edit`、`Account > Account Settings > Read`） |
   | `CLOUDFLARE_ACCOUNT_ID` | 账号 ID | Dashboard 右侧栏，或本地 `npm run cf:whoami` |

   workflow 的 job 声明了 `environment: CLOUDFLARE_ACCOUNT_ID`，只读取该环境的 secret。两个都必填；缺任意一个，流水线会在构建前直接报「缺少 Cloudflare 凭证」并退出。

   > 注意：不要配到 **Settings → Secrets and variables → Actions** 的仓库级 secret，workflow 不会读取那里；必须放在上面这个 Environment 里。

**触发方式**

- **仅手动触发**：GitHub 仓库 **Actions → Build & Deploy to Cloudflare → Run workflow**。`git push origin main` 只更新代码，**不会**自动部署。
- 并发部署排队（`concurrency` group），不会两个手动触发同时上传同一 Worker。
- 改完代码后需要上线时，手动跑一次流水线；或告诉我，我帮你触发。

**流水线做什么**

```
actions/checkout → setup-node 22 → npm ci → 校验 secrets → npm run deploy
```

`npm run deploy` 在 CI 里与本地完全一致：读 `deploy.config.json` 的 `baseUrl` → 用该域名重建静态产物（下载 68MB VS Code Web 预编译包、解包约 200MB、生成 `web/`）→ 校验 COOP/COEP 头与产物 URL → `wrangler deploy` 上传。构建脚本只用 `curl` + Node 自带解压，在 `ubuntu-latest` 上可直接运行。

**日常工作流**

```bash
# 改源码：app/、scripts/、extensions/、icons/、配置
git add -A && git commit -m "..." && git push
# 仅更新代码，不会自动部署
# 需要上线时：Actions → Build & Deploy to Cloudflare → Run workflow
# 到 Actions 页面看日志，成功后线上已更新
```

本地仍可 `npm run serve` 预览，但**线上以 CI 产物为准**；本地手动 `npm run deploy` 会绕过 Git 版本记录，且产物 URL 可能被写回 `127.0.0.1`，一般不需要。

**换域名**：改 `deploy.config.json` 的 `baseUrl`（必要时同步 `wrangler.json` 的 `routes`），commit 并 push —— 流水线会用新域名重建产物，因为资源 URL 是构建时写死的。

**回滚**：Cloudflare Dashboard → Workers & Pages → `fuckthecode` → Deployments，选历史 Version 回滚；或 `npx wrangler rollback`。

### 辅助命令

```bash
npm run deploy:probe     # 只探测并写入部署域名，不构建不部署
npm run cf:dev           # 本地用 wrangler dev 模拟 Cloudflare（固定 30081，避开 Windows 排除端口 8787）
npm run cf:whoami        # 查账号 / Account ID
npm run cf:login:device  # 设备授权登录（本机用这个）
node scripts/deploy.mjs --skip-build   # 产物已按目标域名构建过时跳过重建
node scripts/deploy.mjs --dry-run      # 只做 wrangler dry-run，不上传
```

### 配置说明

- **`app/_headers` → `web/_headers`**：给所有响应加 `Cross-Origin-Opener-Policy: same-origin`、`Cross-Origin-Embedder-Policy: credentialless`、`Cross-Origin-Resource-Policy: same-origin`。缺了这些头 `crossOriginIsolated` 为 false，语言服务全废。
- **`html_handling: "none"`**：默认设置会把 `/vscode/index.html` **307 重定向**到 `/vscode/`，重定向响应可能丢 COOP/COEP。禁用后 `/index.html`、`/vscode/index.html` 都直接 200。
- **`not_found_handling: "single-page-application"`**：让 `/` 返回 `index.html`（200，无重定向）。
- **`app/.assetsignore`**：排除 `vscode/index.original.html` 等构建中间文件。
- **免费版限制**：单文件 25 MiB、每版本 20,000 文件。当前最大文件 **24.57 MiB**、2681 文件，**刚好卡在单文件限制内**。升级 VS Code 版本后要复查，超了就得拆分或压缩。
- **Cloudflare SPA fallback 的副作用**：`not_found_handling: "single-page-application"` 会把不存在的路径（如 `package.nls.json`、`/__ftc_ext__/...`）返回 `index.html`（200 `text/html`），本地服务则是 404。VS Code 会把这些 HTML 当 JSON / JS 解析，报 `Unexpected token '<'`。SW 已把「非 `.html` 资源却返回 `text/html`」转成 404（可选的 `package.nls.json` 返回空 `{}`），`/__ftc_ext__/` 由 SW 直接从 Cache Storage 提供，不落到 fallback。
- **SW 先激活再预缓存**：`install` 只做 `skipWaiting()`，`activate` 先 `clients.claim()` 再后台分批预缓存（每批 40 个、单个 15s 超时）。否则 953 个预缓存资源从 CDN 拉取会让 SW 卡在 `installing` 几十秒，页面无人接管，`/__ftc_ext__/` 虚拟路径拦截失效——本地快所以看不出来，线上首次部署实测卡了 60s+。

### 已验证

- `wrangler deploy --dry-run` 通过（读取 2677 个资源文件）；`wrangler dev` 下实测所有响应带 COOP/COEP、`/vscode/index.html` 200 无重定向、24.5MB 主 JS 完整、`crossOriginIsolated: true`、workbench 渲染、TS 诊断与补全正常、零 4xx、零扩展宿主崩溃。
- **真实部署（2026-12-05）**：首次上传 2062 个文件（437 秒）到 `fuckthecode.zhoutian909.workers.dev`；切到自定义域名后增量上传 3 个文件（26 秒），Custom Domain `vs.toolcode.site` 绑定成功、证书已签发（`enabled: true`）。公网抓取 `https://vs.toolcode.site/` 得到双模式入口页，抓取 `/vscode/index.html` 得到完整 VS Code Web 欢迎页。
- 本机网络注意：本机代理 `127.0.0.1:12532` 对 `*.workers.dev` / `vs.toolcode.site` 曾返回 `502 CONNECT tunnel failed`，本地 DNS 也一度解析不到新域名。这是**本机出口**问题，不是 Cloudflare 部署问题（公网抓取已实证可访问）。后续直连已恢复，可用 `curl --noproxy '*' -I https://vs.toolcode.site/` 复查。
- **内置扩展视图桥接（2026-12-05）**：`FTC_BASE_ORIGIN=https://vs.toolcode.site node scripts/verify-gallery-bridge.cjs` 实测 **6/6 PASS**（Install 按钮不再 disabled、点击完成 VSIX 下载解包、写入用户清单、重新打开后注入 `additionalBuiltinExtensions`、无致命错误）；同时线上全链路回归 `verify-extension-install.cjs` **13/13 PASS**。本地同样 6/6 + 13/13。
- **线上插件安装端到端（2026-12-05）**：`FTC_BASE_ORIGIN=https://vs.toolcode.site node scripts/verify-extension-install.cjs` 实测 **13/13 PASS** —— Open VSX REST 搜索、VSIX 下载解包安装、本地 `.vsix` 上传、Cache Storage 虚拟路径、workbench 注入 `additionalBuiltinExtensions`、SW 提供虚拟资源 200、扩展命令执行并弹出通知、`crossOriginIsolated: true`、无 `Code: 81`。
- **UI 修复回归（2026-12-05，v13 + v14 + v15 + v16）**：`verify-extension-ui.cjs` 本地 / 线上均 **25/25 PASS** —— NLS 名称解析、本地同源图标真实加载、旧清单无需重装就地修补、每行仅 1 个 Install 按钮、`Installed ✓` 状态、`BuildIn` 原生分区（标题 / 数字徽章 / 无标题图标 / 换主题变量失效后徽章底色不消失 / 72px 列表行 / 折叠交互 / 无 Web 标记 / footer 不溢出）、**搜索时 BuildIn 隐藏、清空后恢复、底部有分隔线、header 底色与下方原生分区一致**；`verify-gallery-bridge.cjs` **7/7 PASS**、`verify-extension-install.cjs` **13/13 PASS**。线上合计 **45/45 PASS**。
- `npm run deploy` 部署 Version `389ff46b-01a9-4f54-85dd-2d596e7d0669`（v16），增量上传 2 个文件（`gallery-bridge.js` / `sw.js`），SW 缓存版本 `ftc-c32c8b2c`。历史版本：v14 `e565de01-3bc3-4fa3-88e3-9b39916139ae`（`ftc-668758d1`）、v15 去掉标题图标并给徽章底色加 fallback。
- **v17 修复回归（2026-12-05）**：`verify-extension-ui.cjs` 本地 / 线上均 **45/45 PASS** —— 除原有 v16 全部断言外，新增 webview CSP sha256 一致性、同源放行补丁、beacon 脚本域名 / `connect-src 'self'` / 其它 iframe HTML 放行、Markdown 预览真实渲染（标题 / 加粗 / 列表）、控制台零 CSP 报错、**默认与 Dark Modern 深色主题下** BuildIn twisty / title 的 x 坐标（59 / 77）、整块底色（浅色 `rgb(250,250,253)` / 深色 `rgb(24,24,24)`）、展开后行区域有效底色、header 底色全部与原生一致。
- `npm run deploy` 部署 Version `aa109ccb-1ef7-4771-9173-273f7c5fac17`（v17 最终），SW 缓存版本 `ftc-3f596085`。中途版本：`60fc847f-...`（v17 初版）、`c50f2433-...`（v17b 同源上报）。OAuth 刷新曾因 `dash.cloudflare.com` 连接超时失败一次，`node scripts/deploy.mjs --skip-build` 重试即成功（偶发网络抖动，非凭证失效）。
- **v18 分隔线回归（2026-12-05）**：用户反馈深色主题下 BuildIn 底部分隔线比其它栏目亮。定位到原生用 `.pane-header::before`（1px / 4px 内缩 / 首分区隐藏）而非 border，v16 的整宽双线是根源。改为去掉 border + 运行时让紧邻的原生 header 显示自己的伪元素。`verify-extension-ui.cjs` 扩到 **52/52 PASS**（新增 `measureDivider` / `checkDivider`，默认 + 深色双主题各一轮），折叠态截图目视三条线完全一致。
- `npm run deploy` 部署 Version `a54420f7-07d9-413d-b123-03137cc1004e`（v18），SW 缓存版本 `ftc-768bf6b8`，增量上传 2 文件（`gallery-bridge.js` / `sw.js`）。

### 注意

- **部署后本地 `npm run serve`（30080）的产物 URL 已被改成线上域名**，本地要继续用得跑 `node scripts/build-all.mjs` 重建回本地地址。
- 换域名必须重新 `npm run deploy`（脚本会重建）。
- 首次访问需联网一次安装 Service Worker；之后离线可用。
- 本地静态服务器开着也能部署：`build-pwa.mjs` 清理 `web/` 时遇到文件占用会跳过并直接覆盖，不会中断构建。

## JS / TS 语言服务（IntelliSense）

VS Code Web 自带 `typescript-language-features`，`browser` 入口 + `tsserver.web.js` 跑在浏览器 Web Worker 里，纯静态部署也能用。Edge 实测（1.149.0）：

| 能力 | 联网 PWA | 断网但不刷新页面 | 断网后重新打开页面 |
|---|---|---|---|
| 语法高亮 | ✅ | ✅ | ✅ |
| 类型诊断（红色波浪线） | ✅ | ✅ | ❌ |
| IntelliSense 补全 | ✅ 带类型签名 | ✅ 带类型签名 | ⚠️ 仅词法补全 |
| Hover 类型 / 错误提示 | ✅ | ✅ | ❌ |
| 跳转定义（F12 / Ctrl+Click） | ✅ | ✅ | ❌ |
| 状态栏错误/警告计数 | ✅ | ✅ | ❌ |

实测样例：输入 `const num: number = "hello";` → 状态栏 `1 0`、Hover 显示 `Type 'string' is not assignable to type 'number'.ts(2322)`、F12 跳到 `lib.es5.d.ts` 的 `Number.toFixed` 定义；断网后继续输入 `const bad: string = 42;` 错误数变 `2 0`，补全仍给出 `const bad: string`。

**为什么断网重新打开会退化**：Chrome 对「由 Service Worker 从 Cache API 提供的导航文档」给出不同的跨源隔离上下文，tsserver 起不来。SW 已改成**网络优先、断网才回退缓存**——联网时导航走真实响应，IntelliSense 完整；断网重新打开时页面能开、编辑器能用，但语言服务受限。**保持标签页不刷新即可继续用完整语言服务。**

### 让语言服务跑起来的三个关键修复

1. **扩展宿主端点同源化**：`install-web.mjs` 把 `webEndpointUrlTemplate` / `webEndpointUrl` / `webviewContentExternalBaseUrlTemplate` 覆盖为同源地址。默认值指向 `https://{{uuid}}.vscode-cdn.net/...`，本地静态部署不可达，导致 iframe 加载失败 → `LocalWebWorker Code: 81`。
2. **GNU longname 解压**：官方 tar 包有 155 个长文件名条目（`lib.*.d.ts`、各语言诊断消息、TextMate worker）。`untarGz()` 现在处理 `type 'L'`；早期版本跳过它们，文件名被截断成 100 字节残片，TextMate worker 404、TS 标准库缺失。缓存 stamp 带 `|untar-v2-longname`，旧产物会自动重新解压，且复制后做差集清理删掉残留的截断文件。
3. **SW 导航网络优先**：见上。另外缓存版本把产物清单纳入 hash，产物更新会让浏览器换缓存；预缓存 953 个资源，含 126 个语言服务文件 + 3 个扩展宿主/worker 文件。

## 放 web 插件

把插件目录放进 `extensions/`，支持两种布局：

```
extensions/hello-world/package.json           # 扁平（项目自带示例）
extensions/publisher.hello-world/package.json # 发布者前缀
```

**只有带 `browser` 入口的扩展才能在离线模式运行。**

```json
{
  "name": "hello-world",
  "publisher": "ftc-sample",
  "browser": "./dist/web/extension.js",
  "contributes": { "commands": [...] }
}
```

没有 `browser` 的插件（只有 `main`）会被构建脚本跳过。纯声明式扩展（主题、语法高亮、代码片段，只有 `contributes`）也能用。

构建脚本把插件复制进 `web/extensions/`，注册到 `additionalBuiltinExtensions`，并把插件文件加入 SW 预缓存清单——**离线时插件文件已在本地，能正常加载运行**。项目自带 `extensions/hello-world`，联网/离线都可以在命令面板运行 `FTC: Say Hello` 验证。

**入口文件必须是 CommonJS，不是 AMD**（VS Code 1.149 WebWorker 宿主提供 `require` / `exports`，没有 `define`）：

```js
"use strict";
const vscode = require("vscode");
exports.activate = function (context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("myExt.hello", function () {
      vscode.window.showInformationMessage("Hello from web extension!");
    })
  );
};
```

```bash
node scripts/make-icons.mjs   # 只需一次
node scripts/build-pwa.mjs    # 单独重打包（不重新下载 VS Code）
```

## 远程模式配置

优先级：**浏览器本地配置 > config.json**。

改 `config.json` 的 `remote` 后重新 `node scripts/build-pwa.mjs`；或打开入口页点「配置远程地址」，存在浏览器 localStorage，不写进配置文件。token 会以 `?token=xxx` 附加到远程 URL（code-server 的 `--auth=token` 模式）；密码登录模式留空。

自建 code-server 的 Docker 配置见 `server/docker-compose.yml`，反代示例见 `server/Caddyfile.example`。

## 离线能力边界

| 能力 | 离线模式（VS Code Web） | 远程模式（code-server） |
|---|---|---|
| 代码编辑、语法高亮 | ✅ | ✅ |
| Web 扩展（`browser` 入口） | ✅ 预缓存后可用 | ✅ |
| 主题、语法、片段 | ✅ | ✅ |
| 内置 JSON/CSS/HTML 语言服务 | ✅ 以 web 扩展形式运行 | ✅ |
| JS/TS 诊断、补全、Hover、跳转 | ✅ 保持页面不刷新；重新导航后受限 | ✅ |
| 终端 | ❌ 浏览器里没有 shell | ✅ |
| 编译/构建 | ❌ 无后端进程 | ✅ |
| Node 扩展（只有 `main`） | ❌ web 宿主不认 | ✅ |
| 打开本地文件夹 | ✅ File System Access API，需授权 | 服务端路径 |
| 文件持久化 | 浏览器本地（IndexedDB / 用户授权的目录） | 服务端磁盘 |
| 扩展市场在线搜索 / 下载 VSIX | ❌ 需联网且 Open VSX API 可达 | ✅ |
| 已安装用户扩展（含本地 VSIX） | ✅ Cache Storage 本地提供 | ✅ |

**首次联网访问很关键**：SW 用 stale-while-revalidate，访问过的资源才会进缓存。第一次打开插件、第一次加载某个语言文件之后，断网才能用。

## 数据持久化

1. **File System Access API**：`File > Open Folder` 选本地目录，直接读写磁盘（Chrome/Edge 支持最好）。
2. **浏览器沙箱**：不授权目录时文件存在 IndexedDB，清浏览器数据会丢。重要代码别只放这里。

## 发布本地部署包（GitHub Releases）

本地包供「下载解压即用」的场景，不依赖 Cloudflare。产物里的资源 URL 写死为 `http://127.0.0.1:30080/vscode`，所以必须单独构建，不能复用 Cloudflare 版本。

**自动生成（推荐）**

- `git tag v1.1.0 && git push origin v1.1.0` → 触发 `.github/workflows/release.yml`，构建本地产物并发布 Release，附带 `.tar.gz`、`.zip` 和 `SHA256SUMS.txt`。
- 或 Actions → Release Local Package → Run workflow，手动填版本号。

流水线不需要任何额外 secret，用内置的 `GITHUB_TOKEN` 发布。

**本地手动打包**

```bash
npm run build                              # 必须本地 URL 基准（默认即 30080）
FTC_RELEASE_VERSION=1.1.0 npm run pack     # 输出到 dist/
```

产出 `dist/fuckthecode-local-v1.1.0.tar.gz` 和 `.zip`。手动上传：

```bash
gh release create v1.1.0 dist/fuckthecode-local-v1.1.0.* --generate-notes
```

包结构见 `release/README.txt`。启动时优先用 Node.js，没有则回退 Python，两者都零外部依赖。

## 验证脚本

`scripts/verify-*.cjs/mjs` 用 Playwright + 系统 Edge（`channel: 'msedge'`，不下载 Chromium）做端到端验证。需要本机有 Playwright：

```bash
npm i playwright-core       # 或 playwright
node scripts/e2e-offline.cjs
node scripts/verify-ts-intellisense.cjs
node scripts/verify-extension-install.cjs
node scripts/verify-gallery-bridge.cjs
node scripts/verify-extension-ui.cjs
```

支持 `FTC_BASE_ORIGIN` 环境变量改地址。已固化：入口页/离线跳转、扩展市场多源回退、JS/TS 语言服务四项能力、**线上市场搜索 → VSIX 下载解包安装 → 本地 VSIX 上传 → workbench 注入 → 扩展命令真正执行**全链路（`verify-extension-install.cjs`，本地/线上均 13/13 PASS），**内置扩展视图 Install 按钮桥接 + 每行仅一个按钮**（`verify-gallery-bridge.cjs`，7/7 PASS），以及**插件管理页 NLS 名称 / 本地图标 / 旧清单修补 / BuildIn 分区**（`verify-extension-ui.cjs`，25/25 PASS，含搜索态隐藏 / 清空恢复 / 底部分隔线 / 底色一致）。三者均可用 `npm run verify:extensions` / `verify:gallery` / `verify:ui` 调用。

## 常见问题

**端口起不来，`EACCES: permission denied`？**
端口落在 Windows 排除范围内。用 `netsh interface ipv4 show excludedportrange protocol=tcp` 查，换 `PORT` 并**重新构建**（产物 URL 写死）。

**JS/TS 没有语法提示、补全、跳转？**
按顺序查：① 服务是否带 COOP/COEP（DevTools 里 `crossOriginIsolated === true`）；② 是否用了 `python -m http.server`；③ 控制台有没有 `LocalWebWorker Code: 81`（端点没同源化）；④ 是否断网后重新打开了页面（见语言服务表格）。

**`npm run deploy` 报无法确定部署域名？**
在 `deploy.config.json` 填 `baseUrl`，或在 `.env` 填 Token + Account ID 后先跑 `npm run deploy:probe`。

**部署后本地 30080 打开是 404 / 空白？**
`npm run deploy` 会把产物 URL 重建成线上域名。本地要继续用就跑 `node scripts/build-all.mjs` 重建回本地地址。

**插件装了但没生效？**
先确认：① 装完是否**重新打开**了 VS Code Web（扩展在启动时注册）；② `package.json` 有没有 `browser` 字段、入口文件是否真实存在；③ 入口是不是 CommonJS（`require('vscode')` + `exports.activate`），写成 AMD `define([...])` 会报 `define is not a function`；④ 只有 `main` 的 Node 扩展装了也不会在 Web 宿主里运行。插件管理页的「已安装」面板会标注 Web 兼容性。构建日志会打印静态插件的跳过原因。

**内置扩展视图里 Install 按钮是灰的 / 点了报错？**
`web-standalone` 默认把按钮标成 `install-other-server disabled`，原生不会下载。新版已由 `gallery-bridge.js` 接管：按钮会变成可点，点击后按扩展 id 从 Open VSX 下载 VSIX 并弹出「已安装，重新打开生效」。如果提示 `Open VSX 上没有 xxx`，说明是微软专有扩展，请到插件管理页搜索同类插件或上传本地 `.vsix`。如果按钮仍是灰色，刷新一次页面让桥接脚本重新 patch。

**扩展视图里冒出好几个 Install 按钮？**
这是早期 `gallery-bridge.js` 的 bug：VS Code 每行有 1 个 `.install` + 3 个 `.install-other-server` 变体，`aria-label` 全是 `"Install"`，旧版把它们的 `disabled` 一起清掉导致全部显示。v13 起按行只保留 1 个主按钮，其余用 CSS 强制隐藏；刷新一次（让新 SW 生效）即可恢复。

**装好的插件在 Installed 分区里看不到？**
项目安装器把扩展注册为 `additionalBuiltinExtensions`（内置扩展），VS Code 原生 `Installed` 分区计数恒为 0，这是机制限制而非安装失败。请到**插件管理 → 已安装**查看真实清单；扩展视图里还有原生风格的 **`BuildIn` 分区**（带数量徽章、可折叠），逐行列出这些插件，市场列表中已安装扩展的按钮会显示绿色 `Installed ✓`。重新打开 VS Code Web 后扩展生效。

**搜索插件时 BuildIn 分区不见了？**
这是有意的：v16 起搜索框有内容时 BuildIn 会隐藏，因为原生 `Installed` / `Popular` 分区此时也被换成搜索结果，两者混在一起反而杂乱。清空搜索框后 BuildIn 自动恢复。

**插件名称显示成 `%xxx.displayName%`、图标是空白方块？**
`package.json` 里是 NLS 占位符，真实文案在 `package.nls.json`；图标则是 VSIX 内相对路径。v13 已解析 NLS 并把图标映射到同源虚拟路径 `/__ftc_ext__/...`。`FTCExt.repairMetadata()` 会在页面加载时自动修补**之前已安装的插件**，所以不用卸载重装，刷新一次即可；若仍异常，检查 SW 是否 `activated`（图标由 SW 从 Cache Storage 提供）。

**线上装了插件但重新打开 VS Code 后没生效？**
看 DevTools > Application > Service Workers 是否 `activated` 并控制本页。扩展文件由 SW 从 `/__ftc_ext__/` 虚拟路径提供；SW 没接管时，Cloudflare 的 SPA fallback 会把这些请求返回成 `index.html`，VS Code 报 `Unexpected token '<'`。新版 SW 已改成先激活接管再后台预缓存，正常 5 秒内就绪；若仍是旧的 `installing` 状态，刷新一次页面即可。控制台出现 `Error while fetching the additional builtin extension` 也是同一原因。

**离线打开白屏？**
先联网完整访问一次入口页和 `vscode/index.html`，确认 DevTools > Application > Service Workers 显示 activated，再切 Offline 测试。

**换域名后资源 404？**
`FTC_BASE_URL` 是构建时写死的，换地址必须重新 `node scripts/build-all.mjs`（或 `npm run deploy`）。

**远程模式点了没反应？**
确认 URL 以 `http://` 或 `https://` 开头。token 只适用于 `--auth=token` 模式；密码认证留空。
