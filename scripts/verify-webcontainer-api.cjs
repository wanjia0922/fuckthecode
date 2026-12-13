/* 回归：官方 WebContainer API 的文件系统命令确实可用。
 * 每条命令都经终端 shell() 执行，再用 wc.fs 读取结果验证，不靠假输出。 */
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
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspaceSync));
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });

    const banner = await page.evaluate(() =>
      [...document.querySelectorAll('#ftc-wc-terminal .xterm-rows > div')]
        .map(r => r.textContent || '').join('\n'));
    check('欢迎语只显示 ==== Node.js in browser Terminal ====',
      banner.indexOf('==== Node.js in browser Terminal ====') >= 0 &&
      banner.indexOf('WebContainer ·') < 0 && banner.indexOf('输入') < 0,
      JSON.stringify(banner.slice(0, 120)));

    const result = await page.evaluate(async () => {
      const t = window.FTCTerminal;
      const inst = await t.ensureRuntime();
      const text = p => inst.fs.readFile(p, 'utf8').then(String);
      const out = {};

      await t.shell('mkdir api-test/nested');
      await t.shell('write api-test/nested/hello.txt "hello api"');
      out.write = await text('api-test/nested/hello.txt');

      await t.shell('mv api-test/nested/hello.txt api-test/moved.txt');
      out.moved = await text('api-test/moved.txt');

      await t.shell('touch api-test/empty.txt');
      out.touch = await text('api-test/empty.txt');

      await t.shell('rm -r api-test/nested');
      out.entries = (await inst.fs.readdir('api-test', { encoding: 'utf8' })).slice().sort();

      await t.shell('cd api-test');
      out.cwd = t.cwd;
      out.prompt = t.promptLabel;
      out.pwd = await (async () => { await t.shell('pwd'); return t.cwd; })();

      // Tab：第一个 token 补命令，后续 token 按当前 cwd 补路径。
      t.setLine('mk');
      await t.complete();
      out.cmdComplete = t.inputLine;
      t.setLine('cat mo');
      await t.complete();
      out.pathComplete = t.inputLine;

      await t.shell('cd ..');
      out.cwdBack = t.cwd;
      await t.shell('cd api-test');

      await t.shell('watch .');
      out.watchOn = t.watchCount;
      await t.shell('unwatch .');
      out.watchOff = t.watchCount;

      // 多级目录：提示符必须显示完整容器路径，而不是末级目录名。
      await t.shell('cd /');
      await t.shell('mkdir src/t');
      await t.shell('cd src/t');
      out.multiPrompt = t.promptLabel;
      out.multiCwd = t.cwd;
      await t.shell('cd /');
      await t.shell('rm -r src');
      return out;
    });

    check('mkdir + write 走真实 fs API', result.write === 'hello api', JSON.stringify(result.write));
    check('mv 走真实 fs.rename', result.moved === 'hello api', JSON.stringify(result.moved));
    check('touch 创建空文件', result.touch === '', JSON.stringify(result.touch));
    check('rm -r 删除目录', JSON.stringify(result.entries) === JSON.stringify(['empty.txt', 'moved.txt']),
      JSON.stringify(result.entries));
    check('cd 切换目录并反馈到提示符', result.cwd === 'api-test' &&
      result.prompt.indexOf('/api-test $') >= 0,
      JSON.stringify({ cwd: result.cwd, prompt: result.prompt }));
    check('cd .. 回到上级目录', result.cwdBack === '', JSON.stringify(result.cwdBack));
    check('Tab 补全命令', result.cmdComplete === 'mkdir ', JSON.stringify(result.cmdComplete));
    check('Tab 按当前目录补全路径', result.pathComplete === 'cat moved.txt ', JSON.stringify(result.pathComplete));
    check('watch / unwatch 管理监听器', result.watchOn >= 1 && result.watchOff === 0,
      result.watchOn + ' -> ' + result.watchOff);
    check('pwd 跟随当前目录', result.pwd === 'api-test', String(result.pwd));
    check('多级目录提示符显示完整路径 /src/t', result.multiCwd === 'src/t' &&
      result.multiPrompt.indexOf('/src/t $') >= 0,
      JSON.stringify({ cwd: result.multiCwd, prompt: result.multiPrompt }));
    check('无页面致命错误', errors.length === 0, JSON.stringify(errors.slice(0, 2)));
  } finally {
    await browser.close();
  }
  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
