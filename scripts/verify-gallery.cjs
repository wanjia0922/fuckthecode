const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  const BASE = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';
  const galleryReqs = [];
  p.on('response', r => { if (r.url().includes('open-vsx.org')) galleryReqs.push(r.status() + ' ' + r.url().slice(0, 100)); });
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.locator('#offlineCard').click();
  await p.waitForURL('**/vscode/index.html');
  await p.waitForTimeout(12000);
  // 打开扩展视图
  await p.keyboard.press('Control+Shift+X');
  await p.waitForTimeout(8000);
  console.log('gallery requests:', galleryReqs.length);
  galleryReqs.slice(0, 8).forEach(r => console.log(' ', r));
  const body = await p.evaluate(() => (document.body.innerText || '').slice(0, 400));
  console.log('has extensions view:', body.includes('Extensions') || body.includes('Search Extensions'));
  await p.screenshot({ path: process.env.SHOT });
  await b.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
