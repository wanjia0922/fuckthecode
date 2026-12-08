/* 工作区菜单：文件菜单 + 资源管理器右键的书签入口。
 *
 * 不再走 VS Code 原生 saveWorkspaceAs —— 浏览器里它会拉出系统保存框、文件名、
 * 跨会话句柄一堆问题。现在「保存工作区名称」只是给当前文件夹集合起个可读名字，
 * 存进 FTCWorkspace 书签注册表，入口页可列出并点开。
 *
 * 四个必须注意的坑：
 *  1) VS Code 复用同一个 ul.actions-container，只重建里面的 li。不能把「已注入」
 *     标记打在 ul 上，否则工作区状态变化后永远不再补。标记必须打在 li 上。
 *  2) 注入项不在 VS Code Menu 实例的 items 数组里，原生 hover 不会加 focused。
 *     必须自己补 mouseenter/leave + CSS，并且清掉原生 item 残留的内联高亮，
 *     否则会同时亮两个。
 *  3) 没有工作区时不要显示这些项（点了也没用）。用 URL ?workspace/?folder 判断，
 *     DOM 标题兜底。
 *  4) 别手动 removeChild 菜单容器：ContextView 还持有它的引用，下一次右键会被
 *     当成「关闭」吞掉。派发合成 Escape，让 VS Code 自己 hide 并清遮挡层。
 */
