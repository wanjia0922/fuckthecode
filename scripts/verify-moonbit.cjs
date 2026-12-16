/* 回归：MoonBit 在浏览器内直接运行 .mbt 源码 + 外部预编译 wasm。
 * 验证：
 *  - bridge.call('moonbitSourceRun') 浏览器内编译并执行 .mbt，回传 stdout
 *  - 终端 moon-run <file.mbt> / moon <file.mbt> 端到端链路
 *  - 工作区入口识别 .mbt（运行按钮可直接跑）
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
const SOURCE = 'fn main {\n  println("MOONBIT_SOURCE_OK 42")\n}\n';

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
  const shellCapture = (cmd) => withTimeout(page.evaluate(async (command) => {
    const t = window.FTCTerminal;
    const prev = window.__ftcCapture; const buf = [];
    window.__ftcCapture = buf;
    try { await t.shell(command); }
    finally {
      if (prev === undefined) { try { delete window.__ftcCapture; } catch (e) { window.__ftcCapture = undefined; } }
      else window.__ftcCapture = prev;
    }
    return buf.join('');
  }, cmd), 180000, 'shell:' + cmd).catch(e => 'ERROR:' + e.message);

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });

    // 直接运行 .mbt 源码：浏览器内编译 + 执行，不依赖 moonc / wasm
    const srcDirect = await withTimeout(page.evaluate(async ({ code }) => {
      const br = window.__FTCExtensionTerminalBridge;
      const chunks = [];
      try {
        await br.call('moonbitSourceRun', {
          files: [{ name: 'main.mbt', content: code }], entry: 'main.mbt'
        }, t => chunks.push(t));
        return chunks.join('');
      } catch (e) { return 'ERROR:' + ((e && e.message) || e); }
    }, { code: SOURCE }), 180000, 'direct-source');
    check('bridge 浏览器内编译执行 .mbt',
      /MOONBIT_SOURCE_OK\s*42/.test(srcDirect) && !/ERROR/.test(srcDirect),
      JSON.stringify(String(srcDirect).slice(0, 200)));

    // 端到端：把源码写进容器，终端直接运行
    await page.evaluate(({ code }) =>
      window.FTCTerminal.ensureRuntime().then(inst => inst.fs.writeFile('/main.mbt', code)),
    { code: SOURCE });
    const srcShell = await shellCapture('moon-run main.mbt');
    check('终端 moon-run main.mbt 直接运行源码',
      /MOONBIT_SOURCE_OK\s*42/.test(srcShell), JSON.stringify(String(srcShell).slice(0, 200)));
    const srcAlias = await shellCapture('moon main.mbt');
    check('终端 moon <file.mbt> 别名',
      /MOONBIT_SOURCE_OK\s*42/.test(srcAlias), JSON.stringify(String(srcAlias).slice(0, 200)));

    const plan = await page.evaluate(({ code }) => {
      const tree = { 'main.mbt': { file: { contents: code } } };
      return window.FTCWorkspaceSync && window.FTCWorkspaceSync.detectRun
        ? window.FTCWorkspaceSync.detectRun(tree) : null;
    }, { code: SOURCE });
    check('工作区 .mbt 入口可直接运行',
      !!(plan && plan.kind === 'moonbit' && /main\.mbt/.test(plan.label)),
      JSON.stringify(plan));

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
