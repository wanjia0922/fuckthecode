/* 固化验证：插件管理页 NLS 名称 / 本地同源图标 / 旧清单就地修补
 *          + 内置扩展视图「每行仅一个 Install 按钮」/ FTC 已安装状态栏
 *          + v16：搜索时隐藏 BuildIn / 清空后恢复 / 底部分隔线 / 底色一致
 *          + v17：webview CSP hash / Cloudflare beacon / Markdown 预览渲染
 *                / BuildIn 展开箭头与标题 x 对齐 / 展开后列表区域底色一致
 *                / 深色主题下上述对齐仍然成立
 *          + v18：分隔线改用原生 .pane-header::before（去整宽 border），
 *                校验粗细 / 颜色 / 4px 内缩与第一个分区隐藏规则
 *
 *   node scripts/verify-extension-ui.cjs
 *   FTC_BASE_ORIGIN=https://vs.toolcode.site node scripts/verify-extension-ui.cjs
 */
let chromium;
try { ({ chromium } = require('playwright-core')); }
catch (e) { ({ chromium } = require('playwright')); }
const crypto = require('node:crypto');

const BASE = (process.env.FTC_BASE_ORIGIN || 'http://127.0.0.1:30080').replace(/\/$/, '');
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  -> ' + detail : ''));
}

// 一次测量：BuildIn 与下方原生分区的 x 坐标 / 底色 / 有效背景。
// 主题切换前后各调用一次，证明运行时同步在任意主题下都成立。
async function measureAlign(p) {
  return p.evaluate(() => {
    const pane = document.getElementById('ftc-builtin-pane');
    if (!pane) return null;
    const hdr = pane.querySelector('.pane-header');
    const nativeHdr = Array.from(document.querySelectorAll('.extensions-viewlet .pane-header'))
      .find(h => !pane.contains(h));
    const nativePane = nativeHdr && nativeHdr.closest('.pane');
    const px = e => e ? Math.round(e.getBoundingClientRect().left) : null;
    const eff = e => {
      let n = e;
      while (n && n.nodeType === 1) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c;
        n = n.parentElement;
      }
      return 'ALL_TRANSPARENT';
    };
    const nativeRow = document.querySelector('.split-view-view .monaco-list-row[data-extension-id]')
      || document.querySelector('.extensions-viewlet .monaco-list-rows');
    return {
      myTwistyX: px(hdr && hdr.querySelector('.twisty-container')),
      nativeTwistyX: px(nativeHdr && nativeHdr.querySelector('.twisty-container')),
      myTitleX: px(hdr && hdr.querySelector('.title')),
      nativeTitleX: px(nativeHdr && nativeHdr.querySelector('.title')),
      paneBg: getComputedStyle(pane).backgroundColor,
      nativePaneBg: nativePane ? getComputedStyle(nativePane).backgroundColor : '',
      rowEffBg: eff(pane.querySelector('.ftc-builtin-row')),
      nativeRowEffBg: eff(nativeRow),
      headerBg: hdr ? getComputedStyle(hdr).backgroundColor : '',
      nativeHeaderBg: nativeHdr ? getComputedStyle(nativeHdr).backgroundColor : ''
    };
  });
}

