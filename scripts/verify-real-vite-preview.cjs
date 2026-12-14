/* 回归：真实 Vite 项目通过本地同源预览桥渲染。
 * 不依赖 WebContainer 官方预览域 / connect 弹窗；验证 npm run dev -> server-ready
 * -> stdio bridge -> 预览标签整条链路。 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const HTML_MARK = 'REAL_VITE_PREVIEW_OK';
const JS_MARK = 'REAL_VITE_MODULE_OK';
const MOD = ORIGIN + '/vscode/out/vs/workbench/workbench.web.main.internal.js';
const workbenchHtml = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const cacheToken = (workbenchHtml.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({
    serviceWorkers: 'allow', permissions: ['clipboard-read', 'clipboard-write']
  });
  if (cacheToken) {
    await ctx.addInitScript(token => {
      try { localStorage.setItem('ftc-cache-bust-version', token); } catch (e) {}
    }, cacheToken);
  }
  const page = await ctx.newPage();
  const errors = [];
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }
  const hardTimer = setTimeout(() => {
    console.error('DIAG_TIMEOUT 真实 Vite 预览回归超过 8 分钟，主动退出');
    process.exit(2);
  }, 8 * 60 * 1000);
  hardTimer.unref();
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
  page.on('console', m => {
    if (/\[FTC preview bridge\]/.test(m.text())) console.log('BRIDGE_LOG', m.text().slice(0, 200));
  });

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspaceSync &&
      window.FTCPreviewBridge && window.FTCWebContainer), null, { timeout: 60000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller),
      null, { timeout: 60000 });

    await page.evaluate(async ({ htmlMark, jsMark }) => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('REAL_VITE_E2E', { create: true });
      const src = await proj.getDirectoryHandle('src', { create: true });
      async function put(dir, name, text) {
        const h = await dir.getFileHandle(name, { create: true });
        const w = await h.createWritable();
        await w.write(text);
        await w.close();
      }
      await put(proj, 'package.json', JSON.stringify({
        name: 'real-vite-e2e',
        private: true,
        type: 'module',
        scripts: { dev: 'vite --host 127.0.0.1' },
        devDependencies: { vite: '6.4.6' }
      }));
      await put(proj, 'index.html', [
        '<!doctype html>',
        '<html><body>',
        '<h1 id="app">' + htmlMark + '</h1>',
        '<script type="module" src="/src/main.js"></script>',
        '</body></html>'
      ].join('\n'));
      await put(src, 'style.css', 'h1 { color: rgb(1, 2, 3); }');
      await put(src, 'main.js', [
        'import "./style.css";',
        'console.log("' + jsMark + '");',
        'document.getElementById("app").textContent += " LOADED";'
      ].join('\n'));
      window.showDirectoryPicker = async () => proj;
    }, { htmlMark: HTML_MARK, jsMark: JS_MARK });

    await page.evaluate(async mod => {
      const api = await import(mod);
      await api.commands.executeCommand('workbench.action.addRootFolder');
    }, MOD);
    await page.waitForTimeout(9000);

    let autoMounted = true;
    try {
      await page.waitForFunction(async () => {
        const inst = window.FTCTerminal && window.FTCTerminal.instance;
        if (!inst || !inst.fs) return false;
        try {
          const text = await inst.fs.readFile('package.json', 'utf8');
          return JSON.parse(String(text)).name === 'real-vite-e2e';
        } catch (e) { return false; }
      }, null, { timeout: 180000 });
    } catch (e) { autoMounted = false; }
    check('真实 Vite 工作区已自动同步到容器', autoMounted);

    const plan = await page.evaluate(async () => {
      const info = window.FTCWorkspaceSync.autoTree || await window.FTCWorkspaceSync.scan();
      return window.FTCWorkspaceSync.detectRun(info && info.tree);
    });
    check('入口识别为 npm run dev', !!plan && plan.kind === 'server' && plan.command === 'npm' &&
      plan.args.join(' ') === 'run dev', JSON.stringify(plan));

    await page.evaluate(() => window.FTCWebContainer.run());
    let bridgeReady = true;
    try {
      await page.waitForFunction(() => !!(window.FTCPreviewBridge && window.FTCPreviewBridge.ready &&
        window.FTCTerminal.previewUrl), null, { timeout: 360000 });
    } catch (e) { bridgeReady = false; }
    const bridgeState = await page.evaluate(() => ({
      port: window.FTCPreviewBridge && window.FTCPreviewBridge.port,
      serverUrl: window.FTCTerminal.previewUrl,
      exit: window.__ftcWcLastExit,
      err: window.__ftcWcLastError,
      out: (window.__ftcWcLastOutput || '').slice(-240)
    }));
    check('真实 npm run dev 启动后本地预览桥就绪', bridgeReady, JSON.stringify(bridgeState));

    // npm install 完成后应自动把容器 node_modules 写回本地工作区。
    const depsCache = await page.evaluate(async () => {
      const info = await window.FTCWorkspaceSync.depsInfo();
      let localNm = false, dotBin = false, viteTarget = false;
      try {
        const root = await navigator.storage.getDirectory();
        const proj = await root.getDirectoryHandle('REAL_VITE_E2E');
        const nm = await proj.getDirectoryHandle('node_modules'); localNm = true;
        await nm.getDirectoryHandle('.bin'); dotBin = true;
        const vite = await nm.getDirectoryHandle('vite');
        await vite.getDirectoryHandle('bin');
        await (await vite.getDirectoryHandle('bin')).getFileHandle('vite.js'); viteTarget = true;
      } catch (e) {}
      return { info: info, localNm: localNm, dotBin: dotBin, viteTarget: viteTarget };
    });
    const viteLink = depsCache.info && depsCache.info.meta &&
      (depsCache.info.meta.links || []).some(l => l.path === '.bin/vite' &&
        /vite\/bin\/vite\.js/.test(l.target));
    check('真实 npm install 后依赖自动写回本地工作区',
      !!(depsCache.info && depsCache.info.meta && depsCache.info.meta.files > 100 &&
        depsCache.localNm && depsCache.dotBin && depsCache.viteTarget && viteLink),
      JSON.stringify({ files: depsCache.info && depsCache.info.meta && depsCache.info.meta.files,
        ms: depsCache.info && depsCache.info.meta && depsCache.info.meta.ms,
        readMs: depsCache.info && depsCache.info.meta && depsCache.info.meta.readMs,
        deleteMs: depsCache.info && depsCache.info.meta && depsCache.info.meta.deleteMs,
        writeMs: depsCache.info && depsCache.info.meta && depsCache.info.meta.writeMs,
        links: depsCache.info && depsCache.info.meta && depsCache.info.meta.links,
        localNm: depsCache.localNm, dotBin: depsCache.dotBin,
        viteTarget: depsCache.viteTarget, viteLink: viteLink }));

    let fetched = null;
    try {
      fetched = await page.evaluate(async () => {
        const base = window.FTCPreviewBridge.base;
        const htmlRes = await fetch(base + '/index.html');
        const htmlText = await htmlRes.text();
        const m = htmlText.match(/src="([^"]*src\/main\.js[^"]*)"/);
        let jsPath = m ? m[1] : base + '/src/main.js';
        if (/^https?:/i.test(jsPath)) jsPath = new URL(jsPath).pathname;
        const jsRes = await fetch(jsPath);
        return {
          previewUrl: window.FTCPreviewBridge.previewUrl(),
          html: { status: htmlRes.status, text: htmlText.slice(0, 1200) },
          js: { status: jsRes.status, ct: jsRes.headers.get('content-type') || '', text: (await jsRes.text()).slice(0, 1200) },
          jsPath
        };
      });
    } catch (e) { /* check 下记录失败 */ }
    check('Vite 首页经本地同源地址返回真实内容',
      !!fetched && fetched.html.status === 200 && fetched.html.text.indexOf(HTML_MARK) >= 0 &&
      fetched.html.text.indexOf('/@vite/client') >= 0 &&
      fetched.html.text.indexOf('/vscode/out/vs/workbench/contrib/webview/browser/pre/__ftc_preview/@vite/client') >= 0,
      fetched && JSON.stringify({ status: fetched.html.status, text: fetched.html.text.slice(0, 260) }));
    check('Vite 模块脚本经桥接转发且可用',
      !!fetched && fetched.js.status === 200 && /javascript/i.test(fetched.js.ct) &&
      fetched.js.text.indexOf(JS_MARK) >= 0,
      fetched && JSON.stringify({ path: fetched.jsPath, status: fetched.js.status, ct: fetched.js.ct, text: fetched.js.text.slice(0, 160) }));

    let frameText = '';
    for (let i = 0; i < 30; i++) {
      for (const f of page.frames()) {
        if (f.url().indexOf('/__ftc_preview/') < 0) continue;
        try {
          const t = await f.evaluate(() => document.body ? document.body.innerText : '');
          if (t.indexOf(HTML_MARK) >= 0) { frameText = t; break; }
        } catch (e) {}
      }
      if (frameText) break;
      await page.waitForTimeout(1000);
    }
    const tabs = await page.evaluate(() =>
      [...document.querySelectorAll('.tabs-container .tab .label-name')].map(x => x.textContent.trim()));
    check('真实 Vite 页面在预览标签中渲染',
      frameText.indexOf(HTML_MARK) >= 0 && tabs.some(t => /预览 Vite/.test(t)),
      'text=' + frameText.slice(0, 100) + ' tabs=' + JSON.stringify(tabs));

    const previewFrame = () => page.frames().find(f => f.url().indexOf('/__ftc_preview/') >= 0);
    for (let i = 0; i < 30; i++) {
      const f = previewFrame();
      if (f) {
        try {
          const t = await f.evaluate(() => document.body ? document.body.innerText : '');
          if (t.indexOf('LOADED') >= 0) break;
        } catch (e) {}
      }
      await page.waitForTimeout(1000);
    }
    const styleBefore = await (async () => {
      const f = previewFrame();
      return f ? f.evaluate(() => getComputedStyle(document.getElementById('app')).color) : '';
    })();
    check('Vite 初始样式由 dev server 注入', /rgb\(1, 2, 3\)/.test(styleBefore), styleBefore);

    // 本地桥里 Vite HMR WebSocket 不稳定，差量写入容器后由宿主主动刷新预览。
    // 刷新必须保留 dev server 注入的 <style data-vite-dev-id>。
    const refreshCountBefore = await page.evaluate(() => window.FTCTerminal.previewRefreshCount);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('REAL_VITE_E2E');
      const src = await proj.getDirectoryHandle('src');
      const h = await src.getFileHandle('main.js');
      const w = await h.createWritable();
      await w.write([
        'import "./style.css";',
        'document.getElementById("app").textContent = "REAL_VITE_RELOADED";'
      ].join('\n'));
      await w.close();
      await window.FTCWorkspaceSync.syncChanged(window.FTCTerminal.instance);
    });
    let reloadedText = '', styleAfter = '';
    for (let i = 0; i < 30; i++) {
      const f = previewFrame();
      if (f) {
        try {
          const r = await f.evaluate(() => ({
            text: document.body ? document.body.innerText : '',
            color: document.getElementById('app')
              ? getComputedStyle(document.getElementById('app')).color : ''
          }));
          if (r.text.indexOf('REAL_VITE_RELOADED') >= 0) {
            reloadedText = r.text;
            styleAfter = r.color;
            break;
          }
        } catch (e) {}
      }
      await page.waitForTimeout(1000);
    }
    const refreshCountAfter = await page.evaluate(() => window.FTCTerminal.previewRefreshCount);
    check('Vite 模块变化后快速刷新生效',
      reloadedText.indexOf('REAL_VITE_RELOADED') >= 0 && refreshCountAfter > refreshCountBefore,
      JSON.stringify({ text: reloadedText.slice(0, 100), refreshCountBefore, refreshCountAfter }));
    check('编辑后 Vite 注入样式仍保留',
      /rgb\(1, 2, 3\)/.test(styleAfter), styleAfter);
    check('预览不使用远程 webcontainer-api.io 页面',
      !!fetched && !/^https:\/\/[^/]*webcontainer-api\.io/i.test(fetched.previewUrl),
      fetched && fetched.previewUrl);
    check('无页面致命错误', errors.length === 0, JSON.stringify(errors.slice(0, 3)));
  } finally {
    clearTimeout(hardTimer);
    await browser.close();
  }
  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
