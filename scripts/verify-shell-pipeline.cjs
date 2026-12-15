/* 回归：终端 shell 能力——通配符、管道、重定向。 */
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
  let pass = 0, fail = 0;
  function check(label, ok, detail) { console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok ? '' : '  -> ' + (detail || ''))); ok ? pass++ : fail++; }
  page.on('pageerror', e => console.log('  [pageerror] ' + e.message.slice(0, 160)));
  const hard = setTimeout(() => { console.error('DIAG_TIMEOUT'); process.exit(2); }, 5 * 60 * 1000); hard.unref();
  try {
    // 源码静态断言
    const src = readFileSync(join(__dirname, '..', 'app', 'webcontainer-terminal.js'), 'utf8');
    check('shell 层存在', /async function runShell/.test(src) && /async function executeSimple/.test(src));
    check('引号感知的 glob tokenize', /spawnArgsDetailed/.test(src) && /!t\.quoted/.test(src));

    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCTerminal.shell), null, { timeout: 60000 });
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 240000 });

    await page.evaluate(async () => {
      const fs = (await window.FTCTerminal.ensureRuntime()).fs;
      await fs.mkdir('/SH', { recursive: true });
      await fs.writeFile('/SH/a.txt', 'apple\nbanana\napple pie\nCherry\n');
      await fs.writeFile('/SH/b.txt', 'banana\napple\n');
      await fs.writeFile('/SH/c.log', 'log line\n');
    });

    await page.evaluate(() => { window.__ftcCapture = []; });
    async function run(c) {
      return page.evaluate(async cmd => {
        window.__ftcCapture = [];
        try { await window.FTCTerminal.shell(cmd); } catch (e) { return 'THREW:' + e.message; }
        return window.__ftcCapture.join('');
      }, c);
    }
    function clean(s) { return s.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' '); }

    // ---- 通配符 ----
    const og = await run('wc -l /SH/*.txt');
    check('通配符 *.txt 展开为两个文件', /4 \/SH\/a\.txt/.test(og) && /2 \/SH\/b\.txt/.test(og), clean(og).slice(0, 160));

    const og2 = await run('cat /SH/*.log');
    check('通配符单文件匹配', /log line/.test(og2), clean(og2).slice(0, 120));

    const ogq = await run('find /SH -name "*.txt"');
    check('引号内 glob 不被展开（find -name 正常）', /a\.txt/.test(ogq) && /b\.txt/.test(ogq) && !/c\.log/.test(ogq), clean(ogq).slice(0, 200));

    // ---- 管道 ----
    const op1 = await run('cat /SH/a.txt | grep apple');
    check('管道 cat|grep', /apple/.test(op1) && /apple pie/.test(op1) && !/Cherry/.test(op1), clean(op1).slice(0, 160));

    const op2 = await run('cat /SH/a.txt | grep apple | head -1');
    check('两段管道 cat|grep|head', /apple/.test(op2) && !/apple pie/.test(op2), clean(op2).slice(0, 160));

    const op3 = await run('cat /SH/b.txt | sort | wc -l');
    check('管道 sort|wc', /2/.test(op3), clean(op3).slice(0, 120));

    const op4 = await run('grep apple /SH/a.txt | wc -l');
    check('管道 grep|wc 统计匹配行', /2/.test(op4), clean(op4).slice(0, 120));

    // ---- 重定向 ----
    const or1 = await run('grep apple /SH/a.txt > /SH/out.txt');
    const ocat = await run('cat /SH/out.txt');
    check('重定向 > 写入文件', /apple/.test(ocat) && /apple pie/.test(ocat) && !/Cherry/.test(ocat), clean(ocat).slice(0, 160) + ' redir=' + clean(or1).slice(0, 60));

    await run('echo first > /SH/append.txt');
    await run('echo second >> /SH/append.txt');
    const oapp = await run('cat /SH/append.txt');
    check('重定向 >> 追加', /first/.test(oapp) && /second/.test(oapp), clean(oapp).slice(0, 120));

    // 管道 + 重定向组合
    await run('cat /SH/a.txt | grep -i cherry > /SH/pipeout.txt');
    const opipe = await run('cat /SH/pipeout.txt');
    check('管道+重定向组合', /Cherry/.test(opipe), clean(opipe).slice(0, 120));

    console.log('\nTOTAL ' + pass + ' PASS / ' + fail + ' FAIL');
    if (fail) process.exitCode = 1;
  } catch (e) {
    console.error('REGRESSION_ERROR ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    clearTimeout(hard);
    await browser.close();
  }
})();
