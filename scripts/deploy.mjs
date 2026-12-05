// 一键发布到 Cloudflare Workers Static Assets。
//
//   npm run deploy          # 探测域名 -> 用该域名重建产物 -> wrangler deploy
//   npm run deploy:probe    # 只探测并写入 deploy.config.json，不构建不部署
//   node scripts/deploy.mjs --skip-build   # 产物已按目标域名构建过时跳过重建
//   node scripts/deploy.mjs --dry-run      # 只做 wrangler dry-run，不上传
//
// 认证二选一：
//   1) .env 里填 CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID（CI / 一键，推荐）
//   2) npm run cf:login（浏览器 OAuth / 设备授权流，wrangler 自己读本地凭证）
//      此时 deploy.mjs 会复用 wrangler 的 OAuth token 自动探测 workers.dev 域名，
//      并把空的环境变量从 wrangler deploy 的 env 中剔除，避免覆盖 OAuth 凭证。
//
// 注意：产物里的资源 URL 是构建时写死的，所以每次换部署域名都必须重新构建。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const WEB = join(ROOT, 'web');
const CFG_PATH = join(ROOT, 'deploy.config.json');
const WRANGLER_CFG = join(ROOT, 'wrangler.json');
const ENV_PATH = join(ROOT, '.env');

const argv = new Set(process.argv.slice(2));
const PROBE_ONLY = argv.has('--probe');
const SKIP_BUILD = argv.has('--skip-build');
const DRY_RUN = argv.has('--dry-run');

function loadDotEnv() {
  if (!existsSync(ENV_PATH)) return;
  for (const line of readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i < 0) continue;
    const k = s.slice(0, i).trim();
    let v = s.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    // 不覆盖外部已注入的环境变量
    if (v && !process.env[k]) process.env[k] = v;
  }
}

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    cwd: ROOT,
    ...opts
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`命令失败: ${cmd} (exit ${r.status})`);
}

function readJson(p) {
  return JSON.parse(readFileSync(p, 'utf8'));
}

// 读取 wrangler 浏览器/设备登录写下的本地 OAuth 凭证（只取 token，不打印内容）。
function readWranglerOAuthToken() {
  const candidates = [
    join(homedir(), '.wrangler', 'config', 'default.toml'),
    join(process.env.WRANGLER_CONFIG_DIR || homedir(), 'config', 'default.toml')
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const toml = readFileSync(p, 'utf8');
      const m = /^\s*oauth_token\s*=\s*"([^"]+)"/m.exec(toml);
      if (m && m[1]) return m[1];
    } catch (e) { /* ignore */ }
  }
  return null;
}

