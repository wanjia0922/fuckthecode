// 打包 GitHub Releases 用的本地部署包。
//
// 产物复用已有的 web/（必须是本地 URL 基准 http://127.0.0.1:30080/vscode）。
// 若 web/ 不存在或基准 URL 不对，先跑：
//   npm run build
//
// 用法：
//   node scripts/pack-release.mjs                    # 输出到 dist/
//   FTC_RELEASE_VERSION=1.1.0 node scripts/pack-release.mjs
//
// 产出：
//   dist/fuckthecode-local-v<version>/        staging 目录
//   dist/fuckthecode-local-v<version>.tar.gz
//   dist/fuckthecode-local-v<version>.zip     （Windows 用 PowerShell，Unix 用 zip 命令）

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const WEB = join(ROOT, 'web');
const RELEASE = join(ROOT, 'release');
const DIST = join(ROOT, 'dist');

const version = (process.env.FTC_RELEASE_VERSION || '').replace(/^v/, '') ||
  JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const name = `fuckthecode-local-v${version}`;
const staging = join(DIST, name);
const isWin = process.platform === 'win32';

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: isWin, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`命令失败: ${cmd} (${r.status})`);
}

console.log('===== FuckTheCode 本地部署包 =====');
console.log(`版本: ${version}`);

// 校验 web/ 产物
if (!existsSync(join(WEB, 'index.html'))) {
  throw new Error('缺少 web/index.html，请先运行 npm run build');
}
if (!existsSync(join(WEB, 'vscode', 'index.html'))) {
  throw new Error('缺少 web/vscode/index.html，请先运行 npm run build');
}
const html = readFileSync(join(WEB, 'vscode', 'index.html'), 'utf8');
if (!html.includes('http://127.0.0.1:30080/vscode')) {
  throw new Error('web/ 产物基准 URL 不是 http://127.0.0.1:30080/vscode。\n' +
    '本地包必须使用本地 URL 构建。请运行：npm run build');
}
console.log('产物校验通过（本地 URL 基准 30080）');

// 组装 staging 目录
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
console.log('复制 web/ ...');
cpSync(WEB, join(staging, 'web'), { recursive: true });

console.log('复制启动器与说明 ...');
for (const f of ['server.mjs', 'server.py', 'start.bat', 'start.sh', 'README.txt']) {
  cpSync(join(RELEASE, f), join(staging, f));
}
writeFileSync(join(staging, 'VERSION'), `fuckthecode-local ${version}\nbuilt: ${new Date().toISOString()}\n`);

// 生成压缩包
process.chdir(DIST);

console.log('生成 .tar.gz ...');
run('tar', ['-czf', `${name}.tar.gz`, name]);

console.log('生成 .zip ...');
if (isWin) {
  // PowerShell 5.1 的 Compress-Archive 对大目录较慢但零依赖
  run('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${name}' -DestinationPath '${name}.zip' -Force`]);
} else {
  run('zip', ['-qr', `${name}.zip`, name]);
}

// 输出摘要
console.log('\n===== 完成 =====');
for (const f of [`${name}.tar.gz`, `${name}.zip`]) {
  const size = statSync(join(DIST, f)).size / 1024 / 1024;
  console.log(`  dist/${f}  (${size.toFixed(1)} MB)`);
}
console.log(`\n上传到 GitHub Releases：`);
console.log(`  gh release create v${version} dist/${name}.tar.gz dist/${name}.zip --generate-notes`);
