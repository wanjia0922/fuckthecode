/* 回归：僵尸 manifest 自愈 + 容器已有依赖时补写回。
 * 覆盖两个 bug：
 *  1) manifest 签名对但 node_modules 实体缺 → depsInfo 必须报 fresh:false；
 *     saveDepsToWorkspace 不得因签名匹配而 skip；restore 必须清理僵尸 manifest。
 *  2) 容器已有 node_modules 时 run() 不能跳过写回（vite 重启不同步根因）。 */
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
  if (cacheToken) await ctx.addInitScript(t => { try { localStorage.setItem('ftc-cache-bust-version', t); } catch (e) {} }, cacheToken);
  const page = await ctx.newPage();
  let pass = 0, fail = 0;
  function check(label, ok, detail) { console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : '')); ok ? pass++ : fail++; }
  page.on('pageerror', e => console.log('  [pageerror] ' + e.message.slice(0, 160)));
  const hard = setTimeout(() => { console.error('DIAG_TIMEOUT'); process.exit(2); }, 6 * 60 * 1000); hard.unref();
  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspaceSync), null, { timeout: 60000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 60000 });

    // 源码静态断言（Node 侧，避免浏览器状态干扰）
    const bridge = readFileSync(join(__dirname, '..', 'app', 'webcontainer-bridge.js'), 'utf8');
    const sync = readFileSync(join(__dirname, '..', 'app', 'workspace-sync.js'), 'utf8');
    check('doInstallDeps 容器有依赖时检查 depsInfo', /if \(hasDeps\)[\s\S]{0,400}depsInfo/.test(bridge));
    check('僵尸 manifest 被 depsInfo 判 fresh:false', /hasEntities: false, fresh: false/.test(sync));
    check('save 跳过前校验实体目录非空', /return r\.done \? null : \{ skip: true/.test(sync));
    check('restore 清理僵尸 manifest', /removeEntry\(DEPS_MANIFEST\)/.test(sync));

    // 浏览器侧：OPFS 工作区 + 僵尸 manifest（签名匹配但无 node_modules 实体）
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('ZOMBIE_DEPS', { create: true });
      const pkg = { name: 'zombie-deps', version: '1.0.0', private: true, type: 'module', scripts: { dev: 'vite --host' }, dependencies: { fakepkg: '1.0.0' } };
      const h = await proj.getFileHandle('package.json', { create: true });
      const w = await h.createWritable(); await w.write(JSON.stringify(pkg)); await w.close();
      try { await proj.removeEntry('node_modules', { recursive: true }); } catch (e) {}
      try { await proj.removeEntry('.ftc-deps-manifest.json'); } catch (e) {}
      window.showDirectoryPicker = async () => proj;
    });
    await page.evaluate(async mod => {
      const api = await import(mod);
      await api.commands.executeCommand('workbench.action.addRootFolder');
    }, MOD);
    await page.waitForTimeout(9000);
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 240000 });

    // 工作区句柄就绪后，写入 v1 僵尸 manifest（签名匹配但无 node_modules 实体）
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('ZOMBIE_DEPS');
      const info = await window.FTCWorkspaceSync.depsInfo();
      const mf = await proj.getFileHandle('.ftc-deps-manifest.json', { create: true });
      const mw = await mf.createWritable();
      await mw.write(JSON.stringify({ version: 1, signature: info.signature, files: 723, bytes: 47585974, symlinks: 0, at: Date.now() }));
      await mw.close();
    });

    // depsInfo 必须报僵尸（fresh:false, hasEntities:false）
    const zombie = await page.evaluate(() => window.FTCWorkspaceSync.depsInfo());
    check('僵尸 manifest 被识别为不健康', zombie && zombie.fresh === false && zombie.hasEntities === false,
      JSON.stringify(zombie && { fresh: zombie.fresh, hasEntities: zombie.hasEntities, sig: zombie.signature, metaSig: zombie.meta && zombie.meta.signature }));

    // 容器造依赖，直接调 saveDepsToWorkspace（应写回，不得 skip）
    await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.mkdir('/node_modules/fakepkg', { recursive: true });
      await inst.fs.writeFile('/node_modules/fakepkg/package.json', '{"name":"fakepkg","version":"1.0.0"}');
      await inst.fs.writeFile('/node_modules/fakepkg/index.js', 'module.exports=1;\n');
    });
    const saved = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      return window.FTCWorkspaceSync.saveDepsToWorkspace(inst);
    });
    check('僵尸缓存触发真实写回（未 skip）', saved && saved.saved && !saved.skipped && saved.files >= 2,
      JSON.stringify(saved && { saved: saved.saved, skipped: saved.skipped, files: saved.files }));

    // 写回后 depsInfo 必须 fresh
    const after = await page.evaluate(() => window.FTCWorkspaceSync.depsInfo());
    check('写回后缓存变健康', after && after.fresh === true && after.hasEntities === true,
      JSON.stringify(after && { fresh: after.fresh, hasEntities: after.hasEntities }));

    // restore 清容器后再恢复：应命中刚写回的缓存
    const restored = await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      try { await inst.fs.rm('/node_modules', { recursive: true }); } catch (e) {}
      return window.FTCWorkspaceSync.restoreDepsToWorkspace(inst, { force: true });
    });
    check('清理后能从本地缓存恢复', restored && restored.restored === true,
      JSON.stringify(restored && { restored: restored.restored, reason: restored.reason, files: restored.files }));

    console.log('\nTOTAL ' + pass + ' PASS / ' + fail + ' FAIL');
    if (fail) process.exitCode = 1;
  } catch (e) {
    console.error('REGRESSION_ERROR ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    clearTimeout(hard);
    await browser.close();
  }
})();
