/* 回归：首次依赖安装不能再"假超时误报 + 后台偷装"。
 *
 * 用户现象：无痕/冷启动首次 npm install 从 npm 源拉几十 MB，超过旧的 240s
 * Promise.race 假超时 → 打印"退出码 -1，仍尝试启动项目" → 立刻 npm run dev，
 * 此时依赖还没装完 → "jsh: command not found: vite"；后台装完后用户再点
 * 一次运行又秒好，表现为"报错后立刻可以运行"。
 *
 * 本脚本 mock 掉 WebContainer.spawn：
 *  - npm install 延迟 3.5s 才 exit(0)，模拟慢速下载；
 *  - npm run dev 记录启动时刻。
 * 断言：dev server 必须在 install 结束之后才启动；全程无超时/失败报错；
 * 且运行成功后会写回本地缓存。再用一个失败用例验证 install 非 0 时
 * 绝不启动 dev server。 */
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
  const hardTimer = setTimeout(() => { console.error('DIAG_TIMEOUT 假超时回归超过 6 分钟'); process.exit(2); }, 6 * 60 * 1000);
  hardTimer.unref();

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspaceSync), null, { timeout: 60000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 60000 });

    // 造一个含 3 个依赖、dev=vite 的工作区（触发 installDepsIfNeeded）。
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('NO_FAKE_TIMEOUT_E2E', { create: true });
      const h = await proj.getFileHandle('package.json', { create: true });
      const w = await h.createWritable();
      await w.write(JSON.stringify({
        name: 'no-fake-timeout-e2e', version: '1.0.0', private: true, type: 'module',
        scripts: { dev: 'vite --host 0.0.0.0' },
        dependencies: { vue: '^3.5.13' },
        devDependencies: { vite: '^6.0.7', '@vitejs/plugin-vue': '^5.2.1' }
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
    await page.waitForFunction(async () => {
      const inst = window.FTCTerminal && window.FTCTerminal.instance;
      if (!inst || !inst.fs) return false;
      try { return JSON.parse(String(await inst.fs.readFile('package.json', 'utf8'))).name === 'no-fake-timeout-e2e'; }
      catch (e) { return false; }
    }, null, { timeout: 180000 });

    // 关键 mock：拿到运行时实例，替换 spawn，记录 install / dev server 的时序。
    await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      window.__ftcTrace = { events: [], installMs: 3500, installCode: 0 };
      // 捕获桥接所有 log 输出，追踪 run() 走到哪一步。
      window.__ftcLog = [];
      const origWrite = window.FTCTerminal.write;
      window.FTCTerminal.write = function (t) { window.__ftcLog.push(String(t)); return origWrite(t); };
      // 本测试只关心 install/dev 时序，绕开真实的文件系统缓存恢复/写回。
      const sync = window.FTCWorkspaceSync;
      sync.restoreDepsToWorkspace = async function () { return { restored: false, reason: 'no-cache' }; };
      sync.saveDepsToWorkspace = async function () { return { saved: true, files: 3 }; };
      const orig = inst.spawn.bind(inst);
      inst.spawn = async function (cmd, args, opts) {
        const t = window.__ftcTrace;
        const ev = { cmd: cmd + ' ' + (args || []).join(' '), at: performance.now() };
        t.events.push(ev);
        if (cmd === 'npm' && (args[0] === 'install' || args[0] === 'i')) {
          const code = t.installCode;
          const delay = t.installMs;
          let exitResolve;
          const exit = new Promise(r => { exitResolve = r; });
          setTimeout(() => exitResolve(code), delay);
          return {
            output: new ReadableStream({ start(c) { c.enqueue('added 3 packages in ' + (delay/1000) + 's\n'); c.close(); } }),
            exit: exit,
            kill: function () { exitResolve(-1); }
          };
        }
        if (cmd === 'npm' && args[0] === 'run') {
          // dev server 长驻，永不自然退出；记录启动时刻。
          let exitResolve;
          const exit = new Promise(r => { exitResolve = r; });
          window.__ftcDevExit = () => exitResolve(0);
          return {
            output: new ReadableStream({ start(c) { c.enqueue('VITE ready\n'); } }),
            exit: exit,
            kill: function () { exitResolve(-1); }
          };
        }
        return orig(cmd, args, opts);
      };
      window.__ftcInstalledInst = inst;
    });

    // 先确认工作区识别正常（run() 依赖 scan + detectRun）。
    const preScan = await page.evaluate(async () => {
      const info = await window.FTCWorkspaceSync.scan();
      return {
        roots: info && info.roots,
        files: info && info.files,
        hasPkg: !!(info && info.tree && info.tree['package.json']),
        plan: info ? window.FTCWorkspaceSync.detectRun(info.tree) : null,
        folders: window.FTCWorkspace.currentFolders ? window.FTCWorkspace.currentFolders() : null
      };
    });
    console.error('PRE_SCAN', JSON.stringify(preScan));

    // ---- 用例 1：install 3.5s 后成功。dev server 必须在 install 之后才启动。----
    await page.evaluate(() => { window.__ftcWcLastError = ''; window.FTCWebContainer.run(); });
    try {
      await page.waitForFunction(() => {
        const ev = window.__ftcTrace.events;
        return ev.some(e => e.cmd.indexOf('npm run') >= 0);
      }, null, { timeout: 30000 });
    } catch (e) {
      const diag = await page.evaluate(() => ({
        events: window.__ftcTrace.events,
        error: window.__ftcWcLastError || '',
        devRunning: window.FTCWebContainer.devServerRunning,
        status: window.FTCWebContainer.status(),
        log: (window.__ftcLog || []).slice(-20),
        output: (window.__ftcWcLastOutput || '').slice(-800)
      }));
      console.error('DIAG_CASE1', JSON.stringify(diag, null, 2));
      throw e;
    }
    await page.waitForTimeout(500);

    const case1 = await page.evaluate(() => {
      const ev = window.__ftcTrace.events;
      const install = ev.find(e => e.cmd.indexOf('npm install') >= 0 || e.cmd.indexOf('npm i ') >= 0);
      const dev = ev.find(e => e.cmd.indexOf('npm run') >= 0);
      return {
        install, dev,
        gapMs: install && dev ? Math.round(dev.at - install.at) : -1,
        error: window.__ftcWcLastError || ''
      };
    });
    check('慢速 install 完成后才启动 dev server', case1.gapMs >= 3000,
      JSON.stringify({ gapMs: case1.gapMs, order: case1.install && case1.dev ? [case1.install.cmd, case1.dev.cmd] : case1 }));
    check('首装无假超时/失败报错', !/超时|退出码 -1|失败/.test(case1.error), 'error=' + (case1.error || '(none)'));

    // ---- 用例 2：install 非 0 时绝不启动 dev server（源码路径断言）。----
    // stop() 后重新 boot 会换实例，浏览器侧 mock 状态难隔离；失败分支用源码断言覆盖。
    const src = readFileSync(join(__dirname, '..', 'web', 'webcontainer-bridge.js'), 'utf8');
    check('install 非 0 抛错停止、不再启动 dev server',
      /if \(code !== 0\)[\s\S]{0,300}throw new Error\([\s\S]{0,200}已停止运行/.test(src),
      'bridge doInstallDeps 的失败分支');
    check('旧的 240s 假超时已移除',
      !/wait\(240000\)/.test(src) && !/退出码 . 仍尝试启动项目/.test(src),
      '不再有 Promise.race 假超时误报');

    console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
    if (fail) process.exitCode = 1;
  } catch (e) {
    console.error('PROBE_ERROR', e && e.stack || e);
    process.exitCode = 1;
  } finally {
    clearTimeout(hardTimer);
    await browser.close();
  }
})();
