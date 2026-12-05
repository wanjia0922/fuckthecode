/* 固化验证：内置扩展视图的 Install 按钮已被桥接，点击后能真正下载安装 VSIX
 *
 *   node scripts/verify-gallery-bridge.cjs
 *   FTC_BASE_ORIGIN=https://vs.toolcode.site node scripts/verify-gallery-bridge.cjs
 */
let chromium;
try { ({ chromium } = require('playwright-core')); }
catch (e) { ({ chromium } = require('playwright')); }

const BASE = (process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080').replace(/\/$/, '');
const TARGET = 'GitHub.github-vscode-theme';
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

(async () => {
  let browser;
  try { browser = await chromium.launch({ channel: 'msedge', headless: true }); }
  catch (e) { browser = await chromium.launch({ headless: true }); }

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const p = await ctx.newPage();
  const pageErrors = [];
  p.on('pageerror', e => pageErrors.push(String(e)));

  try {
    await p.goto(BASE + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await p.waitForTimeout(8000);

    // 桥接脚本 + 安装器核心已注入 workbench 页面
    const libs = await p.evaluate(() => ({ ext: typeof window.FTCExt, sw: 'serviceWorker' in navigator }));
    check('workbench 已加载安装器核心', libs.ext === 'object', JSON.stringify(libs));

    await p.keyboard.press('Control+Shift+X');
    await p.waitForTimeout(2500);
    await p.keyboard.type('github theme', { delay: 35 });
    await p.waitForTimeout(6000);

    const btn = await p.evaluate(id => {
      const row = document.querySelector('.monaco-list-row[data-extension-id="' + id + '"]') ||
                  document.querySelector('.monaco-list-row');
      const a = row && row.querySelector('.extension-action[aria-label="Install"]');
      if (!a) return null;
      return {
        bridged: a.getAttribute('data-ftc-bridge'),
        ariaDisabled: a.getAttribute('aria-disabled'),
        cls: String(a.className),
        id: row.getAttribute('data-extension-id')
      };
    }, TARGET);
    check('内置 Install 按钮不再 disabled 且已桥接',
      !!btn && btn.bridged === '1' && btn.ariaDisabled !== 'true', JSON.stringify(btn));

    // 回归检查：早期版本把 install-other-server 变体一起解除 disabled，
    // 导致每行冒出 4 个 Install 按钮。这里要求每行可见按钮严格为 1 个。
    const perRow = await p.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.monaco-list-row[data-extension-id]'));
      return rows.map(r => {
        const all = Array.from(r.querySelectorAll('.extension-action[aria-label="Install"]'));
        return all.filter(a => {
          const li = a.closest('li.action-item');
          return getComputedStyle(a).display !== 'none' &&
            (!li || getComputedStyle(li).display !== 'none');
        }).length;
      });
    });
    check('每行只显示 1 个 Install 按钮',
      perRow.length > 0 && perRow.every(n => n === 1),
      'rows=' + perRow.length + ', 可见按钮数=' + JSON.stringify(perRow));

    const sel = '.monaco-list-row .extension-action[aria-label="Install"]';
    const exactSel = '.monaco-list-row[data-extension-id="' + TARGET + '"] .extension-action[aria-label="Install"]';
    const useSel = (await p.locator(exactSel).count()) ? exactSel : sel;
    await p.locator(useSel).first().click({ timeout: 12000 });

    await p.waitForFunction(() => {
      const t = document.getElementById('ftc-bridge-toast');
      return t && /已安装|安装失败/.test(t.innerText);
    }, null, { timeout: 90000 });

    const toastText = await p.evaluate(() => document.getElementById('ftc-bridge-toast').innerText);
    check('点击内置 Install 完成 VSIX 下载解包安装', /已安装/.test(toastText),
      toastText.slice(0, 220).replace(/\n/g, ' | '));

    const installed = await p.evaluate(() => window.FTCExt.list().map(e => e.id));
    check('扩展写入用户安装清单', installed.some(id => /github-vscode-theme/i.test(id)),
      installed.join(', '));

    // 重新打开 workbench，确认扩展被注入 additionalBuiltinExtensions
    await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await p.waitForTimeout(5000);
    const injected = await p.evaluate(() => {
      const m = document.getElementById('vscode-workbench-web-configuration');
      const cfg = JSON.parse(m.getAttribute('data-settings'));
      return (cfg.additionalBuiltinExtensions || []).map(u => u.path);
    });
    check('重新打开后注入 additionalBuiltinExtensions',
      injected.some(p => p.indexOf('/__ftc_ext__/') === 0 && /github-vscode-theme/i.test(p)),
      injected.filter(p => p.indexOf('/__ftc_ext__/') === 0).join(', '));

    check('无扩展宿主致命错误',
      !pageErrors.some(e => /Code: 81|define is not a function/.test(e)),
      pageErrors.slice(0, 2).join(' | '));
  } catch (e) {
    console.error('\n验证异常:', e.message);
    console.error('PAGEERRORS:', pageErrors.slice(0, 5).join('\n'));
    check('验证流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }

  const failed = results.filter(r => !r.ok);
  console.log('\n===== 结果: ' + (results.length - failed.length) + '/' + results.length + ' PASS =====');
  process.exit(failed.length ? 1 : 0);
})();
