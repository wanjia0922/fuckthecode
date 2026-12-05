"use strict";
// VS Code 1.149 的 WebWorker 扩展宿主用 CommonJS 风格加载扩展入口：
// 提供 require / exports / module，但没有 AMD 的 define()。
// 因此这里必须用 require('vscode') + exports.activate，不能用 define([...])。
Object.defineProperty(exports, "__esModule", { value: true });
const vscode = require("vscode");

function activate(context) {
  console.log("[ftc-hello-world] activated in web extension host");
  context.subscriptions.push(
    vscode.commands.registerCommand("ftc.helloWorld", function () {
      vscode.window.showInformationMessage("Hello from FuckTheCode PWA web extension!");
    })
  );
}

function deactivate() {}

exports.activate = activate;
exports.deactivate = deactivate;
