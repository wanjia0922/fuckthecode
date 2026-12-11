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

async function runAndWait(page, expectText, label, viaTab) {
  await page.evaluate(() => {
    window.__ftcWcLastExit = undefined;
    window.__ftcWcLastError = undefined;
  });
  if (viaTab) {
    await page.locator('.editor-group-container.active .editor-actions a.ftc-wc-tab-run').first().click();
  } else {
    await page.evaluate(() => window.FTCWebContainer.run());
  }
  await page.waitForFunction(() => window.__ftcWcLastExit !== undefined ||
    window.__ftcWcLastError !== undefined, null, { timeout: 180000 });
  const r = await page.evaluate(() => {
    const panel = document.querySelector('.panel');
    const host = document.getElementById('ftc-wc-terminal');
    const tab = Array.prototype.find.call(
      document.querySelectorAll('.panel .composite-bar li.action-item'),
      li => /Terminal/i.test(li.querySelector('.action-label')?.getAttribute('aria-label') || ''));
    return {
      exit: window.__ftcWcLastExit,
      error: window.__ftcWcLastError,
      output: window.__ftcWcLastOutput || '',
      terminalMounted: !!host && !!host.querySelector('.xterm'),
      inBottomPanel: !!document.querySelector('.panel .content #terminal'),
      panelHeight: panel ? Math.round(panel.getBoundingClientRect().height) : 0,
      tabActive: !!tab && tab.classList.contains('checked')
    };
  });
  check(label + '：运行成功', r.exit === 0 && !r.error,
    'exit=' + r.exit + (r.error ? ' error=' + r.error : ''));
  const norm = s => (s || '').replace(/\s+/g, ' ');
  const okOut = norm(r.output).includes(norm(expectText));
  check(label + '：输出包含预期内容', okOut,
    okOut ? norm(r.output).slice(-220) : JSON.stringify(r.output.slice(-220)));
  check(label + '：原生 Terminal 已挂载且面板展开',
    r.terminalMounted && r.inBottomPanel && r.tabActive && r.panelHeight > 60, JSON.stringify(r));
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
  check('终端模块已加载', await page.evaluate(() => !!window.FTCTerminal));
  check('状态栏 Run TS/JS 按钮已移除', await page.locator('#ftc-wc-run').count() === 0);
  await page.locator('[aria-label="Application Menu"]').click();
  await page.waitForTimeout(500);
  await page.locator('.monaco-menu-container .action-label[aria-label="File"]').first().hover();
  await page.waitForTimeout(900);
  check('File 菜单出现 Run in WebContainer...',
    await page.locator('.action-label[aria-label="Run in WebContainer..."]').count() === 1);
  // 鼠标从原生项滑到注入项，只允许一个高亮
  const nativeItem = page.locator('.action-label[aria-label="Save As..."]').first();
  const wcItem = page.locator('.action-label[aria-label="Run in WebContainer..."]').first();
  const nb = await nativeItem.boundingBox();
  const wb = await wcItem.boundingBox();
  if (nb && wb) {
    await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2);
    await page.waitForTimeout(180);
    await page.mouse.move(wb.x + wb.width / 2, wb.y + wb.height / 2, { steps: 10 });
    await page.waitForTimeout(350);
  }
  const hover = await wcItem.evaluate(el => {
    const ul = el.closest('.actions-container');
    const native = [...ul.querySelectorAll('a.action-menu-item:not(.ftc-menu-item)')]
      .find(a => ((a.querySelector('.action-label') || {}).textContent || '').trim() === 'Save As...');
    const style = n => {
      if (!n) return { bg: 'none', outline: 'none' };
      const cs = getComputedStyle(n);
      return { bg: cs.backgroundColor, outline: cs.outlineStyle };
    };
    return {
      native: style(native), own: style(el.closest('a.action-menu-item')),
      focused: ul.querySelectorAll('li.action-item.focused').length,
      focusedLabels: [...ul.querySelectorAll('li.action-item.focused')]
        .map(li => ((li.querySelector('.action-label') || {}).textContent || '').trim()),
      flag: document.body.classList.contains('ftc-menu-injected-hover')
    };
  });
  check('hover WebContainer 菜单项时只亮一个且无底色',
    /rgba\(0, 0, 0, 0\)|transparent/.test(hover.native.bg) &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(hover.own.bg) &&
    hover.own.outline === 'solid' && hover.native.outline === 'none' &&
    hover.focused === 1 && hover.flag, JSON.stringify(hover));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await newFileAndType(page, 'console.log("Hello from editor");\nconsole.log("2+2 =", 2 + 2);\n');
  await runAndWait(page, 'Hello from editor', 'JS');

  await newFileAndType(page, 'const n: number = 42;\nconsole.log("TS result:", n + 1);\n');
  const runButtonPos = await page.evaluate(() => {
    const a = document.querySelector('.editor-group-container.active .editor-actions a.ftc-wc-tab-run');
    const inTab = !!document.querySelector('.tab.active .tab-actions a.ftc-wc-tab-run');
    if (!a) return { inEditorActions: false, inTab, rightGap: -1 };
    const r = a.getBoundingClientRect();
    return {
      inEditorActions: true,
      inTab,
      rightGap: Math.round(window.innerWidth - r.right),
      x: Math.round(r.x),
      y: Math.round(r.y)
    };
  });
  check('TS 运行按钮在编辑器右侧 actions',
    runButtonPos.inEditorActions && !runButtonPos.inTab &&
    runButtonPos.rightGap >= 0 && runButtonPos.rightGap < 120,
    JSON.stringify(runButtonPos));
  await runAndWait(page, 'TS result: 43', 'TS', true);

  check('无页面致命错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n===== 结果: ${passed}/${results.length} PASS =====`);
  if (passed !== results.length) process.exit(1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
