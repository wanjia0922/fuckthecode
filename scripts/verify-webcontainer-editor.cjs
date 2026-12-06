/* 验证 WebContainer Node 运行时接入编辑器：
 *  - 状态栏 / File 菜单入口
 *  - 当前编辑器 JS 代码可直接运行
 *  - TypeScript 类型标注也能运行（Node 24 类型擦除或 tsx 回退）
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';
const MOD = ORIGIN + '/vscode/out/vs/workbench/workbench.web.main.internal.js';
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

async function newFileAndType(page, code) {
  await page.evaluate(async mod => {
    const m = await import(mod);
    await m.commands.executeCommand('workbench.action.files.newUntitledFile');
  }, MOD);
  await page.waitForTimeout(1800);
  await page.keyboard.type(code);
  await page.waitForTimeout(600);
}

async function runAndWait(page, expectText, label) {
  await page.evaluate(() => {
    window.__ftcWcLastExit = undefined;
    window.__ftcWcLastError = undefined;
  });
  await page.evaluate(() => window.FTCWebContainer.run());
  await page.waitForFunction(() => window.__ftcWcLastExit !== undefined ||
    window.__ftcWcLastError !== undefined, null, { timeout: 180000 });
  const r = await page.evaluate(() => ({
    exit: window.__ftcWcLastExit,
    error: window.__ftcWcLastError,
    output: document.querySelector('#ftc-wc-panel .ftc-wc-out')?.textContent || '',
    visible: !document.getElementById('ftc-wc-panel')?.classList.contains('hidden')
  }));
  check(label + '：运行成功', r.exit === 0 && !r.error,
    'exit=' + r.exit + (r.error ? ' error=' + r.error : ''));
  const norm = s => (s || '').replace(/\s+/g, ' ');
  const okOut = norm(r.output).includes(norm(expectText));
  check(label + '：输出包含预期内容', okOut,
    okOut ? norm(r.output).slice(-220) : JSON.stringify(r.output.slice(-220)));
  check(label + '：输出面板已打开', r.visible);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({
    serviceWorkers: 'allow',
    permissions: ['clipboard-read', 'clipboard-write']
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.locator('#offlineCard').click();
  await page.waitForTimeout(16000);

  check('桥接模块已加载', await page.evaluate(() => !!window.FTCWebContainer));
  check('状态栏出现 Run TS/JS', await page.locator('#ftc-wc-run').count() === 1);
  await page.locator('[aria-label="Application Menu"]').click();
  await page.waitForTimeout(500);
  await page.locator('.monaco-menu-container .action-label[aria-label="File"]').first().hover();
  await page.waitForTimeout(900);
  check('File 菜单出现 Run in WebContainer...',
    await page.locator('.action-label[aria-label="Run in WebContainer..."]').count() === 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await newFileAndType(page, 'console.log("Hello from editor");\nconsole.log("2+2 =", 2 + 2);\n');
  await runAndWait(page, 'Hello from editor', 'JS');

  await newFileAndType(page, 'const n: number = 42;\nconsole.log("TS result:", n + 1);\n');
  await runAndWait(page, 'TS result: 43', 'TS');

  check('无页面致命错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n===== 结果: ${passed}/${results.length} PASS =====`);
  if (passed !== results.length) process.exit(1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
