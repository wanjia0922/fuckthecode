/* 把 VS Code Web 工作区（File System Access API 打开的文件夹）同步到 WebContainer。
 *
 * VS Code 把用户打开的目录句柄存进 IndexedDB：
 *   DB    vscode-web-db (v3)
 *   store vscode-filehandles-store
 *   key   /<文件夹名>   value FileSystemDirectoryHandle
 * 本模块读出这些句柄，递归展开成 WebContainer 的 mount 树，让终端和运行按钮
 * 面对的是真实项目文件，而不是「当前编辑器内容转换出的 index.js」。
 *
 * 同步时机：每次运行前调用 sync() 重新扫描（拿到编辑器最新保存内容）；
 * 终端里也可用 `ftc-sync` 命令手动刷新。编辑后先保存，再运行/刷新即可同步。
 */
(function () {
  'use strict';

  var DB_NAME = 'vscode-web-db';
  var DB_VERSION = 3;
  var STORE = 'vscode-filehandles-store';
  var USERDATA_STORE = 'vscode-userdata-store';
  var SKIP_DIRS = /^(node_modules|\.git|dist|build|out|\.vscode|\.cache|coverage|tmp|temp)$/i;
  var MAX_FILES = 400;
  var MAX_SIZE = 2 * 1024 * 1024; // 单文件 2MB 上限
  var TEXT_EXT = /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|json|md|txt|html|htm|css|scss|sass|less|styl|yml|yaml|xml|svg|sh|env|gitignore|npmrc|editorconfig|lock|cfg|conf|toml)$/i;
  var treeCache = null;
  var lastSync = 0;

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onerror = function () { reject(req.error || new Error('打开 IndexedDB 失败')); };
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
    });
  }

  function readAllHandles() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var store = tx.objectStore(STORE);
        var keysReq = store.getAllKeys();
        var valsReq = store.getAll();
        tx.oncomplete = function () {
          db.close();
          var out = [];
          var keys = keysReq.result || [];
          var vals = valsReq.result || [];
          for (var i = 0; i < vals.length; i++) {
            var h = vals[i];
            if (h && h.kind === 'directory' && typeof h.getDirectoryHandle === 'function') {
              out.push({ name: String(keys[i] || h.name || 'workspace').replace(/^\//, ''), handle: h });
            }
          }
          resolve(out);
        };
        tx.onerror = function () { db.close(); reject(tx.error || new Error('读取句柄失败')); };
      });
    });
  }

  function decodeBytes(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    try {
      if (value instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(value));
      if (ArrayBuffer.isView(value)) return new TextDecoder().decode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    } catch (e) { /* 非文本数据忽略 */ }
    return '';
  }

  // 当前工作区来自 URL 的 ?workspace=<code-workspace URI> 或 ?folder=<folder URI>。
  // VS Code Web 把 .code-workspace 内容存在 vscode-userdata-store，里面就是当前根
  // 文件夹列表。只认这个列表，历史句柄不再混进容器。
  function readStore(store, key) {
    if (!key) return Promise.resolve(null);
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(store, 'readonly');
          var req = tx.objectStore(store).get(key);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
          tx.oncomplete = function () { db.close(); };
          tx.onerror = function () { db.close(); resolve(null); };
        } catch (e) { db.close(); resolve(null); }
      });
    }).catch(function () { return null; });
  }

  function normalizeName(value) {
    var s = String(value || '').trim();
    try { s = decodeURIComponent(s); } catch (e) { /* 原样 */ }
    s = s.replace(/\\/g, '/');
    var parts = s.split('/').filter(Boolean);
    return (parts.length ? parts[parts.length - 1] : s).replace(/^\/+/, '').toLowerCase();
  }

  // VS Code 给同名目录句柄加 "-1"、"-2" 后缀，识别时按前缀匹配。
  function nameMatches(handleName, wanted) {
    var h = normalizeName(handleName);
    var w = normalizeName(wanted);
    if (!h || !w) return false;
    if (h === w) return true;
    var m = new RegExp('^' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-\\d+(\\.[^.]+)?$');
    return m.test(h);
  }

  function currentFoldersFromDom() {
    // Explorer 根节点是"当前编辑器文件夹"最直接的证据。workspace-bookmarks.js
    // 在 workspace-sync.js 之前加载，currentFolders() 可直接复用。
    var api = window.FTCWorkspace;
    if (!api || typeof api.currentFolders !== 'function') return [];
    return api.currentFolders().map(normalizeName).filter(Boolean);
  }

  function currentWorkspaceNames() {
    var q = new URL(location.href).searchParams;
    var wsRaw = q.get('workspace');
    var folderRaw = q.get('folder');
    if (!wsRaw && !folderRaw) return Promise.resolve(currentFoldersFromDom());
    if (folderRaw) return Promise.resolve([normalizeName(folderRaw)].filter(Boolean));

    var path = String(wsRaw).replace(/^[a-z][a-z0-9+.-]*:/i, '').replace(/^\/+/, '');
    return readStore(USERDATA_STORE, '/' + path).then(function (value) {
      var raw = decodeBytes(value);
      var names = [];
      try {
        var cfg = JSON.parse(raw);
        (cfg.folders || []).forEach(function (folder) {
          var n = normalizeName(folder.uri || folder.path || folder);
          if (n) names.push(n);
        });
      } catch (e) { /* URL 里的 workspace 可能还没落盘 */ }
      if (!names.length) names = currentFoldersFromDom();
      if (!names.length && wsRaw) names.push(normalizeName(wsRaw));
      return names;
    });
  }

  function activeHandles(dirs, names) {
    if (!names || !names.length) return dirs;
    var picked = [];
    var used = {};
    names.forEach(function (name) {
      dirs.forEach(function (d, idx) {
        if (used[idx] || !nameMatches(d.name, name)) return;
        used[idx] = true;
        // 保留句柄原始名字给用户看；匹配/父目录判断统一走 normalizeName。
        picked.push({ root: d.name, handle: d.handle, key: d.name });
      });
    });
    // 当前工作区句柄还没写进 IDB（或全部失效）时不要退回全历史：
    // 那正是"同步到别的文件夹"的根因。返回空让调用方明确报错。
    return picked;
  }

  function isTextFile(name) {
    return TEXT_EXT.test(name) || /^(package\.json|README|LICENSE|Makefile|Dockerfile)$/i.test(name);
  }

  // 把 FileSystemDirectoryHandle 递归展开成 WebContainer mount 树。
  function walkDir(handle, prefix, stats) {
    var result = {};
    return new Promise(function (resolve, reject) {
      var items = [];
      var iter = handle.entries ? handle.entries() : null;
      if (!iter) { reject(new Error('目录句柄不支持 entries()')); return; }
      function next() {
        iter.next().then(function (r) {
          if (r.done) { resolve(result); return; }
          var name = r.value[0];
          var h = r.value[1];
          var rel = prefix ? prefix + '/' + name : name;
          if (h.kind === 'directory') {
            if (SKIP_DIRS.test(name)) { next(); return; }
            // 单个子目录失效（句柄被删/权限收回）只跳过它，不能让整棵树失败。
            walkDir(h, rel, stats).then(function (sub) {
              result[name] = { directory: sub };
              next();
            }).catch(function () { next(); });
            return;
          }
          if (stats.files >= MAX_FILES || !isTextFile(name)) { next(); return; }
          // 单个文件读不到（"A requested file or directory could not be found"）跳过即可。
          h.getFile().then(function (f) {
            stats.files++;
            if (f.size > MAX_SIZE) { next(); return; }
            return f.text().then(function (text) {
              result[name] = { file: { contents: text } };
              next();
            }).catch(function () { next(); });
          }).catch(function () { next(); });
        }).catch(reject);
      }
      next();
    });
  }

  function scan() {
    return currentWorkspaceNames().then(function (names) {
      return readAllHandles().then(function (dirs) {
        if (!dirs.length) { treeCache = null; return null; }
        // 关键修正：VS Code 的 IndexedDB 里会堆积所有历史 Open Folder 句柄。
        // 全文扫描会把父目录/旧目录一起挂进容器，"当前编辑器文件夹"反而淹没在里面。
        // 这里先按当前工作区配置 / Explorer 根节点过滤，只同步正在编辑的文件夹。
        var active = activeHandles(dirs, names);
        if (names.length && !active.length) {
          treeCache = null;
          throw new Error('当前编辑器的文件夹句柄没有授权或已失效。请在 VS Code 里 File > Close Folder，再 File > Open Folder 重新选择当前文件夹。');
        }
        if (!active.length) { treeCache = null; return null; }
        var stats = { files: 0 };
        // 历史目录句柄里可能混着早已删掉/换位置的旧文件夹。任何一个失败就
        // 抛错会让"重新选的文件夹"也跟着用不了 —— 逐个隔离，坏的跳过。
        return Promise.all(active.map(function (d) {
          var rootName = (d.root || d.name).replace(/[\\/]/g, '_') || 'workspace';
          return walkDir(d.handle, '', stats).then(function (tree) {
            return { root: rootName, rootKey: normalizeName(d.root || d.name), tree: tree };
          }).catch(function () { return null; });
        })).then(function (all) {
          var parts = all.filter(Boolean);
          if (!parts.length) {
            treeCache = null;
            throw new Error('当前工作区的目录句柄已失效。请在 VS Code 里 File > Close Folder，再 File > Open Folder 重新选择该文件夹。');
          }
          // 含 package.json 的目录就是要跑的项目，必须挂到容器根，否则
          // npm run dev / vite 找不到自己的 package.json、配置和入口相对路径。
          // 多根工作区里若同时有父目录（如 Temp 包着 demo），父目录只是容器，
          // 不再单独挂一份，避免把项目/CDN 文件重复塞进容器。
          var mainIdx = 0;
          for (var i = 0; i < parts.length; i++) {
            if (parts[i].tree['package.json'] && parts[i].tree['package.json'].file) { mainIdx = i; break; }
          }
          var mainRoot = parts[mainIdx].root;
          var mainKey = parts[mainIdx].rootKey;
          var merged = {};
          parts.forEach(function (p, idx) {
            if (idx === mainIdx) {
              // 主项目内容直接铺到根
              Object.keys(p.tree).forEach(function (k) { merged[k] = p.tree[k]; });
              return;
            }
            // 其它根若是主项目的父目录（树里含主项目名），跳过；否则挂成子目录
            var containsMain = Object.keys(p.tree).some(function (k) {
              return normalizeName(k) === mainKey && p.tree[k] && p.tree[k].directory;
            });
            if (containsMain) return;
            merged[p.root] = { directory: p.tree };
          });
          treeCache = { tree: merged, roots: parts.map(function (p) { return p.root; }),
            main: mainRoot, workspace: names.slice(), current: true,
            files: stats.files, at: Date.now() };
          lastSync = Date.now();
          return treeCache;
        });
      });
    }).catch(function (e) {
      // 目录句柄的授权可能已失效（刷新页面、清权限、换浏览器配置都会触发）。
      // File System Access API 不允许在没有用户手势的上下文里重新授权，
      // 所以这里只能明确提示用户重新 Open Folder，别把原始英文 DOMException 抛到终端。
      var msg = String((e && e.message) || e);
      if ((e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) ||
          /not allowed by the user agent|permission|denied|revoked/i.test(msg)) {
        treeCache = null;
        throw new Error('目录授权已失效。请在 VS Code 里 File > Open Folder 重新选择该文件夹，再运行 ftc-sync。');
      }
      throw e;
    });
  }

  // 找入口：优先 package.json 的 scripts.start / main，然后 index.* / main.* / app.*
  function detectEntry(tree) {
    if (!tree || typeof tree !== 'object') return null;
    var pkgNode = tree['package.json'];
    var scripts = {};
    if (pkgNode && pkgNode.file && pkgNode.file.contents) {
      try {
        var pkg = JSON.parse(pkgNode.file.contents);
        scripts = pkg.scripts || {};
        if (pkg.main) {
          var main = pkg.main.replace(/^\.\//, '');
          if (tree[main] && tree[main].file) return main;
        }
      } catch (e) { /* 忽略坏 package.json */ }
    }
    var startCmd = scripts.start || scripts.dev || '';
    var m = /(?:node|tsx|ts-node)\s+(?:--\w+\s+)*([^\s]+\.(?:js|mjs|cjs|ts|mts|cts|tsx))/i.exec(startCmd);
    if (m && tree[m[1]] && tree[m[1]].file) return m[1];
    var candidates = ['index.ts', 'index.mts', 'index.js', 'index.mjs', 'index.cjs',
      'main.ts', 'main.js', 'app.ts', 'app.js',
      'src/index.ts', 'src/index.js', 'src/index.tsx', 'src/index.jsx',
      'src/main.ts', 'src/main.js', 'src/main.tsx', 'src/main.jsx', 'src/main.mjs'];
    for (var i = 0; i < candidates.length; i++) {
      var parts = candidates[i].split('/');
      var node = tree;
      for (var j = 0; j < parts.length; j++) {
        node = node && node[parts[j]];
        if (node && node.directory) node = node.directory;
      }
      if (node && node.file) return candidates[i];
    }
    return null;
  }

  // 决定怎么跑这个项目：开发服务器（vite/next/nuxt…）用 npm run，
  // 普通 Node 脚本用 node <entry>。WebContainer 的 server-ready 只在长驻
  // 服务进程里触发，所以前端项目必须走 dev server 而不是 node 入口。
  function detectRun(tree) {
    if (!tree) return null;
    var scripts = {};
    var pkgNode = tree['package.json'];
    if (pkgNode && pkgNode.file && pkgNode.file.contents) {
      try { scripts = JSON.parse(pkgNode.file.contents).scripts || {}; } catch (e) {}
    }
    var devCmd = scripts.dev || '';
    var startCmd = scripts.start || '';
    var serverRe = /\b(vite|next|nuxt|webpack|dev-server|serve|http-server|astro|svelte-kit)\b/i;
    var runnerRe = /\b(node|tsx|ts-node)\b/i;

    if (devCmd && serverRe.test(devCmd)) {
      return { kind: 'server', command: 'npm', args: ['run', 'dev'], label: 'npm run dev' };
    }
    if (startCmd && serverRe.test(startCmd)) {
      return { kind: 'server', command: 'npm', args: ['run', 'start'], label: 'npm start' };
    }
    // dev/start 里只有 node/tsx 且指向脚本 → 一次性程序，用 node 入口跑，
    // 不要走 npm run（多一层 npm 反而可能在没装依赖时失败）。
    var entry = detectEntry(tree);
    return entry ? { kind: 'node', command: 'node', args: [entry], label: 'node ' + entry, entry: entry } : null;
  }

  function hasPackageJson(info) {
    return !!(info && info.tree && info.tree['package.json'] && info.tree['package.json'].file);
  }

  // 只靠 URL 变化判断"工作区换了"不够：多根工作区加/删文件夹时 URL 的
  // code-workspace 文件是同一个。Explorer 根节点名也必须进签名。
  function workspaceKey() {
    var names = currentFoldersFromDom().slice().sort().join('|');
    return location.href + '#' + names;
  }

  // 自动同步只做一次：页面加载时当前工作区已经打开，或后来 File > Open Folder
  // 改变了工作区签名。运行按钮/ftc-sync 仍走 syncTo() 每次强制重扫。
  var autoSyncKey = '';
  var autoSyncedInfo = null;
  var autoSyncPromise = null;
  function autoSyncTo(wc) {
    if (!wc || !wc.fs) return Promise.resolve(null);
    var key = workspaceKey();
    // 只有"本次真的 mount 了"才返回 info。调用方（终端定时器）据此决定是否
    // 打印提示；返回缓存树会让同一工作区每 1.5s 刷一行，日志直接被淹没。
    // boot() 判断是否还要挂默认示例改看 autoSynced/autoTree。
    if (autoSyncKey === key) return Promise.resolve(null);
    if (autoSyncPromise) return autoSyncPromise;
    autoSyncPromise = scan().then(function (info) {
      if (!info || !Object.keys(info.tree).length) {
        autoSyncKey = key;
        return null;
      }
      // 用户明确要求：检测到工作区 package.json 就自动同步进容器，
      // 不要等手敲 ftc-sync，也不要让默认示例 package.json 占着根。
      if (!hasPackageJson(info)) { autoSyncKey = key; return null; }
      return wc.mount(info.tree).then(function () {
        autoSyncKey = key;
        autoSyncedInfo = info;
        treeCache = info;
        lastSync = Date.now();
        return info;
      });
    }).catch(function (e) {
      // 授权失败等不要每 1.5s 刷一次错误；签名保持不变，等用户重新 Open Folder。
      autoSyncKey = key;
      throw e;
    }).then(function (r) { autoSyncPromise = null; return r; }, function (e) {
      autoSyncPromise = null;
      throw e;
    });
    return autoSyncPromise;
  }

  function syncTo(wc) {
    if (!wc || !wc.fs) return Promise.resolve(null);
    return scan().then(function (info) {
      if (!info || !Object.keys(info.tree).length) return null;
      return wc.mount(info.tree).then(function () {
        autoSyncKey = workspaceKey();
        autoSyncedInfo = info;
        return info;
      });
    });
  }

  // ---- 实时同步：编辑器保存后，只把变化的文件写进 WebContainer ----
  function flattenTree(tree, prefix, out) {
    out = out || Object.create(null);
    prefix = prefix || '';
    Object.keys(tree || {}).forEach(function (name) {
      var node = tree[name];
      var path = prefix ? prefix + '/' + name : name;
      if (node && node.file) out[path] = node.file.contents;
      else if (node && node.directory) flattenTree(node.directory, path, out);
    });
    return out;
  }

  function diffTrees(oldTree, newTree) {
    var before = flattenTree(oldTree);
    var after = flattenTree(newTree);
    var changed = [];
    Object.keys(after).forEach(function (path) {
      if (!(path in before) || before[path] !== after[path]) changed.push({ path: path, contents: after[path] });
    });
    var removed = Object.keys(before).filter(function (path) { return !(path in after); });
    return { changed: changed, removed: removed };
  }

  function ensureDir(fs, path) {
    var parts = String(path || '').split('/').filter(Boolean);
    parts.pop();
    var cur = '';
    return parts.reduce(function (chain, part) {
      return chain.then(function () {
        cur += '/' + part;
        return fs.mkdir(cur, { recursive: true }).catch(function () {});
      });
    }, Promise.resolve());
  }

  function applyChanges(wc, diff) {
    if (!wc || !wc.fs || !diff) return Promise.resolve(0);
    var fs = wc.fs;
    var jobs = diff.changed.map(function (item) {
      return ensureDir(fs, item.path).then(function () {
        return fs.writeFile(item.path, item.contents);
      });
    });
    diff.removed.forEach(function (path) {
      jobs.push(fs.rm(path).catch(function () {}));
    });
    return Promise.all(jobs).then(function () { return diff.changed.length + diff.removed.length; });
  }

  function writeFileTo(wc, path, contents) {
    if (!wc || !wc.fs) return Promise.reject(new Error('运行时未就绪'));
    return ensureDir(wc.fs, path).then(function () {
      return wc.fs.writeFile(path, contents);
    });
  }

  function syncChanged(wc) {
    if (!wc || !wc.fs) return Promise.resolve(0);
    var previous = treeCache && treeCache.tree;
    return scan().then(function (info) {
      if (!info) return 0;
      return applyChanges(wc, diffTrees(previous, info.tree)).then(function (count) {
        treeCache = info;
        autoSyncedInfo = info;
        lastSync = Date.now();
        // 本地预览桥里 Vite 的 HMR WebSocket 不能稳定连上，文件差量写入容器
        // 后仍需主动刷新预览；head 补丁会保留 dev server 注入的样式。
        if (count > 0) {
          var t = window.FTCTerminal;
          if (t && t.schedulePreviewRefresh) t.schedulePreviewRefresh();
        }
        return count;
      });
    });
  }

  var liveTimer = null;
  var liveSyncing = false;
  var liveLastError = '';
  function startLiveSync(wc, intervalMs) {
    if (!wc || !wc.fs || liveTimer) return;
    var ms = Number(intervalMs) || 400;
    liveTimer = setInterval(function () {
      if (liveSyncing || !treeCache) return;
      liveSyncing = true;
      syncChanged(wc).then(function () {
        liveLastError = '';
      }).catch(function (e) {
        liveLastError = String((e && e.message) || e);
      }).then(function () { liveSyncing = false; });
    }, ms);
    if (liveTimer.unref) liveTimer.unref();
  }
  function stopLiveSync() {
    if (liveTimer) clearInterval(liveTimer);
    liveTimer = null;
    liveSyncing = false;
  }

  window.FTCWorkspaceSync = {
    scan: scan,
    syncTo: syncTo,
    autoSyncTo: autoSyncTo,
    syncChanged: syncChanged,
    writeFileTo: writeFileTo,
    startLiveSync: startLiveSync,
    stopLiveSync: stopLiveSync,
    diffTrees: diffTrees,
    workspaceKey: workspaceKey,
    hasPackageJson: hasPackageJson,
    currentNames: currentWorkspaceNames,
    detectEntry: detectEntry,
    detectRun: detectRun,
    get tree() { return treeCache; },
    get autoTree() { return autoSyncedInfo; },
    get autoSynced() { return !!autoSyncedInfo && hasPackageJson(autoSyncedInfo); },
    get lastSync() { return lastSync; },
    get fileCount() { return treeCache ? treeCache.files : 0; },
    get liveSyncing() { return !!liveTimer; },
    get liveLastError() { return liveLastError; }
  };
})();
