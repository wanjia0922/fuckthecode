/* 回归：本地同源预览桥（stdio 代理）能从容器内 dev server 取回页面。
 * 不依赖 WebContainer 的预览 SW / connect 弹窗 / COOP 握手。 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
// 每次重建都会换 cache-bust token。测试环境预置它，避免首屏 unregister +
// reload 和 WebContainer / SW 初始化竞争，导致同一脚本结果不稳定。
const workbenchHtml = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const cacheToken = (workbenchHtml.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';
const MARK = 'FT_PREVIEW_RENDER_OK';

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
  // 诊断脚本必须有硬超时：WebContainer 启动失败时 waitForFunction 会永久挂住。
  const hardTimer = setTimeout(() => {
    console.error('DIAG_TIMEOUT 脚本超过 6 分钟仍未结束，主动退出');
    process.exit(2);
  }, 6 * 60 * 1000);
  hardTimer.unref();
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
  page.on('console', m => {
    if (/\[FTC preview bridge\]/.test(m.text())) console.log('BRIDGE_LOG', m.text().slice(0, 200));
  });
  page.on('response', r => {
    if (r.url().indexOf('/__ftc_preview/') >= 0) {
      console.log('PREVIEW_RES', r.status(), r.url().slice(0, 120));
    }
  });
  page.on('requestfailed', r => {
    if (r.url().indexOf('/__ftc_preview/') >= 0) {
      console.log('PREVIEW_FAIL', r.failure() && r.failure().errorText, r.url().slice(0, 120));
    }
  });
  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCPreviewBridge));
    // fresh context 会触发一次 cache-bust reload；必须等 SW 真正接管后才能验预览路由。
    try {
      await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller),
        null, { timeout: 30000 });
    } catch (e) {
      const swState = await page.evaluate(async () => {
        const regs = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
        return {
          controller: navigator.serviceWorker && navigator.serviceWorker.controller
            ? navigator.serviceWorker.controller.scriptURL : null,
          regs: regs.map(r => ({ scope: r.scope, active: !!r.active, installing: !!r.installing, waiting: !!r.waiting })),
          url: location.href
        };
      }).catch(err => ({ error: String(err) }));
      console.log('SW_STATE', JSON.stringify(swState));
      throw e;
    }
    check('预览桥模块已加载',
      await page.evaluate(() => !!(window.FTCPreviewBridge && window.FTCPreviewBridge.start)));

    await page.evaluate(() => window.FTCTerminal.open());
    try {
      await page.waitForFunction(() => window.FTCTerminal.ready, null, { timeout: 180000 });
    } catch (e) {
      const state = await page.evaluate(() => ({
        ready: window.FTCTerminal && window.FTCTerminal.ready,
        hasEnsure: !!(window.FTCTerminal && window.FTCTerminal.ensureRuntime),
        sw: navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null
      }));
      console.log('TERM_STATE', JSON.stringify(state));
      throw e;
    }

    // 容器内起一个 HTTP server：首页带标记，另有一个 JS 子资源验证路径转发。
    await page.evaluate(async (mark) => {
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.writeFile('preview-content.txt', mark);
      await inst.fs.writeFile('preview-server.js', [
        "import http from 'node:http';",
        "import fs from 'node:fs';",
        'http.createServer((req,res)=>{',
        "  if(req.url.indexOf('/probe.js')===0){res.setHeader('content-type','application/javascript');res.end('window.__ftc_probe=1;');return;}",
        "  let text='" + mark + "'; try{ text=fs.readFileSync('preview-content.txt','utf8'); }catch(e){}",
        "  res.setHeader('content-type','text/html');res.end('<h1>'+text+'</h1><script src=\\\"/probe.js\\\"></script>');",
        "}).listen(5199,'0.0.0.0');",
        'setInterval(()=>{},1000);'
      ].join('\n'));
      const p = await inst.spawn('node', ['preview-server.js']);
      p.output.pipeTo(new WritableStream({ write() {} })).catch(() => {});
    }, MARK);

    let bridgeReady = false;
    try {
      await page.waitForFunction(() => window.FTCTerminal.previewUrl &&
        window.FTCPreviewBridge && window.FTCPreviewBridge.ready, null, { timeout: 180000 });
      bridgeReady = true;
    } catch (e) {}
    check('server-ready 后 stdio 预览桥已就绪', bridgeReady,
      await page.evaluate(() => window.FTCPreviewBridge && window.FTCPreviewBridge.port));

    // 核心断言：SW 拦截 /__ftc_preview/*，经 MessageChannel + 容器代理取回内容。
    let htmlRes = null, jsRes = null;
    try {
      const out = await page.evaluate(async () => {
        const a = await fetch('/__ftc_preview/index.html');
        const b = await fetch('/__ftc_preview/probe.js');
        return {
          html: { status: a.status, ct: a.headers.get('content-type') || '', headers: [...a.headers.entries()], text: await a.text() },
          js: { status: b.status, ct: b.headers.get('content-type') || '', headers: [...b.headers.entries()], text: await b.text() }
        };
      });
      htmlRes = out.html;
      jsRes = out.js;
    } catch (e) { /* check 下记录失败 */ }
    check('本地同源路径返回容器内首页（根路径依赖已改写）',
      !!htmlRes && htmlRes.status === 200 && htmlRes.text.indexOf(MARK) >= 0 &&
      htmlRes.text.indexOf('/__ftc_preview/probe.js') >= 0,
      htmlRes && JSON.stringify({ status: htmlRes.status, ct: htmlRes.ct, headers: htmlRes.headers, text: htmlRes.text.slice(0, 120) }));
    check('子资源路径正确转发且 MIME 正确',
      !!jsRes && jsRes.status === 200 && /javascript/i.test(jsRes.ct) && /__ftc_probe/.test(jsRes.text),
      jsRes && JSON.stringify({ status: jsRes.status, ct: jsRes.ct, text: jsRes.text.slice(0, 80) }));

    // 预览标签确实打开，并且标签指向的是本地同源地址而非外部预览域。
    const tabs = await page.evaluate(() =>
      [...document.querySelectorAll('.tabs-container .tab .label-name')].map(x => x.textContent.trim()));
    try {
      await page.waitForFunction(() => [...document.querySelectorAll('.tabs-container .tab .label-name')]
        .some(x => /预览 Vite/.test(x.textContent.trim())), null, { timeout: 10000 });
    } catch (e) {}
    const labeledTabs = await page.evaluate(() =>
      [...document.querySelectorAll('.tabs-container .tab .label-name')].map(x => x.textContent.trim()));
    check('预览标签已自动打开', labeledTabs.some(t => /预览 Vite/.test(t)), JSON.stringify(labeledTabs));

    // Simple Browser 的 webview 内层 iframe 受嵌套 SW / sandbox 限制，导航请求
    // 可能完全绕过 SW。另开一个顶层浏览器标签验证根 SW 预览链路确实可用。
    const topPreview = await ctx.newPage();
    await topPreview.goto(ORIGIN + '/__ftc_preview/index.html', { waitUntil: 'domcontentloaded' });
    const topText = await topPreview.evaluate(() => document.body ? document.body.innerText : '');
    const topProbe = await topPreview.evaluate(() => !!window.__ftc_probe);
    check('顶层浏览器标签渲染容器页面并加载子资源',
      topText.indexOf(MARK) >= 0 && topProbe,
      'text=' + topText.slice(0, 80) + ' probe=' + topProbe);
    await topPreview.close();

    // 必须验真正的 Simple Browser 预览标签，而不是临时塞进顶层页面的裸 iframe：
    // iframe 上的 credentialless / sandbox 会让 SW 不接管导航，是之前漏测的真实链路。
    let frameText = '', frameUrls = [], previewFrameUrl = '', probeLoaded = false;
    for (let i = 0; i < 20; i++) {
      frameText = '';
      frameUrls = [];
      probeLoaded = false;
      for (const f of page.frames()) {
        const u = f.url();
        frameUrls.push(u.slice(0, 140));
        if (u.indexOf('/__ftc_preview/') >= 0) {
          previewFrameUrl = u.slice(0, 140);
          try {
            const r = await f.evaluate(() => ({
              text: document.body ? document.body.innerText : '',
              probe: !!window.__ftc_probe
            }));
            frameText = r.text;
            probeLoaded = r.probe;
          } catch (e) {}
        }
      }
      if (frameText.indexOf(MARK) >= 0 && probeLoaded) break;
      await page.waitForTimeout(1000);
    }
    check('Simple Browser 预览标签渲染容器页面并加载子资源', frameText.indexOf(MARK) >= 0 && probeLoaded,
      'text=' + frameText.slice(0, 80) + ' probe=' + probeLoaded + ' previewFrame=' + previewFrameUrl);

    // 工作区文件变化同步进容器后，预览页要自动刷新（Vite 的 HMR websocket
    // 走不通 stdio 代理，这里用 Reload Webviews 重新取一次页面）。
    const frameUrlBefore = previewFrameUrl;
    const refresh = await page.evaluate(async () => {
      const find = () => {
        const walk = root => {
          let out = [];
          if (!root || !root.querySelectorAll) return out;
          for (const f of root.querySelectorAll('iframe')) {
            out.push(f);
            try { if (f.contentDocument) out = out.concat(walk(f.contentDocument)); } catch (e) {}
          }
          return out;
        };
        return walk(document).find(f => {
          try { return (f.contentWindow.location.href || '').indexOf('/__ftc_preview/') >= 0; }
          catch (e) { return false; }
        });
      };
      const frameEl = find();
      // 模拟 Vite 运行时注入的样式：它不在 fetch 回来的 HTML 里，补丁不能删。
      if (frameEl && frameEl.contentDocument) {
        const style = frameEl.contentDocument.createElement('style');
        style.setAttribute('data-vite-dev-id', '/src/App.vue');
        style.textContent = 'h1 { color: rgb(4, 5, 6); }';
        frameEl.contentDocument.head.appendChild(style);
      }
      const inst = await window.FTCTerminal.ensureRuntime();
      await inst.fs.writeFile('preview-content.txt', 'FT_PREVIEW_RELOADED');
      const before = window.FTCTerminal.previewRefreshCount;
      await window.FTCTerminal.refreshPreview();
      return {
        before,
        after: window.FTCTerminal.previewRefreshCount,
        hadFrame: !!frameEl,
        stillConnected: !!(frameEl && frameEl.isConnected),
        injectedStyleKept: !!(frameEl && frameEl.contentDocument &&
          frameEl.contentDocument.querySelector('style[data-vite-dev-id]'))
      };
    });
    let reloaded = false;
    for (let i = 0; i < 20; i++) {
      for (const f of page.frames()) {
        if (f.url().indexOf('/__ftc_preview/') < 0) continue;
        try {
          const txt = await f.evaluate(() => document.body ? document.body.innerText : '');
          if (txt.indexOf('FT_PREVIEW_RELOADED') >= 0) { reloaded = true; break; }
        } catch (e) {}
      }
      if (reloaded) break;
      await page.waitForTimeout(1000);
    }
    const frameAfter = page.frames().find(f => f.url().indexOf('/__ftc_preview/') >= 0);
    const frameUrlAfter = frameAfter ? frameAfter.url() : '';
    check('文件变化后预览页自动刷新', reloaded && refresh.after > refresh.before,
      JSON.stringify({ ...refresh, reloaded }));
    check('刷新不重新导航、避免整页白屏', !!frameUrlAfter &&
      frameUrlAfter.slice(0, 140) === frameUrlBefore.slice(0, 140),
      JSON.stringify({ before: frameUrlBefore, after: frameUrlAfter.slice(0, 140) }));
    check('刷新不销毁预览 iframe（未走 webview reload 兜底）',
      refresh.hadFrame && refresh.stillConnected, JSON.stringify(refresh));
    check('DOM 补丁保留运行时注入样式', refresh.injectedStyleKept, JSON.stringify(refresh));

    check('无页面致命错误', errors.length === 0, JSON.stringify(errors.slice(0, 3)));
  } finally {
    clearTimeout(hardTimer);
    await browser.close();
  }
  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
