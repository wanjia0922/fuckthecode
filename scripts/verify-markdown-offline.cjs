/* 离线 Markdown 预览回归验证。
 *
 * 依次联网打开 → 缓存 → 断网重开 → 再开预览，检查：
 *   1) webview 内外两层 iframe 都创建成功；
 *   2) 预览真的渲染出标题 / 加粗 / 列表；
 *   3) 没有同源资源请求失败（外部遥测失败不算）。
 *
 * 用法: node scripts/verify-markdown-offline.cjs
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

async function openPreview(page) {
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(1200);
  await page.keyboard.type('# Heading One\n\nThis is **bold**.\n\n- alpha\n- beta\n');
  await page.keyboard.press('Control+Shift+p');
  await page.waitForTimeout(700);
  await page.keyboard.type('Change Language Mode');
  await page.waitForTimeout(800);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  await page.keyboard.type('Markdown');
  await page.waitForTimeout(800);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await page.keyboard.press('Control+Shift+p');
  await page.waitForTimeout(700);
  await page.keyboard.type('Markdown: Open Preview to the Side');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(9000);
}

async function enterWorkbench(ctx) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  await page.locator('#offlineCard').click();
  await page.waitForTimeout(20000);
  const ok = await page.evaluate(() => !!document.querySelector('.monaco-workbench'));
  return { page, ok };
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });

  const online = await enterWorkbench(ctx);
  check('联网进入 VS Code Web', online.ok);
  await openPreview(online.page);
  await online.page.close();

  await ctx.setOffline(true);
  const offline = await enterWorkbench(ctx);
  check('断网进入 VS Code Web', offline.ok);

  const failedSameOrigin = [];
  offline.page.on('requestfailed', r => {
    const u = new URL(r.url());
    if (u.origin === ORIGIN && !u.pathname.endsWith('/icons/vscode.svg')) {
      const err = (r.failure() && r.failure().errorText) || '';
      // ERR_ABORTED 通常是 iframe 导航被后续导航取代，不影响渲染。
      if (err !== 'net::ERR_ABORTED') failedSameOrigin.push(u.pathname + ' (' + err + ')');
    }
  });
  await openPreview(offline.page);

  const frames = offline.page.frames();
  const outer = frames.some(f => /\/webview\/browser\/pre\/index[.]html/.test(f.url()));
  const inner = frames.some(f => /fake[.]html/.test(f.url()));
  check('断网 webview 内外 iframe 均创建', outer && inner, JSON.stringify({ outer, inner }));

  const contentFrame = frames.find(f => /fake[.]html/.test(f.url()));
  let rendered = '';
  if (contentFrame) {
    rendered = await contentFrame.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => '');
  }
  check('断网预览渲染真实 Markdown',
    /Heading One/.test(rendered) && /bold/.test(rendered) && /alpha/.test(rendered),
    rendered.slice(0, 120).replace(/\s+/g, ' '));
  check('断网无同源资源请求失败',
    failedSameOrigin.length === 0,
    JSON.stringify(failedSameOrigin.slice(0, 5)));

  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n===== 结果: ${passed}/${results.length} PASS =====`);
  if (passed !== results.length) process.exit(1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
