"use strict";
// FTC MoonBit 扩展（Web 扩展形态）。
// WASI wasm 运行时由顶层 bridge 创建；本扩展提供命令入口与能力声明，
// 让 MoonBit 以标准插件形态分发（远程 VSIX / 本地导入浏览器）。
const vscode = require("vscode");
const bc = new BroadcastChannel("ftc-terminal-bridge");
function report(v) {
  bc.postMessage({ __ftc: "__ftc_ext_term__", id: "mb-" + Date.now(), type: "report", ok: true, value: v });
}
function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand("ftc.moonbit.help", async () => {
    await vscode.window.showInformationMessage(
      "FTC MoonBit：终端直接运行 moon main.mbt / moon-run main.mbt，浏览器内编译执行；也可 moon-run file.wasm 运行预编译产物。"
    );
  }));
  report("moonbit-extension-activated");
}
function deactivate() {}
exports.activate = activate;
exports.deactivate = deactivate;
