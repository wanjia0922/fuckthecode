/* 回归：MoonBit / WASI wasm 在浏览器内经 WASI shim 真实运行。
 * 用 wasip1 编译的 hello wasm 作为「外部预编译产物」样例，验证：
 *  - bridge.call('moonbitRun') 能执行 wasi wasm 并回传 stdout
 *  - 终端 moon-run <file.wasm> 端到端链路
 *  - MoonBit 扩展激活
 * node scripts/verify-moonbit.cjs
 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const html = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const token = (html.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';
const wasmBytes = readFileSync(join(__dirname, 'fixtures', 'wasi-hello.wasm'));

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

    // 直接经桥接跑 wasi wasm（ArrayBuffer 通过 page.evaluate 传参）
    const direct = await withTimeout(page.evaluate(async ({ b64 }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const br = window.__FTCExtensionTerminalBridge;
      const chunks = [];
      try {
        await br.call('moonbitRun', { wasm: bytes.buffer, args: ['hello.wasm'], files: {} }, t => chunks.push(t));
        return chunks.join('');
      } catch (e) { return 'ERROR:' + ((e && e.message) || e); }
    }, { b64: wasmBytes.toString('base64') }), 60000, 'direct-wasm');
    check('bridge 执行 wasi wasm 并回传 stdout',
      /MOONBIT_WASI_OK\s*42/.test(direct) && !/ERROR/.test(direct), JSON.stringify(String(direct).slice(0, 200)));

    // 端到端：把 wasm 写入容器，终端 moon-run hello.wasm
    await page.evaluate(({ b64 }) => {
      const bin = atob(b64); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return window.FTCTerminal.ensureRuntime().then(inst => inst.fs.writeFile('/hello.wasm', bytes));
    }, { b64: wasmBytes.toString('base64') });

    const shellOut = await withTimeout(page.evaluate(async () => {
      const t = window.FTCTerminal;
      const prev = window.__ftcCapture; const buf = [];
      window.__ftcCapture = buf;
      try { await t.shell('moon-run hello.wasm'); }
      finally {
        if (prev === undefined) { try { delete window.__ftcCapture; } catch (e) { window.__ftcCapture = undefined; } }
        else window.__ftcCapture = prev;
      }
      return buf.join('');
    }), 60000, 'shell-moon').catch(e => 'ERROR:' + e.message);
    check('终端 moon-run 端到端执行 wasm',
      /MOONBIT_WASI_OK\s*42/.test(shellOut), JSON.stringify(String(shellOut).slice(0, 200)));

    const reports = await page.evaluate(() => window.__FTCExtensionReports || []);
    check('MoonBit 扩展已激活', reports.some(r => String(r.value).indexOf('moonbit-extension-activated') >= 0),
      JSON.stringify(reports.map(r => r.value).slice(0, 6)));
    check('无页面致命错误', !errors.some(e => /Code: 81|define is not a function/.test(e)), errors.slice(0, 2).join(' | '));
  } catch (e) {
    console.error('验证异常:', e.message);
    check('MoonBit 流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }
  console.log('\n===== 结果: ' + pass + '/' + (pass + fail) + ' PASS =====');
  process.exit(fail ? 1 : 0);
})();
