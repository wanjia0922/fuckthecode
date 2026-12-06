/* 把 VS Code 内置扩展视图里被禁用的 Install 按钮桥接到 FuckTheCode 安装器，
 * 并把项目安装的扩展以 VS Code 原生「BuildIn」分区的形式展示出来。
 *
 * 为什么需要：官方 web-standalone 纯静态产物在 Web 环境下把扩展判定为
 * "install-other-server"，Install 按钮带 disabled / aria-disabled="true"，
 * 点击不会发起任何下载请求。换 extensionsGallery 配置也改变不了这个行为
 * （微软 CDN 又只对 vscode.dev / github.dev / localhost 放行 CORS）。
 *
 * 做法：在页面层接管该按钮 —— 按 .monaco-list-row[data-extension-id] 拿到扩展 id，
 * 从 Open VSX REST 精确取详情与 VSIX 下载地址，交给 FTCExt 解包 / 存储 / 注册。
 *
 * 重要：VS Code 每一行会同时渲染 1 个正常 .install 按钮 + 3 个
 * .install-other-server 变体（还有 installing / 下拉等），它们 aria-label 都是
 * "Install"。早期版本把所有变体的 disabled / aria-disabled 清掉，导致原本隐藏的
 * 变体全部显示出来（一行冒出 4 个 Install 按钮）。这里改为：
 *   - 每行只保留 1 个主按钮并打 data-ftc-bridge；
 *   - 其余变体打 data-ftc-dup，由注入的 CSS 强制 display:none；
 *   - 状态切换幂等，避免 MutationObserver 自触发死循环。
 *
 * 另外：项目安装器把扩展注册为 additionalBuiltinExtensions（内置扩展），
 * 不会出现在 VS Code 原生 Installed 分区（那里计数恒为 0）。因此在扩展视图
 * 顶部注入一个与原生分区 / 列表行样式完全一致的「BuildIn」可折叠分区，
 * 逐行列出已安装扩展（图标 / 名称 / 描述 / 发布者 / 版本 / 管理按钮），
 * 而不是一个突兀的说明框。
 *
 * v16：搜索框有内容时隐藏 BuildIn（原生 Installed / Popular 此时也被换成
 * 搜索结果）；整块补 border-bottom 作为与下方分区的分隔线；header 底色
 * 运行时从下方原生 .pane-header 同步，换主题后也不会出现色差。
 *
 * v17：修掉三处与原生分区的视觉差异 ——
 *   1) 展开箭头比原生靠左 6px、标题靠左 4px：twisty margin-right 对齐为
 *      2px，left 用原生位置差逐像素补偿（不写死 px，任意主题/缩放都准）；
 *   2) 展开后列表区域透出 sidebar 白色，而原生 .pane 有实底色：整块底色
 *      运行时从原生 .pane 的 computed 值同步；
 *   3) 上述同步放在 DOM 重建之后执行，且主题切换时（清单签名不变）也会
 *      重新同步，避免只在首次渲染时对齐。
 *
 * v18：底部分隔线改用原生机制 —— 原生靠 .pane-header::before 画 1px 线
 * （top:0 / left:4px / right:4px），且第一个分区的线 display:none。
 * 早期给整块 pane 补 border-top + border-bottom 造成「整宽 + 双线」，
 * 深色主题下明显比其它栏目亮。现在去掉 border，运行时给紧邻 BuildIn 的
 * 第一个原生 header 加 .ftc-first-after-buildin，让它自己的伪元素画线。
 */
