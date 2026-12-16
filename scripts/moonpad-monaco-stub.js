// 编译 moonpad-compiler.js 时替换 monaco-editor-core 的空实现。
// 我们只需要 moonpad 的编译器 / 运行器，不需要编辑器、主题和 LSP。
const disposable = { dispose() {} };

export const languages = {
  IndentAction: { None: 0 },
  setLanguageConfiguration() { return disposable; },
  registerTokensProviderFactory() { return disposable; },
  register() { return disposable; }
};

export const editor = {
  registerCommand() { return disposable; },
  defineTheme() {},
  setModelMarkers() {},
  getModels() { return []; },
  getModel() { return null; },
  InjectedTextCursorStops: { None: 0 }
};

export const Uri = {
  parse(s) { return { path: String(s), toString() { return String(s); } }; }
};

export class Range {
  constructor(a, b, c, d) {
    this.startLineNumber = a;
    this.startColumn = b;
    this.endLineNumber = c;
    this.endColumn = d;
  }
}

export const MarkerSeverity = { Warning: 4, Info: 3, Error: 8 };
