import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const argv = new Set(process.argv.slice(2));

// 默认从微软 CDN 下载官方预编译的 VS Code Web 静态产物（约 68MB，几分钟）。
// --from-source 走源码编译（要 clone 几百 MB 源码 + pnpm install + compile-web）。
const FROM_SOURCE = argv.has('--from-source');

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`失败: ${cmd} (${r.status})`);
}

console.log('===== FuckTheCode 一键构建 =====');

if (!FROM_SOURCE) {
  console.log('模式: 官方预编译产物（推荐）');
  // 资源 URL 必须在构建时写死（浏览器解析到 <script src> 就立即请求，运行时补丁来不及）。
  // 端口与 scripts/serve.mjs 保持一致：改了 PORT 就必须重新构建。
  const PORT = process.env.PORT || '30080';
  const BASE_URL = process.env.FTC_BASE_URL || `http://127.0.0.1:${PORT}/vscode`;
  console.log('\n重要：产物里的资源 URL 在构建时写死。');
  console.log('本次部署基准: ' + BASE_URL + '  (PORT=' + PORT + ')');
  console.log('换域名/端口时设置 FTC_BASE_URL 或 PORT，例如:');
  console.log('  FTC_BASE_URL=https://your.domain/vscode node scripts/build-all.mjs\n');
  run(process.execPath, [join(__dirname, 'install-web.mjs')], {
    cwd: ROOT,
    env: { ...process.env, FTC_BASE_URL: BASE_URL }
  });
} else {
  console.log('模式: 从源码编译（慢，需要 GitHub 访问）');
  // 源码编译后 manifest 生成逻辑与预编译一致，统一调用 install-web 的渲染部分
  throw new Error('--from-source 暂不可用：请改用默认的预编译产物模式。\n' +
    '源码编译需要 clone 几百 MB 且 GitHub 在国内很慢，预编译产物功能完全相同。');
}

console.log('\n===== 打包 PWA 外壳 =====');
run(process.execPath, [join(__dirname, 'build-pwa.mjs')], { cwd: ROOT });

console.log('\n全部完成。静态托管 web/ 目录。');
console.log('本地启动（必须带头，见下）: node scripts/serve.mjs');
console.log('访问: http://127.0.0.1:' + (process.env.PORT || '30080') + '/');
console.log('\n注意：必须用 scripts/serve.mjs（或等价配置了 COOP/COEP 的服务器）。');
console.log('VS Code Web 的扩展宿主 / tsserver 语言服务需要 crossOriginIsolated，');
console.log('python -m http.server 不带这些头，会导致 JS/TS 语法提示与跳转失效。');
