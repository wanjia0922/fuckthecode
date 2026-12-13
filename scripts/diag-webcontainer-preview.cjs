/* 临时诊断：观察 WebContainer server-ready 地址在 Simple Browser 中的真实渲染和网络。 */
const { chromium } = require('playwright-core');
const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  ctx.on('page', p => {
    p.on('console', msg => {
      if (/webcontainer\/connect/.test(p.url())) console.log('POPUP_CONSOLE', msg.type(), msg.text().slice(0, 400));
    });
    p.on('pageerror', e => {
      if (/webcontainer\/connect/.test(p.url())) console.log('POPUP_ERROR', e.message.slice(0, 400));
    });
    p.on('requestfailed', r => {
      if (/webcontainer\/connect|localservice@connect/.test(r.url())) console.log('POPUP_FAIL', r.failure() && r.failure().errorText, r.url().slice(0, 220));
    });
  });
  ctx.on('request', r => {
    if (/localservice@preview|webcontainer-api\.io|local-credentialless/.test(r.url())) {
      console.log('CTX_REQ', r.resourceType(), r.url().slice(0, 220));
    }
  });
  ctx.on('response', r => {
    if (/localservice@preview|webcontainer-api\.io|local-credentialless/.test(r.url())) {
      console.log('CTX_RES', r.status(), r.url().slice(0, 220), r.headers()['content-type'] || '');
    }
  });
  ctx.on('requestfailed', r => {
    if (/localservice@preview|webcontainer-api\.io|local-credentialless/.test(r.url())) {
      console.log('CTX_FAIL', r.failure() && r.failure().errorText, r.url().slice(0, 220));
    }
  });
  ctx.on('websocket', ws => {
    if (/webcontainer|local|staticblitz/i.test(ws.url())) console.log('CTX_WS', ws.url().slice(0, 220));
  });
  const page = await ctx.newPage();
  const network = [];
  page.on('response', r => {
    if (/webcontainer-api\.io|localservice@preview|localservice/.test(r.url())) {
      network.push({ status: r.status(), url: r.url(), type: r.request().resourceType(), ct: r.headers()['content-type'] || '' });
    }
  });
  page.on('requestfailed', r => {
    if (/webcontainer-api\.io|localservice/.test(r.url())) {
      network.push({ failed: r.failure() && r.failure().errorText, url: r.url(), type: r.resourceType() });
    }
  });
  page.on('console', msg => {
    if (msg.type() === 'error' || msg.type() === 'warning' || /webcontainer|credentialless|iframe|preview|shared worker/i.test(msg.text())) {
      console.log('CONSOLE', msg.type(), msg.text().slice(0, 400));
    }
  });
  page.on('pageerror', e => console.log('PAGEERROR', e.message.slice(0, 300)));

  await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWebContainer));
  await page.evaluate(() => window.FTCTerminal.open());
  await page.waitForFunction(() => window.FTCTerminal.ready);
  console.log('SHARED_WORKER_SUPPORT', await page.evaluate(() => typeof SharedWorker !== 'undefined'));
  await page.evaluate(async () => {
    const inst = await window.FTCTerminal.ensureRuntime();
    await inst.fs.writeFile('preview-server.js', [
      "import http from 'node:http';",
      "http.createServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<h1 id=\"ftc-probe\">FT_PREVIEW_RENDER_OK</h1>');}).listen(5199,'0.0.0.0');",
      'setInterval(()=>{},1000);'
    ].join('\n'));
    window.FTCTerminal.shell('node preview-server.js');
  });

  await page.waitForFunction(() => {
    const t = [...document.querySelectorAll('.tabs-container .tab .label-name')].map(x => x.textContent.trim());
    return t.some(x => /预览 Vite/.test(x)) && !!window.FTCTerminal.previewUrl;
  }, null, { timeout: 180000 });
  await page.waitForTimeout(6000);

  const previewUrl = await page.evaluate(() => window.FTCTerminal.previewUrl);
  console.log('PREVIEW_URL', previewUrl);

  const frames = page.frames().map(f => ({ url: f.url(), name: f.name() }));
  console.log('FRAMES', JSON.stringify(frames, null, 2));

  for (const f of page.frames()) {
    try {
      const info = await f.evaluate(() => ({
        href: location.href,
        title: document.title,
        body: (document.body ? document.body.innerText : '').slice(0, 500),
        html: (document.documentElement ? document.documentElement.outerHTML : '').slice(0, 900),
        iframes: [...document.querySelectorAll('iframe')].map(x => ({
          src: x.getAttribute('src'), credentialless: x.hasAttribute('credentialless'),
          sandbox: x.getAttribute('sandbox'), outer: x.outerHTML.slice(0, 400)
        })),
        sw: navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null
      }));
      if (/simple-browser|webcontainer-api|localservice/.test(info.href) || info.iframes.length) {
        console.log('FRAME_INFO', JSON.stringify(info, null, 2));
      }
    } catch (e) {}
  }
  console.log('NETWORK', JSON.stringify(network.slice(-40), null, 2));

  await page.evaluate((url) => {
    const el = document.createElement('iframe');
    el.id = 'ftc-plain-preview';
    el.setAttribute('credentialless', '');
    el.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px;z-index:99999;';
    el.src = url;
    document.body.appendChild(el);
  }, previewUrl);
  await page.waitForTimeout(8000);
  const plainFrames = [];
  for (const f of page.frames()) {
    try {
      const info = await f.evaluate(() => ({
        href: location.href,
        title: document.title,
        text: (document.body ? document.body.innerText : '').slice(0, 200),
        html: (document.documentElement ? document.documentElement.outerHTML : '').slice(0, 400)
      }));
      if (/webcontainer-api\.io/.test(info.href)) plainFrames.push(info);
    } catch (e) {}
  }
  console.log('PLAIN_IFRAME_FRAMES', JSON.stringify(plainFrames, null, 2));

  const noServerFrame = page.frames().find(f => /localservice@no-server/.test(f.url()));
  if (noServerFrame) {
    try {
      const clicked = await noServerFrame.evaluate(() => {
        const el = document.querySelector('#connect');
        if (!el) return 'NO_BUTTON';
        el.click();
        return 'CLICKED';
      });
      console.log('CONNECT_CLICK', clicked);
      await page.waitForTimeout(12000);
      const pages = ctx.pages();
      console.log('CTX_PAGES', JSON.stringify(await Promise.all(pages.map(async p => {
        try {
          return await p.evaluate(() => ({ href: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 300) }));
        } catch (e) { return { error: e.message }; }
      })), null, 2));
      const after = [];
      for (const f of page.frames()) {
        try {
          const info = await f.evaluate(() => ({
            href: location.href,
            title: document.title,
            text: (document.body ? document.body.innerText : '').slice(0, 300)
          }));
          if (/webcontainer-api\.io/.test(info.href) || /FT_PREVIEW_RENDER_OK/.test(info.text)) after.push(info);
        } catch (e) {}
      }
      console.log('AFTER_CONNECT_FRAMES', JSON.stringify(after, null, 2));
    } catch (e) { console.log('CONNECT_CLICK_ERR', e.message); }
  }

  const probe = await ctx.newPage();
  const probeNet = [];
  probe.on('response', r => {
    if (/webcontainer-api\.io|localservice/.test(r.url())) probeNet.push({ status: r.status(), url: r.url(), ct: r.headers()['content-type'] || '' });
  });
  await probe.goto(previewUrl, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(e => console.log('PROBE_NAV_ERR', e.message));
  await probe.waitForTimeout(5000);
  const probeInfo = await probe.evaluate(() => ({
    href: location.href,
    body: (document.body ? document.body.innerText : '').slice(0, 500),
    html: (document.documentElement ? document.documentElement.outerHTML : '').slice(0, 900),
    frames: [...document.querySelectorAll('iframe')].map(x => x.getAttribute('src')),
    sw: navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null,
    regs: navigator.serviceWorker ? navigator.serviceWorker.getRegistrations().then(rs => rs.map(r => r.scope)) : []
  }));
  console.log('TOP_PROBE', JSON.stringify(probeInfo, null, 2));
  console.log('TOP_PROBE_NETWORK', JSON.stringify(probeNet, null, 2));

  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
