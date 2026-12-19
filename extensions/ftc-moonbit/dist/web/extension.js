"use strict";
// FTC MoonBit Web 扩展：按官网 moonpad-monaco 0.2.0 形态提供语言能力。
// - TextMate 语法高亮 + 语言配置（package.json contributes，workbench 原生加载）
// - 编译器诊断（DiagnosticCollection，与 moonpad 的 applyDiagnostics 对齐）
// - 运行当前 .mbt：复用顶层终端的 moon <file> 链路
// - 诊断来源：顶层 BroadcastChannel 桥 → moonbit-worker.js → moonpad-compiler.js
const vscode = require("vscode");

const CHANNEL = "ftc-terminal-bridge";
const MAGIC = "__ftc_ext_term__";
const bc = new BroadcastChannel(CHANNEL);
const pending = new Map();
let seq = 0;

bc.onmessage = (e) => {
  const m = e.data;
  if (!m || m.__ftc !== MAGIC || !m.id) return;
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  clearTimeout(p.timer);
  if (m.ok === false) p.reject(new Error(m.error || "bridge error"));
  else p.resolve(m.value);
};

function call(type, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const id = "mb-ext-" + (++seq) + "-" + Date.now();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("timeout:" + type));
    }, timeoutMs || 90000);
    pending.set(id, { resolve, reject, timer });
    bc.postMessage(Object.assign({ __ftc: MAGIC, id, type }, payload || {}));
  });
}

function report(value) {
  bc.postMessage({ __ftc: MAGIC, id: "mb-" + Date.now(), type: "report", ok: true, value: value });
}

function severity(level) {
  if (level === "warning") return vscode.DiagnosticSeverity.Warning;
  if (level === "info") return vscode.DiagnosticSeverity.Information;
  return vscode.DiagnosticSeverity.Error;
}

function clamp(n, lo, hi) {
  const v = Number(n);
  if (!isFinite(v)) return lo;
  return Math.min(Math.max(Math.floor(v), lo), hi);
}

function toDiagnostics(raw, doc) {
  const list = Array.isArray(raw) ? raw : [];
  const lineCount = doc.lineCount;
  const out = [];
  for (const d of list) {
    const startLine = clamp((d.start && d.start.line) || 1, 1, lineCount);
    const startCol = clamp((d.start && d.start.col) || 1, 1, doc.lineAt(startLine - 1).range.end.character + 1);
    const endLine = clamp((d.end && d.end.line) || startLine, startLine, lineCount);
    const endColMax = doc.lineAt(endLine - 1).range.end.character + 1;
    let endCol = clamp((d.end && d.end.col) || startCol + 1, 1, endColMax);
    if (endLine === startLine && endCol <= startCol) endCol = Math.min(startCol + 1, endColMax);
    const diag = new vscode.Diagnostic(
      new vscode.Range(startLine - 1, startCol - 1, endLine - 1, endCol - 1),
      String(d.message || d.raw || "MoonBit diagnostic"),
      severity(d.level)
    );
    if (d.errorCode != null) diag.code = String(d.errorCode);
    diag.source = "moonbit";
    out.push(diag);
  }
  return out;
}

function isMoonBit(doc) {
  return !!doc && (doc.languageId === "moonbit" || /\.mbt$/i.test(doc.uri.path));
}

function activate(context) {
  const collection = vscode.languages.createDiagnosticCollection("moonbit");
  context.subscriptions.push(collection);

  let inFlight = 0;
  async function checkDocument(doc, quiet) {
    if (!isMoonBit(doc)) return null;
    const seqNo = ++inFlight;
    try {
      const res = await call("moonbitCheck", {
        code: doc.getText(),
        filename: /\.mbt$/i.test(doc.uri.path) ? (doc.uri.path.split("/").pop() || "main.mbt") : "main.mbt"
      });
      if (seqNo !== inFlight) return null; // 丢弃过期结果，避免旧诊断覆盖新编辑
      const diagnostics = (res && res.diagnostics) || [];
      collection.set(doc.uri, toDiagnostics(diagnostics, doc));
      if (!quiet && res && res.message && !diagnostics.length) {
        vscode.window.showWarningMessage(String(res.message));
      }
      return diagnostics;
    } catch (err) {
      if (seqNo === inFlight) collection.delete(doc.uri);
      if (!quiet) vscode.window.showErrorMessage("MoonBit 检查失败：" + ((err && err.message) || err));
      return null;
    }
  }

  // 按官网 0.2.0：诊断在编译/运行后产出；保存时也触发一次检查，
  // 不做逐键自动检查，避免每次输入都执行 main。
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => { checkDocument(doc, true); })
  );
  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument((doc) => { collection.delete(doc.uri); })
  );

  context.subscriptions.push(vscode.commands.registerCommand("ftc.moonbit.check", async () => {
    const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (!isMoonBit(doc)) {
      vscode.window.showInformationMessage("请先打开 .mbt 文件再执行 MoonBit 检查。");
      return;
    }
    const diags = await checkDocument(doc, false);
    vscode.window.showInformationMessage(diags && diags.length
      ? "MoonBit 检查完成：" + diags.length + " 条诊断"
      : "MoonBit 检查完成：无错误");
  }));

  context.subscriptions.push(vscode.commands.registerCommand("ftc.moonbit.run", async () => {
    const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (!isMoonBit(doc)) {
      vscode.window.showInformationMessage("请先打开 .mbt 文件再运行。");
      return;
    }
    const rel = vscode.workspace.asRelativePath(doc.uri, false);
    const cmd = "moon " + (/\s/.test(rel) ? '"' + rel.replace(/"/g, '\\"') + '"' : rel);
    await call("run", { command: cmd });
    await checkDocument(doc, true);
  }));

  context.subscriptions.push(vscode.commands.registerCommand("ftc.moonbit.help", async () => {
    await vscode.window.showInformationMessage(
      "FTC MoonBit：官方 0.2.0 浏览器编译器。提供 TextMate 高亮 + 编译器诊断；" +
      "终端运行 moon main.mbt / moon-run main.mbt，或执行命令 FTC MoonBit: Run current file；" +
      "moon-run file.wasm 运行预编译产物。"
    );
  }));

  // 激活时对已打开的 .mbt 文档补一次诊断
  for (const doc of vscode.workspace.textDocuments) {
    if (isMoonBit(doc)) checkDocument(doc, true);
  }
  report("moonbit-extension-activated");
}

function deactivate() {}
exports.activate = activate;
exports.deactivate = deactivate;
