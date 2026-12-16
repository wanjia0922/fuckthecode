// moonpad-compiler.js 的打包入口：只暴露浏览器内编译 + 运行单文件 API。
// moonpad 自带 MoonBit → JS 编译器、core 标准库 .mi/.core 和 JS 后端运行器，
// 全部内联在一个 IIFE 里，可以直接由 moonbit-worker.js 动态 import。
import { init } from '@moonbit/moonpad-monaco';

const moon = init({ onigWasmUrl: '/moonbit/onig.wasm' });

self.MoonCompiler = {
  ready: true,
  async run(code, filename) {
    return await moon.runSingleFile({
      code: String(code),
      filename: filename || 'main.mbt'
    });
  }
};
