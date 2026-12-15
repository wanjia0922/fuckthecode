/* 回归：终端扩展命令集。真实浏览器里建测试文件，跑每个命令并用 __ftcCapture 抓输出断言。 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const workbenchHtml = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const cacheToken = (workbenchHtml.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  if (cacheToken) await ctx.addInitScript(t => { try { localStorage.setItem('ftc-cache-bust-version', t); } catch (e) {} }, cacheToken);
  const page = await ctx.newPage();
  let pass = 0, fail = 0;
  function check(label, ok, detail) { console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok ? '' : '  -> ' + (detail || ''))); ok ? pass++ : fail++; }
  page.on('pageerror', e => console.log('  [pageerror] ' + e.message.slice(0, 160)));
  const hard = setTimeout(() => { console.error('DIAG_TIMEOUT'); process.exit(2); }, 5 * 60 * 1000); hard.unref();
  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCTerminal.shell), null, { timeout: 60000 });
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 240000 });

    // 建测试文件 /SH/{a.txt,b.txt,sub/c.txt}
    await page.evaluate(async () => {
      const fs = (await window.FTCTerminal.ensureRuntime()).fs;
      await fs.mkdir('/SH/sub', { recursive: true });
      await fs.writeFile('/SH/a.txt', 'apple\nbanana\napple pie\nCherry\n');
      await fs.writeFile('/SH/b.txt', 'banana\napple\n');
      await fs.writeFile('/SH/sub/c.txt', 'cherry\n');
    });

    await page.evaluate(() => { window.__ftcCapture = []; });
    async function run(c) {
      return page.evaluate(async cmd => {
        window.__ftcCapture = [];
        await window.FTCTerminal.shell(cmd);
        return window.__ftcCapture.join('');
      }, c);
    }

    const odir = await run('cd /SH');
    const ocat = await run('cat a.txt');
    check('cat 输出文件内容', /apple/.test(ocat) && /banana/.test(ocat), JSON.stringify(ocat.slice(0, 80)));

    const ohead = await run('head -n 2 /SH/a.txt');
    check('head -n 2 只出两行', /apple/.test(ohead) && /banana/.test(ohead) && !/Cherry/.test(ohead), JSON.stringify(ohead.replace(/\s+/g, ' ').slice(0, 120)));

    const otail = await run('tail -n 1 /SH/a.txt');
    check('tail -n 1 只出末行', /Cherry/.test(otail) && !/apple/.test(otail), JSON.stringify(otail.replace(/\s+/g, ' ').slice(0, 120)));

    const owc = await run('wc -l /SH/a.txt');
    check('wc -l 统计行数=4', /^\s*4\s/.test(owc.replace(/\x1b\[[0-9;]*m/g, '')), JSON.stringify(owc.slice(0, 80)));

    const ogrep = await run('grep -n apple /SH/a.txt');
    check('grep -n 带行号匹配', /1:apple/.test(ogrep) && /3:apple pie/.test(ogrep), JSON.stringify(ogrep.replace(/\s+/g, ' ').slice(0, 160)));

    const ogrepI = await run('grep -i cherry /SH/a.txt');
    check('grep -i 忽略大小写', /Cherry/.test(ogrepI), JSON.stringify(ogrepI.replace(/\s+/g, ' ').slice(0, 120)));

    const ogrepV = await run('grep -v apple /SH/a.txt');
    check('grep -v 反选', !/apple/.test(ogrepV) && /banana/.test(ogrepV), JSON.stringify(ogrepV.replace(/\s+/g, ' ').slice(0, 120)));

    const osort = await run('sort /SH/b.txt');
    check('sort 排序', /apple/.test(osort) && /banana/.test(osort), JSON.stringify(osort.replace(/\s+/g, ' ').slice(0, 120)));

    const ouniq = await run('uniq -c /SH/b.txt');
    check('uniq -c 相邻去重计次', /^\s*1\s/.test(ouniq.replace(/\x1b\[[0-9;]*m/g, '')), JSON.stringify(ouniq.slice(0, 120)));

    const oecho = await run('echo hello world');
    check('echo 输出文本', /hello world/.test(oecho), JSON.stringify(oecho.slice(0, 80)));

    const oseq = await run('seq 1 3');
    check('seq 生成序列', /1/.test(oseq) && /2/.test(oseq) && /3/.test(oseq), JSON.stringify(oseq.replace(/\s+/g, ' ').slice(0, 80)));

    const obase = await run('basename /SH/a.txt');
    check('basename 取末段', /^a\.txt/.test(obase.replace(/\x1b\[[0-9;]*m/g, '').trim()), JSON.stringify(obase.slice(0, 80)));

    const odirn = await run('dirname /SH/a.txt');
    check('dirname 取目录', /\/SH/.test(odirn) && !/a\.txt/.test(odirn), JSON.stringify(odirn.slice(0, 80)));

    const ocp = await run('cp /SH/a.txt /SH/copy.txt');
    const ocat2 = await run('cat /SH/copy.txt');
    check('cp 复制文件', /apple/.test(ocat2), JSON.stringify(ocat2.slice(0, 80)) + ' cp=' + JSON.stringify(ocp.slice(0, 60)));

    const owho = await run('whoami');
    check('whoami 有输出', /user/.test(owho), JSON.stringify(owho.slice(0, 60)));

    const odate = await run('date');
    check('date 有输出', odate.trim().length > 5, JSON.stringify(odate.slice(0, 60)));

    // find 用 -name glob
    const ofind = await run('find /SH -name "*.txt"');
    check('find -name glob', /a\.txt/.test(ofind) && /c\.txt/.test(ofind), JSON.stringify(ofind.replace(/\s+/g, ' ').slice(0, 200)));

    // stat
    const ostat = await run('stat /SH/a.txt');
    check('stat 输出文件信息', /Size:/.test(ostat) && /File:/.test(ostat), JSON.stringify(ostat.replace(/\s+/g, ' ').slice(0, 160)));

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