// 通过 Cloudflare API 查 workers.dev 子域，拼出默认域名。
// 优先用 .env 的 API Token；没有则退回 wrangler 本地 OAuth 凭证。
// 无法探测时返回 null，由用户手动在 deploy.config.json 填 baseUrl。
async function probeWorkersDev() {
  let token = process.env.CLOUDFLARE_API_TOKEN;
  let account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token) {
    const oauth = readWranglerOAuthToken();
    if (oauth) {
      token = oauth;
      console.log('未设置 API Token，改用 wrangler 本地 OAuth 凭证探测域名。');
    }
  }
  if (!token) {
    console.log('未设置 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID，也没有 wrangler 登录凭证，跳过自动探测。');
    return null;
  }
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  try {
    if (!account) {
      const r = await fetch('https://api.cloudflare.com/client/v4/accounts?per_page=1', { headers });
      const j = await r.json();
      if (j.success && Array.isArray(j.result) && j.result[0]) {
        account = j.result[0].id;
        console.log('自动选取 Cloudflare 账号:', account.slice(0, 8) + '...');
      }
    }
    if (!account) {
      console.warn('无法确定 CLOUDFLARE_ACCOUNT_ID，跳过自动探测。');
      return null;
    }
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`, { headers });
    const j = await res.json();
    if (j.success && j.result && j.result.subdomain) return j.result.subdomain;
    console.warn('探测 workers.dev 子域失败:', JSON.stringify(j.errors || j).slice(0, 300));
  } catch (e) {
    console.warn('探测 workers.dev 子域异常:', e.message);
  }
  return null;
}

function assertDeployBase(baseUrl) {
  if (!/^https:\/\//.test(baseUrl)) {
    throw new Error('部署地址必须是 https:// 开头（Service Worker 需要安全上下文）: ' + baseUrl);
  }
  const u = new URL(baseUrl);
  if (u.pathname !== '/' && u.pathname !== '') {
    throw new Error('部署地址只支持域名根，子路径请通过 FTC_BASE_URL 单独构建: ' + baseUrl);
  }
}

async function main() {
  loadDotEnv();

  if (!existsSync(WRANGLER_CFG)) throw new Error('缺少 wrangler.json');
  const worker = readJson(WRANGLER_CFG);
  const name = worker.name;
  const cfg = existsSync(CFG_PATH) ? readJson(CFG_PATH) : {};

  // ---- 1. 确定最终部署域名 ----
  let baseUrl = (cfg.baseUrl || process.env.FTC_DEPLOY_URL || '').replace(/\/$/, '');
  if (!baseUrl) {
    const sub = await probeWorkersDev();
    if (sub) {
      baseUrl = `https://${name}.${sub}.workers.dev`;
      console.log('自动探测到部署域名:', baseUrl);
      writeFileSync(CFG_PATH, JSON.stringify({ ...cfg, baseUrl }, null, 2) + '\n', 'utf8');
      console.log('已写入 deploy.config.json（后续部署复用该地址）');
    } else {
      throw new Error(
        '无法确定部署域名。产物里的资源 URL 是构建时写死的，必须先定好最终访问地址。二选一：\n' +
        '  A) 在 deploy.config.json 填 "baseUrl": "https://code.example.com"\n' +
        '  B) 先 npm run cf:login 完成浏览器/设备授权（或 .env 填 CLOUDFLARE_API_TOKEN\n' +
        '     + CLOUDFLARE_ACCOUNT_ID），再运行 npm run deploy:probe 自动探测 workers.dev 域名\n' +
        '（API Token 需要 Workers Scripts:Read；Account ID 用 npx wrangler whoami 查）'
      );
    }
  }
  assertDeployBase(baseUrl);

  const vscodeBase = baseUrl + '/vscode';
  console.log('\n部署域名  :', baseUrl);
  console.log('产物基准  :', vscodeBase);
  console.log('Worker 名 :', name);

  if (PROBE_ONLY) {
    console.log('\n--probe 完成：只写入配置，未构建、未部署。');
    return;
  }

  // ---- 2. 用目标域名重建产物 ----
  if (SKIP_BUILD) {
    console.log('\n===== 1/3 跳过构建（--skip-build）=====');
  } else {
    console.log('\n===== 1/3 用部署域名重建静态产物 =====');
    run(process.execPath, [join(__dirname, 'build-all.mjs')], {
      env: { ...process.env, FTC_BASE_URL: vscodeBase }
    });
  }

  // ---- 3. 部署前置校验 ----
  console.log('\n===== 2/3 校验 Cloudflare 部署配置 =====');
  for (const f of ['_headers', '.assetsignore', 'sw.js', 'vscode/index.html']) {
    if (!existsSync(join(WEB, f))) {
      throw new Error(`缺少 web/${f}。_headers / .assetsignore 由 app/ 复制而来，请先跑构建。`);
    }
  }
  const headers = readFileSync(join(WEB, '_headers'), 'utf8');
  for (const h of ['Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy']) {
    if (!headers.includes(h)) throw new Error(`web/_headers 缺少 ${h}，语言服务会失效`);
  }
  // 产物里的 URL 必须与本次部署域名一致
  const indexHtml = readFileSync(join(WEB, 'vscode', 'index.html'), 'utf8');
  if (SKIP_BUILD && !indexHtml.includes(vscodeBase)) {
    throw new Error(`产物 URL 与部署域名不一致（期望 ${vscodeBase}）。去掉 --skip-build 重新构建。`);
  }
  console.log('校验通过：_headers 含 COOP/COEP，产物 URL =', vscodeBase);

  // ---- 4. wrangler deploy ----
  console.log('\n===== 3/3 发布到 Cloudflare =====');
  const wranglerBin = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  if (!existsSync(wranglerBin)) throw new Error('未安装 wrangler，先执行 npm install');

  const args = ['deploy'];
  if (DRY_RUN) args.push('--dry-run');
  // 只有显式提供了 API Token / Account ID 才注入；否则把空值从 env 中删除，
  // 让 wrangler 使用浏览器/设备登录写下的本地 OAuth 凭证。
  const deployEnv = { ...process.env };
  for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
    if (!deployEnv[k]) delete deployEnv[k];
  }
  run(process.execPath, [wranglerBin, ...args], { env: deployEnv });

  if (DRY_RUN) {
    console.log('\ndry-run 完成，未上传。');
    return;
  }
  console.log('\n===== 发布完成 =====');
  console.log('入口页     :', baseUrl + '/');
  console.log('VS Code Web:', vscodeBase + '/index.html');
  console.log('\n首次访问需联网一次以安装 Service Worker；之后离线可用。');
  console.log('若换了域名，重新运行 npm run deploy（脚本会用新域名重建产物）。');
}

main().catch(e => {
  console.error('\n[deploy] 失败:', e.message);
  process.exit(1);
});
