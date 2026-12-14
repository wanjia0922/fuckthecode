/* 回归：Welcome 页 Recent 项不能被 Open Folder 补丁误拦截。 */
const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const workbenchHtml = readFileSync(join(__dirname, '..', 'web', 'vscode', 'index.html'), 'utf8');
const cacheToken = (workbenchHtml.match(/TOKEN\s*=\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  if (cacheToken) {
    await ctx.addInitScript(t => { try { localStorage.setItem('ftc-cache-bust-version', t); } catch (e) {} }, cacheToken);
  }
  const page = await ctx.newPage();
  let pass = 0, fail = 0;
  const check = (label, ok, detail) => {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  };
  const hard = setTimeout(() => { console.error('DIAG_TIMEOUT'); process.exit(2); }, 5 * 60 * 1000);
  hard.unref();

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.FTCTerminal && window.FTCWorkspace && window.FTCOpenFolderFix),
      null, { timeout: 90000 });

    const result = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const proj = await root.getDirectoryHandle('RECENT_CLICK_E2E', { create: true });
      window.__pickerCalls = 0;
      window.showDirectoryPicker = async () => { window.__pickerCalls++; return proj; };

      let host = document.querySelector('.gettingStartedContainer .recently-opened');
      if (!host) {
        host = document.createElement('div');
        host.className = 'recently-opened';
        (document.querySelector('.gettingStartedContainer') || document.body).appendChild(host);
      }
      let list = host.querySelector('ul');
      if (!list) { list = document.createElement('ul'); host.appendChild(list); }

      const recentLi = document.createElement('li');
      const recent = document.createElement('button');
      recent.className = 'button-link';
      recent.textContent = 'RECENT_TEST';
      recent.setAttribute('aria-label', 'Open folder RECENT_TEST with path /tmp/recent-test');
      recentLi.appendChild(recent);
      list.appendChild(recentLi);

      // 真正的空态 Open Folder 按钮不在 li 里，放在容器层。
      const open = document.createElement('button');
      open.className = 'button-link';
      open.textContent = 'Open Folder';
      open.setAttribute('aria-label', 'Open Folder');
      host.appendChild(open);

      const before = window.FTCOpenFolderFix.count;
      recent.click();
      const afterRecent = { fixed: window.FTCOpenFolderFix.count };
      // 同步读取拦截计数，避免 addRootFolder 触发工作区重载后丢失 window 状态。
      open.click();
      const afterOpen = { fixed: window.FTCOpenFolderFix.count };
      return { before, afterRecent, afterOpen };
    });

    check('Recent 项不再触发 Add Root Folder', result.afterRecent.fixed === result.before,
      JSON.stringify(result));
    check('真正的 Open Folder 仍被补丁接管',
      result.afterOpen.fixed === result.before + 1,
      JSON.stringify(result.afterOpen));
  } catch (e) {
    console.error('ERROR', e && e.stack || e);
    fail++;
  } finally {
    clearTimeout(hard);
    console.log('\nRESULT ' + pass + ' PASS / ' + fail + ' FAIL');
    await browser.close();
    if (fail) process.exit(1);
  }
})();
