/* 回归：Python / Pyodide 通过 Web 扩展桥在浏览器内真实运行。
 * 验证：-c 计算、script.py 读工作区文件、扩展激活、终端 shell 集成。
 * node scripts/verify-python.cjs
 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const html = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const token = (html.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  if (token) await ctx.addInitScript(t => { try { localStorage.setItem('ftc-cache-bust-version', t); } catch (e) {} }, token);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
  let pass = 0, fail = 0;
  const check = (label, ok, detail) => {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  };
  const withTimeout = (pr, ms, tag) => Promise.race([
    pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout:' + tag)), ms))
  ]);

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });

    // 直接经桥接运行，拿到 stdout 文本（带硬超时防挂死）
    const callPy = (line, files) => withTimeout(page.evaluate(async ({ line, files }) => {
      const br = window.__FTCExtensionTerminalBridge;
      const chunks = [];
      try {
        await br.call('pythonRun', { line: line, files: files || {}, cwd: '' }, t => chunks.push(t));
        return chunks.join('');
      } catch (e) { return 'ERROR:' + ((e && e.message) || e); }
    }, { line, files }), 40000, line);

    const r1 = await callPy("python -c 'print(2+2)'");
    check('python -c 输出正确', /4/.test(r1) && !/ERROR/.test(r1), JSON.stringify(r1.slice(0, 160)));

    const r2 = await callPy('python hello.py', { 'hello.py': 'x = 6 * 7\nprint("ANSWER", x)\n' });
    check('python script.py 读工作区文件并运行', /ANSWER\s*42/.test(r2), JSON.stringify(r2.slice(0, 160)));

    const r3 = await callPy("python -c 'import sys; print(sys.version_info[0])'");
    check('python 解释器可用（版本 3）', /3/.test(r3) && !/ERROR/.test(r3), JSON.stringify(r3.slice(0, 120)));

    // 终端 shell 集成：python 命令经 executeSimple 走桥接，输出写进终端 capture
    const shellOut = await withTimeout(page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.writeFile('/shell_test.py', 'print("SHELL_OK")\n', 'utf8');
      const t = window.FTCTerminal;
      const prev = window.__ftcCapture; const buf = [];
      window.__ftcCapture = buf;
      try { await t.shell('python shell_test.py'); }
      finally {
        if (prev === undefined) { try { delete window.__ftcCapture; } catch (e) { window.__ftcCapture = undefined; } }
        else window.__ftcCapture = prev;
      }
      return buf.join('');
    }), 120000, 'shell').catch(e => 'ERROR:' + e.message);
    check('终端 shell 里 python 命令可用', /SHELL_OK/.test(shellOut), JSON.stringify(String(shellOut).slice(0, 160)));

    const reports = await page.evaluate(() => window.__FTCExtensionReports || []);
    check('Python 扩展已激活', reports.some(r => String(r.value).indexOf('python-extension-activated') >= 0),
      JSON.stringify(reports.map(r => r.value).slice(0, 5)));
    check('无页面致命错误', !errors.some(e => /Code: 81|define is not a function/.test(e)), errors.slice(0, 2).join(' | '));
  } catch (e) {
    console.error('验证异常:', e.message);
    check('Python 流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }
  console.log('\n===== 结果: ' + pass + '/' + (pass + fail) + ' PASS =====');
  process.exit(fail ? 1 : 0);
})();
