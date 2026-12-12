/* 回归：欢迎页 Open Folder 点击不再报原生错误，改走 addRootFolder。
 *
 * 不动下载产物，靠 app/open-folder-fix.js 的捕获阶段拦截把入口改道。
 * A/B 验证：屏蔽脚本必须复现原生 "Can't open folders" 报错。
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';

async function run(blockFix) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({
    serviceWorkers: 'allow',
    permissions: ['clipboard-read', 'clipboard-write']
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => {
    if (/Can't open folders/i.test(m.text())) errors.push(m.text().slice(0, 120));
  });

  if (blockFix) {
    await page.route('**/open-folder-fix.js', r =>
      r.fulfill({ status: 200, contentType: 'application/javascript', body: '/* blocked */' }));
  }

  try {
    await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await page.locator('#offlineCard').click();
    await page.waitForTimeout(14000);
    await page.getByRole('button', { name: /Open Folder/i }).first().click();
    await page.waitForTimeout(5000);
    return { errors, loaded: await page.evaluate(() => typeof window.FTCOpenFolderFix) };
  } finally {
    await browser.close();
  }
}

(async () => {
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }

  const fixed = await run(false);
  check('Open Folder 修复脚本已加载', fixed.loaded === 'object', JSON.stringify(fixed.loaded));
  check('点击 Open Folder 不报原生错误', fixed.errors.length === 0, JSON.stringify(fixed.errors));

  const blocked = await run(true);
  check('A/B 对照：屏蔽脚本后复现原生错误', blocked.errors.length > 0, JSON.stringify(blocked.errors));

  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
