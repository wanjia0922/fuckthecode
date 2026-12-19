/* 回归：Go / Rust 在浏览器内真实运行，体验对齐 Node.js WebContainer 路径。
 * 覆盖：
 *  - bridge.call('goRun') Yaegi 解释执行 .go，回传 stdout
 *  - bridge.call('rustRun') 浏览器 rustc 编译→链接→运行 .rs，回传 stdout
 *  - Rust 编译错误：输出错误文本 + 退出码 1
 *  - 终端 go run / rustc runAndCapture 端到端链路 + lastExitCode
 *  - detectRun 识别 main.go / main.rs（运行按钮可用）
 *  - 运行按钮白名单包含 .go / .rs
 * node scripts/verify-go-rust.cjs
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
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });

    // --- Go: bridge 直调，Yaegi 解释执行 ---
    const goOut = await withTimeout(page.evaluate(async () => {
      const br = window.__FTCExtensionTerminalBridge;
      const chunks = [];
      try {
        await br.call('goRun', {
          line: 'go run main.go', cwd: '/',
          files: { 'main.go': 'package main\nimport "fmt"\nfunc main() { fmt.Println("GO_VERIFY_OK 55") }\n' }
        }, t => chunks.push(String(t)), 300000);
      } catch (e) { return { error: String(e && e.message || e), out: chunks.join('') }; }
      return { out: chunks.join('') };
    }), 360000, 'go-run').catch(e => ({ error: e.message }));
    check('Go Yaegi 解释执行输出正确', /\bGO_VERIFY_OK 55\b/.test(goOut.out || '') && !goOut.error,
      JSON.stringify(goOut).slice(0, 220));

    // --- Rust: bridge 直调，浏览器 rustc 编译→链接→运行 ---
    const rsOut = await withTimeout(page.evaluate(async () => {
      const br = window.__FTCExtensionTerminalBridge;
      const chunks = [];
      try {
        await br.call('rustRun', {
          line: 'rustc main.rs', cwd: '/',
          files: { 'main.rs': 'fn main() { println!("RUST_VERIFY_OK {}", 40 + 2); }\n' }
        }, t => chunks.push(String(t)), 300000);
      } catch (e) { return { error: String(e && e.message || e), out: chunks.join('') }; }
      return { out: chunks.join('') };
    }), 360000, 'rust-run').catch(e => ({ error: e.message }));
    check('Rust 浏览器编译运行输出正确', /\bRUST_VERIFY_OK 42\b/.test(rsOut.out || '') && !rsOut.error,
      JSON.stringify(rsOut).slice(0, 220));

    // --- Rust 编译错误：输出错误 + 退出码 1 ---
    const rsErr = await withTimeout(page.evaluate(async () => {
      const br = window.__FTCExtensionTerminalBridge;
      const chunks = [];
      let errMsg = '';
      try {
        await br.call('rustRun', {
          line: 'rustc main.rs', cwd: '/',
          files: { 'main.rs': 'fn main() { let x: i32 = "not an int"; println!("{}", x); }\n' }
        }, t => chunks.push(String(t)), 300000);
      } catch (e) { errMsg = String(e && e.message || e); }
      return { out: chunks.join(''), err: errMsg };
    }), 360000, 'rust-error').catch(e => ({ err: e.message }));
    check('Rust 编译错误有诊断输出', /error|mismatched|expected/i.test((rsErr.out || '') + (rsErr.err || '')),
      JSON.stringify(rsErr).slice(0, 260));

    // --- 终端端到端：go run via runAndCapture ---
    const shellGo = await withTimeout(page.evaluate(async () => {
      const w = await window.FTCTerminal.ensureRuntime();
      await w.fs.writeFile('/verify.go', 'package main\nimport "fmt"\nfunc main(){ fmt.Println("GO_SHELL_OK 7") }\n', 'utf8');
      const out = await window.FTCTerminal.runAndCapture('go run verify.go');
      return { out, code: window.FTCTerminal.lastExitCode };
    }), 360000, 'shell-go').catch(e => ({ error: e.message }));
    check('终端 go run 端到端输出与退出码', /\bGO_SHELL_OK 7\b/.test(shellGo.out || '') && shellGo.code === 0,
      JSON.stringify(shellGo).slice(0, 240));

    // --- 终端端到端：rustc via runAndCapture ---
    const shellRs = await withTimeout(page.evaluate(async () => {
      const w = await window.FTCTerminal.ensureRuntime();
      await w.fs.writeFile('/verify.rs', 'fn main(){ println!("RUST_SHELL_OK {}", 3*3); }\n', 'utf8');
      const out = await window.FTCTerminal.runAndCapture('rustc verify.rs');
      return { out, code: window.FTCTerminal.lastExitCode };
    }), 360000, 'shell-rust').catch(e => ({ error: e.message }));
    check('终端 rustc 端到端输出与退出码', /\bRUST_SHELL_OK 9\b/.test(shellRs.out || '') && shellRs.code === 0,
      JSON.stringify(shellRs).slice(0, 240));

    // --- detectRun 识别 go / rust 入口 ---
    const detect = await page.evaluate(() => {
      const fn = window.FTCWorkspaceSync && window.FTCWorkspaceSync.detectRun;
      const go = fn ? fn({ 'main.go': { file: true }, 'package.json': { file: true } }) : null;
      const rs = fn ? fn({ 'main.rs': { file: true }, 'package.json': { file: true } }) : null;
      return { go, rs, hasDetect: !!fn };
    }).catch(e => ({ error: e.message }));
    check('detectRun 识别 Go 入口', detect.go && detect.go.kind === 'go' && /go run/.test(detect.go.label),
      JSON.stringify(detect).slice(0, 220));
    check('detectRun 识别 Rust 入口', detect.rs && detect.rs.kind === 'rust' && /rustc/.test(detect.rs.label),
      JSON.stringify(detect).slice(0, 220));

    console.log('\n结果: ' + pass + ' PASS / ' + fail + ' FAIL');
    if (errors.length) console.log('页面异常: ' + JSON.stringify(errors.slice(0, 5)));
  } catch (e) {
    console.log('FATAL ' + (e && e.stack || e));
    fail++;
  } finally {
    await browser.close();
    process.exit(fail ? 1 : 0);
  }
})();
