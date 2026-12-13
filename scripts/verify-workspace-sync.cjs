/* 回归：工作区文件夹同步到 WebContainer 并按入口运行。
 *
 * 覆盖两点：
 *  1) 扫描 IndexedDB 里的 FileSystemDirectoryHandle，展开整棵文件树，识别入口；
 *  2) 编辑文件后重新运行，容器里拿到的是最新内容（同步有效）。
 */
const { chromium } = require('playwright-core');

const ORIGIN = process.env.FTC_ORIGIN || 'http://127.0.0.1:30080';
const MOD = ORIGIN + '/vscode/out/vs/workbench/workbench.web.main.internal.js';

async function makeProject(page, name, indexSource) {
  await page.evaluate(async ({ name, indexSource }) => {
    const root = await navigator.storage.getDirectory();
    const proj = await root.getDirectoryHandle(name, { create: true });
    const files = {
      'package.json': JSON.stringify({ name: 'e2e', type: 'module', scripts: { start: 'node index.js' } }),
      'index.js': indexSource,
      'lib.js': 'export function greet(n){ return "Hello " + n; }',
      'notes.md': '# e2e'
    };
    for (const [n, c] of Object.entries(files)) {
      const h = await proj.getFileHandle(n, { create: true });
      const w = await h.createWritable();
      await w.write(c);
      await w.close();
    }
    window.showDirectoryPicker = async () => proj;
    window.__testProject = name;
  }, { name, indexSource });
  await page.evaluate(async mod => {
    const m = await import(mod);
    await m.commands.executeCommand('workbench.action.addRootFolder');
  }, MOD);
  await page.waitForTimeout(9000);
}

