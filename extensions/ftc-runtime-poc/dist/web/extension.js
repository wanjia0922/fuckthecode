"use strict";
// Web 扩展宿主用 CommonJS 风格加载：require('vscode') + exports.activate。
const vscode = require("vscode");

const CHANNEL = "ftc-terminal-bridge";
const MAGIC = "__ftc_ext_term__";
const bc = new BroadcastChannel(CHANNEL);
const pending = new Map();
let seq = 0;

bc.onmessage = function (e) {
  const m = e.data;
  if (!m || m.__ftc !== MAGIC || !m.id) return;
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  clearTimeout(p.timer);
  if (m.ok) p.resolve(m.value); else p.reject(new Error(m.error || "bridge error"));
};

function request(type, extra, timeoutMs) {
  return new Promise(function (resolve, reject) {
    const id = "poc-" + (++seq) + "-" + Date.now();
    const timer = setTimeout(function () {
      pending.delete(id);
      reject(new Error("timeout waiting for " + type));
    }, timeoutMs || 8000);
    pending.set(id, { resolve: resolve, reject: reject, timer: timer });
    bc.postMessage(Object.assign({ __ftc: MAGIC, id: id, type: type }, extra || {}));
  });
}

function activate(context) {
  function report(value) {
    bc.postMessage({ __ftc: MAGIC, id: "poc-report", type: "report", ok: true, value: value });
  }

  context.subscriptions.push(vscode.commands.registerCommand("ftc.poc.ping", async function () {
    try {
      const r = await request("ping", {}, 8000);
      report({ cmd: "ping", ready: r.ready, cwd: r.cwd, commandCount: (r.commands || []).length });
      await vscode.window.showInformationMessage("FTC PoC pong: ready=" + r.ready + " cwd=" + r.cwd);
    } catch (e) {
      report({ cmd: "ping", error: (e && e.message) || String(e) });
      await vscode.window.showErrorMessage("FTC PoC ping failed: " + (e && e.message || e));
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand("ftc.poc.runEcho", async function () {
    await selfTest();
  }));

  async function selfTest() {
    try {
      const ping = await request("ping", {}, 8000);
      report({ cmd: "ping", ready: ping.ready, cwd: ping.cwd, commandCount: (ping.commands || []).length });
    } catch (e) {
      report({ cmd: "ping", error: (e && e.message) || String(e) });
    }
    try {
      // 首次 WebContainer.boot() 在冷缓存下可能要几十秒，15s 会误判超时。
      const r = await request("runCapture", { command: "echo FTC_POC_OK" }, 60000);
      report({ cmd: "run", output: r });
    } catch (e) {
      report({ cmd: "run", error: (e && e.message) || String(e) });
    }
  }

  bc.postMessage({ __ftc: MAGIC, id: "poc-activated", type: "report", ok: true, value: "activated" });
  // 激活后自动跑一次完整自检，避免回归里多次命令面板触发互相抢焦点。
  setTimeout(function () { selfTest(); }, 300);
}

function deactivate() { try { bc.close(); } catch (e) {} }
exports.activate = activate;
exports.deactivate = deactivate;
