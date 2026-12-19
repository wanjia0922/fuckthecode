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
  // 纯文本源码/配置白名单。脚本类扩展名（py/mbt/go/rs…）必须在此，否则
  // ftc-sync 会把 main.py 这类入口文件过滤掉 —— 容器里没有脚本，python main.py
  // 直接 open 失败（line 3 + 0.0s 秒退），但同步日志仍显示"已同步 N 个文件"，极具误导性。
  var TEXT_EXT = /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx|mbt|py|rb|go|rs|java|c|cpp|cc|h|hpp|cs|php|swift|kt|kts|lua|pl|sql|r|vue|svelte|json|md|txt|csv|html|htm|css|scss|sass|less|styl|yml|yaml|xml|svg|sh|bash|env|gitignore|npmrc|editorconfig|lock|cfg|conf|toml|ini|properties)$/i;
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
      'src/main.ts', 'src/main.js', 'src/main.tsx', 'src/main.jsx', 'src/main.mjs',
      'main.mbt', 'src/main.mbt', 'index.mbt', 'src/index.mbt'];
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
    // MoonBit 不需要预编译或 package.json：直接用浏览器内编译器跑 .mbt。
    var mbtCandidates = ['main.mbt', 'src/main.mbt', 'index.mbt', 'src/index.mbt'];
    var mbtEntry = null;
    for (var mi = 0; mi < mbtCandidates.length && !mbtEntry; mi++) {
      var mp = mbtCandidates[mi].split('/');
      var mn = tree;
      for (var mj = 0; mj < mp.length; mj++) {
        mn = mn && mn[mp[mj]];
        if (mn && mn.directory) mn = mn.directory;
      }
      if (mn && mn.file) mbtEntry = mbtCandidates[mi];
    }
    if (!mbtEntry) {
      for (var key in tree) {
        if (/\.mbt$/i.test(key) && tree[key] && tree[key].file) { mbtEntry = key; break; }
      }
    }
    if (mbtEntry) {
      return { kind: 'moonbit', command: 'moon-run', args: [mbtEntry], label: 'moon-run ' + mbtEntry, entry: mbtEntry };
    }

    // Python 同样不需要 npm：浏览器内 Pyodide 跑 .py，终端 python 命令走桥。
    var pyCandidates = ['main.py', 'src/main.py', 'index.py', 'app.py', 'src/app.py'];
    var pyEntry = null;
    for (var pi = 0; pi < pyCandidates.length && !pyEntry; pi++) {
      var pp = pyCandidates[pi].split('/');
      var pn = tree;
      for (var pj = 0; pj < pp.length; pj++) {
        pn = pn && pn[pp[pj]];
        if (pn && pn.directory) pn = pn.directory;
      }
      if (pn && pn.file) pyEntry = pyCandidates[pi];
    }
    if (!pyEntry) {
      for (var pyKey in tree) {
        if (/\.py$/i.test(pyKey) && tree[pyKey] && tree[pyKey].file) { pyEntry = pyKey; break; }
      }
    }
    if (pyEntry) {
      return { kind: 'python', command: 'python', args: [pyEntry], label: 'python ' + pyEntry, entry: pyEntry };
    }

    // Go / Rust：浏览器内 wasm 运行时，不需要 npm。
    function firstFile(t, candidates, fallbackExt) {
      for (var i = 0; i < candidates.length; i++) {
        var parts = candidates[i].split('/');
        var node = t;
        for (var j = 0; j < parts.length; j++) {
          node = node && node[parts[j]];
          if (node && node.directory) node = node.directory;
        }
        if (node && node.file) return candidates[i];
      }
      for (var key in t) {
        if (fallbackExt.test(key) && t[key] && t[key].file) return key;
      }
      return null;
    }
    var goCandidates = ['main.go', 'cmd/main.go', 'src/main.go'];
    var goEntry = firstFile(tree, goCandidates, /\.go$/i);
    if (goEntry) {
      return { kind: 'go', command: 'go', args: ['run', goEntry], label: 'go run ' + goEntry, entry: goEntry };
    }
    var rsCandidates = ['main.rs', 'src/main.rs', 'src/bin/main.rs'];
    var rsEntry = firstFile(tree, rsCandidates, /\.rs$/i);
    if (rsEntry) {
      return { kind: 'rust', command: 'rustc', args: [rsEntry], label: 'rustc ' + rsEntry, entry: rsEntry };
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

  // ---- node_modules 反向同步：容器 → 本地工作区 → 下次启动挂回容器 ----
  // WebContainer 的 FS 是内存态，刷新页面就没了。npm install 从 CDN 拉 47MB
  // 依赖每次都要几十秒。这里把容器里装好的 node_modules 以二进制写回用户
  // 打开的本地文件夹，启动时若 package.json 依赖签名没变就整棵挂回容器。
  var DEPS_DIR = 'node_modules';
  var DEPS_MANIFEST = '.ftc-deps-manifest.json';
  var DEPS_VERSION = 2;
  var DEPS_MAX_FILES = 20000;
  var DEPS_MAX_FILE = 128 * 1024 * 1024;
  var DEPS_MAX_TOTAL = 1024 * 1024 * 1024;
  var depsCacheKey = '';
  var depsRestorePromise = null;

  function hashText(text) {
    var h = 2166136261 >>> 0;
    var s = String(text || '');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  // 多根工作区里只有含 package.json 的根是项目本体，依赖必须写回这个根。
  function currentMainHandle() {
    return currentWorkspaceNames().then(function (names) {
      return readAllHandles().then(function (dirs) {
        var active = activeHandles(dirs, names);
        if (!active.length) return null;
        return Promise.all(active.map(function (d) {
          return d.handle.getFileHandle('package.json').then(function () { return d; })
            .catch(function () { return null; });
        })).then(function (list) {
          return list.filter(Boolean)[0] || active[0];
        });
      });
    });
  }

  function readHandleText(handle, name) {
    return handle.getFileHandle(name).then(function (h) { return h.getFile(); })
      .then(function (f) { return f.text(); }).catch(function () { return ''; });
  }

  // 签名只看真正影响依赖树的字段，scripts 改动不该让 47MB 缓存失效。
  function depsSignature(handle) {
    return readHandleText(handle, 'package.json').then(function (pkgText) {
      return readHandleText(handle, 'package-lock.json').then(function (lockText) {
        var deps;
        try {
          var p = JSON.parse(pkgText);
          deps = {
            dependencies: p.dependencies || {},
            devDependencies: p.devDependencies || {},
            optionalDependencies: p.optionalDependencies || {}
          };
        } catch (e) { deps = { raw: pkgText }; }
        return hashText(JSON.stringify(deps) + '\n' + lockText);
      });
    });
  }

  function walkContainerDepsLegacy(fs, onProgress) {
    var files = [];
    var stats = { files: 0, bytes: 0, symlinks: 0, skipped: 0 };
    function walk(dir, rel) {
      return fs.readdir(dir, { withFileTypes: true, encoding: 'utf8' }).then(function (entries) {
        var jobs = [];
        entries.forEach(function (e) {
          var name = e.name;
          var p = (dir === '/' ? '' : dir) + '/' + name;
          var r = rel ? rel + '/' + name : name;
          var isDir = typeof e.isDirectory === 'function' && e.isDirectory();
          if (isDir) {
            if (stats.files < DEPS_MAX_FILES) jobs.push(walk(p, r));
            return;
          }
          if (stats.files >= DEPS_MAX_FILES || stats.bytes >= DEPS_MAX_TOTAL) return;
          jobs.push(fs.readFile(p).then(function (data) {
            var buf = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
            if (buf.byteLength > DEPS_MAX_FILE) { stats.skipped++; return; }
            stats.files++;
            stats.bytes += buf.byteLength;
            files.push({ path: r, bytes: buf });
          }).catch(function () { stats.skipped++; }));
        });
        return Promise.all(jobs);
      }).catch(function () {});
    }
    return walk('/' + DEPS_DIR, '').then(function () {
      return { files: files, links: [], stats: stats };
    });
  }

  function flattenExportedTree(tree, prefix, files, links, stats, onProgress) {
    if (!tree) return;
    Object.keys(tree).forEach(function (name) {
      var node = tree[name];
      var path = prefix ? prefix + '/' + name : name;
      if (node && node.directory) {
        flattenExportedTree(node.directory, path, files, links, stats, onProgress);
        return;
      }
      if (!node || !node.file) return;
      if (node.file.symlink != null) {
        links.push({ path: path, target: node.file.symlink });
        stats.symlinks++;
        return;
      }
      if (stats.files >= DEPS_MAX_FILES || stats.bytes >= DEPS_MAX_TOTAL) return;
      var contents = node.file.contents;
      var buf = contents instanceof Uint8Array ? contents
        : new TextEncoder().encode(String(contents == null ? '' : contents));
      if (buf.byteLength > DEPS_MAX_FILE) { stats.skipped++; return; }
      stats.files++;
      stats.bytes += buf.byteLength;
      files.push({ path: path, bytes: buf });
      if (onProgress && stats.files % 100 === 0) onProgress(stats);
    });
  }

  function walkContainerDeps(wc, onProgress) {
    if (!wc || !wc.export) {
      return Promise.resolve({ files: [], links: [], stats: { files: 0, bytes: 0 } });
    }
    // WebContainer.export() 一次跨边界调用就拿到整棵文件树（含符号链接），
    // 比宿主逐文件 fs.readFile 或容器 Node 打包都快得多。
    return wc.export(DEPS_DIR).then(function (tree) {
      var files = [], links = [];
      var stats = { files: 0, bytes: 0, symlinks: 0, skipped: 0 };
      flattenExportedTree(tree, '', files, links, stats, onProgress);
      return { files: files, links: links, stats: stats };
    }).catch(function () {
      return walkContainerDepsLegacy(wc.fs, onProgress);
    });
  }

  // WebContainer 的 fs.readdir 不暴露 isSymbolicLink()，npm install 生成的
  // node_modules/.bin/* 会被当成普通文件读回，写回本地再挂回容器时就丢了
  // 可执行位，npm run dev 直接报 "jsh: permission denied: vite"。
  // 这里从各包的 package.json#bin 反推出 .bin 符号链接，缓存里只存链接元信息，
  // 挂回时用 WebContainer 的 symlink 节点重建，再 chmod 目标文件恢复执行位。
  function resolveLinkTarget(linkPath, target) {
    var parts = linkPath.split('/');
    parts.pop();
    String(target || '').split('/').forEach(function (p) {
      if (!p || p === '.') return;
      if (p === '..') { if (parts.length) parts.pop(); return; }
      parts.push(p);
    });
    return parts.join('/');
  }

  function analyzeDepsLinks(files, containerLinks, allowMissingBinFile) {
    var byPath = Object.create(null);
    files.forEach(function (f) { byPath[f.path] = f; });
    var links = [];
    var executables = [];
    var skip = Object.create(null);
    (containerLinks || []).forEach(function (l) {
      if (!l || !l.path) return;
      skip[l.path] = true;
      links.push({ path: l.path, target: l.target });
      executables.push(DEPS_DIR + '/' + resolveLinkTarget(l.path, l.target));
    });
    var decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
    files.forEach(function (f) {
      if (!/^(?:@[^/]+\/[^/]+\/|[^/]+\/)package\.json$/.test(f.path)) return;
      var txt = decoder ? decoder.decode(f.bytes) : String.fromCharCode.apply(null, f.bytes);
      var pkg;
      try { pkg = JSON.parse(txt); } catch (e) { return; }
      var bin = pkg && pkg.bin;
      if (!bin) return;
      var bins = typeof bin === 'string' ? {} : bin;
      if (typeof bin === 'string') {
        var nm = String(pkg.name || '').split('/').pop();
        if (nm) bins[nm] = bin;
      }
      var pkgDir = f.path.slice(0, -'/package.json'.length);
      Object.keys(bins).forEach(function (name) {
        var target = String(bins[name] || '').replace(/^\.?\//, '');
        if (!name || !target || /[/\\]/.test(name)) return;
        var linkPath = '.bin/' + name;
        var rel = '../' + pkgDir + '/' + target;
        // 写回本地时 .bin 链接不落文件，只建目录。所以恢复场景不能要求
        // byPath[linkPath] 存在，只要包的 package.json#bin 声明了就重建链接。
        if (skip[linkPath]) return;
        if (!allowMissingBinFile && !byPath[linkPath]) return;
        skip[linkPath] = true;
        links.push({ path: linkPath, target: rel });
        executables.push(DEPS_DIR + '/' + pkgDir + '/' + target);
      });
    });
    return { links: links, executables: executables, skip: skip };
  }

  function chmodDeps(wc, paths) {
    paths = (paths || []).filter(function (p, i, a) { return p && a.indexOf(p) === i; });
    if (!paths.length || !wc || !wc.spawn) return Promise.resolve(0);
    var batch = 40;
    var done = 0;
    var chain = Promise.resolve();
    for (var i = 0; i < paths.length; i += batch) {
      (function (chunk) {
        chain = chain.then(function () {
          return wc.spawn('chmod', ['+x'].concat(chunk), { output: false }).then(function (p) {
            return p.exit;
          }).then(function (code) {
            if (code === 0) done += chunk.length;
          }).catch(function () {});
        });
      })(paths.slice(i, i + batch));
    }
    return chain.then(function () { return done; });
  }

  function writeDepsTree(rootHandle, files, onProgress, links) {
    var dirs = Object.create(null);
    function addParentDirs(path) {
      var parts = path.split('/');
      parts.pop();
      var cur = '';
      parts.forEach(function (part) {
        cur = cur ? cur + '/' + part : part;
        dirs[cur] = true;
      });
    }
    files.forEach(function (f) { addParentDirs(f.path); });
    (links || []).forEach(function (l) { addParentDirs(l.path); });
    var paths = Object.keys(dirs);
    var dirHandles = Object.create(null);
    var levels = [];
    paths.forEach(function (path) {
      var depth = path.split('/').length;
      if (!levels[depth]) levels[depth] = [];
      levels[depth].push(path);
    });
    // 同一层目录之间无依赖，按层并行创建；不同层串行保证父目录先就绪。
    var chain = Promise.resolve();
    levels.forEach(function (level) {
      if (!level) return;
      chain = chain.then(function () {
        return Promise.all(level.map(function (path) {
          var cut = path.lastIndexOf('/');
          var parent = cut < 0 ? rootHandle : dirHandles[path.slice(0, cut)];
          return parent.getDirectoryHandle(path.slice(cut + 1), { create: true })
            .then(function (h) { dirHandles[path] = h; });
        }));
      });
    });
    return chain.then(function () {
      // File System Access API 的单文件写入是异步 I/O，串行写 700+ 文件非常慢。
      // 限制并发数，避免一次性打开过多 writable 把浏览器拖垮。
      var concurrency = 12;
      var cursor = 0;
      var done = 0;
      function worker() {
        if (cursor >= files.length) return Promise.resolve();
        var f = files[cursor++];
        var cut = f.path.lastIndexOf('/');
        var parent = cut < 0 ? rootHandle : dirHandles[f.path.slice(0, cut)];
        var name = cut < 0 ? f.path : f.path.slice(cut + 1);
        return parent.getFileHandle(name, { create: true }).then(function (fh) {
          return fh.createWritable();
        }).then(function (w) {
          return w.write(f.bytes).then(function () { return w.close(); });
        }).catch(function () { /* 单个文件失败不阻断整批 */ }).then(function () {
          done++;
          if (onProgress && done % 100 === 0) onProgress({ files: done, total: files.length });
          return worker();
        });
      }
      var workers = [];
      for (var i = 0; i < Math.min(concurrency, files.length); i++) workers.push(worker());
      return Promise.all(workers);
    });
  }

  function saveDepsToWorkspace(wc, opts) {
    opts = opts || {};
    if (!wc || !wc.fs) return Promise.reject(new Error('运行时未就绪'));
    var rootHandle = null;
    var sig = '';
    var cacheState = '';
    var started = Date.now();
    var readMs = 0, deleteMs = 0, writeMs = 0;
    return currentMainHandle().then(function (d) {
      if (!d) throw new Error('没有打开的工作区文件夹，无法保存 node_modules');
      rootHandle = d.handle;
      if (!rootHandle.queryPermission) return null;
      return rootHandle.queryPermission({ mode: 'readwrite' }).catch(function () { return null; });
    }).then(function (perm) {
      if (perm === 'denied') throw new Error('工作区目录没有写权限。请 File > Open Folder 重新选择并授权。');
      // 本地已经有真实 npm install 装的 node_modules 时不要覆盖：那里面是
      // win32-x64 的 native 二进制，被容器的 WASM 版覆盖会毁掉本机开发环境。
      // 只有带我们 manifest 的目录（说明是缓存）或显式 force 才允许重写。
      if (!opts.force) {
        return rootHandle.getDirectoryHandle(DEPS_DIR).then(function () {
          return rootHandle.getFileHandle(DEPS_MANIFEST).then(function () { return 'managed'; })
            .catch(function () { return 'foreign'; });
        }).catch(function () { return 'none'; });
      }
      return 'force';
    }).then(function (state) {
      cacheState = state;
      if (state === 'foreign') {
        throw new Error('本地 node_modules 已存在且不是本工具缓存，为保护本机依赖未覆盖。确认后可在终端执行 ftc-deps-save --force。');
      }
      return depsSignature(rootHandle);
    }).then(function (s) {
      sig = s;
      // 依赖签名没变说明本地缓存就是这次 npm install 的结果，直接复用，
      // 不再删除重写几百个文件。这是复制慢的最大来源。
      // 但 manifest 签名匹配不代表实体还在：僵尸缓存（manifest 在、node_modules
      // 实体被删）如果在这里 skip，就永远无法自愈。必须确认磁盘目录非空。
      if (cacheState === 'managed' && !opts.force) {
        return rootHandle.getFileHandle(DEPS_MANIFEST).then(function (h) { return h.getFile(); })
          .then(function (f) { return f.text(); }).then(function (t) { return JSON.parse(t); })
          .then(function (meta) {
            if (!meta || meta.version !== DEPS_VERSION || meta.signature !== sig) return null;
            return rootHandle.getDirectoryHandle(DEPS_DIR).then(function (dir) {
              return dir.entries().next().then(function (r) {
                return r.done ? null : { skip: true, meta: meta };
              });
            }).catch(function () { return null; });
          }).catch(function () { return null; });
      }
      return null;
    }).then(function (fresh) {
      if (fresh && fresh.skip) {
        return {
          saved: true, skipped: true, root: rootHandle.name,
          files: fresh.meta.files, bytes: fresh.meta.bytes,
          links: (fresh.meta.links || []).length, signature: sig,
          ms: Date.now() - started
        };
      }
      return walkContainerDeps(wc, opts.onProgress).then(function (res) {
        readMs = Date.now() - started;
        return res;
      });
    }).then(function (res) {
      if (res.skipped) return res;
      if (!res.files.length) throw new Error('容器里没有 node_modules，先执行 npm install');
      var linkInfo = analyzeDepsLinks(res.files, res.links);
      var writeFiles = res.files.filter(function (f) { return !linkInfo.skip[f.path]; });
      var dirHandle = null;
      var deleteStart = Date.now();
      // 先删旧缓存再写，避免改版本后残留旧文件。manifest 最后写，
      // 中途失败不会留下"看起来有效"的缓存。
      return rootHandle.removeEntry(DEPS_DIR, { recursive: true }).catch(function () {})
        .then(function () {
          deleteMs = Date.now() - deleteStart;
          return rootHandle.getDirectoryHandle(DEPS_DIR, { create: true });
        })
        .then(function (dir) {
          dirHandle = dir;
          var writeStart = Date.now();
          return writeDepsTree(dir, writeFiles, opts.onProgress, linkInfo.links).then(function () {
            writeMs = Date.now() - writeStart;
          });
        })
        .then(function () {
          var meta = {
            version: DEPS_VERSION, signature: sig, files: writeFiles.length,
            bytes: res.stats.bytes, symlinks: linkInfo.links.length,
            links: linkInfo.links, executables: linkInfo.executables,
            ms: Date.now() - started, readMs: readMs, deleteMs: deleteMs, writeMs: writeMs,
            at: Date.now()
          };
          return rootHandle.getFileHandle(DEPS_MANIFEST, { create: true }).then(function (h) {
            return h.createWritable();
          }).then(function (w) {
            return w.write(JSON.stringify(meta, null, 2)).then(function () { return w.close(); });
          }).then(function () {
            depsCacheKey = '';
            return {
              saved: true, root: rootHandle.name, files: writeFiles.length,
              links: linkInfo.links.length, bytes: res.stats.bytes, signature: sig,
              ms: Date.now() - started, readMs: readMs, deleteMs: deleteMs, writeMs: writeMs
            };
          });
        });
    }).catch(function (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
        throw new Error('浏览器拒绝写入工作区目录。请 File > Open Folder 重新选择并授权。');
      }
      throw e;
    });
  }

  function readHandleDeps(dirHandle, onProgress) {
    var files = [];
    var stats = { files: 0, bytes: 0, skipped: 0 };
    function walk(dir, rel) {
      return new Promise(function (resolve, reject) {
        var iter = dir.entries ? dir.entries() : null;
        if (!iter) { resolve(); return; }
        function next() {
          iter.next().then(function (r) {
            if (r.done) { resolve(); return; }
            var name = r.value[0];
            var h = r.value[1];
            var p = rel ? rel + '/' + name : name;
            if (h.kind === 'directory') {
              if (stats.files < DEPS_MAX_FILES) walk(h, p).then(next, next);
              else next();
              return;
            }
            if (stats.files >= DEPS_MAX_FILES || stats.bytes >= DEPS_MAX_TOTAL) { next(); return; }
            h.getFile().then(function (f) {
              if (f.size > DEPS_MAX_FILE) { stats.skipped++; return null; }
              return f.arrayBuffer();
            }).then(function (buf) {
              if (buf) {
                files.push({ path: p, bytes: new Uint8Array(buf) });
                stats.files++;
                stats.bytes += buf.byteLength;
              }
              if (onProgress && stats.files % 100 === 0) onProgress(stats);
              next();
            }).catch(function () { stats.skipped++; next(); });
          }).catch(reject);
        }
        next();
      });
    }
    return dirHandle.getDirectoryHandle(DEPS_DIR).then(function (dir) {
      return walk(dir, '');
    }).catch(function (e) {
      if (e && e.name === 'NotFoundError') return null;
      throw e;
    }).then(function (r) { return r || { files: files, stats: stats }; });
  }

  function treeFromDeps(files, links) {
    var tree = {};
    files.forEach(function (f) {
      var parts = f.path.split('/');
      var node = tree;
      for (var i = 0; i < parts.length - 1; i++) {
        if (!node[parts[i]]) node[parts[i]] = { directory: {} };
        node = node[parts[i]].directory;
      }
      node[parts[parts.length - 1]] = { file: { contents: f.bytes } };
    });
    (links || []).forEach(function (l) {
      var parts = l.path.split('/');
      var node = tree;
      for (var i = 0; i < parts.length - 1; i++) {
        if (!node[parts[i]]) node[parts[i]] = { directory: {} };
        node = node[parts[i]].directory;
      }
      node[parts[parts.length - 1]] = { file: { symlink: l.target } };
    });
    return tree;
  }

  function restoreDepsToWorkspace(wc, opts) {
    opts = opts || {};
    if (!wc || !wc.fs) return Promise.reject(new Error('运行时未就绪'));
    var key = workspaceKey();
    if (depsCacheKey === key && !opts.force) {
      return Promise.resolve({ restored: false, reason: 'already', signature: '' });
    }
    if (depsRestorePromise) return depsRestorePromise;
    var rootHandle = null;
    var sig = '';
    var depsMeta = null;
    depsRestorePromise = currentMainHandle().then(function (d) {
      if (!d) return { restored: false, reason: 'no-workspace' };
      rootHandle = d.handle;
      return depsSignature(rootHandle);
    }).then(function (s) {
      if (!rootHandle) return { restored: false, reason: 'no-workspace' };
      sig = s;
      return rootHandle.getFileHandle(DEPS_MANIFEST).then(function (h) { return h.getFile(); })
        .then(function (f) { return f.text(); }).then(function (t) { return JSON.parse(t); })
        .catch(function () { return null; });
    }).then(function (meta) {
      if (!rootHandle) return { restored: false, reason: 'no-workspace' };
      depsMeta = meta;
      // v1 缓存（VERSION 1）是升级前写的：只有 files/bytes，没有 links/executables，
      // 但 node_modules 实体文件都在。恢复时 readHandleDeps 直接读磁盘真实文件，
      // analyzeDepsLinks 又能从各包 package.json#bin 反推 .bin 符号链接，
      // 所以 v1 缓存完全能按 v2 逻辑挂回容器，不必让用户白等一次 npm install。
      // 只认 1 和当前版本；更早或更晚的版本仍判 no-cache。
      if (!meta || (meta.version !== 1 && meta.version !== DEPS_VERSION)) {
        return { restored: false, reason: 'no-cache', signature: sig };
      }
      if (meta.signature !== sig) {
        return { restored: false, reason: 'stale', signature: sig, cached: meta.signature };
      }
      if (!opts.force) {
        return wc.fs.readdir('/' + DEPS_DIR, { encoding: 'utf8' }).then(function (names) {
          return names.length ? { restored: false, reason: 'present', signature: sig } : null;
        }).catch(function () { return null; });
      }
      return null;
    }).then(function (early) {
      if (early) return early;
      return readHandleDeps(rootHandle, opts.onProgress).then(function (res) {
        if (!res.files.length) {
          // 僵尸缓存：manifest 在、node_modules 实体被删（或从未写成功）。
          // 不清理的话，每次启动都要重新读一遍 manifest 再判 empty-cache，
          // 且 doInstallDeps 会误以为「本地有缓存」而跳过写回。直接删掉，
          // 让状态回到干净的 no-cache，装完后强制写回一次自愈。
          try { rootHandle.removeEntry(DEPS_MANIFEST).catch(function () {}); } catch (e) {}
          depsCacheKey = '';
          return { restored: false, reason: 'empty-cache', signature: sig };
        }
        // 不盲信 manifest 的 links/executables：v1 缓存根本没有这两个字段，
        // 而且磁盘文件才是真实来源。从磁盘上的各包 package.json#bin 反推链接，
        // 既能复活 v1 缓存，也避免 manifest 与磁盘不一致时 .bin 变普通文件。
        // v2 manifest 里已经记了链接，优先用它（target 最准确）；v1 没有则从
        // 磁盘上的包 package.json#bin 反推。两者都允许 .bin 目录里没有实体文件。
        var linkInfo = analyzeDepsLinks(res.files,
          depsMeta && depsMeta.links, true);
        var writeFiles = res.files.filter(function (f) { return !linkInfo.skip[f.path]; });
        return wc.mount({ node_modules: { directory: treeFromDeps(writeFiles, linkInfo.links) } })
          .then(function () {
            return chmodDeps(wc, linkInfo.executables).then(function (chmodded) {
              depsCacheKey = key;
              return {
                restored: true, root: rootHandle.name, files: writeFiles.length,
                bytes: res.stats.bytes, signature: sig, chmodded: chmodded,
                links: linkInfo.links.length
              };
            });
          });
      });
    }).catch(function (e) {
      return { restored: false, reason: 'error', error: String((e && e.message) || e), signature: sig };
    }).then(function (r) {
      depsRestorePromise = null;
      return r;
    });
    return depsRestorePromise;
  }

  function depsInfo() {
    return currentMainHandle().then(function (d) {
      if (!d) return null;
      return depsSignature(d.handle).then(function (sig) {
        return d.handle.getFileHandle(DEPS_MANIFEST).then(function (h) { return h.getFile(); })
          .then(function (f) { return f.text(); }).then(function (t) {
            var meta = JSON.parse(t);
            // manifest 签名对了还不够，node_modules 实体必须在且非空。
            // 僵尸缓存（manifest 在、实体被删）必须报 fresh:false 才触发重写。
            return d.handle.getDirectoryHandle(DEPS_DIR).then(function (dir) {
              return dir.entries().next().then(function (r) {
                var hasEntities = !r.done;
                return {
                  root: d.handle.name, signature: sig, meta: meta, hasEntities: hasEntities,
                  fresh: hasEntities && meta.signature === sig &&
                    (meta.version === 1 || meta.version === DEPS_VERSION)
                };
              });
            }).catch(function () {
              return { root: d.handle.name, signature: sig, meta: meta, hasEntities: false, fresh: false };
            });
          }).catch(function () {
            return { root: d.handle.name, signature: sig, meta: null, hasEntities: false, fresh: false };
          });
      });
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
    saveDepsToWorkspace: saveDepsToWorkspace,
    restoreDepsToWorkspace: restoreDepsToWorkspace,
    depsInfo: depsInfo,
    currentMainHandle: currentMainHandle,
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
