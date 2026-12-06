const { chromium } = require('playwright-core');
const BASE = 'http://127.0.0.1:30080';
let pass = 0, fail = 0;
function check(name, ok, detail) {
  (ok ? pass++ : fail++);
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, bypassCSP: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));

  await p.goto(BASE + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
  await p.waitForTimeout(8000);
  await p.keyboard.press('Control+Shift+X');
  await p.waitForTimeout(3000);

  // ============ 1. notification 样式 ============
  // 触发一次 toast：直接调用页面里的桥接无法访问闭包，但可以通过点击一个不存在的
  // Install 按钮来触发。更简单：检查我们注入的 CSS 规则存在 + 手动构造 DOM 验证结构。
  const notifCss = await p.evaluate(() => {
    const s = document.getElementById('ftc-bridge-style');
    if (!s) return null;
    const css = s.textContent;
    return {
      hasContainer: css.indexOf('.notifications-toasts.ftc-notifications') >= 0,
      hasVarBg: css.indexOf('--vscode-notifications-background') >= 0,
      hasVarBorder: css.indexOf('--vscode-notifications-border') >= 0,
      hasErrorIcon: css.indexOf('notificationsErrorIcon') >= 0,
      hasClose: css.indexOf('ftc-notification-close') >= 0
    };
  });
  check('通知 CSS：复刻原生容器选择器', notifCss && notifCss.hasContainer, JSON.stringify(notifCss));
  check('通知 CSS：使用原生主题变量（背景/边框）', notifCss && notifCss.hasVarBg && notifCss.hasVarBorder);
  check('通知 CSS：错误/关闭按钮样式齐全', notifCss && notifCss.hasErrorIcon && notifCss.hasClose);

  // 真实触发 toast：搜索一个 Open VSX 上没有的微软专有扩展，点 Install
  await p.keyboard.type('github.copilot', { delay: 20 });
  await p.waitForFunction(
    () => document.querySelector('.monaco-list-row[data-extension-id="github.copilot"] .extension-action[aria-label="Install"]'),
    null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(2000);
  const installBtn = p.locator('.monaco-list-row[data-extension-id="github.copilot"] a.extension-action[aria-label="Install"]').first();
  const btnCount = await installBtn.count();
  check('找到 github.copilot 的 Install 按钮', btnCount > 0, 'count=' + btnCount);
  if (btnCount > 0) {
    await installBtn.click({ force: true });
    await p.waitForTimeout(3000); // 等 Open VSX 查询失败
  }

  const notif = await p.evaluate(() => {
    const box = document.getElementById('ftc-bridge-toast');
    if (!box) return null;
    const c = box.querySelector('.notification-toast');
    if (!c) return { boxCls: box.className, toastCount: 0 };
    const cs = getComputedStyle(c);
    const icon = c.querySelector('.notification-list-item-icon');
    const close = c.querySelector('.ftc-notification-close');
    return {
      boxCls: box.className,
      toastCount: box.querySelectorAll('.notification-toast').length,
      toastCls: c.className,
      kind: c.getAttribute('data-kind'),
      msg: (c.querySelector('.notification-list-item-message') || {}).textContent || '',
      bg: cs.backgroundColor,
      border: cs.borderColor,
      radius: cs.borderRadius,
      iconCls: icon ? icon.className : '',
      hasClose: !!close,
      rect: (() => { const r = c.getBoundingClientRect(); return { right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) }; })()
    };
  });
  check('失败通知：使用原生 notifications-toasts 容器', notif && /notifications-toasts/.test(notif.boxCls), notif && notif.boxCls);
  check('失败通知：data-kind=err', notif && notif.kind === 'err', notif && notif.kind);
  check('失败通知：含错误文案', notif && /安装失败/.test(notif.msg), notif && notif.msg.slice(0, 60));
  check('失败通知：用 codicon-error 图标', notif && /codicon-error/.test(notif.iconCls), notif && notif.iconCls);
  check('失败通知：有关闭按钮', notif && notif.hasClose);
  check('失败通知：不是旧红色背景（#5a1d1d=rgb(90,29,29)）', notif && notif.bg !== 'rgb(90, 29, 29)', notif && notif.bg);
  check('失败通知：有圆角', notif && notif.radius !== '0px' && notif.radius !== '', notif && notif.radius);
  check('失败通知：位于右下角', notif && notif.rect && notif.rect.right < 40 && notif.rect.bottom < 60, notif && JSON.stringify(notif.rect));

  // ============ 2. Install from VSIX 菜单 ============
  await p.evaluate(() => {
    const inp = document.querySelector('.suggest-input-container textarea');
    if (inp) { inp.focus(); }
  });
  await p.keyboard.press('Control+A');
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(1000);

  // 确保搜索框真的清空（焦点可能不在上面），否则菜单项会不同
  for (let attempt = 0; attempt < 3; attempt++) {
    const txt = await p.evaluate(() => {
      const c = document.querySelector('.extensions-viewlet .suggest-input-container .view-lines');
      return c ? c.textContent.trim() : '';
    });
    if (!txt) break;
    await p.evaluate(() => {
      const t = document.querySelector('.extensions-viewlet .suggest-input-container textarea');
      if (t) t.focus();
    });
    await p.keyboard.press('Control+A');
    await p.keyboard.press('Backspace');
    await p.waitForTimeout(500);
  }
  const searchNow = await p.evaluate(() => {
    const c = document.querySelector('.extensions-viewlet .suggest-input-container .view-lines');
    return c ? c.textContent.trim() : 'NO_LINES';
  });
  console.log('search before menu:', JSON.stringify(searchNow));

  const menuBtn = p.locator('a[aria-label="Views and More Actions..."]').first();
  check('找到 Views and More Actions 按钮', await menuBtn.count() > 0);
  await menuBtn.click();
  await p.waitForTimeout(1200);

  const menu = await p.evaluate(() => {
    const ul = document.querySelector('.monaco-menu-container .actions-container[data-ftc-vsix="1"]');
    if (!ul) {
      const anyUl = document.querySelector('.monaco-menu-container .actions-container');
      return { injected: false, labels: anyUl ? Array.from(anyUl.querySelectorAll('.action-label')).map(a => a.textContent) : [] };
    }
    const items = Array.from(ul.querySelectorAll('li.action-item'));
    const target = items.find(li => li.textContent.indexOf('Install from VSIX...') >= 0);
    return {
      injected: true,
      labels: items.map(li => li.textContent.trim()),
      targetCls: target ? target.querySelector('a').className : '',
      targetRole: target ? target.querySelector('a').getAttribute('role') : '',
      hasSep: items.some(li => li.querySelector('.action-label.separator'))
    };
  });
  check('菜单：已注入 Install from VSIX...', menu.injected, JSON.stringify(menu.labels || menu));
  check('菜单：用原生 action-menu-item 样式', menu.injected && /action-menu-item/.test(menu.targetCls || ''), menu.targetCls);
  check('菜单：role=menuitem', menu.targetRole === 'menuitem', menu.targetRole);
  check('菜单：带分隔线', menu.hasSep);

  // 点击菜单项 -> 触发 file input
  const clicked = await p.evaluate(() => {
    const ul = document.querySelector('.actions-container[data-ftc-vsix="1"]');
    const a = ul && Array.from(ul.querySelectorAll('a.action-menu-item'))
      .find(x => x.textContent.indexOf('Install from VSIX') >= 0);
    if (!a) return false;
    a.click();
    return true;
  });
  await p.waitForTimeout(500);
  const fileInput = await p.evaluate(() => {
    const inp = document.getElementById('ftc-vsix-input');
    return inp ? { exists: true, accept: inp.accept, type: inp.type } : { exists: false };
  });
  check('菜单点击：创建 .vsix 文件选择框', clicked && fileInput.exists && fileInput.accept === '.vsix', JSON.stringify(fileInput));

  check('无致命页面错误', errs.filter(e => /TypeError|ReferenceError/.test(e)).length === 0,
    errs.filter(e => /TypeError|ReferenceError/.test(e)).slice(0, 2).join(' | '));

  console.log(`\n===== 结果: ${pass}/${pass + fail} PASS =====`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