(function () {
  'use strict';

  var ITEM_ATTR = 'data-ftc-ws-cmd';
  var SEP_ATTR = 'data-ftc-ws-sep';
  var STYLE_ID = 'ftc-ws-menu-style';
  var HOVER_CLASS = 'ftc-hover-active';
  var ORIG_TEXT = 'data-ftc-original-text';
  var ORIG_ARIA = 'data-ftc-original-aria';
  var FTC_TEXT = 'data-ftc-text-node';
  var RECENT_KEY = 'data-ftc-recent-key';
  var UNTITLED = 'Untitled (Workspace)';

  var FILE_ITEMS = [
    { label: 'Add Folder to Workspace...', cmd: 'workbench.action.addRootFolder' },
    { label: 'Save Workspace Name...', action: 'name' },
    { label: 'Forget Workspace Name', action: 'forget' }
  ];
  var CTX_ITEMS = [
    { label: 'Save Workspace Name...', action: 'name' },
    { label: 'Rename Workspace Name...', action: 'name' }
  ];

  var commandsPromise = null;

  function moduleUrl() {
    var meta = document.getElementById('vscode-workbench-web-base-url');
    var base = meta && meta.getAttribute('data-settings');
    if (!base) base = new URL('../', location.href).href.replace(/\/$/, '');
    return new URL('out/vs/workbench/workbench.web.main.internal.js', base + '/').href;
  }

  function getCommands() {
    if (!commandsPromise) commandsPromise = import(moduleUrl()).then(function (m) { return m.commands; });
    return commandsPromise;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
      '.monaco-menu-container .action-menu-item.ftc-ws-item{',
      '  color:var(--vscode-menu-foreground,#cccccc);}',
      // 用户要求：只画外层框线，不改背景色，也不改文字颜色。
      '.monaco-menu-container li.action-item.focused > a.action-menu-item,',
      '.monaco-menu-container .action-menu-item.ftc-ws-item:hover{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:1px solid var(--vscode-menu-selectionBorder,transparent) !important;',
      '  outline-offset:-1px !important;',
      '}',
      '.monaco-menu-container li.action-item.focused > a.action-menu-item .action-label,',
      '.monaco-menu-container li.action-item.focused > a.action-menu-item .menu-item-check,',
      '.monaco-menu-container li.action-item.focused > a.action-menu-item .submenu-indicator,',
      '.monaco-menu-container .action-menu-item.ftc-ws-item:hover .action-label,',
      '.monaco-menu-container .action-menu-item.ftc-ws-item:hover .menu-item-check,',
      '.monaco-menu-container .action-menu-item.ftc-ws-item:hover .submenu-indicator{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:none !important;',
      '}',
      // 原生 Menu 实例不认识注入项，鼠标移到注入项时它不会把焦点从原生效项挪走。
      // 用 body 上的标记 + !important 压掉 VS Code 写的内联高亮，保证只亮一个。
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item),',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item) .action-label,',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item) .menu-item-check,',
      'body.ftc-menu-injected-hover .monaco-menu-container li.action-item > a.action-menu-item:not(.ftc-menu-item) .submenu-indicator{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:none !important;',
      '  border-color:transparent !important;',
      '}',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item:not(.' + HOVER_CLASS + ') > a.action-menu-item,',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item:not(.' + HOVER_CLASS + ') > a.action-menu-item .action-label,',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item:not(.' + HOVER_CLASS + ') > a.action-menu-item .menu-item-check,',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item:not(.' + HOVER_CLASS + ') > a.action-menu-item .submenu-indicator{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:none !important;',
      '  border-color:transparent !important;',
      '}',
      // VS Code 的 Menu 用索引定位焦点，注入 li 会让原生项高亮错位。
      // 这里接管所有菜单项的视觉高亮：只认鼠标真正经过的那一项。
      // 焦点框只画在整行 a 上。之前把 outline 同时给了 action-label /
      // menu-item-check，截图里就会看到「外框 + 文本框」双层线。
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item.' + HOVER_CLASS + ' > a.action-menu-item{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:1px solid var(--vscode-menu-selectionBorder,transparent) !important;',
      '  outline-offset:-1px !important;',
      '}',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item.' + HOVER_CLASS + ' > a.action-menu-item .action-label,',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item.' + HOVER_CLASS + ' > a.action-menu-item .menu-item-check,',
      'body.ftc-menu-hover-any .monaco-menu-container li.action-item.' + HOVER_CLASS + ' > a.action-menu-item .submenu-indicator{',
      '  background:transparent !important;',
      '  color:var(--vscode-menu-foreground,#cccccc) !important;',
      '  outline:none !important;',
      '}',
      '#' + 'ftc-ws-status-name{',
      '  display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;',
      '  border:0;background:transparent;cursor:pointer;font:inherit;font-size:12px;',
      '  color:var(--vscode-statusBar-foreground,var(--vscode-foreground));',
      '}',
      '#' + 'ftc-ws-status-name:hover{',
      '  background:var(--vscode-statusBarItem-hoverBackground,rgba(255,255,255,.12));',
      '}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function hasWorkspace() {
    var q = new URL(location.href).searchParams;
    if (q.has('workspace') || q.has('folder')) return true;
    if (q.has('ew')) return false;
    var titles = document.querySelectorAll(
      '.explorer-viewlet .pane-header .title, .explorer-viewlet .pane-header');
    for (var i = 0; i < titles.length; i++) {
      var t = (titles[i].textContent || '').trim();
      if (/Workspace|\.code-workspace/.test(t)) return true;
      if (titles[i].getAttribute('data-ftc-named') === '1') return true;
    }
    return false;
  }

  function labelsOf(ul) {
    return Array.prototype.map.call(ul.querySelectorAll('.action-label'), function (a) {
      return (a.textContent || '').trim();
    });
  }

  function findLi(ul, label) {
    return Array.prototype.find.call(ul.querySelectorAll('li.action-item'), function (li) {
      var a = li.querySelector('.action-label');
      return a && (a.textContent || '').trim() === label;
    }) || null;
  }

  function clearInlineFocus(li) {
    var a = li.firstElementChild;
    if (!a || a.tagName !== 'A') return;
    var nodes = [a].concat(Array.prototype.slice.call(a.children));
    nodes.forEach(function (n) {
      ['background-color', 'color', 'outline', 'outline-offset'].forEach(function (p) {
        n.style.removeProperty(p);
      });
    });
  }

  function clearMenuHover(ul) {
    Array.prototype.forEach.call(ul.querySelectorAll('li.action-item'), function (li) {
      li.classList.remove('focused');
      clearInlineFocus(li);
    });
  }

  // 只清原生项，保留当前注入项。原生 Menu 在 mouseover 之后会把焦点挪回
  // 它认识的第一项，所以必须在冒泡阶段再补一刀。
  function clearNativeMenuFocus(ul, keepLi) {
    if (!ul) return;
    Array.prototype.forEach.call(ul.querySelectorAll('li.action-item'), function (li) {
      if (li === keepLi || li.querySelector('.ftc-menu-item')) return;
      li.classList.remove('focused');
      clearInlineFocus(li);
    });
  }

  function clearHoverMarks() {
    document.body.classList.remove('ftc-menu-hover-any');
    Array.prototype.forEach.call(document.querySelectorAll('.monaco-menu-container li.' + HOVER_CLASS), function (li) {
      li.classList.remove(HOVER_CLASS);
    });
  }

  function onMenuMouseOver(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var mc = t.closest('.monaco-menu-container');
    if (!mc) { clearHoverMarks(); return; }
    var a = t.closest('a.action-menu-item');
    clearHoverMarks();
    document.body.classList.add('ftc-menu-hover-any');
    if (a) a.parentElement.classList.add(HOVER_CLASS);
    if (a && a.classList.contains('ftc-menu-item')) {
      document.body.classList.add('ftc-menu-injected-hover');
      clearNativeMenuFocus(a.closest('.actions-container'), a.parentElement);
    } else {
      document.body.classList.remove('ftc-menu-injected-hover');
    }
  }

  function onMenuMouseOut(e) {
    var rel = e.relatedTarget;
    if (rel && rel.closest && rel.closest('.monaco-menu-container')) return;
    clearHoverMarks();
    document.body.classList.remove('ftc-menu-injected-hover');
  }

  function closeMenu(mc, ul) {
    document.body.classList.remove('ftc-menu-injected-hover');
    clearHoverMarks();
    if (!mc) return;
    // 必须走 VS Code 自己的 hide 流程。直接 removeChild 只会删掉 DOM，
    // ContextView 内部还持有这个容器引用，下一次右键会被它当成「关闭」吞掉。
    //  Synthetic Escape 让 VS Code 自己收起菜单并清掉遮挡层，容器留给它复用。
    (ul || mc).dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', keyCode: 27, which: 27,
      bubbles: true, cancelable: true
    }));
  }

  function makeSeparator(pos) {
    var li = document.createElement('li');
    li.className = 'action-item disabled';
    li.setAttribute('role', 'presentation');
    li.setAttribute(SEP_ATTR, pos);
    var a = document.createElement('a');
    a.className = 'action-label separator disabled';
    a.setAttribute('role', 'presentation');
    a.setAttribute('aria-disabled', 'true');
    a.tabIndex = -1;
    a.style.borderBottomColor = 'var(--vscode-menu-separatorBackground)';
    li.appendChild(a);
    return li;
  }

  function makeItem(ul, item) {
    var li = document.createElement('li');
    li.className = 'action-item';
    li.setAttribute('role', 'presentation');
    li.tabIndex = -1;
    li.setAttribute(ITEM_ATTR, item.cmd || item.action);
    var a = document.createElement('a');
    a.className = 'action-menu-item ftc-ws-item ftc-menu-item';
    a.setAttribute('role', 'menuitem');
    a.setAttribute('tabindex', '0');
    a.setAttribute('aria-checked', '');
    var chk = document.createElement('span');
    chk.className = 'menu-item-check codicon codicon-menu-selection';
    chk.setAttribute('role', 'none');
    var label = document.createElement('span');
    label.className = 'action-label';
    label.setAttribute('aria-label', item.label);
    label.textContent = item.label;
    var kb = document.createElement('span');
    kb.className = 'keybinding';
    kb.hidden = true;
    a.appendChild(chk); a.appendChild(label); a.appendChild(kb);
    li.appendChild(a);

    // 注入项不在原生 Menu 实例里，原生 hover 逻辑不认它，自己补 focused。
    a.addEventListener('mouseenter', function () {
      document.body.classList.add('ftc-menu-injected-hover');
      clearMenuHover(ul);
      li.classList.add('focused');
    });
    a.addEventListener('mouseleave', function () {
      document.body.classList.remove('ftc-menu-injected-hover');
      li.classList.remove('focused');
    });
    a.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      closeMenu(ul.closest('.monaco-menu-container'), ul);
      if (item.action === 'name' || item.action === 'forget') {
        var api = window.FTCWorkspace;
        var key = api && api.currentKey();
        if (!api || !key) return;
        if (item.action === 'forget') {
          api.remove(key);
          window.__ftcLastWorkspaceAction = 'forget';
          refreshStatus();
          return;
        }
        var old = api.get(key);
        api.promptName(old && old.name).then(function (name) {
          if (!name) return;
          api.save(key, name, api.currentFolders());
          window.__ftcLastWorkspaceAction = 'name';
          window.__ftcLastWorkspaceName = name;
          refreshStatus();
        });
        return;
      }
      window.__ftcLastWorkspaceCommand = item.cmd;
      getCommands().then(function (commands) {
        return commands.executeCommand(item.cmd);
      }).catch(function (e) {
        console.warn('[FTC] 工作区命令执行失败:', item.cmd, e);
      });
    }, true);
    return li;
  }

  function clearInjected(ul) {
    Array.prototype.forEach.call(
      ul.querySelectorAll('[' + ITEM_ATTR + '],[' + SEP_ATTR + ']'),
      function (e) { e.parentNode.removeChild(e); });
  }

  function patchFileMenu(ul) {
    var labels = labelsOf(ul);
    if (labels.indexOf('New Text File') < 0 || labels.indexOf('Save As...') < 0) return false;
    if (labels.indexOf('Check for Extension Updates') >= 0 || labels.indexOf('Help') >= 0) return false;

    // 无工作区：清掉之前注入的项，不显示
    if (!hasWorkspace()) { clearInjected(ul); return true; }

    var saveLi = findLi(ul, 'Save');
    if (!saveLi) return false;

    // Add Folder 之前原生已经有一条分隔线，别再插；旧版本插过的清掉。
    Array.prototype.forEach.call(ul.querySelectorAll('[' + SEP_ATTR + '="file-before"]'), function (e) {
      if (e.parentNode) e.parentNode.removeChild(e);
    });
    // 只在 Save 组之前补一条，把命名项和原生 Save 组隔开。
    var afterSep = ul.querySelector('[' + SEP_ATTR + '="file-after"]');
    if (!afterSep) {
      afterSep = makeSeparator('file-after');
      ul.insertBefore(afterSep, saveLi);
    }

    // 逐项补齐，不因原生已有其中一项就整体跳过
    FILE_ITEMS.forEach(function (item) {
      var exists = Array.prototype.some.call(ul.querySelectorAll('[' + ITEM_ATTR + ']'), function (li) {
        var a = li.querySelector('.action-label');
        return a && (a.textContent || '').trim() === item.label &&
          li.getAttribute(ITEM_ATTR) === (item.cmd || item.action);
      });
      if (exists || findLi(ul, item.label)) return;
      ul.insertBefore(makeItem(ul, item), afterSep);
    });
    return true;
  }

  function patchContextMenu(ul) {
    var labels = labelsOf(ul);
    // 资源管理器文件夹右键。只认「Add Folder to Workspace...」，
    // 不能要求 Open Folder Settings —— 工作区根节点右键时没有这一项。
    if (labels.indexOf('Add Folder to Workspace...') < 0) return false;
    if (labels.indexOf('New Text File') >= 0) return false;
    if (!hasWorkspace()) { clearInjected(ul); return true; }

    var refLi = findLi(ul, 'Find in Folder...') || findLi(ul, 'Open Timeline') ||
      findLi(ul, 'Remove Folder from Workspace') || findLi(ul, 'Open Folder Settings');
    if (!refLi) return false;

    // 右键菜单里原生已有分隔线，别再插；旧版本插过的清掉。
    Array.prototype.forEach.call(ul.querySelectorAll('[' + SEP_ATTR + '="ctx"]'), function (e) {
      if (e.parentNode) e.parentNode.removeChild(e);
    });
    CTX_ITEMS.forEach(function (item) {
      var exists = Array.prototype.some.call(ul.querySelectorAll('[' + ITEM_ATTR + ']'), function (li) {
        var a = li.querySelector('.action-label');
        return a && (a.textContent || '').trim() === item.label &&
          li.getAttribute(ITEM_ATTR) === (item.cmd || item.action);
      });
      if (exists || findLi(ul, item.label)) return;
      ul.insertBefore(makeItem(ul, item), refLi);
    });
    return true;
  }

  /* ---------------- 名称在界面上生效 ---------------- */

  function remember(node) {
    if (!node) return false;
    if (!node.hasAttribute(ORIG_TEXT)) node.setAttribute(ORIG_TEXT, node.textContent || '');
    if (!node.hasAttribute(ORIG_ARIA)) node.setAttribute(ORIG_ARIA, node.getAttribute('aria-label') || '');
    return true;
  }

  function applyName(node, name, changeText) {
    if (!remember(node)) return;
    if (changeText && node.hasAttribute(FTC_TEXT)) {
      var text = (node.getAttribute(ORIG_TEXT) || '').split(UNTITLED).join(name);
      if (node.textContent !== text) node.textContent = text;
    }
    var aria = (node.getAttribute(ORIG_ARIA) || '').split(UNTITLED).join(name);
    if (node.getAttribute('aria-label') !== aria) node.setAttribute('aria-label', aria);
  }

  function restoreAllNames() {
    Array.prototype.forEach.call(document.querySelectorAll('[' + ORIG_TEXT + '],[' + ORIG_ARIA + ']'), function (n) {
      restoreOne(n);
    });
  }

  function restoreOne(n) {
    var text = n.getAttribute(ORIG_TEXT);
    if (n.hasAttribute(FTC_TEXT) && text !== null && n.textContent !== text) n.textContent = text;
    var aria = n.getAttribute(ORIG_ARIA);
    if (aria && n.getAttribute('aria-label') !== aria) n.setAttribute('aria-label', aria);
    if (n.hasAttribute(ORIG_ARIA) && !aria) n.removeAttribute('aria-label');
    n.removeAttribute(ORIG_TEXT); n.removeAttribute(ORIG_ARIA);
    n.removeAttribute(FTC_TEXT); n.removeAttribute(RECENT_KEY);
    n.removeAttribute('data-ftc-named');
  }

  function isRecentNamedNode(n) {
    if (!n || !n.closest) return false;
    if (n.hasAttribute(RECENT_KEY)) return true;
    if (n.closest('.gettingStartedContainer .recently-opened')) return true;
    var mc = n.closest('.monaco-menu-container');
    return !!(mc && isOpenRecentContainer(mc));
  }

  // 没有打开工作区时，不能把 Recent 的书签名称一起恢复掉。
  // 否则下面的 refreshRecentMenu / refreshWelcomeRecent 每轮都会重写同一批节点，
  // MutationObserver 会再次触发 patchAll，形成死循环。
  function restoreNonRecentNames() {
    Array.prototype.forEach.call(document.querySelectorAll('[' + ORIG_TEXT + '],[' + ORIG_ARIA + ']'), function (n) {
      if (isRecentNamedNode(n)) return;
      restoreOne(n);
    });
  }

  function isOpenRecentContainer(mc) {
    var labels = labelsOf(mc.querySelector('.actions-container') || mc);
    return labels.indexOf('More...') >= 0 && labels.indexOf('Clear Recently Opened...') >= 0;
  }

  function refreshRecentMenu(api, all) {
    Array.prototype.forEach.call(document.querySelectorAll('.monaco-menu-container'), function (mc) {
      if (!isOpenRecentContainer(mc)) return;
      var nodes = Array.prototype.filter.call(mc.querySelectorAll('.action-label'), function (a) {
        var orig = a.getAttribute(ORIG_TEXT);
        var text = orig === null ? (a.textContent || '').trim() : orig.trim();
        return text === UNTITLED;
      });
      nodes.forEach(function (a, i) {
        var key = a.getAttribute(RECENT_KEY);
        var entry = key && api.get(key);
        if (!entry && i === 0) {
          entry = all.filter(function (x) { return x.key === api.currentKey(); })[0];
        }
        if (!entry) entry = all[i];
        if (!entry) return;
        if (!a.hasAttribute(FTC_TEXT)) {
          remember(a);
          a.setAttribute(FTC_TEXT, '1');
        }
        applyName(a, entry.name, true);
        if (a.getAttribute(RECENT_KEY) !== entry.key) a.setAttribute(RECENT_KEY, entry.key);
      });
    });
  }

  function keyToken(entry) {
    var k = String(entry && entry.key || '');
    var m = /Untitled-\d+\.code-workspace/i.exec(k);
    if (m) return m[0];
    k = k.replace(/^(workspace|folder):/, '');
    var parts = k.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : k;
  }

  function refreshWelcomeRecent(api, all) {
    var list = document.querySelector('.gettingStartedContainer .recently-opened ul');
    if (!list) return;
    var items = Array.prototype.slice.call(list.querySelectorAll('li'));
    var untitled = [];
    var used = {};
    items.forEach(function (li) {
      var btn = li.querySelector('button.button-link');
      var path = li.querySelector('.path.detail');
      if (!btn) return;
      var orig = btn.getAttribute(ORIG_TEXT);
      var text = orig === null ? (btn.textContent || '').trim() : orig.trim();
      if (text !== UNTITLED) return;
      untitled.push({ btn: btn, fingerprint: [
        btn.getAttribute('title') || '',
        path && path.getAttribute('title') || '',
        path && path.textContent || ''
      ].join(' ') });
    });
    if (!untitled.length) return;

    var candidates = all.filter(function (x) { return x.key !== api.currentKey(); });
    candidates.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });

    untitled.forEach(function (item, i) {
      var entry = null;
      for (var j = 0; j < candidates.length; j++) {
        var token = keyToken(candidates[j]);
        if (token && item.fingerprint.indexOf(token) >= 0 && !used[candidates[j].key]) {
          entry = candidates[j];
          used[entry.key] = 1;
          break;
        }
      }
      if (!entry) {
        for (var k = 0; k < candidates.length; k++) {
          if (!used[candidates[k].key]) {
            entry = candidates[k];
            used[entry.key] = 1;
            break;
          }
        }
      }
      if (!entry) return;
      if (!item.btn.hasAttribute(FTC_TEXT)) {
        remember(item.btn);
        item.btn.setAttribute(FTC_TEXT, '1');
      }
      applyName(item.btn, entry.name, true);
      if (item.btn.getAttribute(RECENT_KEY) !== entry.key) item.btn.setAttribute(RECENT_KEY, entry.key);
    });
  }

  function refreshWorkspaceLabels(api) {
    if (!api) return;
    var key = api.currentKey ? api.currentKey() : '';
    var entry = key && api.get ? api.get(key) : null;
    var all = api.list ? api.list() : (entry ? [entry] : []);

    // 没有打开工作区时也要刷新 Recent：首页 Welcome 和 File > Open Recent
    // 都是「当前无工作区」状态下显示的，之前这里直接 return，导致书签名称不生效。
    if (!entry) {
      restoreNonRecentNames();
    } else {
      var name = entry.name;

      // Explorer 标题：改文本 + aria，同时打标记让 hasWorkspace() 仍认得它。
      var title = document.querySelector('.explorer-viewlet .pane-header h3.title');
      if (title) {
        if (!title.hasAttribute(FTC_TEXT)) { remember(title); title.setAttribute(FTC_TEXT, '1'); }
        applyName(title, name, true);
        title.setAttribute('data-ftc-named', '1');
        var header = title.closest('.pane-header');
        if (header) { remember(header); applyName(header, name, false); }
      }
      Array.prototype.forEach.call(
        document.querySelectorAll('.explorer-viewlet .pane-header .icon[aria-label]'),
        function (icon) { applyName(icon, name, false); });

      // 搜索视图的「搜索位置」标签和菜单里的静态标题。
      Array.prototype.forEach.call(document.querySelectorAll('.search-label, .action-label'), function (a) {
        if (a.hasAttribute(FTC_TEXT) && a.getAttribute(RECENT_KEY)) return;
        var mc = a.closest('.monaco-menu-container');
        if (mc && isOpenRecentContainer(mc)) return;
        var orig = a.getAttribute(ORIG_TEXT);
        var text = orig === null ? (a.textContent || '').trim() : orig.trim();
        if (text !== UNTITLED) return;
        if (!a.hasAttribute(FTC_TEXT)) { remember(a); a.setAttribute(FTC_TEXT, '1'); }
        applyName(a, name, true);
      });
    }

    // 这两项必须无条件执行，不能挂在 currentKey 上。
    refreshRecentMenu(api, all);
    refreshWelcomeRecent(api, all);
  }

  var STATUS_ID = 'ftc-ws-status-name';

  function refreshStatus() {
    var api = window.FTCWorkspace;
    if (!api) return;
    refreshWorkspaceLabels(api);
    var bar = document.querySelector('.statusbar .left-items') || document.querySelector('.statusbar');
    if (!bar) return;
    var key = api.currentKey();
    var entry = key && api.get(key);
    var btn = document.getElementById(STATUS_ID);
    if (!key || !entry) { if (btn && btn.parentNode) btn.parentNode.removeChild(btn); return; }
    if (!btn) {
      btn = document.createElement('button');
      btn.id = STATUS_ID;
      btn.type = 'button';
      btn.className = 'ftc-status-action';
      btn.title = '点击重命名当前工作区';
      btn.innerHTML = '<span class="codicon codicon-edit"></span><span class="label"></span>';
      btn.addEventListener('click', function () {
        var k = api.currentKey();
        var cur = k && api.get(k);
        api.promptName(cur && cur.name).then(function (name) {
          if (!name) return;
          api.save(k, name, api.currentFolders());
          window.__ftcLastWorkspaceAction = 'name';
          window.__ftcLastWorkspaceName = name;
          refreshStatus();
        });
      });
      bar.appendChild(btn);
    }
    btn.querySelector('.label').textContent = entry.name;
  }

  function patchAll() {
    ensureStyle();
    var uls = document.querySelectorAll('.monaco-menu-container .actions-container');
    Array.prototype.forEach.call(uls, function (ul) {
      if (patchFileMenu(ul)) return;
      patchContextMenu(ul);
    });
    // 菜单是动态生成的，等 1.5s 定时刷新会让名称晚一拍。这里同步补一次；
    // applyName 做了无变化不写入的保护，不会和 MutationObserver 形成死循环。
    if (window.FTCWorkspace) refreshWorkspaceLabels(window.FTCWorkspace);
  }

  function start() {
    patchAll();
    // 捕获 + 冒泡各挂一次：捕获先于 VS Code 清场，冒泡压住它随后补回来的焦点。
    document.addEventListener('mouseover', onMenuMouseOver, true);
    document.addEventListener('mouseover', onMenuMouseOver, false);
    document.addEventListener('mouseout', onMenuMouseOut, false);
    setInterval(patchAll, 400);
    // 状态栏/标题刷新不能挂到 observer 上 —— 改 DOM 会自触发，死循环把页面拖死。
    setInterval(refreshStatus, 1500);
    refreshStatus();
    if (document.body) {
      new MutationObserver(patchAll).observe(document.body, { childList: true, subtree: true });
    }
  }

  window.FTCWorkspaceUI = { refresh: function () { refreshWorkspaceLabels(window.FTCWorkspace); } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
