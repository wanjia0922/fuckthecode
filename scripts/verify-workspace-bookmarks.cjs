/* 工作区名称书签验证：完全不走原生 saveWorkspaceAs。
 *
 * 流程：无工作区 → 加入文件夹 → 菜单命名 → localStorage 注册表 →
 *       入口页列表 → 点开恢复同一工作区 → 状态栏显示名称 → 重命名 / 清除。
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080';
const MOD = ORIGIN + '/vscode/out/vs/workbench/workbench.web.main.internal.js';
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

async function closeMenus(page) {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
  }
}

async function openFileMenu(page) {
  await closeMenus(page);
  await page.locator('[aria-label="Application Menu"]').click();
  await page.waitForTimeout(700);
  await page.locator('.monaco-menu-container .action-label[aria-label="File"]').first().hover();
  await page.waitForTimeout(1000);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  // 常驻首页标签：验证在编辑器里保存后，切回来列表会自动刷新
  const homeTab = await ctx.newPage();
  await homeTab.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await homeTab.waitForTimeout(1500);
  await page.bringToFront();
  await page.locator('#offlineCard').click();
  await page.waitForTimeout(18000);

  // 无工作区：不显示
  await openFileMenu(page);
  const emptyLabels = await page.evaluate(() =>
    [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .map(a => (a.textContent || '').trim()).filter(l => /Workspace Name/.test(l)));
  check('无工作区不显示命名入口', emptyLabels.length === 0, JSON.stringify(emptyLabels));
  await page.keyboard.press('Escape');

  // 加入文件夹
  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    await dir.getDirectoryHandle('Temp', { create: true });
    window.showDirectoryPicker = async () => dir;
  });
  await page.evaluate(async mod => {
    const m = await import(mod);
    m.commands.executeCommand('workbench.action.addRootFolder');
  }, MOD);
  await page.waitForTimeout(8000);
  const key = await page.evaluate(() => window.FTCWorkspace.currentKey());
  check('工作区 key 已建立', !!key && key.indexOf('workspace:') === 0, String(key).slice(0, 100));

  // 菜单命名
  await openFileMenu(page);
  const nameItem = page.locator('.action-label[aria-label="Save Workspace Name..."]').first();
  check('File 菜单出现 Save Workspace Name...', await nameItem.count() === 1, String(await nameItem.count()));
  const fileShape = await nameItem.evaluate(el => {
    const ul = el.closest('.actions-container');
    const rows = [...ul.children].map(li => ({
      sep: !!li.querySelector('a.separator'),
      label: (li.querySelector('.action-label')?.textContent || '').trim(),
      injected: !!li.querySelector('.ftc-menu-item')
    }));
    let adjacent = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i].sep && rows[i - 1].sep) adjacent++;
    const labels = rows.filter(r => !r.sep).map(r => r.label);
    return {
      adjacent,
      dupes: labels.filter((l, i) => l && labels.indexOf(l) !== i),
      injected: rows.filter(r => r.injected).map(r => r.label)
    };
  });
  check('File 菜单无重复分隔线/重复项',
    fileShape.adjacent === 0 && fileShape.dupes.length === 0 && fileShape.injected.length === 3,
    JSON.stringify(fileShape));
  await nameItem.click();
  await page.waitForTimeout(500);
  check('命名弹窗出现（非系统保存框）', await page.locator('#ftc-ws-name-modal.show').count() === 1);
  await page.fill('#ftc-ws-name-input', 'My Project');
  await page.evaluate(() => { var b = document.getElementById('ftc-ws-name-ok'); if (b) b.click(); });
  await page.waitForTimeout(1200);

  const saved = await page.evaluate(k => window.FTCWorkspace.get(k), key);
  check('注册表写入名称', !!saved && saved.name === 'My Project', JSON.stringify(saved && { name: saved.name, key: saved.key.slice(0, 60) }));
  check('状态栏显示名称', (await page.locator('#ftc-ws-status-name .label').textContent()) === 'My Project');
  check('没有调用原生 saveWorkspaceAs',
    await page.evaluate(() => !window.__ftcLastWorkspaceCommand ||
      window.__ftcLastWorkspaceCommand !== 'workbench.action.saveWorkspaceAs'),
    await page.evaluate(() => window.__ftcLastWorkspaceCommand || 'none'));

  // 名称在界面上生效
  const explorerTitle = await page.locator('.explorer-viewlet .pane-header h3.title').first().textContent();
  check('Explorer 标题显示保存的名称', (explorerTitle || '').trim() === 'My Project', explorerTitle);
  const headerAria = await page.locator('.explorer-viewlet .pane-header').first().getAttribute('aria-label');
  check('Explorer aria-label 同步名称', /My Project/.test(headerAria || ''), headerAria);

  // Open Recent 显示名称
  await closeMenus(page);
  await openFileMenu(page);
  await page.locator('.monaco-menu-container .action-label[aria-label="Open Recent"]').first().hover();
  await page.waitForTimeout(1000);
  const recentLabels = await page.evaluate(() =>
    [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .map(a => (a.textContent || '').trim()));
  check('Open Recent 显示保存的名称', recentLabels.includes('My Project'),
    JSON.stringify(recentLabels.filter(l => /Project|Untitled/.test(l))));

  // Welcome 页 Recent 也用书签名称（用模拟条目验证精确映射）
  await closeMenus(page);
  await page.evaluate(() => {
    const api = window.FTCWorkspace;
    const fakeKey = 'workspace:vscode-userdata:/User/Workspaces/Untitled-999999.code-workspace';
    api.save(fakeKey, 'Old Workspace', []);
    let list = document.querySelector('.gettingStartedContainer .recently-opened ul');
    if (!list) {
      const host = document.createElement('div');
      host.className = 'gettingStartedContainer';
      const section = document.createElement('div');
      section.className = 'recently-opened';
      list = document.createElement('ul');
      section.appendChild(list);
      host.appendChild(section);
      host.id = 'ftc-fake-welcome';
      (document.querySelector('.monaco-workbench') || document.body).appendChild(host);
    }
    const li = document.createElement('li');
    li.id = 'ftc-fake-recent';
    li.innerHTML = '<button class="button-link" title="' + fakeKey + '">Untitled (Workspace)</button>' +
      '<span class="path detail" title="/User/Workspaces">/User/Workspaces</span>';
    list.appendChild(li);
    const arr = api.list().map(x => x.key === fakeKey ? Object.assign({}, x, { updatedAt: 1 }) : x);
    localStorage.setItem('ftc.workspaceBookmarks', JSON.stringify(arr));
  });
  await page.evaluate(() => window.FTCWorkspaceUI && window.FTCWorkspaceUI.refresh());
  await page.waitForTimeout(300);
  const welcomeLabel = await page.locator('#ftc-fake-recent .button-link').textContent().catch(() => '');
  check('Welcome Recent 显示书签名称', (welcomeLabel || '').trim() === 'Old Workspace', welcomeLabel);
  await page.evaluate(() => {
    const li = document.getElementById('ftc-fake-recent');
    if (li && li.parentNode) li.parentNode.removeChild(li);
    const api = window.FTCWorkspace;
    api.remove('workspace:vscode-userdata:/User/Workspaces/Untitled-999999.code-workspace');
  });
  await page.waitForTimeout(600);

  // 菜单 hover 只激活一项：先让原生项亮起来，再移到注入项
  await openFileMenu(page);
  const saveItem = page.locator('.action-label[aria-label="Save Workspace Name..."]').first();
  await page.locator('.action-label[aria-label="Save As..."]').first().hover();
  await page.waitForTimeout(250);
  await saveItem.hover();
  await page.waitForTimeout(300);
  const focused = await saveItem.evaluate(el => {
    const ul = el.closest('.actions-container');
    const own = ul.querySelector('a.ftc-ws-item');
    const native = [...ul.querySelectorAll('a.action-menu-item:not(.ftc-ws-item)')]
      .find(a => ((a.querySelector('.action-label') || {}).textContent || '').trim() === 'Save As...');
    const bg = n => n ? getComputedStyle(n).backgroundColor : 'none';
    return {
      focused: ul.querySelectorAll('li.action-item.focused').length,
      nativeBg: bg(native),
      ownBg: bg(own),
      focusedLabels: [...ul.querySelectorAll('li.action-item.focused')]
        .map(li => ((li.querySelector('.action-label') || {}).textContent || '').trim()),
      flag: document.body.classList.contains('ftc-menu-injected-hover')
    };
  });
  check('hover 时只激活一个菜单项',
    focused.focusedLabels.length === 1 && focused.focusedLabels[0] === 'Save Workspace Name...' &&
    focused.flag &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(focused.nativeBg) &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(focused.ownBg),
    JSON.stringify(focused));

  // 鼠标移到原生 Save：之前会错亮到 Share，这里必须只亮 Save
  await page.locator('.action-label[aria-label="Save"]').first().hover();
  await page.waitForTimeout(300);
  const saveHover = await page.evaluate(() => {
    const ul = document.querySelector('.action-label[aria-label="Save"]')?.closest('.actions-container');
    if (!ul) return { error: 'no menu' };
    const marked = [...ul.querySelectorAll('li.ftc-hover-active')]
      .map(li => ((li.querySelector('.action-label') || {}).textContent || '').trim());
    const style = label => {
      const a = [...ul.querySelectorAll('a.action-menu-item')]
        .find(x => ((x.querySelector('.action-label') || {}).textContent || '').trim() === label);
      if (!a) return { bg: 'none', outline: 'none' };
      const cs = getComputedStyle(a);
      return { bg: cs.backgroundColor, outline: cs.outlineStyle + ' ' + cs.outlineWidth };
    };
    return { marked, save: style('Save'), share: style('Share') };
  });
  check('hover Save 只高亮 Save',
    saveHover.marked.length === 1 && saveHover.marked[0] === 'Save' &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(saveHover.save.bg) &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(saveHover.share.bg) &&
    /^solid/.test(saveHover.save.outline) &&
    /^none/.test(saveHover.share.outline),
    JSON.stringify(saveHover));

  // 原生项 hover 只能有一层焦点框：整行 a 上画，label/check 不能再套一层。
  await page.locator('.action-label[aria-label="New File..."]').first().hover();
  await page.waitForTimeout(300);
  const borderShape = await page.evaluate(() => {
    const label = [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .find(x => (x.textContent || '').trim() === 'New File...');
    if (!label) return { error: 'no label' };
    const a = label.closest('a.action-menu-item');
    const li = label.closest('li.action-item');
    const style = el => {
      if (!el) return { style: 'none', width: '0px', bg: 'none' };
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor, bg: cs.backgroundColor };
    };
    return {
      li: style(li),
      a: style(a),
      label: style(label),
      check: style(a && a.querySelector('.menu-item-check'))
    };
  });
  const visibleOutlines = Object.keys(borderShape).filter(k =>
    k !== 'error' && borderShape[k] && borderShape[k].style !== 'none' &&
    parseFloat(borderShape[k].width) > 0);
  const noBackground = ['li', 'a', 'label', 'check'].every(k => borderShape[k] &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(borderShape[k].bg));
  check('hover 原生项只有一层焦点框且无底色',
    visibleOutlines.length === 1 && visibleOutlines[0] === 'a' && noBackground &&
    borderShape.label.style === 'none' && borderShape.check.style === 'none',
    JSON.stringify({ visibleOutlines, noBackground, borderShape }));
  await closeMenus(page);

  // 命名后仍能右键，且点击重命名后不残留遮挡层
  await page.locator('.explorer-folders-view .monaco-list-row').first().click({ button: 'right' });
  await page.waitForTimeout(900);
  const ctxAfterName = await page.evaluate(() =>
    [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .map(a => (a.textContent || '').trim()));
  check('命名后右键入口仍出现', ctxAfterName.includes('Rename Workspace Name...'),
    JSON.stringify(ctxAfterName.filter(l => /Workspace Name/.test(l))));
  await page.locator('.action-label[aria-label="Rename Workspace Name..."]').first().click();
  await page.waitForTimeout(600);
  check('右键重命名入口可打开弹窗', await page.locator('#ftc-ws-name-modal.show').count() === 1);
  await closeMenus(page);
  await page.locator('.explorer-folders-view .monaco-list-row').first().click({ button: 'right' });
  await page.waitForTimeout(900);
  const ctxAgain = await page.evaluate(() =>
    [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .map(a => (a.textContent || '').trim()));
  check('重命名后再次右键仍可用', ctxAgain.includes('Rename Workspace Name...'),
    JSON.stringify(ctxAgain.filter(l => /Workspace Name/.test(l))));
  await closeMenus(page);

  // 常驻首页标签自动刷新
  await homeTab.bringToFront();
  await homeTab.waitForTimeout(2600);
  const staleList = await homeTab.locator('#workspaceList .ws-link strong').first()
    .textContent().catch(() => '');
  check('已打开的首页标签自动刷新名称', staleList === 'My Project', staleList);
  await page.bringToFront();
  await homeTab.close();

  // 入口页列表
  const entry = await ctx.newPage();
  await entry.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await entry.waitForTimeout(2500);
  const rowText = await entry.locator('#workspaceList .ws-link').first().textContent().catch(() => '');
  check('入口页列出已命名工作区', /My Project/.test(rowText), rowText.replace(/\s+/g, ' ').slice(0, 120));
  const href = await entry.locator('#workspaceList .ws-link').first().getAttribute('href');
  check('列表链接指向原工作区 URL', !!href && href.indexOf('workspace=') >= 0, String(href).slice(0, 120));

  // 从入口页重新打开：名称仍生效
  await entry.locator('#workspaceList .ws-link').first().click();
  await entry.waitForTimeout(16000);
  const reopenedTitle = await entry.locator('.explorer-viewlet .pane-header h3.title').first()
    .textContent().catch(() => '');
  check('重新打开后工作区名称仍生效', (reopenedTitle || '').trim() === 'My Project', reopenedTitle);
  await entry.close();

  // 首页 / 无工作区状态：Welcome Recent 和 Open Recent 也必须显示书签名称。
  // 这是用户截图里的场景：URL 是 /vscode/index.html，没有打开工作区，
  // 但 Recent 里全是 Untitled (Workspace)。
  const welcomePage = await ctx.newPage();
  await welcomePage.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await welcomePage.waitForTimeout(10000);
  const welcomeRecent = await welcomePage.locator('.gettingStartedContainer .recently-opened .button-link').first()
    .textContent().catch(() => '');
  check('首页 Welcome Recent 显示保存的名称', (welcomeRecent || '').trim() === 'My Project', welcomeRecent);
  await closeMenus(welcomePage);
  await openFileMenu(welcomePage);
  await welcomePage.locator('.monaco-menu-container .action-label[aria-label="Open Recent"]').first().hover();
  await welcomePage.waitForTimeout(1000);
  const homeRecentLabels = await welcomePage.evaluate(() =>
    [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .map(a => (a.textContent || '').trim()));
  check('首页 Open Recent 显示保存的名称', homeRecentLabels.includes('My Project'),
    JSON.stringify(homeRecentLabels.filter(l => /Project|Untitled/.test(l))));
  await closeMenus(welcomePage);
  await welcomePage.close();

  // 状态栏重命名
  await page.locator('#ftc-ws-status-name').click();
  await page.waitForTimeout(500);
  await page.fill('#ftc-ws-name-input', 'Renamed Project');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1000);
  const renamed = await page.evaluate(k => window.FTCWorkspace.get(k), key);
  check('重命名生效', !!renamed && renamed.name === 'Renamed Project', renamed && renamed.name);

  // 清除
  await openFileMenu(page);
  await page.locator('.action-label[aria-label="Forget Workspace Name"]').first().click();
  await page.waitForTimeout(800);
  const afterForget = await page.evaluate(k => window.FTCWorkspace.get(k), key);
  check('清除名称后注册表为空', !afterForget, JSON.stringify(afterForget));

  // ---- 右键菜单入口 ----
  await closeMenus(page);
  const row = page.locator('.explorer-folders-view .monaco-list-row').first();
  await row.click({ button: 'right' });
  await page.waitForTimeout(1200);
  const ctxLabels = await page.evaluate(() =>
    [...document.querySelectorAll('.monaco-menu-container .action-label')]
      .map(a => (a.textContent || '').trim()).filter(l => /Workspace Name/.test(l)));
  check('右键菜单出现工作区命名入口',
    ctxLabels.includes('Save Workspace Name...') && ctxLabels.includes('Rename Workspace Name...'),
    JSON.stringify(ctxLabels));
  const ctxShape = await page.evaluate(() => {
    const ul = [...document.querySelectorAll('.monaco-menu-container .actions-container')]
      .find(u => [...u.querySelectorAll('.action-label')]
        .some(a => (a.textContent || '').trim() === 'Rename Workspace Name...'));
    if (!ul) return { adjacent: -1, dupes: ['NO_MENU'], injected: [] };
    const rows = [...ul.children].map(li => ({
      sep: !!li.querySelector('a.separator'),
      label: (li.querySelector('.action-label')?.textContent || '').trim(),
      injected: !!li.querySelector('.ftc-menu-item')
    }));
    let adjacent = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i].sep && rows[i - 1].sep) adjacent++;
    const labels = rows.filter(r => !r.sep).map(r => r.label);
    return {
      adjacent,
      dupes: labels.filter((l, i) => l && labels.indexOf(l) !== i),
      injected: rows.filter(r => r.injected).map(r => r.label)
    };
  });
  check('右键菜单无重复分隔线/重复项',
    ctxShape.adjacent === 0 && ctxShape.dupes.length === 0 && ctxShape.injected.length === 2,
    JSON.stringify(ctxShape));

  // 文件夹只保留根文件夹名，不要拼接整棵树的路径
  const cleanPage = await ctx.newPage();
  await cleanPage.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await cleanPage.evaluate(() => {
    localStorage.setItem('ftc.workspaceBookmarks', JSON.stringify([{
      key: 'workspace:test', name: 'Clean',
      folders: ['C:\\Users\\me\\Temp\\Alpha, folder', '\\Temp\\Beta', '\\Temp\\Alpha'],
      url: location.href, updatedAt: Date.now()
    }]));
  });
  await cleanPage.reload({ waitUntil: 'domcontentloaded' });
  await cleanPage.waitForTimeout(1800);
  const metaText = await cleanPage.locator('#workspaceList .ws-meta').first().textContent();
  check('文件夹列表只显示根文件夹名',
    /Alpha/.test(metaText) && /Beta/.test(metaText) && !/Users|Temp\\/.test(metaText), metaText);
  await cleanPage.close();

  check('无页面致命错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n===== 结果: ${passed}/${results.length} PASS =====`);
  if (passed !== results.length) process.exit(1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
