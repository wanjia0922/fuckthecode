/* 回归：MoonBit Web 扩展（官网 moonpad-monaco 0.2.0 形态）
 * 验证：
 *  - 扩展贡献 languages/grammars（官方 source.moonbit TextMate 语法）
 *  - 扩展激活
 *  - 顶层桥 moonbitCheck 返回编译器诊断（错误代码与位置）
 *  - 编辑器语言模式可切到 MoonBit，Check 命令把诊断写进 DiagnosticCollection（红色波浪线）
 *  - 修复代码后诊断清空
 * node scripts/verify-moonbit-extension.cjs
 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const extDir = join(__dirname, '..', 'extensions', 'ftc-moonbit');
const pkg = JSON.parse(readFileSync(join(extDir, 'package.json'), 'utf8'));
const grammar = JSON.parse(readFileSync(join(extDir, 'syntaxes', 'moonbit.tmLanguage.json'), 'utf8'));
const html = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const token = (html.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';


(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 1440, height: 900 } });
  if (token) await ctx.addInitScript(t => { try { localStorage.setItem('ftc-cache-bust-version', t); } catch (e) {} }, token);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
  let pass = 0, fail = 0;
  const check = (label, ok, detail) => {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  };
  const wait = ms => page.waitForTimeout(ms);
  const countErrors = () => page.evaluate(() => Array.from(document.querySelectorAll('.squiggly-error'))
    .filter(e => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).length);
  const withTimeout = (pr, ms, tag) => Promise.race([
    pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout:' + tag)), ms))
  ]);

  try {
    check('扩展声明 moonbit 语言', !!(pkg.contributes.languages || []).some(l => l.id === 'moonbit'));
    check('扩展声明官方 source.moonbit TextMate 语法',
      !!(pkg.contributes.grammars || []).some(g => g.scopeName === 'source.moonbit' && g.language === 'moonbit'));
    check('TextMate 语法包含 MoonBit 关键字与注释规则',
      grammar.scopeName === 'source.moonbit' && grammar.repository && !!grammar.repository.keywords && !!grammar.repository.comments);

    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await page.waitForFunction(() =>
      (window.__FTCExtensionReports || []).some(r => String(r.value).indexOf('moonbit-extension-activated') >= 0),
      null, { timeout: 90000 });
    check('MoonBit Web 扩展已激活', true);

    // 桥协议：错误源码返回诊断；正确源码诊断为空
    const bad = await withTimeout(page.evaluate(() =>
      window.__FTCExtensionTerminalBridge.call('moonbitCheck', {
        code: 'fn main {\n  println(no_such_var)\n}\n', filename: 'main.mbt'
      })), 90000, 'check-bad').catch(e => ({ error: e.message }));
    const badDiags = (bad && bad.diagnostics) || [];
    check('moonbitCheck 对未定义变量返回诊断',
      badDiags.length > 0 && /no_such_var|unbound/i.test(JSON.stringify(badDiags)),
      JSON.stringify(badDiags).slice(0, 300));

    const good = await withTimeout(page.evaluate(() =>
      window.__FTCExtensionTerminalBridge.call('moonbitCheck', {
        code: 'fn main {\n  println("FTC_OK")\n}\n', filename: 'main.mbt'
      })), 90000, 'check-good').catch(e => ({ error: e.message }));
    check('moonbitCheck 对正确源码无错误诊断',
      Array.isArray(good && good.diagnostics) && !good.diagnostics.some(d => d.level === 'error'),
      JSON.stringify(good).slice(0, 240));

    // 编辑器：语言模式切到 MoonBit -> 执行 Check 命令 -> 出现波浪线 -> 修复后清空
    const baseline = await countErrors();
    await page.keyboard.press('Control+n');
    await wait(1200);
    // Monaco 自动闭合大括号：故意省略末尾 }，避免产生多余括号
    await page.keyboard.insertText('fn main {\n  println(no_such_var)\n');
    await page.keyboard.press('Control+Shift+p');
    await wait(700);
    await page.keyboard.type('Change Language Mode');
    await wait(700);
    await page.keyboard.press('Enter');
    await wait(700);
    await page.keyboard.type('MoonBit');
    await wait(1000);
    await page.keyboard.press('Enter');
    await wait(1200);
    const status = await page.evaluate(() => (document.querySelector('.statusbar') || {}).innerText || '');
    check('编辑器识别 MoonBit 语言模式', /MoonBit/i.test(status), status.replace(/\s+/g, ' ').trim().slice(0, 100));

    await page.keyboard.press('Control+Shift+p');
    await wait(700);
    await page.keyboard.type('FTC MoonBit: Check diagnostics');
    await wait(800);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.squiggly-error'))
      .some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }),
      null, { timeout: 45000 }).catch(() => {});
    const errCount = await countErrors();
    check('Check 命令在编辑器写入错误波浪线', errCount > baseline,
      'squiggly-error=' + errCount + ' baseline=' + baseline);

    // 正确源码：新建另一个 untitled 文件并切到 MoonBit，避免替换输入受自动缩进干扰
    await page.keyboard.press('Control+n');
    await wait(1200);
    await page.keyboard.insertText('fn main {\n  println("FIXED")\n');
    await page.keyboard.press('Control+Shift+p');
    await wait(700);
    await page.keyboard.type('Change Language Mode');
    await wait(700);
    await page.keyboard.press('Enter');
    await wait(700);
    await page.keyboard.type('MoonBit');
    await wait(1000);
    await page.keyboard.press('Enter');
    await wait(1000);
    await page.keyboard.press('Control+Shift+p');
    await wait(700);
    await page.keyboard.type('FTC MoonBit: Check diagnostics');
    await wait(800);
    await page.keyboard.press('Enter');
    await wait(1500);
    const toast2 = await page.evaluate(() => (document.querySelector('.notifications-toasts') || {}).innerText || '');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.squiggly-error'))
      .every(e => { const r = e.getBoundingClientRect(); return !(r.width > 0 && r.height > 0); }),
      null, { timeout: 45000 }).catch(() => {});
    const errAfter = await countErrors();
    check('正确源码无诊断（错误波浪线消失）', errAfter <= baseline && /无错误/.test(toast2),
      'squiggly-error=' + errAfter + ' baseline=' + baseline + ' toast=' + JSON.stringify(toast2.slice(-160)));

    check('无页面致命错误', !errors.some(e => /Code: 81|define is not a function/.test(e)), errors.slice(0, 2).join(' | '));
  } catch (e) {
    console.error('验证异常:', e.message);
    check('MoonBit 扩展流程完整', false, e.message);
  } finally {
    await browser.close();
  }
  console.log('\n===== 结果: ' + pass + '/' + (pass + fail) + ' PASS =====');
  process.exit(fail ? 1 : 0);
})();
