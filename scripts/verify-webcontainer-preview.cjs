/* 回归：Vite 服务地址生成编辑器预览页，且终端里的 URL 可点击打开。 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const WAIT = 180000;

async function openWorkbench(browser) {
  const ctx = await browser.newContext({
    serviceWorkers: 'allow', permissions: ['clipboard-read', 'clipboard-write']
  });
  const page = await ctx.newPage();
  await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWebContainer));
  await page.evaluate(() => window.FTCTerminal.open());
  await page.waitForFunction(() => window.FTCTerminal.ready);
  return { ctx, page };
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const errors = [];
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }

  try {
    let session = await openWorkbench(browser);
    let page = session.page;
    page.on('pageerror', e => errors.push(e.message.slice(0, 200)));

    const before = await page.evaluate(() =>
      [...document.querySelectorAll('.tabs-container .tab .label-name')]
        .map(x => x.textContent.trim()));

    await page.evaluate(() => window.FTCTerminal.write('➜  Local:   http://localhost:5173/\n'));
    await page.waitForTimeout(600);

    const pos = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#ftc-wc-terminal .xterm-rows > div')]
        .find(r => (r.textContent || '').includes('localhost:5173'));
      if (!row) return null;
      const rect = row.getBoundingClientRect();
      const text = row.textContent;
      const idx = text.indexOf('http://localhost:5173/');
      const cols = window.FTCTerminal.cols || 100;
      return { x: rect.x + idx * (rect.width / cols) + 60, y: rect.y + rect.height / 2 };
    });
    check('终端输出包含可定位的 Local 地址', !!pos, JSON.stringify(pos));

    if (pos) {
      await page.mouse.move(pos.x, pos.y);
      await page.waitForTimeout(250);
      await page.mouse.click(pos.x, pos.y);
      await page.waitForTimeout(3500);
    }
    const clicked = await page.evaluate(() => ({
      tabs: [...document.querySelectorAll('.tabs-container .tab .label-name')]
        .map(x => x.textContent.trim()),
      groups: document.querySelectorAll('.editor-group-container').length,
      previewTab: !!document.querySelector('.tab[data-ftc-preview]')
    }));
    check('点击 localhost 链接打开预览标签', clicked.tabs.some(t => /预览 Vite/.test(t)),
      JSON.stringify({ before, after: clicked.tabs }));
    check('预览在右侧编辑器组打开', clicked.groups >= 2 && clicked.previewTab, JSON.stringify(clicked));
    await session.ctx.close();

    // server-ready 必须自动打开预览，并把 localhost 映射成真实 WebContainer URL。
    session = await openWorkbench(browser);
    page = session.page;
    page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
    await page.evaluate(async () => {
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.writeFile('preview-server.js', [
        "import http from 'node:http';",
        "http.createServer((req,res)=>{res.end('preview ok');}).listen(5199,'0.0.0.0');",
        'setInterval(()=>{},1000);'
      ].join('\n'));
      // 不等 exit：HTTP server 是长驻进程，server-ready 事件会打开预览页。
      window.FTCTerminal.shell('node preview-server.js');
    });
    let auto = null;
    try {
      await page.waitForFunction(() => {
        const t = [...document.querySelectorAll('.tabs-container .tab .label-name')]
          .map(x => x.textContent.trim());
        return t.some(x => /预览 Vite/.test(x)) && !!window.FTCTerminal.previewUrl;
      }, null, { timeout: WAIT });
      auto = await page.evaluate(() => ({
        tabs: [...document.querySelectorAll('.tabs-container .tab .label-name')]
          .map(x => x.textContent.trim()),
        url: window.FTCTerminal.previewUrl,
        frames: document.querySelectorAll('iframe').length
      }));
    } catch (e) { /* check 下记录失败 */ }
    check('server-ready 自动打开预览页', !!auto, JSON.stringify(auto));
    check('预览地址不是用户本机 localhost',
      !!auto && !/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):/i.test(auto.url),
      auto && auto.url);
    await session.ctx.close();

    check('无页面致命错误', errors.length === 0, JSON.stringify(errors.slice(0, 3)));
  } finally {
    await browser.close();
  }

  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