(function () {
  'use strict';

  var market = {
    name: 'Open VSX',
    apiBase: 'https://open-vsx.org/api',
    searchUrl: 'https://open-vsx.org/api/-/search'
  };
  var ROOT = new URL('../', location.href).href; // /vscode/index.html -> 站点根
  var STYLE_ID = 'ftc-bridge-style';
  var PANE_ID = 'ftc-builtin-pane';

  // ---------------------------------------------------------------- 样式

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
      // 多余的 Install 变体（install-other-server / installing / 下拉）强制隐藏
      '.monaco-list-row .extension-action[data-ftc-dup="1"],',
      '.monaco-list-row .action-item[data-ftc-dup="1"]{display:none !important;}',
      // 主按钮强制可见可点
      '.monaco-list-row .action-item[data-ftc-primary="1"]{display:flex !important;}',
      '.monaco-list-row .extension-action[data-ftc-bridge="1"]{',
      '  display:inline-flex !important;opacity:1 !important;pointer-events:auto !important;',
      '}',
      '.monaco-list-row .extension-action[data-ftc-state="done"]{',
      '  background:#2e7d43 !important;border-color:#2e7d43 !important;color:#fff !important;',
      '}',
      '.monaco-list-row .extension-action[data-ftc-state="idle"]{',
      '  background:#007acc !important;border-color:#007acc !important;color:#fff !important;',
      '}',

      // ---- BuildIn 分区：复用 VS Code 原生 class，只覆盖虚拟列表的绝对定位 ----
      // 分隔线（v18）：原生不是用 border，而是每个 .pane-header::before 画
      // 一条 1px 线（top:0 / left:4px / right:4px，背景
      // var(--vscode-sideBarSectionHeader-border)），且**第一个分区的线
      // display:none**。早期给 BuildIn 整块补 border-top + border-bottom，
      // 线是整宽、又和原生 header 的线叠成双线，深色主题下明显比其它栏目
      // 亮 —— 用户反馈「BuildIn 底部分隔线和其他栏目不一样」。
      // 现在彻底去掉 border，改为让紧邻 BuildIn 的第一个原生 header 显示
      // 它自己的 ::before（运行时加 class），线由原生元素按原生样式绘制。
      '#' + PANE_ID + '{',
      '  flex:none;position:relative;z-index:5;',
      // 整块底色：原生 .pane 有实底色（浅色 rgb(250,250,253) / 深色更深），
      // 而 sidebar 是另一种颜色。不铺底的话展开后的行区域会透出 sidebar，
      // 与下面原生分区明显不一致。这里先用主题变量兜底，运行时再用
      // 原生 .pane 的 computed 实色覆盖，任何主题都不会有色差。
      '  background:var(--vscode-sideBar-background,transparent);',
      '}',
      '#' + PANE_ID + ' .pane-header{',
      '  display:flex !important;align-items:center;height:28px;line-height:28px;',
      '  position:relative;',
      '  padding:0 8px 0 4px;cursor:pointer;user-select:none;',
      '  font-size:11px;font-weight:700;',
      '  color:var(--vscode-sideBarSectionHeader-foreground,var(--vscode-foreground));',
      // 与下方原生分区用同一个主题变量；运行时还会再同步一次 computed 底色，
      // 保证换主题 / 变量失效时也不会出现色差。
      '  background:var(--vscode-sideBarSectionHeader-background,transparent);',
      '}',
      // BuildIn 是视图里第一个分区，按原生规则顶部分隔线隐藏
      '#' + PANE_ID + ' .pane-header::before{display:none;}',
      // 紧邻 BuildIn 的原生第一个分区：让它的顶部分隔线显示（原生默认隐藏）
      '.extensions-viewlet .pane-header.ftc-first-after-buildin::before{display:block !important;}',
      // 原生 twisty 是 margin-left:2px / margin-right:2px，我们早期写成
      // margin-right:4px 且没有 margin-left，导致箭头比原生靠左 6px、标题靠左 4px。
      // 这里对齐 margin-right，margin-left 由运行时按原生位置逐像素补偿。
      '#' + PANE_ID + ' .pane-header .twisty-container{margin-right:2px;flex:none;}',
      '#' + PANE_ID + ' .pane-header .title{flex:1;margin:0;font-size:11px;font-weight:700;}',
      '#' + PANE_ID + ' .count-badge-wrapper{flex:none;margin-left:auto;display:block;}',
      '#' + PANE_ID + ' .monaco-count-badge{',
      '  display:inline-block;min-width:19px;height:19px;line-height:17px;',
      '  padding:0 5px;border-radius:10px;text-align:center;font-size:11px;',
      // 换主题后 --vscode-badge-background 可能失效，inline var() 会变透明；
      // 这里用带 fallback 的 !important 规则兜底，保证徽章始终有底色。
      '  background-color:var(--vscode-badge-background,#4d4d4d) !important;',
      '  color:var(--vscode-badge-foreground,#fff) !important;',
      '  border:1px solid var(--vscode-contrastBorder,transparent) !important;',
      '}',
      '#' + PANE_ID + ' .ftc-builtin-body{display:block;overflow:hidden;}',
      '#' + PANE_ID + '.collapsed .ftc-builtin-body{display:none;}',
      '#' + PANE_ID + ' .monaco-list-row.ftc-builtin-row{',
      '  position:relative !important;top:auto !important;left:auto !important;right:auto !important;',
      '  width:100% !important;height:72px !important;display:block !important;',
      '  contain:none !important;overflow:hidden;',
      '}',
      '#' + PANE_ID + ' .monaco-list-row.ftc-builtin-row:hover{',
      '  background:var(--vscode-list-hoverBackground,rgba(255,255,255,.06));',
      '}',
      '#' + PANE_ID + ' .extension-list-item{',
      '  position:relative !important;height:72px !important;display:flex !important;',
      '  padding-left:16px !important;',
      '}',
      '#' + PANE_ID + ' .extension-icon .icon{',
      '  width:36px;height:36px;margin-right:16px;object-fit:contain;',
      '}',
      '#' + PANE_ID + ' .details{min-width:0;}',
      '#' + PANE_ID + ' .header .name{font-weight:600;}',
      '#' + PANE_ID + ' .description.ellipsis{',
      '  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      '}',
      '#' + PANE_ID + ' .footer{justify-content:space-between;align-items:center;}',
      '#' + PANE_ID + ' .publisher-container{flex:1;min-width:0;line-height:24px;}',
      '#' + PANE_ID + ' .publisher-name{font-size:11px;line-height:24px;}',
      '#' + PANE_ID + ' .ftc-manage{',
      '  display:inline-flex !important;align-items:center;',
      '  padding:0 9px !important;line-height:20px !important;',
      '  cursor:pointer;text-decoration:none;',
      '}',

      // ---- 原生风格通知（安装成功/失败）----
      // 复刻 VS Code .notifications-toasts 的 DOM 与主题变量，外观随主题自动切换。
      // 原生 .notifications-toasts 默认 display:none，这里必须覆盖。
      '.notifications-toasts.ftc-notifications{',
      '  display:block !important;position:fixed !important;',
      '  right:calc(var(--vscode-spacing-size80,8px) - 4px) !important;',
      '  bottom:25px !important;z-index:2545 !important;',
      '  width:min(440px,calc(100vw - 32px)) !important;',
      '  pointer-events:none;',
      '}',
      '.ftc-notifications .notification-toast-container{pointer-events:auto;}',
      '.ftc-notifications .notification-toast{',
      '  margin:4px;display:block;opacity:0;transform:translate3d(0,100%,0);',
      '  transition:transform .3s ease-out,opacity .3s ease-out;',
      '  border-radius:var(--vscode-cornerRadius-small,4px);',
      '  background:var(--vscode-notifications-background,var(--vscode-editorWidget-background));',
      '  border:1px solid var(--vscode-notifications-border,var(--vscode-editorWidget-border));',
      '  box-shadow:0 2px 8px var(--vscode-widget-shadow,rgba(0,0,0,.36));',
      '  color:var(--vscode-notifications-foreground,var(--vscode-foreground));',
      '  font:13px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;',
      '}',
      '.ftc-notifications .notification-toast.notification-fade-in{opacity:1;transform:none;}',
      '.ftc-notifications .ftc-notification-item{',
      '  display:grid;grid-template-columns:22px 1fr 22px;gap:4px;',
      '  padding:12px 8px 12px 12px;align-items:start;',
      '}',
      '.ftc-notifications .notification-list-item-icon{',
      '  font-size:16px;line-height:20px;',
      '  color:var(--vscode-notificationsInfoIcon-foreground,var(--vscode-icon-foreground));',
      '}',
      '.ftc-notifications .notification-toast[data-kind="err"] .notification-list-item-icon{',
      '  color:var(--vscode-notificationsErrorIcon-foreground,#f14c4c);',
      '}',
      '.ftc-notifications .notification-toast[data-kind="warn"] .notification-list-item-icon{',
      '  color:var(--vscode-notificationsWarningIcon-foreground,#cca700);',
      '}',
      '.ftc-notifications .notification-list-item-message{',
      '  white-space:pre-wrap;word-break:break-word;',
      '}',
      '.ftc-notifications .notification-list-item-buttons-container{',
      '  margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;',
      '}',
      '.ftc-notifications .ftc-notification-button{',
      '  padding:4px 12px;border:1px solid var(--vscode-button-border,transparent);',
      '  border-radius:2px;cursor:pointer;font:inherit;',
      '  background:var(--vscode-button-background,#007acc);',
      '  color:var(--vscode-button-foreground,#fff);',
      '}',
      '.ftc-notifications .ftc-notification-button:hover{',
      '  background:var(--vscode-button-hoverBackground,#0266a0);',
      '}',
      '.ftc-notifications .ftc-notification-close{',
      '  width:22px;height:22px;line-height:22px;text-align:center;cursor:pointer;',
      '  opacity:.7;color:inherit;',
      '}',
      '.ftc-notifications .ftc-notification-close:hover{opacity:1;}'
    ].join('\n');
    (document.head || document.body).appendChild(s);
  }

  // ---------------------------------------------------------------- toast

  // VS Code 原生通知样式：复刻 .notifications-toasts > .notification-toast-container
  // > .notification-toast 的 DOM 结构与主题变量。页面层 JS 拿不到 VS Code 内部的
  // notification service，所以只能自己建 DOM，但外观 / 位置 / 交互全部按原生来：
  //   - 右下角（与原生 .notifications-toasts 同位置，right:3px bottom:25px）
  //   - 背景用 --vscode-notifications-background，边框用 --vscode-notifications-border
  //   - 左侧 codicon 状态图标，右侧关闭按钮，操作按钮为原生 .monaco-button
  //   - 深色 / 浅色 / 高对比主题自动跟随
  var box;
  function ensureBox() {
    if (box && box.parentNode) return box;
    box = document.createElement('div');
    box.id = 'ftc-bridge-toast';
    box.className = 'notifications-toasts ftc-notifications';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Notifications');
    // 必须挂在 .monaco-workbench 内：主题 CSS 变量定义在它上面，
    // 挂到 body 会继承不到 --vscode-notifications-* 而变成透明/黑字。
    (document.querySelector('.monaco-workbench') || document.body).appendChild(box);
    return box;
  }

  function toast(msg, kind, actions) {
    var iconCls = kind === 'err' ? 'codicon-error' : kind === 'warn' ? 'codicon-warning' : 'codicon-info';
    var wrap = document.createElement('div');
    wrap.className = 'notification-toast-container';
    var c = document.createElement('div');
    c.className = 'notification-toast ftc-notification';
    c.setAttribute('role', 'alert');
    c.setAttribute('data-kind', kind || 'ok');

    var item = document.createElement('div');
    item.className = 'notification-list-item ftc-notification-item';
    var icon = document.createElement('div');
    icon.className = 'notification-list-item-icon codicon ' + iconCls;
    var body = document.createElement('div');
    body.className = 'notification-list-item-body';
    var text = document.createElement('div');
    text.className = 'notification-list-item-message';
    text.textContent = msg;
    body.appendChild(text);

    if (actions && actions.length) {
      var btns = document.createElement('div');
      btns.className = 'notification-list-item-buttons-container';
      actions.forEach(function (a) {
        var b = document.createElement('button');
        b.className = 'monaco-button ftc-notification-button';
        b.type = 'button';
        b.textContent = a.label;
        b.onclick = function () { dismiss(); a.run(); };
        btns.appendChild(b);
      });
      body.appendChild(btns);
    }

    var close = document.createElement('a');
    close.className = 'notification-list-item-toolbar-container action-label codicon codicon-close ftc-notification-close';
    close.setAttribute('role', 'button');
    close.setAttribute('aria-label', 'Close Notification');
    close.title = 'Close';
    close.onclick = function (e) { e.preventDefault(); dismiss(); };

    item.appendChild(icon);
    item.appendChild(body);
    item.appendChild(close);
    c.appendChild(item);
    wrap.appendChild(c);

    function dismiss() {
      wrap.classList.remove('notification-fade-in');
      setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 200);
    }

    ensureBox().appendChild(wrap);
    // 触发原生 fade-in 动画
    requestAnimationFrame(function () {
      c.classList.add('notification-fade-in');
      wrap.classList.add('notification-fade-in');
    });
    var timer = setTimeout(dismiss, 20000);
    c.addEventListener('mouseenter', function () { clearTimeout(timer); });
    c.addEventListener('mouseleave', function () { timer = setTimeout(dismiss, 5000); });
    return c;
  }

  // ------------------------------------------- Install from VSIX 菜单注入
  //
  // VS Code 扩展视图右上角「Views and More Actions...」弹出的是原生 monaco-menu，
  // 页面层无法调用它的 menu service 注册项。但菜单是真实 DOM，所以我们在它弹出后
  // 往 <ul class="actions-container"> 末尾追加一项，完全复刻原生 DOM 结构：
  //   separator + <a class="action-menu-item"><span class="codicon codicon-...">
  // 点击后用隐藏的 <input type="file" accept=".vsix"> 选文件，复用 FTCExt.installFromFile。
  // 用 MutationObserver 监听菜单出现，标记 data-ftc-vsix 防重复。

  function ensureFileInput() {
    var inp = document.getElementById('ftc-vsix-input');
    if (inp) return inp;
    inp = document.createElement('input');
    inp.id = 'ftc-vsix-input';
    inp.type = 'file';
    inp.accept = '.vsix';
    inp.style.display = 'none';
    inp.addEventListener('change', async function () {
      var file = inp.files && inp.files[0];
      inp.value = ''; // 允许重复选同一个文件
      if (!file) return;
      var item = toast('正在安装 ' + file.name + ' …', 'ok');
      try {
        if (!window.FTCExt) throw new Error('安装器未加载');
        var r = await FTCExt.installFromFile(file);
        if (item && item.parentNode) item.parentNode.parentNode.removeChild(item.parentNode);
        toast('已从 VSIX 安装 ' + r.id + '（' + r.fileCount + ' 个文件）。' +
          (r.webReady ? '' : ' 注意：该扩展只有 Node 入口，浏览器 Web 宿主中不会生效。') +
          ' 重新打开 VS Code Web 后生效。', r.webReady ? 'ok' : 'warn', [
          { label: '重新打开 VS Code Web', run: function () { location.reload(); } },
          { label: '查看已安装插件', run: function () { location.href = ROOT + 'extensions.html'; } }
        ]);
        patch();
      } catch (e) {
        if (item && item.parentNode) item.parentNode.parentNode.removeChild(item.parentNode);
        toast('从 VSIX 安装失败：' + e.message, 'err', [
          { label: '打开插件管理', run: function () { location.href = ROOT + 'extensions.html'; } }
        ]);
      }
    });
    document.body.appendChild(inp);
    return inp;
  }

  function patchMenus() {
    var menus = document.querySelectorAll('.monaco-menu-container .actions-container');
    Array.prototype.forEach.call(menus, function (ul) {
      if (ul.getAttribute('data-ftc-vsix') === '1') return;
      // 只给扩展视图的菜单加：识别出标志性项
      var labels = Array.prototype.map.call(
        ul.querySelectorAll('.action-label'), function (a) { return a.textContent; }).join('|');
      if (labels.indexOf('Check for Extension Updates') < 0) return;

      var existing = Array.prototype.find.call(ul.querySelectorAll('.action-label'),
        function (a) { return a.textContent === 'Install from VSIX...'; });
      if (existing) { ul.setAttribute('data-ftc-vsix', '1'); return; }

      // 分隔线（复刻原生）
      var sepLi = document.createElement('li');
      sepLi.className = 'action-item disabled';
      sepLi.setAttribute('role', 'presentation');
      var sep = document.createElement('a');
      sep.className = 'action-label separator disabled';
      sep.setAttribute('role', 'presentation');
      sep.setAttribute('aria-disabled', 'true');
      sep.tabIndex = -1;
      sep.style.borderBottomColor = 'var(--vscode-menu-separatorBackground)';
      sepLi.appendChild(sep);
      ul.appendChild(sepLi);

      // 菜单项（复刻原生）
      var li = document.createElement('li');
      li.className = 'action-item';
      li.setAttribute('role', 'presentation');
      li.tabIndex = -1;
      var a = document.createElement('a');
      a.className = 'action-menu-item';
      a.setAttribute('role', 'menuitem');
      a.setAttribute('tabindex', '0');
      a.setAttribute('aria-checked', '');
      a.setAttribute('aria-posinset', String(ul.querySelectorAll('li.action-item').length + 1));
      a.setAttribute('aria-setsize', String(ul.querySelectorAll('li.action-item').length + 1));
      a.style.color = 'var(--vscode-menu-foreground)';
      var chk = document.createElement('span');
      chk.className = 'menu-item-check codicon codicon-menu-selection';
      chk.setAttribute('role', 'none');
      chk.style.color = 'var(--vscode-menu-foreground)';
      var label = document.createElement('span');
      label.className = 'action-label';
      label.setAttribute('aria-label', 'Install from VSIX...');
      label.textContent = 'Install from VSIX...';
      var kb = document.createElement('span');
      kb.className = 'keybinding';
      kb.hidden = true;
      a.appendChild(chk); a.appendChild(label); a.appendChild(kb);
      li.appendChild(a);
      ul.appendChild(li);

      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var mc = ul.closest('.monaco-menu-container');
        if (mc && mc.parentNode) mc.parentNode.removeChild(mc);
        ensureFileInput().click();
      }, true);
      ul.setAttribute('data-ftc-vsix', '1');
    });
  }

  // ------------------------------------------------------- 解析扩展 id

  function normalize(d) {
    return {
      id: (d.namespace || '') + '.' + (d.name || ''),
      namespace: d.namespace,
      name: d.name,
      displayName: d.displayName || d.name,
      description: d.description || '',
      version: d.version || '',
      download: d.files && d.files.download,
      icon: d.files && d.files.icon
    };
  }

  async function resolveExtension(id) {
    var parts = id.split('.');
    if (parts.length < 2) throw new Error('扩展 id 格式无效: ' + id);
    var ns = parts[0], name = parts.slice(1).join('.');
    var url = market.apiBase + '/' + encodeURIComponent(ns) + '/' + encodeURIComponent(name);

    var res;
    try { res = await fetch(url); }
    catch (e) { throw new Error('无法连接 Open VSX: ' + e.message); }
    if (res.ok) {
      var d = await res.json();
      if (d && d.files && d.files.download) return normalize(d);
    }

    // 按 id 搜索兜底，但只在精确匹配时才采用，避免装错扩展
    if (window.FTCExt) {
      var items = await FTCExt.search(id, 12);
      var exact = items.find(function (x) { return x.id.toLowerCase() === id.toLowerCase(); });
      if (exact) return exact;
    }
    throw new Error('Open VSX 上没有 ' + id +
      '（微软专有扩展常见）。请到「插件管理」页搜索同类插件，或上传本地 .vsix');
  }

  // ------------------------------------------------------------ 安装流程

  function installedIds() {
    try {
      return (window.FTCExt ? FTCExt.list() : []).map(function (e) {
        return String(e.id).toLowerCase();
      });
    } catch (e) { return []; }
  }

  // 幂等：只有状态变化时才改 textContent，否则 MutationObserver 会自触发死循环。
  function setState(a, state) {
    if (a.getAttribute('data-ftc-state') === state) return;
    a.setAttribute('data-ftc-state', state);
    a.textContent = state === 'done' ? 'Installed ✓'
      : state === 'busy' ? 'Installing…' : 'Install';
  }

  async function doInstall(a, id) {
    setState(a, 'busy');
    a.setAttribute('data-ftc-busy', '1');
    try {
      if (!window.FTCExt) throw new Error('安装器未加载（缺少 /extension-manager.js）');
      if (installedIds().indexOf(String(id).toLowerCase()) >= 0) {
        setState(a, 'done');
        toast('该扩展已安装，扩展视图的 BuildIn 分区已列出；重新打开 VS Code Web 后生效。', 'ok', [
          { label: '重新打开 VS Code Web', run: function () { location.reload(); } },
          { label: '查看已安装插件', run: function () { location.href = ROOT + 'extensions.html'; } }
        ]);
        return;
      }
      var item = await resolveExtension(id);
      var r = await FTCExt.installFromMarket(item);
      setState(a, 'done');
      toast(
        (r.webReady
          ? '已安装 ' + r.id + '（' + r.fileCount + ' 个文件）。'
          : '已安装 ' + r.id + '，但它只有 Node 入口（main），浏览器 Web 宿主中不会生效。') +
        ' 注意：项目安装器把扩展注册为内置扩展，不会出现在 VS Code 的 Installed 分区；' +
        '扩展视图的 BuildIn 分区与「插件管理 → 已安装」可以查看，' +
        '重新打开 VS Code Web 后生效。',
        r.webReady ? 'ok' : 'warn',
        [
          { label: '重新打开 VS Code Web', run: function () { location.reload(); } },
          { label: '查看已安装插件', run: function () { location.href = ROOT + 'extensions.html'; } }
        ]
      );
    } catch (e) {
      setState(a, 'idle');
      toast('安装失败：' + e.message, 'err', [
        { label: '打开插件管理', run: function () { location.href = ROOT + 'extensions.html'; } }
      ]);
    } finally {
      a.removeAttribute('data-ftc-busy');
      patch(); // 立即刷新 BuildIn 分区
    }
  }

  // ------------------------------------------------------------ 按钮接管

  function patchRow(row) {
    var all = Array.prototype.slice.call(
      row.querySelectorAll('.extension-action[aria-label="Install"]'));
    if (!all.length) return;

    // 主按钮优先取 VS Code 原生的 .install（非 other-server 变体）
    var primary = null;
    for (var i = 0; i < all.length; i++) {
      if (!all[i].classList.contains('install-other-server')) { primary = all[i]; break; }
    }
    if (!primary) primary = all[0];

    var id = row.getAttribute('data-extension-id') || '';
    var done = !!id && installedIds().indexOf(String(id).toLowerCase()) >= 0;

    all.forEach(function (a) {
      var li = a.closest('li.action-item');
      if (a === primary) {
        if (!a.hasAttribute('data-ftc-bridge')) {
          a.setAttribute('data-ftc-bridge', '1');
          a.title = '通过 FuckTheCode 安装器安装（浏览器端 VSIX）';
        }
        a.classList.remove('disabled', 'hide');
        a.removeAttribute('aria-disabled');
        a.removeAttribute('data-ftc-dup');
        if (li) {
          li.classList.remove('disabled');
          li.removeAttribute('data-ftc-dup');
          if (!li.hasAttribute('data-ftc-primary')) li.setAttribute('data-ftc-primary', '1');
        }
        if (!a.hasAttribute('data-ftc-busy')) setState(a, done ? 'done' : 'idle');
      } else {
        if (!a.hasAttribute('data-ftc-dup')) a.setAttribute('data-ftc-dup', '1');
        a.removeAttribute('data-ftc-bridge');
        if (li && !li.hasAttribute('data-ftc-dup')) li.setAttribute('data-ftc-dup', '1');
      }
    });

    // "More Actions..." 下拉与 Install 同组，隐藏它避免一行出现第二个可点按钮
    Array.prototype.forEach.call(
      row.querySelectorAll('.extension-action[aria-label="More Actions..."]'), function (d) {
        if (!d.hasAttribute('data-ftc-dup')) d.setAttribute('data-ftc-dup', '1');
        var dli = d.closest('li.action-item');
        if (dli && !dli.hasAttribute('data-ftc-dup')) dli.setAttribute('data-ftc-dup', '1');
      });
  }

  // ------------------------------------------------ BuildIn 分区（原生风格）

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function makeHeader(count, collapsed) {
    var h = el('div', 'pane-header extension-view-header ' + (collapsed ? '' : 'expanded'));
    h.setAttribute('role', 'button');
    h.setAttribute('tabindex', '0');
    h.setAttribute('aria-label', 'BuildIn Section');
    h.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    var tw = el('div', 'twisty-container codicon ' +
      (collapsed ? 'codicon-view-pane-container-collapsed' : 'codicon-view-pane-container-expanded'));
    h.appendChild(tw);

    // 不放左侧 codicon 图标：原生分区的 .icon 是 display:none，多出来会让标题不对齐。
    h.appendChild(el('h3', 'title', 'BuildIn'));

    // 计数徽章：复刻 VS Code 原生 count-badge-wrapper > monaco-count-badge，
    // 和下面 Installed / Recommended 分区的蓝色圆形数字完全一致。
    var cw = el('div', 'count-badge-wrapper');
    var cb = el('div', 'monaco-count-badge', String(count));
    cw.appendChild(cb);
    h.appendChild(cw);

    h.addEventListener('click', function () {
      var pane = document.getElementById(PANE_ID);
      if (!pane) return;
      var nowCollapsed = pane.classList.toggle('collapsed');
      h.classList.toggle('expanded', !nowCollapsed);
      h.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true');
      tw.className = 'twisty-container codicon ' +
        (nowCollapsed ? 'codicon-view-pane-container-collapsed' : 'codicon-view-pane-container-expanded');
    });
    return h;
  }

  // 复刻 VS Code 扩展列表行的 DOM 骨架（monaco-list-row / extension-list-item /
  // icon-container / details / header / description / footer / monaco-action-bar），
  // 由注入的 CSS 把虚拟列表的绝对定位改成普通文档流。
  function makeRow(e) {
    var row = el('div', 'monaco-list-row ftc-builtin-row');
    row.setAttribute('role', 'listitem');
    row.setAttribute('aria-label', (e.displayName || e.id) + (e.version ? ', ' + e.version : ''));

    var item = el('div', 'extension-list-item');

    // 图标
    var ic = el('div', 'icon-container');
    var extIcon = el('div', 'extension-icon');
    var def = el('div', 'codicon codicon-extension-default-icon');
    if (e.icon) {
      var img = el('img', 'icon');
      img.alt = '';
      img.src = e.icon;
      img.onerror = function () {
        if (img.parentNode) img.parentNode.removeChild(img);
        def.style.display = '';
      };
      extIcon.appendChild(img);
      def.style.display = 'none';
    }
    extIcon.appendChild(def);
    ic.appendChild(extIcon);
    ic.appendChild(el('div'));
    item.appendChild(ic);

    // 详情
    var details = el('div', 'details');
    var hc = el('div', 'header-container');
    var hdr = el('div', 'header');
    hdr.appendChild(el('span', 'name', e.displayName || e.name || e.id));
    if (e.version) {
      var ver = el('span', 'install-count');
      ver.appendChild(el('span', 'count', 'v' + e.version));
      hdr.appendChild(ver);
    }
    hc.appendChild(hdr);
    details.appendChild(hc);

    details.appendChild(el('div', 'description ellipsis',
      e.description || e.webReason || e.id));

    var footer = el('div', 'footer');
    var pc = el('div', 'publisher-container');
    var pub = el('div', 'publisher');
    pub.appendChild(el('div', 'publisher-name ellipsis', e.id));
    pc.appendChild(pub);
    footer.appendChild(pc);

    var bar = el('div', 'monaco-action-bar');
    var ul = el('ul', 'actions-container');
    ul.setAttribute('role', 'toolbar');
    var li = el('li', 'action-item');
    var a = el('a', 'action-label extension-action label filled-label prominent ftc-manage', '管理');
    a.setAttribute('role', 'button');
    a.setAttribute('aria-label', 'Manage');
    a.href = ROOT + 'extensions.html';
    li.appendChild(a);
    ul.appendChild(li);
    bar.appendChild(ul);
    footer.appendChild(bar);

    details.appendChild(footer);
    item.appendChild(details);
    row.appendChild(item);
    return row;
  }

  // VS Code 扩展搜索框是 Monaco editor，不是 <input>：输入的文字落在
  // .suggest-input-container .view-lines 的 textContent 里（未搜索为 ""，
  // 清空后也回到 ""）。搜索态下原生 Installed / Popular 分区会被替换为
  // 搜索结果，BuildIn 也应一并隐藏，避免和搜索结果混在一起。
  function isSearching() {
    var v = document.querySelector('.extensions-viewlet');
    if (!v) return false;
    var box = v.querySelector('.suggest-input-container');
    if (!box) return false;
    var lines = box.querySelector('.view-lines');
    if (lines && lines.textContent.trim()) return true;
    // 兜底：某些版本用 textarea.inputarea / .native-edit-context 承载输入
    var alt = box.querySelector('textarea.inputarea, .native-edit-context, [contenteditable="true"]');
    if (alt) {
      var t = (alt.value !== undefined && alt.value !== null) ? alt.value : alt.textContent;
      if (String(t || '').trim()) return true;
    }
    return false;
  }

  // 运行时把 BuildIn 分区与下方原生分区逐项对齐：
  //   1) 分隔线归属（让紧邻的原生 header 显示它自己的 ::before 线）
  //   2) header 底色（原生 sectionHeader 实色）
  //   3) 整块 pane 底色（原生 .pane 实色，决定展开后列表区域）
  //   4) twisty 箭头的 x 坐标（用位置差补偿，不写死 px）
  // 为什么全部走运行时：静态 CSS 变量在换主题 / 变量失效时会跟不上原生，
  // 而原生 header 外层容器的 padding、twisty 伪元素宽度在不同主题 / 版本下
  // 都不一样，硬编码 px 必然再次错位。直接量原生元素最稳。
  //
  // 幂等性：只有值真的变化才写 DOM。MutationObserver 只观察 childList，
  // 且补偿收敛后不再写，不会自触发死循环。
  function setIfChanged(node, prop, val) {
    if (!node || val == null || val === '') return;
    if (node.style[prop] !== val) node.style[prop] = val;
  }

  function firstOutside(pane, selector) {
    var all = document.querySelectorAll(selector);
    for (var i = 0; i < all.length; i++) {
      if (!pane.contains(all[i])) return all[i];
    }
    return null;
  }

  function syncNativeStyles(pane) {
    var hdr = pane.querySelector('.pane-header');
    if (!hdr) return;
    var nativeHdr = firstOutside(pane, '.extensions-viewlet .pane-header');
    if (!nativeHdr) return;

    // 1) 分隔线归属：让紧邻 BuildIn 的第一个原生 header 显示它自己的
    //    ::before 线。原生默认把「第一个分区」的线设为 display:none，
    //    而 BuildIn 插在 SplitView 之前，视觉上 Installed 已经不是第一个，
    //    于是 BuildIn/Installed 之间原本缺线（早期用整宽 border 补，反而
    //    与原生 4px 内缩的线不一致）。由原生元素按原生样式画线最稳。
    //    只在归属变化时改 class，避免每轮同步反复触发重绘。
    var marked = document.querySelectorAll('.pane-header.ftc-first-after-buildin');
    if (marked.length !== 1 || marked[0] !== nativeHdr) {
      Array.prototype.forEach.call(marked, function (h) {
        h.classList.remove('ftc-first-after-buildin');
      });
      nativeHdr.classList.add('ftc-first-after-buildin');
    }

    // 2) header 底色
    var ncs = getComputedStyle(nativeHdr);
    var hbg = ncs.backgroundColor;
    if (hbg && hbg !== 'rgba(0, 0, 0, 0)' && hbg !== 'transparent') {
      setIfChanged(hdr, 'backgroundColor', hbg);
    }

    // 3) 整块底色：原生 .pane 的实色。header 自身有底色会盖住，
    //    body / row 透明，于是展开后的列表区域与原生完全一致。
    var nativePane = firstOutside(pane, '.extensions-viewlet .pane');
    if (nativePane) {
      var pbg = getComputedStyle(nativePane).backgroundColor;
      if (pbg && pbg !== 'rgba(0, 0, 0, 0)' && pbg !== 'transparent') {
        setIfChanged(pane, 'backgroundColor', pbg);
      }
    }

    // 4) twisty 箭头 x 对齐。margin-right 已在 CSS 里与原生统一为 2px，
    //    剩下左边距差（实测 6px）用位置差补偿；title 会随箭头一起右移，
    //    配合 margin-right 从 4px 收到 2px，最终 title 也正好与原生重合。
    var myTw = hdr.querySelector('.twisty-container');
    var nTw = nativeHdr.querySelector('.twisty-container');
    if (myTw && nTw) {
      var ATTR = 'data-ftc-twisty-comp';
      var prev = parseFloat(myTw.getAttribute(ATTR) || '0') || 0;
      // 当前位置已含上一次补偿，先还原成「零补偿」坐标
      var raw = myTw.getBoundingClientRect().left - prev;
      var want = nTw.getBoundingClientRect().left;
      var comp = Math.round((want - raw) * 10) / 10;
      if (Math.abs(comp - prev) >= 0.5) {
        myTw.style.marginLeft = comp + 'px';
        myTw.setAttribute(ATTR, String(comp));
      }
    }
  }

  function ensureBuiltinPane() {
    var viewlet = document.querySelector('.extensions-viewlet');
    var visible = !!viewlet && viewlet.offsetParent !== null &&
      getComputedStyle(viewlet).display !== 'none';
    var pane = document.getElementById(PANE_ID);
    var list = window.FTCExt ? FTCExt.list() : [];

    // 视图不可见 / 无已安装扩展 / 正在搜索：都隐藏 BuildIn 分区
    if (!visible || !list.length || isSearching()) {
      if (pane) pane.style.display = 'none';
      return;
    }

    if (!pane || !pane.parentNode) {
      pane = el('div');
      pane.id = PANE_ID;
      // 插在搜索框之后、原生 SplitView 之前：普通文档流，不侵入绝对定位的 pane 布局
      var header = viewlet.querySelector('.header');
      if (header && header.parentNode === viewlet) viewlet.insertBefore(pane, header.nextSibling);
      else viewlet.insertBefore(pane, viewlet.firstChild);
    }
    pane.style.display = '';

    var sig = list.map(function (e) {
      return [e.id, e.displayName, e.description, e.version, e.icon, e.webReady].join('|');
    }).join('~');
    if (pane.getAttribute('data-sig') !== sig) {
      pane.setAttribute('data-sig', sig);
      var wasCollapsed = pane.classList.contains('collapsed');
      pane.textContent = '';
      pane.appendChild(makeHeader(list.length, wasCollapsed));
      var body = el('div', 'ftc-builtin-body');
      list.forEach(function (e) { body.appendChild(makeRow(e)); });
      pane.appendChild(body);
    }
    // 必须在重建之后调用：新 header / body 才有 DOM 可量。
    // 且不能只在重建时调用 —— 换主题时 sig 不变，底色与缩进仍要跟上原生。
    syncNativeStyles(pane);
  }

  function patch() {
    ensureStyle();
    Array.prototype.forEach.call(
      document.querySelectorAll('.monaco-list-row[data-extension-id]'), patchRow);
    ensureBuiltinPane();
  }

  // 菜单打开时立即注入（不等 1.5s 定时兜底）：菜单按钮点击后下一 tick 菜单已建好。
  // 用捕获阶段 + 延迟，避免与原生菜单构建时序竞争。
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    var trigger = t && t.closest ? t.closest('a[aria-label*="More Actions"]') : null;
    if (!trigger) return;
    // 菜单 DOM 由 VS Code 异步构建，0ms 太早；分两次覆盖不同渲染时序
    setTimeout(patchMenus, 30);
    setTimeout(patchMenus, 120);
  }, true);

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    var a = t && t.closest ? t.closest('.extension-action[aria-label="Install"]') : null;
    if (!a || !a.getAttribute('data-ftc-bridge')) return;
    // capture 阶段先拦下，阻止 VS Code 自己那个 disabled 的 action 处理
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (a.getAttribute('data-ftc-busy')) return;
    var row = a.closest('.monaco-list-row');
    var id = row && row.getAttribute('data-extension-id');
    if (!id) { toast('无法识别扩展 id，请改用插件管理页', 'warn'); return; }
    doInstall(a, id);
  }, true);

  // ---------------------------------------------------------------- 启动

  async function init() {
    try {
      var res = await fetch(ROOT + 'config.json', { cache: 'no-cache' });
      if (res.ok) {
        var cfg = await res.json();
        if (cfg.extensionMarketplace) market = Object.assign(market, cfg.extensionMarketplace);
        if (window.FTCExt) FTCExt.configure(cfg);
      }
    } catch (e) { /* 使用内置默认市场配置 */ }

    // 老清单里的 %xxx% NLS 占位符 / 跨源图标就地补全，BuildIn 分区才能显示正确名称
    if (window.FTCExt && FTCExt.repairMetadata) {
      try { await FTCExt.repairMetadata(); } catch (e) { /* 不阻断桥接 */ }
    }

    // 清掉旧版蓝色说明框（若用户还停留在旧页面的 DOM 里）
    var legacy = document.getElementById('ftc-bridge-banner');
    if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy);

    ensureStyle();
    patch();
    patchMenus();
    // 扩展列表是虚拟滚动的，DOM 会不断重建；用 observer + 定时兜底。
    // 注意：patchMenus 不能再挂到这个 observer 上 —— 它注入菜单 DOM 会触发
    // observer，而 patch 重建 BuildIn pane 又触发，形成死循环把页面拖崩。
    // 菜单用独立 observer（只监听 .monaco-menu-container）+ 定时兜底即可。
    new MutationObserver(patch).observe(document.body, { childList: true, subtree: true });
    setInterval(function () { patch(); patchMenus(); }, 1500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
