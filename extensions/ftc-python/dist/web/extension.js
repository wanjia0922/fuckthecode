"use strict";
// FTC Python 扩展（Web 扩展形态）。
// 运行时 worker 由顶层 bridge 创建（同源 module worker 已验证可跑 Pyodide）；
// 本扩展提供 VS Code 命令入口与能力声明，让 Python 以标准插件形态分发
// （远程 VSIX 下载 / 本地导入浏览器均可用）。终端里的 python/pip 命令由
// 顶层 bridge 直接驱动运行时，输出复用同一个 WebContainer 终端。
const vscode = require("vscode");

const CHANNEL = "ftc-terminal-bridge";
const MAGIC = "__ftc_ext_term__";
const bc = new BroadcastChannel(CHANNEL);
function reply(value) {
  bc.postMessage({ __ftc: MAGIC, id: "py-" + Date.now(), type: "report", ok: true, value: value });
}

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand("ftc.python.repl", async () => {
    await vscode.window.showInformationMessage(
      "FTC Python 已就绪。在终端输入 python 进入 REPL，python file.py 运行脚本，pip install 装包。"
    );
  }));
  reply("python-extension-activated");
}
function deactivate() {}
exports.activate = activate;
exports.deactivate = deactivate;
