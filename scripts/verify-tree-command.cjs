/* 回归：终端 tree 命令。
 * 在容器里建一棵测试目录树，跑 tree / tree -L / tree -I / tree -a，
 * 从 xterm-rows DOM 读输出，断言树线、深度限制、glob 排除、隐藏文件过滤、统计行。 */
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
  function check(label, ok, detail) { console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : '')); ok ? pass++ : fail++; }
  page.on('pageerror', e => console.log('  [pageerror] ' + e.message.slice(0, 160)));
  const hard = setTimeout(() => { console.error('DIAG_TIMEOUT'); process.exit(2); }, 4 * 60 * 1000); hard.unref();
  try {
    // 源码静态断言（着色码不进 DOM，靠源码确认）
    const src = readFileSync(join(__dirname, '..', 'app', 'webcontainer-terminal.js'), 'utf8');
    check('tree 已注册到 COMMANDS', /'cd', 'ls', 'tree'/.test(src));
    check('tree 支持 -L/-I/-a', /--level/.test(src) && /--ignore/.test(src) && /--all/.test(src));
    check('tree 默认只显示一级', /maxDepth = 1/.test(src));
    check('help 含 tree 用法', /tree \[dir\]/.test(src));
    check('树线字符与目录着色齐全', /└── /.test(src) && /├── /.test(src) && /│   /.test(src) && /\\x1b\[1;34m/.test(src));

    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCTerminal.shell), null, { timeout: 60000 });
    await page.evaluate(() => window.FTCTerminal.open());
    await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 240000 });

    // 建测试目录树 /TREE_TEST/{a/{a1.txt,a2.txt},b/b1.txt,root.txt,.hidden}
    await page.evaluate(async () => {
      const fs = (await window.FTCTerminal.ensureRuntime()).fs;
      await fs.mkdir('/TREE_TEST/a', { recursive: true });
      await fs.mkdir('/TREE_TEST/b', { recursive: true });
      await fs.writeFile('/TREE_TEST/a/a1.txt', '1');
      await fs.writeFile('/TREE_TEST/a/a2.txt', '2');
      await fs.writeFile('/TREE_TEST/b/b1.txt', '3');
      await fs.writeFile('/TREE_TEST/root.txt', 'r');
      await fs.writeFile('/TREE_TEST/.hidden', 'h');
    });

    // 用捕获钩子抓原始输出（xterm DOM 只渲染可见行，会截断）
    await page.evaluate(() => { window.__ftcCapture = []; });
    async function runTree(cmd) {
      return page.evaluate(async c => {
        window.__ftcCapture = [];
        await window.FTCTerminal.shell(c);
        return window.__ftcCapture.join('');
      }, cmd);
    }

    const out1 = await runTree('tree /TREE_TEST');
    check('tree 输出根目录', /TREE_TEST/.test(out1), JSON.stringify(out1.slice(0, 60)));
    check('tree 画出分支线', /├── |└── /.test(out1));
    check('tree 默认隐藏点文件', out1.indexOf('.hidden') < 0);
    check('tree 默认只显示一级子项', out1.indexOf('a') >= 0 && out1.indexOf('b') >= 0 && out1.indexOf('root.txt') >= 0
      && out1.indexOf('a1.txt') < 0 && out1.indexOf('b1.txt') < 0,
      JSON.stringify(out1.replace(/\s+/g, ' ').slice(0, 160)));
    check('tree 输出统计行', /\d+ 个目录，\d+ 个文件/.test(out1));

    const out2 = await runTree('tree -L 2 /TREE_TEST');
    check('-L 2 展开到嵌套子文件', out2.indexOf('a1.txt') >= 0 && out2.indexOf('b1.txt') >= 0,
      JSON.stringify(out2.replace(/\s+/g, ' ').slice(0, 160)));

    const out3 = await runTree('tree -I a /TREE_TEST');
    check('-I a 排除匹配目录', !/(├|└)── a(\s|$)/.test(out3) && out3.indexOf('b') >= 0,
      JSON.stringify(out3.replace(/\s+/g, ' ').slice(0, 120)));

    const out4 = await runTree('tree -a /TREE_TEST');
    check('-a 显示隐藏文件', out4.indexOf('.hidden') >= 0);

    const out5 = await runTree('tree /NOT_EXIST');
    check('不存在目录给出错误提示', /没有那个目录/.test(out5), JSON.stringify(out5.slice(0, 80)));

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
