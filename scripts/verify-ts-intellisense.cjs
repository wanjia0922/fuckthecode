// 验证 PWA 里的 JS/TS IntelliSense：类型诊断、补全、Hover、跳转定义。
// 用法: node scripts/verify-ts-intellisense.cjs
// 依赖: playwright / playwright-core + 本机 Edge（channel: 'msedge'，不下载 Chromium）
// 环境变量 FTC_BASE_ORIGIN 可改地址，默认 http://127.0.0.1:30080
let chromium;
try { ({ chromium } = require('playwright-core')); }
catch (e) { ({ chromium } = require('playwright')); }

const BASE = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';

async function waitPrecache(page, min = 900, timeout = 70000) {
  const start = Date.now();
  let n = 0;
  while (Date.now() - start < timeout) {
    n = await page.evaluate(async () => {
      const keys = await caches.keys();
      const k = keys.find(x => x.startsWith('ftc-'));
      return k ? (await (await caches.open(k)).keys()).length : 0;
    }).catch(() => 0);
    if (n >= min) return n;
    await page.waitForTimeout(1500);
  }
  return n;
}

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
  } catch (e) {
    browser = await chromium.launch({ headless: true });
  }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  const cached = await waitPrecache(page);
  console.log('SW 预缓存条目:', cached);

  await page.goto(BASE + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(15000);

  // 新建文件 -> 输入有类型错误的代码 -> 语言模式设为 TypeScript
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(1500);
  await page.keyboard.type('const num: number = "hello";\nconst x = num.toFixed(2);\n');
  await page.keyboard.press('Control+Shift+p');
  await page.waitForTimeout(900);
  await page.keyboard.type('Change Language Mode');
  await page.waitForTimeout(900);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  await page.keyboard.type('TypeScript');
  await page.waitForTimeout(900);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(12000);

  // 1) 类型诊断
  const diag = await page.evaluate(() => ({
    err: document.querySelectorAll('.squiggly-error').length,
    status: (document.querySelector('.statusbar') || {}).innerText
      ? document.querySelector('.statusbar').innerText.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
  }));

  // 2) 补全
  await page.keyboard.press('Control+Space');
  await page.waitForTimeout(2500);
  const suggest = await page.evaluate(() => ({
    rows: document.querySelectorAll('.suggest-widget .monaco-list-row').length,
    first: (document.querySelector('.suggest-widget .monaco-list-row') || {}).innerText
      ? document.querySelector('.suggest-widget .monaco-list-row').innerText.trim().slice(0, 60) : ''
  }));
  await page.keyboard.press('Escape');

  // 3) Hover 类型/错误提示
  const pos = await page.evaluate(() => {
    const s = Array.from(document.querySelectorAll('.view-line span span'))
      .find(x => x.textContent.trim() === 'num');
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  let hover = '';
  if (pos) {
    await page.mouse.move(pos.x, pos.y);
    await page.waitForTimeout(2500);
    hover = await page.evaluate(() => {
      const h = document.querySelector('.monaco-hover, .monaco-hover-content');
      return h ? h.innerText.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    });
  }

  // 4) 跳转定义（先关掉 hover 浮层，避免挡住点击）
  await page.keyboard.press('Escape');
  await page.mouse.move(700, 500);
  await page.waitForTimeout(800);
  const defPos = await page.evaluate(() => {
    const s = Array.from(document.querySelectorAll('.view-line span span'))
      .find(x => x.textContent.trim() === 'toFixed');
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  let gotoDef = { tab: '', peek: false };
  if (defPos) {
    await page.mouse.click(defPos.x, defPos.y);
    await page.waitForTimeout(800);
    await page.keyboard.press('F12');
    await page.waitForTimeout(4000);
    gotoDef = await page.evaluate(() => ({
      tab: (document.querySelector('.tab.active .label-name') || {}).innerText || '',
      peek: !!document.querySelector('.peekview-widget, .reference-zone-widget')
    }));
  }

  const checks = {
    '类型诊断(红色波浪线)': diag.err > 0,
    '错误计数': /\b1\s+0\b/.test(diag.status),
    'IntelliSense 补全': suggest.rows > 0 && /const num: number/.test(suggest.first),
    'Hover 类型提示': /ts\(\d+\)|const num: number/.test(hover),
    '跳转定义': /lib\.es5\.d\.ts|\.d\.ts/.test(gotoDef.tab) || gotoDef.peek
  };

  console.log('\n诊断状态栏:', diag.status);
  console.log('补全首项:', suggest.first.replace(/\n/g, ' / '));
  console.log('Hover:', hover || '(空)');
  console.log('跳转后标签:', gotoDef.tab || '(空)');
  console.log('\n=== 结果 ===');
  for (const [k, v] of Object.entries(checks)) console.log((v ? 'PASS' : 'FAIL') + '  ' + k);

  await browser.close();
  process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
