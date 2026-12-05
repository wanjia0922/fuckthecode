// 生成 workbench.js：照 @vscode/test-web 的 ESM 启动逻辑调用 create()
// 用法: node make-workbench-entry.mjs <输出路径> <internal.js 完整 URL> <callbackRoute>
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const out = process.argv[2];
const internalUrl = process.argv[3];
if (!out || !internalUrl) {
  console.error('用法: node make-workbench-entry.mjs <输出> <internal.js URL>');
  process.exit(1);
}

const code = `import { create, Emitter, URI } from ${JSON.stringify(internalUrl)};

class WorkspaceProvider {
  static create(config) {
    let workspace;
    let found = false;
    const query = new URL(location.href).searchParams;
    query.forEach((value, key) => {
      if (key === 'folder') { workspace = { folderUri: URI.parse(value) }; found = true; }
      else if (key === 'workspace') { workspace = { workspaceUri: URI.parse(value) }; found = true; }
      else if (key === 'ew') { workspace = undefined; found = true; }
    });
    if (!found) {
      if (config.folderUri) { workspace = { folderUri: URI.revive(config.folderUri) }; }
      else if (config.workspaceUri) { workspace = { workspaceUri: URI.revive(config.workspaceUri) }; }
    }
    return new WorkspaceProvider(workspace);
  }
  constructor(workspace) { this.workspace = workspace; this.trusted = true; }
  async open(workspace, options) {
    let url = location.origin + location.pathname;
    if (!workspace) url += '?ew=true';
    else if ('folderUri' in workspace) url += '?folder=' + encodeURIComponent(workspace.folderUri.toString(true));
    else if ('workspaceUri' in workspace) url += '?workspace=' + encodeURIComponent(workspace.workspaceUri.toString(true));
    if (options && options.payload) url += '&payload=' + encodeURIComponent(JSON.stringify(options.payload));
    if (options && options.reuse) { location.href = url; return true; }
    return !!window.open(url);
  }
}

class UrlCallbackProvider {
  constructor(route) { this.route = route; this.emitter = new Emitter(); this.onCallback = this.emitter.event; }
  create(options) {
    const id = Date.now() + '-' + Math.random().toString(36).slice(2);
    const params = new URLSearchParams();
    if (options.scheme) params.set('vscode-scheme', options.scheme);
    if (options.authority) params.set('vscode-authority', options.authority);
    if (options.path) params.set('vscode-path', options.path);
    const key = 'vscode-web.url-callbacks[' + id + ']';
    localStorage.removeItem(key);
    window.addEventListener('storage', (e) => {
      if (e.key !== key || !e.newValue) return;
      try { this.emitter.fire(URI.revive(JSON.parse(e.newValue))); } catch (_) {}
      localStorage.removeItem(key);
    });
    return URI.parse(location.href).with({ path: this.route, query: params.toString() });
  }
}

(function () {
  const el = document.getElementById('vscode-workbench-web-configuration');
  if (!el) throw new Error('Missing web configuration element');
  const config = JSON.parse(el.getAttribute('data-settings'));
  const fallback = document.getElementById('vscode-startup-fallback');
  if (fallback) fallback.remove();
  const container = document.body;
  create(container, {
    ...config,
    workspaceProvider: WorkspaceProvider.create(config),
    urlCallbackProvider: new UrlCallbackProvider('/callback')
  });
})();
`;

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, code, 'utf8');
console.log('生成:', out);