function checkAlign(tag, a) {
  check(tag + '：BuildIn 展开箭头与原生 x 一致',
    !!a && Math.abs(a.myTwistyX - a.nativeTwistyX) <= 1,
    a && JSON.stringify({ buildIn: a.myTwistyX, native: a.nativeTwistyX }));
  check(tag + '：BuildIn 标题与原生 x 一致',
    !!a && Math.abs(a.myTitleX - a.nativeTitleX) <= 1,
    a && JSON.stringify({ buildIn: a.myTitleX, native: a.nativeTitleX }));
  check(tag + '：BuildIn 整块底色与原生 .pane 一致',
    !!a && /^rgb\(/.test(a.paneBg) && a.paneBg === a.nativePaneBg,
    a && JSON.stringify({ buildIn: a.paneBg, native: a.nativePaneBg }));
  check(tag + '：展开后行区域有效底色与原生列表一致',
    !!a && a.rowEffBg === a.nativeRowEffBg,
    a && JSON.stringify({ buildIn: a.rowEffBg, native: a.nativeRowEffBg }));
  check(tag + '：header 底色与原生一致',
    !!a && a.headerBg === a.nativeHeaderBg,
    a && JSON.stringify({ buildIn: a.headerBg, native: a.nativeHeaderBg }));
}

// v18：分隔线必须与原生 .pane-header::before 完全一致，且第一个分区隐藏。
// 主题切换前后各量一次，证明深色主题下也不会再出现「整宽 + 双线」。
async function measureDivider(p) {
  return p.evaluate(() => {
    const pane = document.getElementById('ftc-builtin-pane');
    if (!pane) return null;
    const cs = getComputedStyle(pane);
    const hs = Array.from(document.querySelectorAll('.extensions-viewlet .pane-header'))
      .filter(h => !pane.contains(h));
    const read = (h) => {
      if (!h) return null;
      const c = getComputedStyle(h, '::before');
      return { display: c.display, height: c.height, bg: c.backgroundColor,
        left: c.left, right: c.right, top: c.top };
    };
    return {
      paneBorderTop: parseFloat(cs.borderTopWidth),
      paneBorderBottom: parseFloat(cs.borderBottomWidth),
      firstMarked: !!hs[0] && hs[0].classList.contains('ftc-first-after-buildin'),
      firstLine: read(hs[0]),
      secondLine: read(hs[1]),
      buildInLine: read(pane.querySelector('.pane-header')),
      headerCount: hs.length
    };
  });
}

function checkDivider(tag, d) {
  check(tag + '：BuildIn 不再用整宽 border 画分隔线',
    !!d && d.paneBorderTop === 0 && d.paneBorderBottom === 0,
    d && JSON.stringify({ top: d.paneBorderTop, bottom: d.paneBorderBottom }));
  check(tag + '：BuildIn 作为第一个分区，顶部分隔线隐藏',
    !!d && !!d.buildInLine && d.buildInLine.display === 'none',
    d && JSON.stringify(d.buildInLine));
  check(tag + '：BuildIn 下方分隔线由原生 header 伪元素绘制',
    !!d && d.firstMarked && !!d.firstLine && d.firstLine.display === 'block',
    d && JSON.stringify({ marked: d.firstMarked, line: d.firstLine }));
  check(tag + '：分隔线粗细 / 颜色 / 内缩与其它分区一致',
    !!d && !!d.firstLine && !!d.secondLine &&
    d.firstLine.height === d.secondLine.height &&
    d.firstLine.bg === d.secondLine.bg &&
    d.firstLine.left === d.secondLine.left &&
    d.firstLine.right === d.secondLine.right,
    d && JSON.stringify({ first: d.firstLine, second: d.secondLine }));
}

(async () => {
  let browser;
  try { browser = await chromium.launch({ channel: 'msedge', headless: true }); }
  catch (e) { browser = await chromium.launch({ headless: true }); }

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const p = await ctx.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const beaconFailures = [];
  p.on('pageerror', e => pageErrors.push(String(e)));
  p.on('console', m => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 260));
  });
  p.on('requestfailed', r => {
    if (/cloudflareinsights\.com/i.test(r.url())) {
      beaconFailures.push((r.failure() && r.failure().errorText) || 'failed');
    }
  });

  try {
    // ============================ 插件管理页 ============================
    await p.goto(BASE + '/extensions.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => !!window.FTCExt, null, { timeout: 30000 });
    await p.waitForTimeout(1500);

    // GitLens 是典型样本：displayName/description 都是 %...% NLS 占位符，
    // 且 package.json 的 icon 指向 VSIX 内 images/gitlens-icon.png。
    const fresh = await p.evaluate(async () => {
      localStorage.removeItem('ftc.installedExtensions');
      const items = await FTCExt.search('gitlens', 5);
      const gl = items.find(x => x.id === 'eamodio.gitlens') || items[0];
      await FTCExt.installFromMarket(gl);
      return FTCExt.list().find(e => e.id === 'eamodio.gitlens');
    });
    check('新安装器解析 NLS displayName（不再是 %...%）',
      !!fresh && !/%[^%]+%/.test(fresh.displayName) && /GitLens/i.test(fresh.displayName),
      fresh && fresh.displayName);
    check('新安装器解析 NLS description',
      !!fresh && !/^%[^%]+%$/.test(fresh.description) && fresh.description.length > 10,
      fresh && fresh.description.slice(0, 90));
    check('新安装器把图标映射为同源虚拟路径',
      !!fresh && fresh.icon.indexOf('/__ftc_ext__/') >= 0 &&
      fresh.icon.indexOf('images/gitlens-icon.png') >= 0,
      fresh && fresh.icon);

    // 模拟用户浏览器里已存在的旧格式清单（正是截图里那 3 个插件的状态），
    // 验证 repairMetadata 无需卸载重装就能修好。
    await p.evaluate(() => {
      const list = FTCExt.list();
      list.forEach(e => {
        e.displayName = '%gitlens.displayName%';
        e.description = '%gitlens.description%';
        e.icon = 'https://open-vsx.org/api/eamodio/gitlens/2026.12.50408/file/gitlens-icon.png';
        delete e.iconFallback;
      });
      localStorage.setItem('ftc.installedExtensions', JSON.stringify(list));
    });
    await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => !!window.FTCExt, null, { timeout: 30000 });
    await p.waitForTimeout(2500);
    const repaired = await p.evaluate(() => FTCExt.list().find(e => e.id === 'eamodio.gitlens'));
    check('repairMetadata 修复旧清单名称',
      !!repaired && !/%[^%]+%/.test(repaired.displayName) && /GitLens/i.test(repaired.displayName),
      repaired && repaired.displayName);
    check('repairMetadata 把旧跨源图标换成本地同源路径',
      !!repaired && repaired.icon.indexOf('/__ftc_ext__/') >= 0,
      repaired && repaired.icon);

    // 已安装列表 DOM：标题 + 图标真实加载（naturalWidth > 0 说明不是空白/破图）
    await p.click('button[data-tab="installed"]');
    await p.waitForTimeout(2000);
    const ui = await p.evaluate(() => {
      const row = document.querySelector('#installed .em-item');
      if (!row) return null;
      const t = row.querySelector('.em-item-title');
      const img = row.querySelector('img.em-item-icon-img');
      return {
        title: t ? t.textContent : '',
        imgSrc: img ? img.getAttribute('src') : null,
        naturalWidth: img ? img.naturalWidth : 0,
        hasFallback: !!row.querySelector('.em-item-icon-fb'),
        visibleEmptyDivs: row.querySelectorAll('div.em-item-icon[style*="visibility: hidden"]').length
      };
    });
    check('已安装列表标题显示真实名称',
      !!ui && !/%/.test(ui.title) && /GitLens/.test(ui.title), ui && ui.title);
    check('已安装列表图标已真实加载（非空白方块）',
      !!ui && ui.naturalWidth > 0,
      ui && (ui.imgSrc + '  naturalWidth=' + ui.naturalWidth));
    check('图标失败时有首字母兜底且不再用隐藏空 div',
      !!ui && ui.hasFallback && ui.visibleEmptyDivs === 0, JSON.stringify(ui));

    // ======================== 内置扩展视图 ========================
    await p.goto(BASE + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => !!document.querySelector('.monaco-workbench'), null, { timeout: 90000 });
    await p.waitForTimeout(8000);
    await p.keyboard.press('Control+Shift+X');
    await p.waitForTimeout(2500);
    await p.keyboard.type('gitlens', { delay: 35 });
    // 线上微软市场响应可能较慢，等列表行真正渲染再检查（固定 sleep 会造成假 FAIL）
    await p.waitForFunction(
      () => document.querySelectorAll('.monaco-list-row[data-extension-id]').length > 0,
      null, { timeout: 30000
      }).catch(() => {});
    await p.waitForTimeout(1500);

    const perRow = await p.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.monaco-list-row[data-extension-id]'));
      return rows.map(r => {
        const all = Array.from(r.querySelectorAll('.extension-action[aria-label="Install"]'));
        const visible = all.filter(a => {
          const li = a.closest('li.action-item');
          return getComputedStyle(a).display !== 'none' &&
            (!li || getComputedStyle(li).display !== 'none');
        }).length;
        return {
          id: r.getAttribute('data-extension-id'),
          total: all.length,
          visible: visible,
          bridged: r.querySelectorAll('.extension-action[data-ftc-bridge="1"]').length,
          dup: r.querySelectorAll('.extension-action[data-ftc-dup="1"]').length
        };
      });
    });
    check('每行只显示 1 个 Install 按钮',
      perRow.length > 0 && perRow.every(r => r.visible === 1),
      JSON.stringify(perRow.slice(0, 3)));
    check('多余的 install-other-server 变体已标记隐藏',
      perRow.every(r => r.dup >= 1 && r.bridged === 1),
      'rows=' + perRow.length + ', 首个 dup=' + (perRow[0] && perRow[0].dup));

    const glRow = await p.evaluate(() => {
      const r = document.querySelector('.monaco-list-row[data-extension-id="eamodio.gitlens"]');
      if (!r) return null;
      const a = r.querySelector('.extension-action[data-ftc-bridge="1"]');
      return a ? {
        state: a.getAttribute('data-ftc-state'),
        text: a.textContent.trim(),
        ariaDisabled: a.getAttribute('aria-disabled')
      } : null;
    });
    check('已安装扩展在内置视图显示 Installed ✓ 且按钮可用',
      !!glRow && glRow.state === 'done' && glRow.ariaDisabled !== 'true',
      JSON.stringify(glRow));

    // ---- v16：搜索态下 BuildIn 必须隐藏（原生 Installed / Popular 此时
    // 也被替换为搜索结果，留着 BuildIn 会和搜索结果混在一起）----
    const searchState = await p.evaluate(() => {
      const el = document.getElementById('ftc-builtin-pane');
      const lines = document.querySelector('.extensions-viewlet .suggest-input-container .view-lines');
      return {
        searching: !!lines && lines.textContent.trim().length > 0,
        paneDisplay: el ? getComputedStyle(el).display : 'missing',
        paneInlineDisplay: el ? el.style.display : ''
      };
    });
    check('搜索时 BuildIn 分区隐藏',
      searchState.searching && searchState.paneDisplay === 'none',
      JSON.stringify(searchState));

    // 清空搜索，等原生分区回来后再检查 BuildIn 的视觉一致性
    await p.keyboard.press('Control+A');
    await p.keyboard.press('Backspace');
    await p.waitForFunction(() => {
      const el = document.getElementById('ftc-builtin-pane');
      const native = Array.from(document.querySelectorAll('.extensions-viewlet .pane-header'))
        .some(h => !el || !el.contains(h));
      const lines = document.querySelector('.extensions-viewlet .suggest-input-container .view-lines');
      return native && (!lines || lines.textContent.trim().length === 0);
    }, null, { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const cleared = await p.evaluate(() => {
      const el = document.getElementById('ftc-builtin-pane');
      const lines = document.querySelector('.extensions-viewlet .suggest-input-container .view-lines');
      return {
        searching: !!lines && lines.textContent.trim().length > 0,
        paneDisplay: el ? getComputedStyle(el).display : 'missing'
      };
    });
    check('清空搜索后 BuildIn 分区恢复显示',
      !cleared.searching && cleared.paneDisplay !== 'none',
      JSON.stringify(cleared));

    await p.waitForTimeout(500);
    const pane = await p.evaluate(() => {
      const el = document.getElementById('ftc-builtin-pane');
      if (!el) return null;
      const hdr = el.querySelector('.pane-header');
      const cb = hdr ? hdr.querySelector('.count-badge-wrapper .monaco-count-badge') : null;
      const rows = Array.from(el.querySelectorAll('.monaco-list-row.ftc-builtin-row'));
      const cs = getComputedStyle(el);
      const nativeHdr = Array.from(document.querySelectorAll('.extensions-viewlet .pane-header'))
        .find(h => !el.contains(h));
      return {
        display: cs.display,
        borderBottomWidth: parseFloat(cs.borderBottomWidth),
        borderBottom: cs.borderBottomWidth + ' ' + cs.borderBottomColor,
        headerBg: hdr ? getComputedStyle(hdr).backgroundColor : '',
        nativeHeaderBg: nativeHdr ? getComputedStyle(nativeHdr).backgroundColor : '',
        title: hdr ? (hdr.querySelector('.title') || {}).textContent : '',
        badge: cb ? cb.textContent : '',
        badgeWidth: cb ? Math.round(cb.getBoundingClientRect().width) : 0,
        badgeBg: cb ? getComputedStyle(cb).backgroundColor : '',
        badgeColor: cb ? getComputedStyle(cb).color : '',
        nativeCountBadge: !!cb,
        hasHeaderIcon: hdr ? !!hdr.querySelector('.icon') : true,
        expanded: hdr ? hdr.getAttribute('aria-expanded') : '',
        headerHeight: hdr ? getComputedStyle(hdr).height : '',
        rowCount: rows.length,
        rowHeight: rows[0] ? getComputedStyle(rows[0]).height : '',
        names: rows.map(r => { const n = r.querySelector('.name'); return n ? n.textContent : ''; }),
        icons: rows.map(r => { const i = r.querySelector('img.icon'); return i ? i.naturalWidth : 0; }),
        nativeStructure: rows.length > 0 && rows.every(r =>
          !!r.querySelector('.extension-list-item .details .description.ellipsis') &&
          !!r.querySelector('.footer .monaco-action-bar')),
        paneText: el.innerText,
        oldBanner: !!document.getElementById('ftc-bridge-banner'),
        publisherHeight: rows[0]
          ? Math.round(rows[0].querySelector('.publisher-container').getBoundingClientRect().height) : 0
      };
    });
    check('BuildIn 分区出现在扩展视图（蓝色说明框已移除）',
      !!pane && pane.display !== 'none' && !pane.oldBanner,
      pane && ('title=' + pane.title + ' badge=' + pane.badge));
    // v18：分隔线必须与原生完全一致（1px / 4px 内缩 / 同色 / 首分区隐藏）。
    // 早期用整宽 border 造成「整宽 + 双线」，深色主题下明显比其它栏目亮。
    checkDivider('默认主题', await measureDivider(p));
    check('BuildIn 栏目底色与下方原生分区一致',
      !!pane && /^rgb\(/.test(pane.headerBg) && pane.headerBg === pane.nativeHeaderBg,
      pane && JSON.stringify({ buildIn: pane.headerBg, native: pane.nativeHeaderBg }));
    check('标题为 BuildIn，折叠态 / 28px header 与原生一致',
      !!pane && pane.title === 'BuildIn' &&
      pane.expanded === 'true' && pane.headerHeight === '28px',
      pane && JSON.stringify({ title: pane.title, expanded: pane.expanded,
        headerHeight: pane.headerHeight }));
    check('插件数量徽章可见且与原生 count-badge 一致',
      !!pane && pane.badge === '1' && pane.nativeCountBadge && pane.badgeWidth >= 19,
      pane && JSON.stringify({ badge: pane.badge, width: pane.badgeWidth,
        nativeCountBadge: pane.nativeCountBadge }));
    check('BuildIn 标题左侧无多余图标（与下面分区对齐）',
      !!pane && !pane.hasHeaderIcon,
      pane && 'hasHeaderIcon=' + pane.hasHeaderIcon);
    check('徽章有实底色（不透明）',
      !!pane && /^rgb\(/.test(pane.badgeBg) && pane.badgeBg !== 'rgba(0, 0, 0, 0)',
      pane && JSON.stringify({ bg: pane.badgeBg, fg: pane.badgeColor }));

    // 模拟「换主题后主题变量失效」：把徽章上的 --vscode-badge-* 置为
    // guaranteed-invalid（initial），底色仍应由 CSS fallback 提供。
    const themeSim = await p.evaluate(() => {
      const cb = document.querySelector('#ftc-builtin-pane .monaco-count-badge');
      const before = getComputedStyle(cb).backgroundColor;
      cb.style.setProperty('--vscode-badge-background', 'initial');
      cb.style.setProperty('--vscode-badge-foreground', 'initial');
      const after = getComputedStyle(cb).backgroundColor;
      cb.style.removeProperty('--vscode-badge-background');
      cb.style.removeProperty('--vscode-badge-foreground');
      return { before: before, after: after };
    });
    check('换主题变量失效后徽章底色不消失',
      /^rgb\(/.test(themeSim.before) && /^rgb\(/.test(themeSim.after) &&
      themeSim.after !== 'rgba(0, 0, 0, 0)',
      JSON.stringify(themeSim));
    check('已安装插件按原生列表行展示（72px / 图标 / 名称 / 描述 / 操作）',
      !!pane && pane.rowCount === 1 && pane.nativeStructure && pane.rowHeight === '72px' &&
      pane.icons.every(w => w > 0) && /GitLens/.test(pane.names.join(' ')) &&
      pane.names.join(' ').indexOf('%') < 0,
      pane && JSON.stringify({ rows: pane.rowCount, rowHeight: pane.rowHeight,
        icons: pane.icons, names: pane.names }));
    check('底部不显示 Web 可用 / 兼容性标记，且 footer 不再溢出',
      !!pane && !/Web 可用|可能无法运行/.test(pane.paneText) &&
      pane.publisherHeight <= 26,
      pane && JSON.stringify({ publisherHeight: pane.publisherHeight,
        hasWebText: /Web 可用|可能无法运行/.test(pane.paneText) }));

    const fold = await p.evaluate(() => {
      const el = document.getElementById('ftc-builtin-pane');
      const hdr = el.querySelector('.pane-header');
      const body = el.querySelector('.ftc-builtin-body');
      hdr.click();
      const collapsed = getComputedStyle(body).display === 'none' &&
        hdr.getAttribute('aria-expanded') === 'false';
      hdr.click();
      const restored = getComputedStyle(body).display !== 'none' &&
        hdr.getAttribute('aria-expanded') === 'true';
      return { collapsed: collapsed, restored: restored };
    });
    check('BuildIn 分区可折叠 / 展开',
      fold.collapsed && fold.restored, JSON.stringify(fold));

    // ================== v17：BuildIn 视觉对齐（默认主题）==================
    checkAlign('默认主题', await measureAlign(p));

    // ============ v17：webview CSP hash / beacon / Markdown 预览 ============
    // 「Markdown 预览空白」的根因：同源放行补丁改了内联引导脚本却没重算
    // CSP sha256，浏览器拒绝执行整段脚本，所有 webview 一片空白。
    const preResp = await ctx.request.get(
      BASE + '/vscode/out/vs/workbench/contrib/webview/browser/pre/index.html');
    const preHtml = await preResp.text();
    const inline = /<script async type="module">([\s\S]*?)<\/script>/.exec(preHtml);
    const calcHash = inline
      ? crypto.createHash('sha256').update(inline[1], 'utf8').digest('base64') : '';
    const cspHash = (/script-src 'sha256-([^']+)'/.exec(preHtml) || [])[1] || '';
    check('webview CSP sha256 与内联引导脚本一致（预览空白根因修复）',
      !!calcHash && calcHash === cspHash,
      JSON.stringify({ calc: calcHash, csp: cspHash }));
    check('webview 已打同源放行补丁',
      preHtml.indexOf('location.origin === parentOrigin') >= 0);
    check('webview CSP 已放行 Cloudflare beacon 域名',
      preHtml.indexOf('static.cloudflareinsights.com') >= 0 &&
      /connect-src[^;]*cloudflareinsights/.test(preHtml),
      (preHtml.match(/content="[^"]*"/) || [''])[0].slice(0, 230));
    // beacon 上报打到同源 /cdn-cgi/rum?，connect-src 必须含 'self'，
    // 否则脚本能加载但上报仍被 default-src 'none' 拦下（线上实测踩过）。
    check('webview CSP connect-src 含 self（同源 /cdn-cgi/rum? 上报）',
      /connect-src[^;]*'self'/.test(preHtml));
    const taskResp = await ctx.request.get(BASE +
      '/vscode/extensions/markdown-language-features/markdown-editor-src/taskProgress/taskProgress.html');
    const taskHtml = await taskResp.text();
    check('其它带 CSP 的 iframe HTML 同样放行 beacon 与同源上报',
      taskHtml.indexOf('static.cloudflareinsights.com') >= 0 &&
      /connect-src[^;]*'self'/.test(taskHtml),
      (taskHtml.match(/content="[^"]*"/) || [''])[0].replace(/\s+/g, ' ').slice(0, 230));

    // 实际打开 Markdown 预览，确认内容真的渲染出来（不只是 iframe 存在）
    await p.keyboard.press('Control+n');
    await p.waitForTimeout(1200);
    await p.keyboard.type('# Heading One\n\nThis is **bold**.\n\n- alpha\n- beta\n');
    await p.keyboard.press('Control+Shift+p');
    await p.waitForTimeout(700);
    await p.keyboard.type('Change Language Mode');
    await p.waitForTimeout(800);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(800);
    await p.keyboard.type('Markdown');
    await p.waitForTimeout(800);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(1200);
    await p.keyboard.press('Control+Shift+p');
    await p.waitForTimeout(700);
    await p.keyboard.type('Markdown: Open Preview to the Side');
    await p.waitForTimeout(1000);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(9000);

    const webview = await p.evaluate(() => {
      const outer = document.querySelector('iframe[src*="/webview/browser/pre/"]');
      let hasInner = false, csp = '', err = '';
      try {
        const d = outer && outer.contentDocument;
        if (d) {
          hasInner = !!d.querySelector('iframe');
          const m = d.querySelector('meta[http-equiv="Content-Security-Policy"]');
          csp = m ? m.content : '';
        }
      } catch (e) { err = String(e).slice(0, 120); }
      return { hasOuter: !!outer, hasInner, csp, err };
    });
    let rendered = '';
    const contentFrame = p.frames().find(f => /fake\.html/i.test(f.url()));
    if (contentFrame) {
      try { rendered = await contentFrame.evaluate(() => document.body.innerText.slice(0, 600)); }
      catch (e) { /* frame 可能已销毁 */ }
    }
    check('Markdown 预览 webview 内层 iframe 成功创建',
      webview.hasOuter && webview.hasInner, JSON.stringify(webview));
    check('Markdown 预览渲染出真实内容（标题/加粗/列表）',
      /Heading One/.test(rendered) && /bold/.test(rendered) && /alpha/.test(rendered),
      rendered.slice(0, 150).replace(/\s+/g, ' '));

    const cspErrs = consoleErrors.filter(x =>
      /Content Security Policy|inline script|Refused to (load|connect)/i.test(x));
    check('控制台无 CSP 相关报错（beacon 加载失败已消除）',
      cspErrs.length === 0, cspErrs.slice(0, 3).join(' | '));
    check('Cloudflare beacon 请求未被 CSP 拦截',
      !beaconFailures.some(x => /csp/i.test(x)),
      JSON.stringify(beaconFailures.slice(0, 3)));

    // ============ v17：深色主题下运行时对齐仍成立 ============
    // 用户反馈的截图是深色主题。主题变量换色后静态 CSS 最容易失配，
    // 因此切到 Dark Modern 再量一轮；用原生 pane 底色是否变化判断切换生效。
    await p.keyboard.press('Control+Shift+X');
    await p.waitForTimeout(2000);
    const bgBefore = await measureAlign(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    // 必须用 Ctrl+K Ctrl+T 直接打开内置主题选择器。经命令面板中转会触发
    // "Searching for themes..." 的异步市场主题搜索，列表还没加载就敲字回车
    // 会落空（实测主题根本没换）。内置主题是同步秒加载的。
    await p.keyboard.press('Control+k');
    await p.waitForTimeout(250);
    await p.keyboard.press('Control+t');
    await p.waitForTimeout(1200);
    await p.keyboard.type('Dark Modern', { delay: 35 });
    await p.waitForTimeout(1000);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(3500);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(2500);
    const aDark = await measureAlign(p);
    const changed = !!aDark && !!bgBefore && aDark.nativePaneBg !== bgBefore.nativePaneBg;
    console.log('主题切换: ' + (changed ? '原生 pane 底色已变化，深色覆盖有效'
      : '原生 pane 底色未变化，切换未生效') +
      '  before=' + (bgBefore && bgBefore.nativePaneBg) +
      '  after=' + (aDark && aDark.nativePaneBg));
    check('深色主题切换生效（原生 pane 底色变化）', changed,
      (bgBefore && bgBefore.nativePaneBg) + ' -> ' + (aDark && aDark.nativePaneBg));
    checkAlign('深色主题', aDark);
    // 用户反馈的截图就是深色主题：分隔线在这一轮必须与原生仍然一致
    checkDivider('深色主题', await measureDivider(p));

    check('无扩展宿主致命错误',
      !pageErrors.some(e => /Code: 81|define is not a function/.test(e)),
      pageErrors.slice(0, 2).join(' | '));
  } catch (e) {
    console.error('\n验证异常:', e.message);
    console.error('PAGEERRORS:', pageErrors.slice(0, 5).join('\n'));
    check('验证流程完整执行', false, e.message);
  } finally {
    await browser.close();
  }

  const failed = results.filter(r => !r.ok);
  console.log('\n===== 结果: ' + (results.length - failed.length) + '/' + results.length + ' PASS =====');
  process.exit(failed.length ? 1 : 0);
})();
