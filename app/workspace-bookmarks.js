/* 工作区书签：把「加入的文件夹形成的虚拟工作区」和一个可读名称绑在一起。
 *
 * 不碰 VS Code 原生 saveWorkspaceAs / .code-workspace 文件系统 —— 那套在浏览器里
 * 会牵出 showSaveFilePicker 权限、文件名、跨会话句柄失效等一堆问题。这里只做一件事：
 *   key   = 当前工作区 URL（?workspace=... 或 ?folder=...）
 *   value = { name, folders, url, updatedAt }
 * 存在 localStorage，入口页列出，点击即可回到同一个工作区。
 *
 * 同时被入口页 index.html 和 workbench 页 workbench/index.html 加载。
 */
(function () {
  'use strict';

  var KEY = 'ftc.workspaceBookmarks';
  var STYLE_ID = 'ftc-ws-bookmark-style';

  function readAll() {
    try {
      var raw = localStorage.getItem(KEY);
      var arr = JSON.parse(raw || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function writeAll(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); return true; }
    catch (e) { console.warn('[FTC] 保存工作区书签失败', e); return false; }
  }

  function currentKey() {
    var q = new URL(location.href).searchParams;
    if (q.has('workspace')) return 'workspace:' + q.get('workspace');
    if (q.has('folder')) return 'folder:' + q.get('folder');
    return '';
  }

  // 只保留根文件夹的名字。之前把整棵文件树都扫进来了，列表里会出现
  // 一串拼接路径。rootfolder-icon 是 VS Code 给工作区根节点的稳定标记。
  function cleanFolderName(s) {
    s = String(s || '').trim();
    if (!s || /Unable to resolve/i.test(s)) return '';
    s = s.split(/[,•]/)[0].trim();
    s = s.replace(/^[A-Za-z]:/, '');
    var parts = s.split(/[\\/]/).filter(Boolean);
    s = parts.length ? parts[parts.length - 1] : s;
    return s.slice(0, 80);
  }

  function currentFolders() {
    var out = [];
    var rows = document.querySelectorAll(
      '.explorer-folders-view .monaco-list-row .monaco-icon-label.rootfolder-icon[aria-label]');
    for (var i = 0; i < rows.length; i++) {
      var s = cleanFolderName(rows[i].getAttribute('aria-label'));
      if (s && out.indexOf(s) < 0) out.push(s);
    }
    return out.slice(0, 20);
  }

  function get(key) {
    if (!key) return null;
    return readAll().filter(function (x) { return x.key === key; })[0] || null;
  }

  function save(key, name, folders) {
    if (!key || !name) return false;
    var list = readAll();
    var entry = {
      key: key,
      name: String(name).trim().slice(0, 80),
      folders: folders || [],
      url: location.href,
      updatedAt: Date.now()
    };
    var found = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) { list[i] = entry; found = true; break; }
    }
    if (!found) list.unshift(entry);
    return writeAll(list);
  }

  function remove(key) {
    writeAll(readAll().filter(function (x) { return x.key !== key; }));
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
      '#ftc-ws-name-modal{position:fixed;inset:0;z-index:2147483000;display:none;',
      '  align-items:flex-start;justify-content:center;background:rgba(0,0,0,.35);}',
      '#ftc-ws-name-modal.show{display:flex;}',
      '#ftc-ws-name-modal .box{width:min(460px,calc(100vw - 32px));margin-top:16vh;',
      '  padding:18px 20px 16px;border-radius:6px;',
      '  background:var(--vscode-editorWidget-background,var(--surface,#252526));',
      '  color:var(--vscode-foreground,var(--text,#cccccc));',
      '  border:1px solid var(--vscode-editorWidget-border,var(--border,#454545));',
      '  box-shadow:0 8px 32px rgba(0,0,0,.45);font:13px var(--vscode-font-family,inherit);}',
      '#ftc-ws-name-modal h2{margin:0 0 14px;font-size:15px;font-weight:600;}',
      '#ftc-ws-name-modal label{display:block;margin-bottom:6px;}',
      '#ftc-ws-name-modal input{width:100%;box-sizing:border-box;height:30px;padding:0 8px;',
      '  background:var(--vscode-input-background,var(--bg,#3c3c3c));',
      '  color:var(--vscode-input-foreground,var(--vscode-foreground,var(--text,#ccc)));',
      '  border:1px solid var(--vscode-input-border,var(--border,#3c3c3c));outline:none;font:inherit;}',
      '#ftc-ws-name-modal input:focus{border-color:var(--vscode-focusBorder,var(--accent,#007acc));}',
      '#ftc-ws-name-modal .hint{margin:8px 0 0;opacity:.75;font-size:12px;line-height:1.5;}',
      '#ftc-ws-name-modal .actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px;}',
      '#ftc-ws-name-modal button{min-width:72px;height:26px;padding:0 12px;border:0;border-radius:2px;',
      '  cursor:pointer;font:inherit;}',
      '#ftc-ws-name-modal .ok{background:var(--vscode-button-background,var(--accent,#0e639c));',
      '  color:var(--vscode-button-foreground,#fff);}',
      '#ftc-ws-name-modal .cancel{background:var(--vscode-button-secondaryBackground,var(--surface-2,#3a3d41));',
      '  color:var(--vscode-button-secondaryForeground,var(--text,#ccc));}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function promptName(initial) {
    return new Promise(function (resolve) {
      ensureStyle();
      var modal = document.getElementById('ftc-ws-name-modal');
      if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
      modal = document.createElement('div');
      modal.id = 'ftc-ws-name-modal';
      modal.innerHTML = [
        '<div class="box" role="dialog" aria-modal="true">',
        '  <h2>工作区名称</h2>',
        '  <label for="ftc-ws-name-input">给当前工作区起个名字，方便以后在入口页找到它。</label>',
        '  <input id="ftc-ws-name-input" type="text" spellcheck="false" autocomplete="off">',
        '  <p class="hint">只保存在本机浏览器中，不会写入文件系统。</p>',
        '  <div class="actions">',
        '    <button type="button" class="cancel" id="ftc-ws-name-cancel">取消</button>',
        '    <button type="button" class="ok" id="ftc-ws-name-ok">保存</button>',
        '  </div>',
        '</div>'
      ].join('');
      document.body.appendChild(modal);
      var input = document.getElementById('ftc-ws-name-input');
      input.value = initial || '';
      modal.classList.add('show');
      setTimeout(function () { input.focus(); input.select(); }, 0);

      function close(result) {
        modal.classList.remove('show');
        if (modal.parentNode) modal.parentNode.removeChild(modal);
        resolve(result);
      }
      document.getElementById('ftc-ws-name-cancel').addEventListener('click', function () { close(null); });
      document.getElementById('ftc-ws-name-ok').addEventListener('click', function () {
        var v = input.value.trim();
        close(v || null);
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('ftc-ws-name-ok').click(); }
        if (e.key === 'Escape') { e.preventDefault(); close(null); }
      });
      modal.addEventListener('mousedown', function (e) { if (e.target === modal) close(null); });
    });
  }

  function entryUrl(entry) {
    if (entry && entry.url) return entry.url;
    var base = new URL('./vscode/index.html', location.href).href;
    if (entry && entry.key) {
      if (entry.key.indexOf('workspace:') === 0) return base + '?workspace=' + encodeURIComponent(entry.key.slice(10));
      if (entry.key.indexOf('folder:') === 0) return base + '?folder=' + encodeURIComponent(entry.key.slice(7));
    }
    return base;
  }

  function renderList(container) {
    if (!container) return;
    var list = readAll();
    container.innerHTML = '';
    if (!list.length) {
      container.innerHTML = '<p class="hint">还没有命名的工作区。进入 VS Code Web，加入文件夹后用「Name Workspace」起个名字。</p>';
      return;
    }
    list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    list.forEach(function (entry) {
      var row = document.createElement('div');
      row.className = 'ws-row';
      var link = document.createElement('a');
      link.className = 'ws-link';
      link.href = entryUrl(entry);
      var name = document.createElement('strong');
      name.textContent = entry.name;
      var meta = document.createElement('span');
      meta.className = 'ws-meta';
      var folders = (entry.folders || []).map(cleanFolderName).filter(Boolean);
      folders = folders.filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 12);
      meta.textContent = folders.length ? ('文件夹: ' + folders.join(' · ')) : '未记录文件夹';
      link.appendChild(name);
      link.appendChild(meta);
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'ws-del';
      del.textContent = '删除';
      del.title = '从列表移除（不会删除文件）';
      del.addEventListener('click', function () { remove(entry.key); renderList(container); });
      row.appendChild(link);
      row.appendChild(del);
      container.appendChild(row);
    });
  }

  // 首页标签可能一直开着：从编辑器保存名称后切回来、或者浏览器 bfcache 恢复，
  // 都不会重新跑 app.js 的 render()。这里补一层刷新，保证列表不 stale。
  function refreshHome() {
    renderList(document.getElementById('workspaceList'));
  }

  function installAutoRefresh() {
    window.addEventListener('storage', function (e) {
      if (!e.key || e.key === KEY) refreshHome();
    });
    window.addEventListener('pageshow', refreshHome);
    window.addEventListener('focus', refreshHome);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshHome();
    });
    setInterval(refreshHome, 2000);
  }

  installAutoRefresh();

  window.FTCWorkspace = {
    list: readAll,
    get: get,
    save: save,
    remove: remove,
    currentKey: currentKey,
    currentFolders: currentFolders,
    promptName: promptName,
    renderList: renderList
  };
})();
