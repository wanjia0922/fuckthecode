/* PoC 回归：Web 扩展宿主 Worker 能否经 BroadcastChannel 复用顶层终端。
 *
 * 验证三件事：
 *  1. PoC 扩展在 web extension host 激活（上报 activated）。
 *  2. 扩展 Worker 能 ping 到顶层 window.FTCTerminal（拿到 ready/cwd/commands）。
 *  3. 扩展 Worker 能命令终端运行命令并拿到输出（echo）。
 *
 * node scripts/verify-extension-terminal-poc.cjs
 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const html = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const cacheToken = (html.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  if (cacheToken) {
    await ctx.addInitScript(token => {
      try { localStorage.setItem('ftc-cache-bust-version', token); } catch (e) {}
    }, cacheToken);
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }
  async function paletteRun(title) {
    await page.keyboard.press('Control+Shift+p');
    await page.waitForTimeout(400);
    await page.keyboard.type(title, { delay: 20 });
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1200);
  }
  async function reports() {
    return page.evaluate(() => window.__FTCExtensionReports || []);
  }

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await page.waitForFunction(() => !!window.__FTCExtensionTerminalBridge, null, { timeout: 30000 });
    check('顶层注入了扩展终端桥接', true);

    // 打开终端让 FTCTerminal.ready，ping 才有意义
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });

    // 触发扩展激活；扩展激活后自动跑 ping + runCapture 自检。
    await paletteRun('FTC PoC: Ping terminal');
    await page.waitForFunction(() => {
      const rs = window.__FTCExtensionReports || [];
      return rs.some(r => r.value && r.value.cmd === 'run');
    }, null, { timeout: 30000 }).catch(() => {});
    const rs = await reports();
    check('PoC 扩展在 web extension host 激活',
      rs.some(r => r.value === 'activated'), JSON.stringify(rs.slice(0, 3)));
    const ping = rs.find(r => r.value && r.value.cmd === 'ping');
    check('扩展 Worker 经 BroadcastChannel ping 到顶层终端',
      !!ping && ping.value.ready === true && ping.value.commandCount > 0,
      JSON.stringify(ping && ping.value));

    const run = rs.find(r => r.value && r.value.cmd === 'run');
    check('扩展 Worker 能命令终端运行命令并拿到输出',
      !!run && /FTC_POC_OK/.test(String(run.value.output || '')),
      JSON.stringify(rs.map(r => r.value)));

    check('无页面致命错误',
      !errors.some(e => /Code: 81|define is not a function|BroadcastChannel/.test(e)),
      errors.slice(0, 3).join(' | '));
  } catch (e) {
    console.error('验证异常:', e.message);
    check('PoC 流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }
  console.log('\n===== 结果: ' + pass + '/' + (pass + fail) + ' PASS =====');
  process.exit(fail ? 1 : 0);
})();
