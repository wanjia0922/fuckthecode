/* 回归：升级前写的 v1 依赖缓存能被当前代码直接恢复，不触发 npm install。
 * 真实用户场景：关机前 node_modules 已写回本地（manifest version=1），
 * 重启后 manifest 版本判断若不兼容就会判废，每次都从 CDN 重装、卡几分钟。 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const MOD = ORIGIN + '/vscode/out/vs/workbench/workbench.web.main.internal.js';
const workbenchHtml = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const cacheToken = (workbenchHtml.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  if (cacheToken) {
    await ctx.addInitScript(token => { try { localStorage.setItem('ftc-cache-bust-version', token); } catch (e) {} }, cacheToken);
  }
  const page = await ctx.newPage();
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }
  const errors = [];
  const hardTimer = setTimeout(() => { console.error('DIAG_TIMEOUT v1 迁移回归超过 6 分钟'); process.exit(2); }, 6 * 60 * 1000);
  hardTimer.unref();
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspaceSync), null, { timeout: 60000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 60000 });

    // 用 OPFS 造一个"升级前"的工作区：package.json + v1 manifest + 磁盘 node_modules。
    // .bin/vite 是普通文件内容（v1 没有符号链接概念），从 package.json#bin 反推链接。
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('V1_MIGRATE_E2E', { create: true });
      async function put(dir, name, text) {
        const h = await dir.getFileHandle(name, { create: true });
        const w = await h.createWritable();
        await w.write(text);
        await w.close();
      }
      await put(proj, 'package.json', JSON.stringify({
        name: 'v1-migrate-e2e', version: '1.0.0', private: true, type: 'module',
        scripts: { dev: 'vite' }, devDependencies: { vite: '6.4.6' }
      }));
      const nm = await proj.getDirectoryHandle('node_modules', { create: true });
      const vite = await nm.getDirectoryHandle('vite', { create: true });
      const binDir = await vite.getDirectoryHandle('bin', { create: true });
      await put(vite, 'package.json', JSON.stringify({
        name: 'vite', version: '6.4.6', bin: { vite: 'bin/vite.js' }
      }));
      await put(binDir, 'vite.js', '#!/usr/bin/env node\nconsole.log("VITE_BIN_OK");');
      const dotbin = await nm.getDirectoryHandle('.bin', { create: true });
      await put(dotbin, 'vite', '#!/usr/bin/env node\nconsole.log("VITE_BIN_OK");');
      await put(nm, '.package-lock.json', '{"lockfileVersion":3}');
      window.showDirectoryPicker = async () => proj;
    });
    await page.evaluate(async mod => {
      const api = await import(mod);
      await api.commands.executeCommand('workbench.action.addRootFolder');
    }, MOD);
    await page.waitForTimeout(9000);
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 240000 });
    await page.waitForFunction(async () => {
      const inst = window.FTCTerminal && window.FTCTerminal.instance;
      if (!inst || !inst.fs) return false;
      try { return JSON.parse(String(await inst.fs.readFile('package.json', 'utf8'))).name === 'v1-migrate-e2e'; }
      catch (e) { return false; }
    }, null, { timeout: 180000 });

    // 算出当前签名，写一个 v1 版 manifest（没有 links/executables 字段）。
    const sig = await page.evaluate(async () => {
      const info = await window.FTCWorkspaceSync.depsInfo();
      return info && info.signature;
    });
    await page.evaluate(async signature => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('V1_MIGRATE_E2E');
      const h = await proj.getFileHandle('.ftc-deps-manifest.json', { create: true });
      const w = await h.createWritable();
      await w.write(JSON.stringify({ version: 1, signature, files: 4, bytes: 200, symlinks: 0, at: Date.now() }));
      await w.close();
    }, sig);

    // 清掉容器 node_modules 后恢复，v1 manifest 必须能用。
    await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.rm('/node_modules', { recursive: true }).catch(() => {});
    });
    const restored = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      return window.FTCWorkspaceSync.restoreDepsToWorkspace(inst, { force: true });
    });
    check('v1 manifest 缓存被识别并恢复', restored.restored === true,
      JSON.stringify({ restored: restored.restored, reason: restored.reason, files: restored.files, links: restored.links }));
    check('恢复时从包反推出 .bin 链接', restored.restored && restored.links >= 1,
      JSON.stringify({ links: restored.links }));

    // .bin/vite 必须是符号链接且可执行，否则 npm run dev 报 permission denied。
    const binCheck = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      const run = async (cmd, args) => {
        const p = await inst.spawn(cmd, args, { output: true });
        let text = '';
        const reader = p.output.getReader();
        (async () => { for (;;) { const r = await reader.read(); if (r.done) break; text += r.value; } })();
        const code = await Promise.race([p.exit, new Promise(r => setTimeout(() => { p.kill(); r(-1); }, 20000))]);
        return { code, text: text.slice(0, 120) };
      };
      return { direct: await run('./node_modules/.bin/vite', []) };
    });
    check('v1 缓存恢复后 .bin 可执行', binCheck.direct.code === 0 &&
      binCheck.direct.text.indexOf('VITE_BIN_OK') >= 0, JSON.stringify(binCheck.direct));

    const nmCount = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      let count = 0;
      try { count = (await inst.fs.readdir('/node_modules')).length; } catch (e) {}
      return count;
    });
    check('容器 node_modules 就绪（不会触发 npm install）', nmCount >= 2, 'entries=' + nmCount);
    check('无页面致命错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    console.error('ERROR', e && e.stack || e);
    fail++;
  } finally {
    clearTimeout(hardTimer);
    console.log('\nRESULT ' + pass + ' PASS / ' + fail + ' FAIL');
    await browser.close();
    if (fail) process.exit(1);
  }
})();
