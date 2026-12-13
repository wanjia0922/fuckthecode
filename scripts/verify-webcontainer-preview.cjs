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
    // 代理层回归：connect 握手链路的资源必须可用、响应头对齐官方。
    // 版本号从 /headless 配置里动态取，WebContainer 升级后断言不会失效。
    let ver = '9d3f0376';
    try {
      const hl = await fetch(ORIGIN + '/headless?coep=credentialless&version=1.6.4',
        { signal: AbortSignal.timeout(20000) }).then(r => r.text());
      const m = hl.match(/"version":"([0-9a-f]{8})"/);
      if (m) ver = m[1];
    } catch (e) {}

    const cRes = await fetch(ORIGIN + '/webcontainer/connect/' + ver,
      { signal: AbortSignal.timeout(20000) });
    const cHtml = await cRes.text();
    check('connect 页可代理且不带隔离头',
      cRes.ok && !cRes.headers.get('cross-origin-opener-policy') &&
      !cRes.headers.get('cross-origin-embedder-policy') && /Connect Preview/.test(cHtml),
      'HTTP ' + cRes.status + ' coop=' + cRes.headers.get('cross-origin-opener-policy'));

    const rRes = await fetch(ORIGIN + '/.localservice@relay.' + ver + '.html',
      { signal: AbortSignal.timeout(20000) });
    const rText = await rRes.text();
    check('relay 页返回有效 HTML（非 403 AccessDenied）',
      rRes.ok && /<!doctype html>/i.test(rText) && !/AccessDenied/.test(rText),
      'HTTP ' + rRes.status + ' len=' + rText.length);

    const sRes = await fetch(ORIGIN + '/.localservice@preview.shared_worker.' + ver + '.js',
      { signal: AbortSignal.timeout(20000) });
    check('PreviewRelay SharedWorker 脚本可用',
      sRes.ok && /javascript/i.test(sRes.headers.get('content-type') || ''),
      'HTTP ' + sRes.status);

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
    const groupTabs = await page.evaluate(() =>
      [...document.querySelectorAll('.editor-group-container')]
        .map(g => [...g.querySelectorAll('.tab .label-name')].map(x => x.textContent.trim())));
    const previewGroup = groupTabs.find(g => g.some(t => /预览 Vite/.test(t))) || [];
    check('右侧预览组只保留预览标签',
      previewGroup.length > 0 && previewGroup.every(t => /预览 Vite/.test(t)),
      JSON.stringify(groupTabs));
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

    const exposed = await page.evaluate(() => ({
      terminal: [...document.querySelectorAll('#ftc-wc-terminal .xterm-rows > div')]
        .map(r => r.textContent || '').join('\n'),
      badge: (document.getElementById('ftc-server-hint') || {}).textContent || '',
      badgeExists: !!document.getElementById('ftc-server-hint'),
      serverAttached: window.FTCTerminal.serverAttached,
      inputLine: window.FTCTerminal.inputLine,
      networkTarget: window.FTCTerminal.previewTargetFor('http://192.168.1.104:5199/')
    }));
    // 预览标签建立后，Simple Browser 的 iframe 还要等桥接启动才会导航到本地路径。
    exposed.frames = [];
    for (let i = 0; i < 30; i++) {
      exposed.frames = page.frames().map(f => f.url());
      if (exposed.frames.some(u => u.indexOf('/__ftc_preview/') >= 0)) break;
      await page.waitForTimeout(1000);
    }
    const containerId = auto ? (auto.url.match(/^https?:\/\/([^.]+)\./) || [])[1] || '' : '';
    const visible = exposed.terminal + '\n' + exposed.badge;
    check('终端不显示随机容器 ID，也没有右侧预览角标',
      !!containerId && visible.indexOf(containerId) < 0 && visible.indexOf('webcontainer-api.io') < 0 &&
      !exposed.badgeExists,
      JSON.stringify({ id: containerId, badge: exposed.badge, badgeExists: exposed.badgeExists }));
    check('终端不添加无用的服务就绪/端口日志',
      visible.indexOf('服务就绪') < 0 && visible.indexOf('[port]') < 0,
      JSON.stringify({ terminal: exposed.terminal.slice(0, 160) }));
    check('Network 地址映射到本地预览桥',
      exposed.networkTarget.indexOf('/__ftc_preview/') >= 0, exposed.networkTarget);
    check('服务运行期间终端不再接收输入',
      exposed.serverAttached === true && exposed.inputLine === '',
      JSON.stringify({ attached: exposed.serverAttached, input: exposed.inputLine }));
    check('预览实际加载本地同源路径',
      exposed.frames.some(u => u.indexOf('/__ftc_preview/') >= 0) &&
      !exposed.frames.some(u => u.indexOf('webcontainer-api.io') >= 0),
      JSON.stringify(exposed.frames.slice(0, 4)));
    await session.ctx.close();

    check('无页面致命错误', errors.length === 0, JSON.stringify(errors.slice(0, 3)));
  } finally {
    await browser.close();
  }

  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
