const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const BASE = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';

  // 1. 联网打开入口页
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  console.log('STEP1 入口页:', await page.title());
  const cards = await page.locator('.card').count();
  console.log('STEP1 卡片数:', cards);
  const sw = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope));
  console.log('STEP1 SW:', JSON.stringify(sw));

  // 2. 点离线卡片
  await page.locator('#offlineCard').click();
  await page.waitForURL('**/vscode/index.html', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(12000);
  console.log('STEP2 URL:', page.url());
  const wb = await page.evaluate(() => !!document.querySelector('.monaco-workbench'));
  console.log('STEP2 workbench:', wb);
  const cacheCount = await page.evaluate(async () => {
    const k = await caches.keys(); const c = await caches.open(k[0]); return (await c.keys()).length;
  });
  console.log('STEP2 缓存资源数:', cacheCount);

  // 3. 模拟断网（等同于停服务）
  await ctx.setOffline(true);
  const p2 = await ctx.newPage();
  const resp = await p2.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p2.waitForTimeout(2500);
  const title = await p2.title();
  const body = await p2.evaluate(() => (document.body.innerText || '').slice(0, 80));
  console.log('STEP3 断网访问 / :', resp.status(), '标题:', title);
  console.log('STEP3 body:', body.replace(/\n/g, ' '));

  // 4. 断网点离线卡片进 VS Code
  await p2.locator('#offlineCard').click();
  await p2.waitForTimeout(10000);
  const wb2 = await p2.evaluate(() => !!document.querySelector('.monaco-workbench'));
  console.log('STEP4 断网进 VS Code workbench:', wb2, 'URL:', p2.url());

  await p2.screenshot({ path: process.env.SHOT });
  await browser.close();
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
