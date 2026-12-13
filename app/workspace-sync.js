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
    return readAllHandles().then(function (dirs) {
      if (!dirs.length) { treeCache = null; return null; }
      var stats = { files: 0 };
      // 历史目录句柄里可能混着早已删掉/换位置的旧文件夹。任何一个失败就
      // 抛错会让"重新选的文件夹"也跟着用不了 —— 逐个隔离，坏的跳过。
      return Promise.all(dirs.map(function (d) {
        var rootName = d.name.replace(/[\\/]/g, '_') || 'workspace';
        return walkDir(d.handle, '', stats).then(function (tree) {
          return { root: rootName, tree: tree };
        }).catch(function () { return null; });
      })).then(function (all) {
        var parts = all.filter(Boolean);
        if (!parts.length) {
          treeCache = null;
          throw new Error('存的所有目录句柄都已失效。请在 VS Code 里 File > Close Folder，再 File > Open Folder 重新选择该文件夹。');
        }
        // 单文件夹直接挂到根；多文件夹各自一个子目录，避免 package.json 冲突。
        var merged = {};
        if (parts.length === 1) {
          merged = parts[0].tree;
        } else {
          parts.forEach(function (p) { merged[p.root] = { directory: p.tree }; });
        }
        treeCache = { tree: merged, roots: parts.map(function (p) { return p.root; }), files: stats.files, at: Date.now() };
        lastSync = Date.now();
        return treeCache;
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

  function syncTo(wc) {
    if (!wc || !wc.fs) return Promise.resolve(null);
    return scan().then(function (info) {
      if (!info || !Object.keys(info.tree).length) return null;
      return wc.mount(info.tree).then(function () { return info; });
    });
  }

  window.FTCWorkspaceSync = {
    scan: scan,
    syncTo: syncTo,
    detectEntry: detectEntry,
    detectRun: detectRun,
    get tree() { return treeCache; },
    get lastSync() { return lastSync; },
    get fileCount() { return treeCache ? treeCache.files : 0; }
  };
})();
