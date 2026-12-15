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
