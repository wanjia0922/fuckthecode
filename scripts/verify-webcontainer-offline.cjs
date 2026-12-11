/* 验证 WebContainer 运行时经同源代理进入 PWA 缓存后，断网仍可启动并运行代码。
 * 前置：本地服务已启动、PWA 已构建（node scripts/build-pwa.mjs）。
 * 用同一个 BrowserContext：先联网预热缓存，再 setOffline 跑第二轮。
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';
const MOD = ORIGIN + '/vscode/out/vs/workbench/workbench.web.main.internal.js';
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

async function enterAndRun(ctx, label) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  await page.locator('#offlineCard').click();
  await page.waitForTimeout(20000);
  const wb = await page.evaluate(() => !!document.querySelector('.monaco-workbench'));
  check(label + '：进入 VS Code Web', wb);
  if (!wb) { await page.close(); return null; }

  await page.evaluate(async mod => {
    const m = await import(mod);
    await m.commands.executeCommand('workbench.action.files.newUntitledFile');
  }, MOD);
  await page.waitForTimeout(1500);
  await page.keyboard.type('console.log("OFFLINE-RUN-OK");');
  await page.evaluate(() => {
    window.__ftcWcLastExit = undefined;
    window.__ftcWcLastError = undefined;
    window.FTCWebContainer.run();
  });
  await page.waitForFunction(
    () => window.__ftcWcLastExit !== undefined || window.__ftcWcLastError !== undefined,
    null, { timeout: 180000 });
  const r = await page.evaluate(() => ({
    exit: window.__ftcWcLastExit,
    err: window.__ftcWcLastError,
    out: window.__ftcWcLastOutput || ''
  }));
  check(label + '：WebContainer 运行成功', r.exit === 0 && !r.err,
    'exit=' + r.exit + (r.err ? ' error=' + r.err : ''));
  check(label + '：输出包含预期内容', r.out.includes('OFFLINE-RUN-OK'),
    r.out.replace(/\s+/g, ' ').slice(-200));
  await page.close();
  return r;
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({
    serviceWorkers: 'allow',
    permissions: ['clipboard-read', 'clipboard-write']
  });

  // 第一轮：联网，预热 SW / Cache Storage。
  const warm = await enterAndRun(ctx, '联网');
  if (warm) {
    const cached = await ctx.newPage();
    await cached.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' });
    await cached.waitForTimeout(3000);
    const paths = await cached.evaluate(async () => {
      const out = [];
      for (const k of await caches.keys()) {
        if (!/wc-runtime/.test(k)) continue;
        const c = await caches.open(k);
        for (const r of await c.keys()) out.push(new URL(r.url).pathname);
      }
      return out;
    });
    await cached.close();
    // /headless 是动态配置入口，故意不缓存（turboBaseUrl 改写需实时生效）。
    check('运行时已写入 Cache Storage',
      ['/__wc/w/webcontainer.9d3f0376.js', '/__wc/w/fetch.worker.9d3f0376.js',
        '/iframe.9d3f0376.html', '/full_bin_index.9d3f0376']
        .every(p => paths.some(x => x === p || x.startsWith(p.replace(/\.\d+\.js$/, '.')))),
      JSON.stringify(paths));
  }

  // 第二轮：断网，同一 context 命中缓存。
  await ctx.setOffline(true);
  await enterAndRun(ctx, '断网');

  await browser.close();
  const pass = results.filter(Boolean).length;
  console.log('\n===== 结果: ' + pass + '/' + results.length + ' PASS =====');
  if (pass !== results.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
