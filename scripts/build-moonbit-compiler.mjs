// 从官方 @moonbit/moonpad-monaco 生成 app/moonbit/moonpad-compiler.js。
// 该资产已随仓库提交，平时构建不需要重跑；升级 MoonBit 编译器时才执行：
//   npm i && node scripts/build-moonbit-compiler.mjs
import { build } from 'esbuild';
import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const outfile = join(root, '..', 'app', 'moonbit', 'moonpad-compiler.js');

await build({
  entryPoints: [join(root, 'moonpad-entry.js')],
  outfile,
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  plugins: [{
    name: 'stub-monaco',
    setup(b) {
      b.onResolve({ filter: /^monaco-editor-core$/ }, () => ({
        path: join(root, 'moonpad-monaco-stub.js')
      }));
    }
  }]
});

console.log(`[moonbit] 编译器资产: ${(statSync(outfile).size / 1048576).toFixed(1)} MB -> ${outfile}`);
