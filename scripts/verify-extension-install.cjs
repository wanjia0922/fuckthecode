/* 固化验证：线上市场安装 + 本地 VSIX 上传 + workbench 实际加载用户扩展
 *
 *   node scripts/verify-extension-install.cjs
 *   FTC_BASE_ORIGIN=https://vs.toolcode.site node scripts/verify-extension-install.cjs
 *
 * 需要 playwright / playwright-core 与本机 Edge（不下载 Chromium）。
 */
const zlib = require('node:zlib');

let chromium;
try { ({ chromium } = require('playwright-core')); }
catch (e) { ({ chromium } = require('playwright')); }

const BASE = (process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080').replace(/\/$/, '');
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

// ---------------------------------------------------------------- VSIX 生成
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

// 生成标准 ZIP（deflate）VSIX，内容都在 extension/ 下
function makeVsix(files) {
  const locals = [], centrals = [];
  let offset = 0;
  const names = Object.keys(files);
  for (const name of names) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(files[name], 'utf8');
    const comp = zlib.deflateRawSync(data);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);            // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + comp.length;
  }
  const localBuf = Buffer.concat(locals);
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(localBuf.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localBuf, centralBuf, eocd]);
}

const TEST_EXT_ID = 'ftc-test.ftc-verify-ext';
const TEST_VSIX = makeVsix({
  'extension/package.json': JSON.stringify({
    name: 'ftc-verify-ext',
    displayName: 'FTC Verify Extension',
    description: 'Auto-generated VSIX for FuckTheCode installer verification',
    publisher: 'ftc-test',
    version: '1.0.0',
    engines: { vscode: '^1.80.0' },
    browser: './dist/web/extension.js',
    activationEvents: ['*', 'onStartupFinished'],
    contributes: {
      commands: [{ command: 'ftc.verifyExt.hello', title: 'FTC Verify: Hello' }]
    }
  }, null, 2),
  'extension/dist/web/extension.js': [
    '"use strict";',
    '// VS Code 1.149 WebWorker 扩展宿主是 CommonJS 风格，没有 AMD define()。',
    'Object.defineProperty(exports, "__esModule", { value: true });',
    'const vscode = require("vscode");',
    'exports.activate = function (context) {',
    '  console.log("[ftc-verify-ext] activated in web extension host");',
    '  context.subscriptions.push(vscode.commands.registerCommand("ftc.verifyExt.hello", function () {',
    '    vscode.window.showInformationMessage("FTC Verify Extension is running!");',
    '  }));',
    '};',
    'exports.deactivate = function () {};'
  ].join('\n'),
  'extension/README.md': '# FTC Verify Extension\n',
  'extension.vsixmanifest': '<?xml version="1.0"?><PackageManifest/>',
  '[Content_Types].xml': '<?xml version="1.0"?><Types/>'
});

