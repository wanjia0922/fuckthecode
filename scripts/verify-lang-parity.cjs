/* 回归：Python / MoonBit 运行体验与 Node.js (WebContainer) 对齐。
 * 覆盖：多行输出保留换行、干净 traceback + 退出码、cwd/argv/相对路径/本地 import、
 * Ctrl+C 中断（含阻塞 sleep 的后备终止）、MoonBit 编译错误不重复、无参数运行不受坏文件影响。
 * node scripts/verify-lang-parity.cjs
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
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
    await page.waitForTimeout(12000);
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });

    // Python：错误输出干净、退出码 1、多行换行保留
    const pyErr = await page.evaluate(async () => {
      const w = await window.FTCTerminal.ensureRuntime();
      await w.fs.writeFile('/lp_err.py', 'print("L1")\nprint("L2")\nraise ValueError("boom")\n', 'utf8');
      const out = await window.FTCTerminal.runAndCapture('python lp_err.py');
      return { out, code: window.FTCTerminal.lastExitCode };
    });
    check('Python 多行输出保留换行', /L1\nL2\n/.test(pyErr.out), JSON.stringify(pyErr.out.slice(0, 60)));
    check('Python traceback 无 Pyodide 内部帧', /File "\/lp_err\.py", line 3/.test(pyErr.out) && !/_pyodide|_base\.py|<exec>/.test(pyErr.out),
      JSON.stringify(pyErr.out.slice(0, 220)));
    check('Python 异常退出码为 1', pyErr.code === 1, 'code=' + pyErr.code);

    // Python：cwd / argv / 相对路径 / ../ / 本地 import
    const pyCwd = await page.evaluate(async () => {
      const w = await window.FTCTerminal.ensureRuntime();
      await w.fs.mkdir('/lpsub', { recursive: true }).catch(() => {});
      await w.fs.writeFile('/lpsub/main.py', 'import os, sys\nprint("CWD", os.getcwd())\nprint("ARGV", sys.argv)\nprint("DATA", open("data.txt").read().strip())\nprint("UP", open("../up.txt").read().strip())\nimport helper\nprint("HELPER", helper.VAL)\n', 'utf8');
      await w.fs.writeFile('/lpsub/data.txt', 'sub-data', 'utf8');
      await w.fs.writeFile('/lpsub/helper.py', 'VAL = 777\n', 'utf8');
      await w.fs.writeFile('/up.txt', 'root-data', 'utf8');
      await window.FTCTerminal.shell('cd lpsub');
      const out = await window.FTCTerminal.runAndCapture('python main.py a1 "b 2"');
      await window.FTCTerminal.shell('cd /');
      return { out, code: window.FTCTerminal.lastExitCode };
    });
    check('Python cwd 与 Node 进程一致', /CWD \/lpsub\n/.test(pyCwd.out) && pyCwd.code === 0, JSON.stringify(pyCwd.out));
    check('Python argv 保持原样拆分', /ARGV \['main\.py', 'a1', 'b 2'\]/.test(pyCwd.out), JSON.stringify(pyCwd.out));
    check('Python 可读相对路径 / 上级目录 / 本地模块', /DATA sub-data/.test(pyCwd.out) && /UP root-data/.test(pyCwd.out) && /HELPER 777/.test(pyCwd.out),
      JSON.stringify(pyCwd.out));

    // Python Ctrl+C 中断（阻塞在 time.sleep 也要能停）并可恢复下一次运行
    await page.evaluate(async () => {
      const w = await window.FTCTerminal.ensureRuntime();
      await w.fs.writeFile('/lp_slow.py', 'import time\nprint("SLEEPING", flush=True)\ntime.sleep(30)\nprint("NEVER")\n', 'utf8');
      window.__lpSlow = window.FTCTerminal.runAndCapture('python lp_slow.py');
    });
    await page.waitForTimeout(3500);
    const aborted = await page.evaluate(() => {
      const did = window.__FTCExtensionTerminalBridge.abort();
      return did;
    });
    const slowOut = await withTimeout(page.evaluate(() => window.__lpSlow), 8000, 'abort-python').catch(e => 'ERR:' + e.message);
    const abortState = await page.evaluate(() => ({ busy: window.FTCTerminal.busy, code: window.FTCTerminal.lastExitCode }));
    check('Python 运行中可被 Ctrl+C 中断', aborted === true && /SLEEPING/.test(String(slowOut)) && !/NEVER/.test(String(slowOut)) && abortState.busy === false,
      JSON.stringify({ aborted, short: String(slowOut).slice(0, 80), ...abortState }));
    const afterAbort = await page.evaluate(async () => {
      const out = await window.FTCTerminal.runAndCapture("python -c 'print(\"AFTER_ABORT_OK\")'");
      return { out, code: window.FTCTerminal.lastExitCode };
    });
    check('Python 中断后下一次运行正常', /AFTER_ABORT_OK/.test(afterAbort.out) && afterAbort.code === 0, JSON.stringify(afterAbort));

    // MoonBit：编译错误只输出一次诊断、退出码 1；正常代码退出码 0
    const mb = await page.evaluate(async () => {
      const w = await window.FTCTerminal.ensureRuntime();
      await w.fs.writeFile('/lp_bad.mbt', 'fn main {\n  println(no_such_var)\n}\n', 'utf8');
      const badOut = await window.FTCTerminal.runAndCapture('moon lp_bad.mbt');
      const badCode = window.FTCTerminal.lastExitCode;
      await w.fs.writeFile('/lp_main.mbt', 'fn main {\n  println("LP_MBT_OK")\n}\n', 'utf8');
      const okOut = await window.FTCTerminal.runAndCapture('moon-run lp_main.mbt');
      const okCode = window.FTCTerminal.lastExitCode;
      return { badOut, badCode, okOut, okCode };
    });
    check('MoonBit 编译错误不重复打印', (String(mb.badOut).match(/no_such_var is unbound/g) || []).length === 1 && mb.badCode === 1,
      JSON.stringify({ out: mb.badOut, code: mb.badCode }));
    check('MoonBit 正常运行退出码 0', /LP_MBT_OK\n/.test(mb.okOut) && mb.okCode === 0, JSON.stringify({ out: mb.okOut, code: mb.okCode }));

    check('无页面致命错误', !errors.some(e => /Code: 81|define is not a function/.test(e)), errors.slice(0, 2).join(' | '));
  } catch (e) {
    console.error('验证异常:', e.message);
    check('语言体验一致性流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }
  console.log('\n===== 结果: ' + pass + '/' + (pass + fail) + ' PASS =====');
  process.exit(fail ? 1 : 0);
})();
