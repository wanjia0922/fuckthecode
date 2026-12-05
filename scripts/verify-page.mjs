import { spawnSync } from 'node:child_process';

const URL = process.argv[2] || 'http://127.0.0.1:30080/vscode/index.html';

const script = `
const { chromium } = require('playwright');
(async () => {
  // 用本机已装的 Edge，不依赖下载的 Chromium
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    console.log('BROWSER: system Edge');
  } catch (e) {
    browser = await chromium.launch({ headless: true });
    console.log('BROWSER: bundled Chromium (Edge unavailable)');
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); else logs.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  const resp = await page.goto(${JSON.stringify(URL)}, { waitUntil: 'domcontentloaded', timeout: 60000 });
  console.log('HTTP:', resp && resp.status());
  console.log('TITLE:', await page.title());
  await page.waitForTimeout(8000);
  const info = await page.evaluate(() => ({
    bodyText: (document.body.innerText || '').slice(0, 600),
    workbench: !!document.querySelector('.monaco-workbench'),
    editor: !!document.querySelector('.monaco-editor'),
    rootClasses: document.body.className,
    metaCfg: (document.getElementById('vscode-workbench-web-configuration') || {}).getAttribute
      ? JSON.parse(document.getElementById('vscode-workbench-web-configuration').getAttribute('data-settings') || '{}').additionalBuiltinExtensions?.length : -1
  }));
  console.log('INFO:', JSON.stringify(info));
  console.log('ERRORS:', JSON.stringify(errors.slice(0, 12), null, 2));
  await page.screenshot({ path: process.env.SHOT || 'verify.png' });
  console.log('SCREENSHOT:', process.env.SHOT || 'verify.png');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
`;

const r = spawnSync(process.execPath, ['-e', script], {
  stdio: 'inherit',
  env: process.env,
  cwd: process.cwd()
});
process.exit(r.status ?? 1);