// ------------------------------------------------------------------- 主流程
(async () => {
  let browser;
  try { browser = await chromium.launch({ channel: 'msedge', headless: true }); }
  catch (e) { browser = await chromium.launch({ headless: true }); }

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  const consoleLines = [];
  const pageErrors = [];
  const extRequests = [];
  page.on('console', m => consoleLines.push(m.text()));
  page.on('pageerror', e => pageErrors.push(String(e)));
  page.on('response', res => {
    if (res.url().indexOf('/__ftc_ext__/') >= 0) {
      extRequests.push({ url: res.url(), status: res.status() });
    }
  });

  try {
    // ---- 1. 插件管理页 ----
    await page.goto(BASE + '/extensions.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => typeof window.FTCExt === 'object', null, { timeout: 30000 });
    check('插件管理页加载 & FTCExt 就绪', true);

    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 })
      .catch(() => {});
    const swControlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
    check('Service Worker 已接管页面', swControlled);

    // ---- 2. 线上市场 REST 搜索 ----
    const items = await page.evaluate(() => FTCExt.search('theme', 8));
    check('线上市场搜索返回结果', Array.isArray(items) && items.length > 0,
      Array.isArray(items) ? items.length + ' 个' : String(items));

    // ---- 3. 线上市场真实安装 VSIX ----
    const target = items.find(i => i.id === 'GitHub.github-vscode-theme') || items.find(i => !!i.download);
    let marketInstalled = false;
    let marketDetail = '';
    if (target) {
      try {
        const r = await page.evaluate(async id => {
          const list = await FTCExt.search('theme', 20);
          const it = list.find(x => x.id === id) || list.find(x => !!x.download);
          return await FTCExt.installFromMarket(it);
        }, target.id);
        marketInstalled = true;
        marketDetail = r.id + ' / ' + r.fileCount + ' files / webReady=' + r.webReady;
      } catch (e) { marketDetail = e.message; }
    } else {
      marketDetail = '搜索结果无可用下载项';
    }
    check('线上市场 VSIX 下载并解包安装', marketInstalled, marketDetail);

    // ---- 4. 本地 VSIX 上传 ----
    await page.click('button[data-tab="local"]');
    await page.setInputFiles('#file', {
      name: 'ftc-verify-ext-1.0.0.vsix',
      mimeType: 'application/octet-stream',
      buffer: TEST_VSIX
    });
    await page.waitForFunction(id => FTCExt.list().some(e => e.id === id), TEST_EXT_ID, { timeout: 30000 });
    const localEntry = await page.evaluate(id => FTCExt.list().find(e => e.id === id), TEST_EXT_ID);
    check('上传本地 .vsix 安装成功', !!localEntry,
      localEntry ? localEntry.displayName + ' / ' + localEntry.fileCount + ' files / webReady=' + localEntry.webReady : '');

    // ---- 5. 文件确实写进 Cache Storage ----
    const cacheUrls = await page.evaluate(async () => {
      const c = await caches.open('ftc-user-ext-v1');
      const keys = await c.keys();
      return keys.map(k => k.url);
    });
    const hasPkg = cacheUrls.some(u => u.indexOf('/__ftc_ext__/' + TEST_EXT_ID + '/package.json') >= 0);
    check('扩展文件写入 Cache Storage 虚拟路径', hasPkg, cacheUrls.length + ' 个缓存条目');

    // ---- 6. 打开 workbench，验证注入与加载 ----
    const wb = await ctx.newPage();
    wb.on('console', m => consoleLines.push('[wb] ' + m.text()));
    wb.on('pageerror', e => pageErrors.push('[wb] ' + String(e)));
    wb.on('response', res => {
      if (res.url().indexOf('/__ftc_ext__/') >= 0) {
        extRequests.push({ url: res.url(), status: res.status() });
      }
    });
    await wb.goto(BASE + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await wb.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 })
      .catch(() => {});
    await wb.waitForTimeout(8000);

    const wbState = await wb.evaluate(() => {
      const meta = document.getElementById('vscode-workbench-web-configuration');
      let cfg = {};
      try { cfg = JSON.parse(meta.getAttribute('data-settings')); } catch (e) {}
      return {
        coi: !!crossOriginIsolated,
        workbench: !!document.querySelector('.monaco-workbench'),
        cfg: cfg,
        paths: (cfg.additionalBuiltinExtensions || []).map(u => u.path).filter(p => p.indexOf('/__ftc_ext__/') === 0),
        total: (cfg.additionalBuiltinExtensions || []).length
      };
    });
    check('workbench 启动 & 跨域隔离', wbState.workbench && wbState.coi,
      'workbench=' + wbState.workbench + ' coi=' + wbState.coi);
    check('用户扩展注入 additionalBuiltinExtensions',
      wbState.paths.length >= 2, wbState.paths.join(', '));

    const pkgReq = extRequests.find(r => r.url.indexOf(TEST_EXT_ID + '/package.json') >= 0);
    check('Service Worker 提供虚拟扩展资源（package.json 200）',
      !!pkgReq && pkgReq.status === 200, pkgReq ? 'HTTP ' + pkgReq.status : '未发起请求');
    check('扩展宿主加载了本地 VSIX 的 JS 入口',
      extRequests.some(r => r.url.indexOf(TEST_EXT_ID + '/dist/web/extension.js') >= 0),
      extRequests.filter(r => r.url.indexOf(TEST_EXT_ID) >= 0).map(r => r.status + ' ' + r.url.split('/').pop()).join(', '));
    // 诊断 1：虚拟路径返回的 JS 内容是否完整
    const virtualProbe = await wb.evaluate(async () => {
      try {
        const r = await fetch('/__ftc_ext__/ftc-test.ftc-verify-ext/dist/web/extension.js');
        const t = await r.text();
        return { status: r.status, ct: r.headers.get('content-type'), len: t.length, head: t.slice(0, 70) };
      } catch (e) { return { error: e.message }; }
    });
    console.log('  [debug] 虚拟 JS 资源:', JSON.stringify(virtualProbe));

    // 诊断 2：对照组 —— 构建时静态注册的 hello-world 扩展命令
    await wb.keyboard.press('Control+Shift+P');
    await wb.waitForTimeout(700);
    await wb.keyboard.type('FTC: Say Hello', { delay: 30 });
    await wb.waitForTimeout(1300);
    const helloRow = wb.locator('.quick-input-widget .monaco-list-row').filter({ hasText: 'FTC: Say Hello' }).first();
    if (await helloRow.count()) await helloRow.click();
    await wb.waitForTimeout(1800);
    const helloNotif = await wb.evaluate(() => {
      const n = document.querySelector('.notifications-list-container');
      return n ? n.innerText : '';
    });
    console.log('  [debug] 静态扩展通知:', helloNotif.slice(0, 250).replace(/\n/g, ' | '));
    check('构建时静态注册的 Web 扩展可运行',
      helloNotif.indexOf('Hello from FuckTheCode') >= 0,
      helloNotif.slice(0, 120).replace(/\n/g, ' | '));

    // WebWorker 的 console.log 不一定转发到 page 的 console 事件，
    // 因此以「命令面板能找到该扩展贡献的命令 + 执行后弹出通知」作为运行证据。
    let cmdFound = false, notified = false, notifText = '';
    try {
      await wb.keyboard.press('Control+Shift+P');
      await wb.waitForTimeout(900);
      await wb.keyboard.type('FTC Verify', { delay: 40 });
      await wb.waitForTimeout(1500);
      const qiRows = await wb.evaluate(() => {
        const w = document.querySelector('.quick-input-widget');
        return w ? Array.from(w.querySelectorAll('.monaco-list-row')).map(r => (r.textContent || '').trim()) : [];
      });
      cmdFound = qiRows.some(t => t.indexOf('FTC Verify: Hello') >= 0);
      const row = wb.locator('.quick-input-widget .monaco-list-row').filter({ hasText: 'FTC Verify: Hello' }).first();
      if (cmdFound && await row.count()) await row.click();
      else await wb.keyboard.press('Enter');
      await wb.waitForTimeout(2500);
      notifText = await wb.evaluate(() => {
        const n = document.querySelector('.notifications-list-container');
        if (n) return n.innerText;
        return (document.body.innerText.match(/.{0,60}FTC Verify.{0,100}/g) || []).join(' | ');
      });
      notified = notifText.indexOf('FTC Verify Extension is running!') >= 0;
      console.log('  [debug] 命令面板行:', qiRows.slice(0, 4).join(' / ').slice(0, 300));
      console.log('  [debug] 通知区域:', notifText.slice(0, 300));
    } catch (e) { /* 由下面的 check 记录 */ }
    check('Web 扩展命令可执行（activate 生效）', cmdFound && notified,
      '命令面板=' + cmdFound + ' 通知=' + notified);

    const fatal = pageErrors.filter(e => /Code: 81|Expected .* as hostname|Failed to fetch dynamically imported module/.test(e));
    check('无扩展宿主 / webview 致命错误', fatal.length === 0, fatal.slice(0, 2).join(' | '));

    console.log('\n--- 关键控制台（含 [FTC] / verify / 错误 / 扩展宿主）---');
    consoleLines.filter(l => /error|Error|activate|Extension|extension|ftc-verify|FTC|rejected|Cannot|undefined|Failed/i.test(l))
      .slice(-45).forEach(l => console.log('  ' + l.slice(0, 280)));
  } catch (e) {
    console.error('\n验证过程异常:', e.message);
    console.error('PAGEERRORS:', pageErrors.slice(0, 5).join('\n'));
    check('验证流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }

  const failed = results.filter(r => !r.ok);
  console.log('\n===== 结果: ' + (results.length - failed.length) + '/' + results.length + ' PASS =====');
  process.exit(failed.length ? 1 : 0);
})();