async function makeParentAndChild(page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const parent = await root.getDirectoryHandle('SYNC_PARENT_E2E', { create: true });
    // 父目录树里放一个同名子目录，复现浏览器扁平化句柄下 Temp/demo 都注册成根。
    await parent.getDirectoryHandle('SYNC_CHILD_E2E', { create: true });
    // 真正的子项目作为独立句柄注册，package.json 在它自己的根。
    const child = await root.getDirectoryHandle('SYNC_CHILD_E2E', { create: true });
    async function put(dir, name, text) {
      const h = await dir.getFileHandle(name, { create: true });
      const w = await h.createWritable();
      await w.write(text);
      await w.close();
    }
    await put(parent, 'notes.md', '# parent');
    await put(child, 'package.json', JSON.stringify({
      name: 'child', type: 'module', scripts: { dev: 'node dev-server.js' }
    }));
    // 长驻 dev server 不依赖外部依赖安装，用来验证重复点运行不会起第二个实例。
    await put(child, 'dev-server.js', [
      "import http from 'node:http';",
      "http.createServer((q,r)=>r.end('child dev server')).listen(5173,'0.0.0.0');",
      'setInterval(()=>{},1000);'
    ].join('\n'));
    await put(child, 'index.html', '<html></html>');
    // addRootFolder 会触发 workbench 重载，picker 必须每次重载后重新打补丁。
    window.showDirectoryPicker = async () => parent;
  });
  await page.evaluate(async m => {
    const api = await import(m);
    await api.commands.executeCommand('workbench.action.addRootFolder');
  }, MOD);
  await page.waitForTimeout(9000);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const child = await root.getDirectoryHandle('SYNC_CHILD_E2E', { create: true });
    window.showDirectoryPicker = async () => child;
  });
  await page.evaluate(async m => {
    const api = await import(m);
    await api.commands.executeCommand('workbench.action.addRootFolder');
  }, MOD);
  await page.waitForTimeout(9000);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({
    serviceWorkers: 'allow', permissions: ['clipboard-read', 'clipboard-write']
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 200)));
  let pass = 0, fail = 0;
  function check(label, ok, detail) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  -> ' + detail : ''));
    ok ? pass++ : fail++;
  }

  try {
    await page.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(16000);
    check('同步模块已加载', await page.evaluate(() => typeof window.FTCWorkspaceSync === 'object'));

    await makeProject(page, 'SYNC_E2E_PROJECT',
      'import { greet } from "./lib.js"; console.log("SYNC_OK", greet("World"));');

    let autoMounted = true;
    try {
      await page.waitForFunction(async () => {
        const inst = window.FTCTerminal && window.FTCTerminal.instance;
        if (!inst || !inst.fs) return false;
        try {
          const raw = await inst.fs.readFile('package.json');
          const text = raw instanceof Uint8Array ? new TextDecoder().decode(raw) : String(raw);
          return JSON.parse(text).name === 'e2e';
        } catch (e) { return false; }
      }, null, { timeout: 180000 });
    } catch (e) { autoMounted = false; }
    check('页面加载后自动同步 package.json 工作区', autoMounted);

    // 定时器每次检查都不能把缓存当新 mount，更不能重复刷提示。
    const noticeBefore = await page.evaluate(() => window.FTCTerminal.autoSyncNoticeCount || 0);
    await page.waitForTimeout(5000);
    const noticeAfter = await page.evaluate(() => window.FTCTerminal.autoSyncNoticeCount || 0);
    check('自动同步提示不重复刷屏', noticeAfter === noticeBefore,
      noticeBefore + ' -> ' + noticeAfter);

    const scan = await page.evaluate(() =>
      window.FTCWorkspaceSync.scan().then(i => i ? {
        roots: i.roots, files: i.files,
        keys: Object.keys(i.tree).sort(),
        entry: window.FTCWorkspaceSync.detectEntry(i.tree)
      } : null));
    check('工作区文件树已扫描', !!scan && scan.files === 4,
      JSON.stringify(scan && { roots: scan.roots, files: scan.files, keys: scan.keys }));
    check('入口正确识别', !!scan && scan.entry === 'index.js', String(scan && scan.entry));
    const runPlan = await page.evaluate(() =>
      window.FTCWorkspaceSync.detectRun(window.FTCWorkspaceSync.tree.tree));
    check('运行方式识别为 node 入口',
      !!runPlan && runPlan.kind === 'node' && runPlan.entry === 'index.js',
      JSON.stringify(runPlan));

    await page.evaluate(() => window.FTCWebContainer.run());
    await page.waitForFunction(() => window.__ftcWcLastExit !== undefined ||
      window.__ftcWcLastError !== undefined, null, { timeout: 180000 });
    const r1 = await page.evaluate(() => ({
      exit: window.__ftcWcLastExit,
      err: window.__ftcWcLastError,
      out: window.__ftcWcLastOutput || ''
    }));
    check('工作区项目运行成功', r1.exit === 0 && !r1.err, 'exit=' + r1.exit);
    check('import 同项目其它文件正常', /SYNC_OK Hello World/.test(r1.out), r1.out.slice(-140));

    // 修改真实文件，再运行一次，验证同步拿到最新内容
    await page.evaluate(async () => {
      const db = await new Promise(res => {
        const q = indexedDB.open('vscode-web-db', 3);
        q.onsuccess = () => res(q.result);
      });
      const proj = await new Promise(res => {
        const tx = db.transaction('vscode-filehandles-store', 'readonly');
        const q = tx.objectStore('vscode-filehandles-store').get('/SYNC_E2E_PROJECT');
        q.onsuccess = () => res(q.result);
      });
      const h = await proj.getFileHandle('index.js');
      const w = await h.createWritable();
      await w.write('console.log("SYNC_VERSION_TWO");');
      await w.close();
    });
    await page.evaluate(() => { window.__ftcWcLastExit = undefined; window.FTCWebContainer.run(); });
    await page.waitForFunction(() => window.__ftcWcLastExit !== undefined ||
      window.__ftcWcLastError !== undefined, null, { timeout: 180000 });
    const r2 = await page.evaluate(() => window.__ftcWcLastOutput || '');
    check('编辑后重新同步生效', /SYNC_VERSION_TWO/.test(r2), r2.slice(-140));

    // 实时同步：不点运行，直接把编辑器保存后的文件差量写进容器。
    const liveEnabled = await page.evaluate(() =>
      !!(window.FTCWorkspaceSync && window.FTCWorkspaceSync.liveSyncing));
    check('实时差量同步已启用', liveEnabled, String(liveEnabled));
    const live = await page.evaluate(async () => {
      const db = await new Promise(res => {
        const q = indexedDB.open('vscode-web-db', 3);
        q.onsuccess = () => res(q.result);
      });
      const proj = await new Promise(res => {
        const tx = db.transaction('vscode-filehandles-store', 'readonly');
        const q = tx.objectStore('vscode-filehandles-store').get('/SYNC_E2E_PROJECT');
        q.onsuccess = () => res(q.result);
      });
      const h = await proj.getFileHandle('index.js');
      const w = await h.createWritable();
      await w.write('console.log("SYNC_LIVE_OK");');
      await w.close();
      const count = await window.FTCWorkspaceSync.syncChanged(window.FTCTerminal.instance);
      const raw = await window.FTCTerminal.instance.fs.readFile('index.js', 'utf8');
      return { count: count, text: String(raw) };
    });
    check('保存后差量写入容器无需重新运行',
      live.count > 0 && live.text.indexOf('SYNC_LIVE_OK') >= 0,
      JSON.stringify(live));

    // 多句柄场景：父目录 + 子项目都在 IDB/当前工作区里，必须把子项目铺到容器根，
    // 不能把父目录连同子目录一起挂进去（否则 package.json 不在根）。
    // 用全新 context，避免上面单项目用例的句柄留在同一个工作区里干扰断言。
    const nestedCtx = await browser.newContext({ serviceWorkers: 'allow' });
    const nestedPage = await nestedCtx.newPage();
    nestedPage.on('pageerror', e => errors.push('nested: ' + e.message.slice(0, 200)));
    await nestedPage.goto(ORIGIN + '/vscode/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await nestedPage.waitForTimeout(16000);
    await makeParentAndChild(nestedPage);
    const nested = await nestedPage.evaluate(() =>
      window.FTCWorkspaceSync.scan().then(i => i ? {
        roots: i.roots, main: i.main, files: i.files,
        keys: Object.keys(i.tree).sort(),
        plan: window.FTCWorkspaceSync.detectRun(i.tree)
      } : null));
    check('当前工作区包含父目录和子项目',
      !!nested && nested.roots.length === 2 &&
      nested.roots.some(r => /SYNC_PARENT_E2E/i.test(r)) &&
      nested.roots.some(r => /SYNC_CHILD_E2E/i.test(r)),
      JSON.stringify(nested && nested.roots));
    check('含 package.json 的子项目挂到容器根',
      !!nested && nested.keys.indexOf('package.json') >= 0 &&
      nested.keys.indexOf('index.html') >= 0 &&
      !nested.keys.some(k => /SYNC_(PARENT|CHILD)_E2E/i.test(k)),
      JSON.stringify(nested && nested.keys));
    check('子项目识别为 vite 开发服务',
      !!nested && nested.plan && nested.plan.kind === 'server' &&
      nested.plan.label === 'npm run dev', JSON.stringify(nested && nested.plan));
    // 多次点运行按钮不能起第二个 vite（端口冲突后后启的实例无法访问）。
    await nestedPage.evaluate(() => window.FTCWebContainer.run());
    let devStart = null;
    try {
      await nestedPage.waitForFunction(() => window.FTCWebContainer.devServerRunning === true,
        null, { timeout: 180000 });
    } catch (e) {
      devStart = await nestedPage.evaluate(() => ({
        running: window.FTCWebContainer.devServerRunning,
        exit: window.__ftcWcLastExit,
        err: window.__ftcWcLastError,
        out: (window.__ftcWcLastOutput || '').slice(-300)
      }));
    }
    await nestedPage.evaluate(() => window.FTCWebContainer.run());
    const devState = await nestedPage.evaluate(() => ({
      running: window.FTCWebContainer.devServerRunning,
      exit: window.__ftcWcLastExit,
      err: window.__ftcWcLastError,
      out: (window.__ftcWcLastOutput || '').slice(-300)
    }));
    check('重复点运行只保留一个 dev server', !devStart && devState.running === true && devState.exit === 0,
      JSON.stringify(devStart || devState));
    await nestedCtx.close();

    check('无页面致命错误', errors.length === 0, JSON.stringify(errors.slice(0, 2)));
  } finally {
    await browser.close();
  }

  console.log(`\n总计: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
