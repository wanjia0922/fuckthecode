/* 回归：node_modules 反向同步。
 * 容器 npm install -> 写回本地工作区 -> 清掉容器依赖 -> 从本地挂回容器。
 * 验证二进制保真、签名失效、保护已有本地 node_modules。 */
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
  const hardTimer = setTimeout(() => { console.error('DIAG_TIMEOUT 依赖反向同步回归超过 8 分钟'); process.exit(2); }, 8 * 60 * 1000);
  hardTimer.unref();
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspaceSync), null, { timeout: 60000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 60000 });

    // 用 OPFS 目录模拟用户 Open Folder 的本地工作区句柄。
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('DEPS_SYNC_E2E', { create: true });
      const h = await proj.getFileHandle('package.json', { create: true });
      const w = await h.createWritable();
      await w.write(JSON.stringify({
        name: 'deps-sync-e2e', version: '1.0.0', private: true, type: 'module',
        scripts: { dev: 'node app.js', tool: 'fakepkg' },
        dependencies: { fakepkg: '1.0.0' }
      }));
      await w.close();
      window.showDirectoryPicker = async () => proj;
    });
    await page.evaluate(async mod => {
      const api = await import(mod);
      await api.commands.executeCommand('workbench.action.addRootFolder');
    }, MOD);
    await page.waitForTimeout(9000);

    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 240000 });

    // 等工作区自动挂进容器。
    let autoMounted = false;
    try {
      await page.waitForFunction(async () => {
        const inst = window.FTCTerminal && window.FTCTerminal.instance;
        if (!inst || !inst.fs) return false;
        try {
          const t = await inst.fs.readFile('package.json', 'utf8');
          return JSON.parse(String(t)).name === 'deps-sync-e2e';
        } catch (e) { return false; }
      }, null, { timeout: 180000 });
      autoMounted = true;
    } catch (e) {}
    check('测试工作区已同步到容器', autoMounted);

    // 在容器里造一个含二进制的 node_modules，模拟 npm install 结果。
    const seeded = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      const bin = new Uint8Array([0, 1, 2, 255, 254, 0, 65, 66]);
      await inst.fs.mkdir('/node_modules/fakepkg/lib', { recursive: true });
      await inst.fs.mkdir('/node_modules/.bin', { recursive: true });
      await inst.fs.mkdir('/node_modules/fakepkg/bin', { recursive: true });
      await inst.fs.writeFile('/node_modules/fakepkg/package.json',
        '{"name":"fakepkg","version":"1.0.0","bin":{"fakepkg":"bin/fakepkg.js"}}');
      await inst.fs.writeFile('/node_modules/fakepkg/lib/data.bin', bin);
      await inst.fs.writeFile('/node_modules/fakepkg/bin/fakepkg.js',
        '#!/usr/bin/env node\nconsole.log("FAKE_BIN_OK");\n');
      // fs.readdir 不暴露符号链接，npm 的 .bin 链接会被读成目标文件内容。
      await inst.fs.writeFile('/node_modules/.bin/fakepkg',
        '#!/usr/bin/env node\nconsole.log("FAKE_BIN_OK");\n');
      await inst.fs.writeFile('/node_modules/.package-lock.json', '{"lockfileVersion":3}');
      return { bin: Array.from(bin) };
    });
    check('容器内测试依赖已建立', !!seeded.bin.length);

    // 反向写回本地工作区。
    const saved = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      const sync = window.FTCWorkspaceSync;
      return sync.saveDepsToWorkspace(inst);
    });
    check('node_modules 已写回本地工作区', saved.saved && saved.files >= 3,
      JSON.stringify({ saved: saved.saved, files: saved.files, bytes: saved.bytes, ms: saved.ms }));

    // 签名未变时第二次保存必须直接复用缓存，不再删除重写所有文件。
    const savedAgain = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      return window.FTCWorkspaceSync.saveDepsToWorkspace(inst);
    });
    check('重复保存直接复用缓存', savedAgain.saved && savedAgain.skipped === true,
      JSON.stringify({ saved: savedAgain.saved, skipped: savedAgain.skipped, ms: savedAgain.ms }));

    // 本地 OPFS 里核对二进制内容真的落盘了。
    const localBin = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('DEPS_SYNC_E2E');
      const nm = await proj.getDirectoryHandle('node_modules');
      const pkg = await nm.getDirectoryHandle('fakepkg');
      const lib = await pkg.getDirectoryHandle('lib');
      const f = await lib.getFileHandle('data.bin');
      const file = await f.getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    check('二进制文件原样写入本地', JSON.stringify(localBin) === JSON.stringify(seeded.bin),
      JSON.stringify(localBin));

    // 状态查询应显示签名一致。
    const status = await page.evaluate(() => window.FTCWorkspaceSync.depsInfo());
    check('依赖缓存状态显示签名一致', !!(status && status.meta && status.fresh && status.meta.files >= 3),
      JSON.stringify(status && status.meta));

    // 清掉容器依赖，再从本地挂回。
    await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.rm('/node_modules', { recursive: true });
    });
    const restored = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      return window.FTCWorkspaceSync.restoreDepsToWorkspace(inst, { force: true });
    });
    check('本地依赖成功挂回容器', restored.restored && restored.files >= 3,
      JSON.stringify(restored));

    const roundTrip = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      const t = await inst.fs.readFile('/node_modules/fakepkg/lib/data.bin');
      return Array.from(t instanceof Uint8Array ? t : new TextEncoder().encode(String(t)));
    });
    check('挂回后二进制内容一致', JSON.stringify(roundTrip) === JSON.stringify(seeded.bin),
      JSON.stringify(roundTrip));

    // .bin 必须在恢复时用 symlink 节点重建，并给目标补可执行位，
    // 否则 npm run dev 会报 jsh: permission denied: vite。
    const binCheck = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      const run = async (cmd, args) => {
        const p = await inst.spawn(cmd, args, { output: true });
        let text = '';
        const reader = p.output.getReader();
        (async () => {
          for (;;) { const r = await reader.read(); if (r.done) break; text += r.value; }
        })();
        const code = await Promise.race([
          p.exit,
          new Promise(r => setTimeout(() => { p.kill(); r(-1); }, 20000))
        ]);
        return { code, text: text.slice(0, 200) };
      };
      const direct = await run('./node_modules/.bin/fakepkg', []);
      const viaNpm = await run('npm', ['run', 'tool']);
      return { direct, viaNpm };
    });
    check('恢复后 .bin 链接可执行', binCheck.direct.code === 0 &&
      binCheck.direct.text.indexOf('FAKE_BIN_OK') >= 0, JSON.stringify(binCheck.direct));
    check('npm run 能调用恢复的 bin', binCheck.viaNpm.code === 0 &&
      binCheck.viaNpm.text.indexOf('FAKE_BIN_OK') >= 0, JSON.stringify(binCheck.viaNpm));

    // 改 package.json 依赖后签名失效，不应再挂旧缓存。
    const stale = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('DEPS_SYNC_E2E');
      const h = await proj.getFileHandle('package.json');
      const f = await h.getFile();
      const pkg = JSON.parse(await f.text());
      pkg.dependencies.fakepkg = '2.0.0';
      const w = await h.createWritable();
      await w.write(JSON.stringify(pkg));
      await w.close();
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.rm('/node_modules', { recursive: true });
      return window.FTCWorkspaceSync.restoreDepsToWorkspace(inst, { force: true });
    });
    check('依赖变化后旧缓存失效', stale.restored === false && stale.reason === 'stale',
      JSON.stringify(stale));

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
