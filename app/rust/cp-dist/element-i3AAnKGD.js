var e=[{id:`default-dark`,label:`One Dark`,mode:`dark`},{id:`monokai`,label:`Monokai`,mode:`dark`,colors:{bg:`#272822`,fg:`#f8f8f2`,muted:`#b4b19c`,surface:`#1e1f1a`,border:`#49483e`,accent:`#a6e22e`,accentFg:`#1e1f1a`,danger:`#ff6188`,ok:`#a6e22e`,selection:`#49483e`,activeLine:`#3e3d3266`,comment:`#a09b80`,keyword:`#ff5c94`,string:`#e6db74`,number:`#ae81ff`,fn:`#a6e22e`,type:`#66d9ef`,variable:`#f8f8f2`}},{id:`dracula`,label:`Dracula`,mode:`dark`,colors:{bg:`#282a36`,fg:`#f8f8f2`,muted:`#b6bcd6`,surface:`#21222c`,border:`#44475a`,accent:`#bd93f9`,accentFg:`#21222c`,danger:`#ff5555`,ok:`#50fa7b`,selection:`#44475a`,activeLine:`#44475a55`,comment:`#9aa5ce`,keyword:`#ff79c6`,string:`#f1fa8c`,number:`#bd93f9`,fn:`#50fa7b`,type:`#8be9fd`,variable:`#f8f8f2`}},{id:`nord`,label:`Nord`,mode:`dark`,colors:{bg:`#2e3440`,fg:`#d8dee9`,muted:`#b0b9c9`,surface:`#272c36`,border:`#434c5e`,accent:`#88c0d0`,accentFg:`#272c36`,danger:`#e08a91`,ok:`#a3be8c`,selection:`#434c5e`,activeLine:`#3b425266`,comment:`#a0abbf`,keyword:`#81a1c1`,string:`#a3be8c`,number:`#bd98b6`,fn:`#88c0d0`,type:`#8fbcbb`,variable:`#d8dee9`}},{id:`solarized-dark`,label:`Solarized Dark`,mode:`dark`,colors:{bg:`#002b36`,fg:`#c5d3d3`,muted:`#9fb0b0`,surface:`#00222b`,border:`#17505e`,accent:`#2aa198`,accentFg:`#00222b`,danger:`#f0746f`,ok:`#a3b300`,selection:`#17505e`,activeLine:`#073642aa`,comment:`#8fa3a8`,keyword:`#a3b300`,string:`#2aa198`,number:`#e87f7c`,fn:`#4ba3e3`,type:`#d6a100`,variable:`#c5d3d3`}},{id:`default-light`,label:`Default Light`,mode:`light`},{id:`github-light`,label:`GitHub Light`,mode:`light`,colors:{bg:`#ffffff`,fg:`#24292f`,muted:`#59636e`,surface:`#f6f8fa`,border:`#d1d9e0`,accent:`#0969da`,accentFg:`#ffffff`,danger:`#cf222e`,ok:`#1a7f37`,selection:`#b6d7ff`,activeLine:`#eaeef266`,comment:`#59636e`,keyword:`#cf222e`,string:`#0a3069`,number:`#0550ae`,fn:`#8250df`,type:`#953800`,variable:`#24292f`}},{id:`solarized-light`,label:`Solarized Light`,mode:`light`,colors:{bg:`#fdf6e3`,fg:`#47565c`,muted:`#566569`,surface:`#eee8d5`,border:`#d6cfb8`,accent:`#1f6fa8`,accentFg:`#ffffff`,danger:`#c0302c`,ok:`#5f6f00`,selection:`#e3dcc4`,activeLine:`#eee8d588`,comment:`#5c6c70`,keyword:`#5f6f00`,string:`#1a7a73`,number:`#c0302c`,fn:`#1f6fa8`,type:`#8f6a00`,variable:`#47565c`}}],t=`code-playpad:theme`,n=`playpad-theme-change`,r={mode:null,light:`default-light`,dark:`default-dark`},i=null,a=!1;function o(t,n){return e.some(e=>e.id===t&&e.mode===n)?t:r[n]}function s(){let e=i;if(!e)try{e=JSON.parse(localStorage.getItem(t)??`null`)}catch{}return{mode:e?.mode===`light`||e?.mode===`dark`?e.mode:null,light:o(e?.light,`light`),dark:o(e?.dark,`dark`)}}function c(e){let r={...s(),...e};r.light=o(r.light,`light`),r.dark=o(r.dark,`dark`);try{localStorage.setItem(t,JSON.stringify(r)),i=null}catch{i=r}return window.dispatchEvent(new CustomEvent(n,{detail:r})),r}function l(e){a||(a=!0,window.addEventListener(`storage`,e=>{(e.key===t||e.key===null)&&window.dispatchEvent(new CustomEvent(n,{detail:s()}))}));let r=t=>e(t.detail);return window.addEventListener(n,r),()=>window.removeEventListener(n,r)}function u(){return e.flatMap(({id:e,mode:t,colors:n})=>n?[`:host([data-editor-theme="${e}"]) {
  --cp-bg: ${n.bg};
  --cp-fg: ${n.fg};
  --cp-muted: ${n.muted};
  --cp-border: ${n.border};
  --cp-surface: ${n.surface};
  --cp-accent: ${n.accent};
  --cp-accent-fg: ${n.accentFg};
  --cp-danger: ${n.danger};
  --cp-ok: ${n.ok};
  color-scheme: ${t};
}`]:[]).join(`
`)}async function d(e){try{return await ee(e)}catch(t){return console.warn(`[code-playpad] CodeMirror unavailable, using plain textarea:`,t),g(e)}}var f=/* @__PURE__ */ new Map,p=/* @__PURE__ */ new Set,m=!1;function h(){m||(m=!0,queueMicrotask(()=>{m=!1;for(let e of p){let t=[...e.adoptedStyleSheets];e.adoptedStyleSheets=[],e.adoptedStyleSheets=t}}))}async function ee(t){let[n,r,i,a,o,s,c]=await Promise.all([import(`@codemirror/view`),import(`@codemirror/state`),import(`@codemirror/commands`),import(`@codemirror/language`),import(`@codemirror/autocomplete`),import(`@codemirror/theme-one-dark`),import(`@lezer/highlight`)]),{EditorView:l,keymap:u,lineNumbers:d,highlightActiveLine:m,highlightActiveLineGutter:ee,highlightSpecialChars:g,drawSelection:_,rectangularSelection:v,crosshairCursor:y}=n,{EditorState:b,Compartment:x}=r,{defaultKeymap:S,history:te,historyKeymap:C,indentWithTab:w}=i,{syntaxHighlighting:T,defaultHighlightStyle:E,HighlightStyle:D,indentOnInput:O,bracketMatching:k,foldGutter:A,foldKeymap:j}=a,{autocompletion:M,closeBrackets:N,closeBracketsKeymap:P,completionKeymap:F}=o,I=new x,L=new x,R=new x,z=f.get(`default-light`)??[l.theme({"&":{color:`#1f2328`,backgroundColor:`#ffffff`},".cm-gutters":{backgroundColor:`#f6f8fa`,color:`#8b949e`,border:`none`},".cm-activeLine":{backgroundColor:`#f6f8fa88`},".cm-activeLineGutter":{backgroundColor:`#eaeef2`},".cm-cursor":{borderLeftColor:`#1f2328`},"&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection":{backgroundColor:`#cfe3ff`}}),T(E,{fallback:!0})];f.set(`default-light`,z);let{tags:B}=c,V=(e,t)=>[l.theme({"&":{color:e.fg,backgroundColor:e.bg},".cm-content":{caretColor:e.fg},".cm-gutters":{backgroundColor:e.surface,color:e.muted,border:`none`},".cm-activeLine":{backgroundColor:e.activeLine},".cm-activeLineGutter":{backgroundColor:e.selection},".cm-cursor, .cm-dropCursor":{borderLeftColor:e.fg},"&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":{backgroundColor:e.selection},".cm-tooltip":{backgroundColor:e.surface,color:e.fg,border:`1px solid ${e.border}`},".cm-tooltip-autocomplete > ul > li[aria-selected]":{backgroundColor:e.selection,color:e.fg}},{dark:t}),T(D.define([{tag:[B.comment,B.meta],color:e.comment,fontStyle:`italic`},{tag:[B.keyword,B.operatorKeyword,B.modifier],color:e.keyword},{tag:[B.string,B.special(B.string),B.regexp],color:e.string},{tag:[B.number,B.bool,B.null,B.atom],color:e.number},{tag:[B.function(B.variableName),B.function(B.propertyName),B.definition(B.function(B.variableName))],color:e.fn},{tag:[B.typeName,B.className,B.namespace,B.tagName],color:e.type},{tag:[B.variableName,B.propertyName,B.attributeName],color:e.variable},{tag:B.invalid,color:e.keyword,textDecoration:`underline`}]))],H=(t,n)=>{let r=e.find(e=>e.id===n);if(!r?.colors)return t?s.oneDark:z;let i=f.get(r.id);return i||(i=V(r.colors,r.mode===`dark`),f.set(r.id,i)),i},U=u.of([{key:`Mod-Enter`,preventDefault:!0,run:()=>(t.onRun?.(),!0)},{key:`Shift-Enter`,preventDefault:!0,run:()=>(t.onRun?.(),!0)}]),W=t.dark,G=t.themeId,K=t.readOnly,q=t.language??[],J=e=>b.create({doc:e,extensions:[d(),ee(),g(),te(),A(),_(),b.allowMultipleSelections.of(!0),O(),k(),N(),M(),v(),y(),m(),U,u.of([...P,...S,...C,...j,...F,w]),l.lineWrapping,R.of(q),I.of(H(W,G)),L.of(b.readOnly.of(K)),l.updateListener.of(e=>{e.startState.facet(l.styleModule)!==e.state.facet(l.styleModule)&&h(),e.docChanged&&t.onChange?.(e.state.doc.toString())})]}),Y=new l({parent:t.parent,state:J(t.doc)});p.add(Y.root),h();let X=/* @__PURE__ */ new Map,Z=t.name??``;return{fallback:!1,getCode:()=>Y.state.doc.toString(),setCode(e){Y.dispatch({changes:{from:0,to:Y.state.doc.length,insert:e}})},openFile(e,t){if(e===Z)return;X.set(Z,Y.state);let n=X.get(e);Y.setState(n??J(t)),Z=e,n&&Y.dispatch({effects:[I.reconfigure(H(W,G)),L.reconfigure(b.readOnly.of(K)),R.reconfigure(q)]}),h()},fileCode(e,t){if(e===Z)return Y.state.doc.toString();let n=X.get(e);return n?n.doc.toString():t},forgetFiles(e){for(let t of[...X.keys()])e.includes(t)||X.delete(t)},renameFile(e,t){Z===e&&(Z=t);let n=X.get(e);n&&(X.delete(e),X.set(t,n))},setTheme(e,t){W=e,G=t,Y.dispatch({effects:I.reconfigure(H(W,G))})},setReadOnly(e){K=e,Y.dispatch({effects:L.reconfigure(b.readOnly.of(K))})},setLanguage(e){q=e,Y.dispatch({effects:R.reconfigure(q)})},focus:()=>Y.focus(),destroy(){p.delete(Y.root),Y.destroy()}}}function g(e){let t=document.createElement(`textarea`);t.className=`cp-fallback-editor`,t.spellcheck=!1,t.value=e.doc,t.readOnly=e.readOnly,t.addEventListener(`input`,()=>e.onChange?.(t.value)),t.addEventListener(`keydown`,t=>{(t.metaKey||t.ctrlKey)&&t.key===`Enter`&&(t.preventDefault(),e.onRun?.())}),e.parent.appendChild(t);let n=/* @__PURE__ */ new Map,r=e.name??``;return{fallback:!0,getCode:()=>t.value,setCode:e=>{t.value=e},openFile(e,i){e!==r&&(n.set(r,t.value),t.value=n.get(e)??i,r=e)},fileCode(e,i){return e===r?t.value:n.get(e)??i},forgetFiles(e){for(let t of[...n.keys()])e.includes(t)||n.delete(t)},renameFile(e,t){r===e&&(r=t);let i=n.get(e);i!==void 0&&(n.delete(e),n.set(t,i))},setTheme:()=>{},setReadOnly:e=>{t.readOnly=e},setLanguage:()=>{},focus:()=>t.focus(),destroy:()=>t.remove()}}var _=/* @__PURE__ */ new Map,v=/* @__PURE__ */ new Map;function y(e,t){_.set(e,t)}function b(){return[..._.keys()]}function x(e){let t=v.get(e);if(t)return t;let n=_.get(e);if(!n)return Promise.reject(/* @__PURE__ */ Error(`Unknown runtime "${e}". Registered: ${b().join(`, `)||`none`}`));let r=n().catch(t=>{throw v.delete(e),t});return v.set(e,r),r}y(`python`,()=>import(`./pyodide-jVt3R1_Q.js`).then(e=>e.pythonRuntime)),y(`javascript`,()=>import(`./javascript-DcOc6562.js`).then(e=>e.javascriptRuntime)),y(`typescript`,()=>import(`./javascript-DcOc6562.js`).then(e=>e.typescriptRuntime)),y(`java`,()=>import(`./java-DLK4voZn.js`).then(e=>e.javaRuntime)),y(`c`,()=>import(`./cpp-BC_fjBp6.js`).then(e=>e.cRuntime)),y(`cpp`,()=>import(`./cpp-BC_fjBp6.js`).then(e=>e.cppRuntime)),y(`go`,()=>import(`./go-CT6cvike.js`).then(e=>e.goRuntime)),y(`golang`,()=>import(`./go-CT6cvike.js`).then(e=>e.goRuntime)),y(`csharp`,()=>import(`./csharp-QnlXjFbL.js`).then(e=>e.csharpRuntime)),y(`cs`,()=>import(`./csharp-QnlXjFbL.js`).then(e=>e.csharpRuntime)),y(`rust`,()=>import(`./rust-DHliBAzf.js`).then(e=>e.rustRuntime)),y(`rs`,()=>import(`./rust-DHliBAzf.js`).then(e=>e.rustRuntime)),y(`react`,()=>import(`./react-Dk0MWHtv.js`).then(e=>e.reactRuntime)),y(`next`,()=>import(`./next-BslZmlcZ.js`).then(e=>e.nextRuntime));var S=class extends Error{constructor(e=`Execution stopped`){super(e),this.name=`RunStopped`}},te=class extends Error{constructor(e=`Web Workers are unavailable in this page`){super(e),this.name=`WorkerUnavailable`}},C=/* @__PURE__ */ new WeakSet,w=String.raw`
:host {
  --cp-bg: #ffffff;
  --cp-fg: #1f2328;
  --cp-muted: #656d76;
  --cp-border: #d0d7de;
  --cp-surface: #f6f8fa;
  --cp-accent: #1f6feb;
  --cp-accent-fg: #ffffff;
  --cp-danger: #cf222e;
  --cp-ok: #1a7f37;
  --cp-radius: 8px;
  --cp-font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  --cp-font-ui: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;

  display: block;
  margin: 1rem 0;
  color-scheme: light;
  contain: content;
}

:host([hidden]) { display: none; }

:host([data-resolved-theme="dark"]) {
  --cp-bg: #0d1117;
  --cp-fg: #e6edf3;
  --cp-muted: #8b949e;
  --cp-border: #30363d;
  --cp-surface: #161b22;
  --cp-accent: #388bfd;
  --cp-danger: #ff7b72;
  --cp-ok: #3fb950;
  color-scheme: dark;
}

${u()}

* { box-sizing: border-box; }

.cp-root {
  border: 1px solid var(--cp-border);
  border-radius: var(--cp-radius);
  background: var(--cp-bg);
  color: var(--cp-fg);
  font-family: var(--cp-font-ui);
  font-size: 14px;
  overflow: hidden;
}

.cp-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 8px;
  background: var(--cp-surface);
  border-bottom: 1px solid var(--cp-border);
}

.cp-spacer { flex: 1 1 auto; }

.cp-icon-button, .cp-theme-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 27px;
  padding: 0;
  border: 1px solid var(--cp-border);
  border-radius: 6px;
  background: var(--cp-bg);
  color: var(--cp-fg);
  cursor: pointer;
}
.cp-icon-button[hidden], .cp-theme-picker[hidden] { display: none; }
.cp-icon-button svg, .cp-theme-picker svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.cp-theme-picker { overflow: hidden; }
.cp-theme-picker:hover { border-color: var(--cp-accent); }
.cp-theme-picker:focus-within { outline: 2px solid var(--cp-accent); outline-offset: 1px; }
/* The native list, laid invisibly over the icon: keyboard and phone pickers come free. */
.cp-theme-picker select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  appearance: none;
  cursor: pointer;
  font-size: 16px;
}
.cp-theme-sun { display: none; }
:host([data-resolved-theme="dark"]) .cp-theme-sun { display: block; }
:host([data-resolved-theme="dark"]) .cp-theme-moon { display: none; }

.cp-status {
  font-size: 12px;
  color: var(--cp-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 55%;
}
.cp-status[data-state="error"] { color: var(--cp-danger); }
.cp-status[data-state="ok"] { color: var(--cp-ok); }
/* Runtime.notice: its own row at the bottom of the toolbar. */
.cp-notice {
  flex: 1 0 100%;
  font-size: 11px;
  color: var(--cp-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
}
.cp-notice[hidden] { display: none; }

button {
  font: inherit;
  font-size: 13px;
  line-height: 1;
  padding: 6px 12px;
  border-radius: 6px;
  border: 1px solid var(--cp-border);
  background: var(--cp-bg);
  color: var(--cp-fg);
  cursor: pointer;
}
button:hover:not(:disabled) { border-color: var(--cp-accent); }
button:disabled { opacity: 0.5; cursor: default; }
button:focus-visible { outline: 2px solid var(--cp-accent); outline-offset: 1px; }

button.cp-primary {
  background: var(--cp-accent);
  border-color: var(--cp-accent);
  color: var(--cp-accent-fg);
  font-weight: 600;
}
button.cp-danger { color: var(--cp-danger); border-color: var(--cp-danger); }

.cp-tabs {
  display: flex;
  gap: 2px;
  overflow-x: auto;
  padding: 0 6px;
  background: var(--cp-surface);
  border-bottom: 1px solid var(--cp-border);
  scrollbar-width: thin;
}
.cp-tabs[hidden] { display: none; }
.cp-tabs button {
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--cp-muted);
  font-family: var(--cp-font-mono);
  font-size: 12px;
  padding: 7px 10px;
  white-space: nowrap;
}
.cp-tabs button:hover:not(:disabled) { color: var(--cp-fg); }
.cp-tabs button[aria-pressed='true'] {
  color: var(--cp-fg);
  border-bottom-color: var(--cp-accent);
  background: var(--cp-bg);
}
.cp-tabs button.cp-entry::before {
  content: '▸';
  margin-right: 4px;
  color: var(--cp-accent);
}

.cp-editor {
  height: var(--cp-height, 220px);
  overflow: hidden;
}
.cp-editor .cm-editor { height: 100%; }

/* Content-fitting mode. Until 0.2.0 height="auto" happened to work, because a
   percentage height against an indefinite parent computes to auto — true, but
   accidental, and one future rule away from silently reverting to 220px. These
   rules make it a supported mode instead. */
:host([height='auto']) .cp-editor,
:host([height='auto']) .cp-editor .cm-editor,
:host([height='auto']) .cp-fallback-editor {
  height: auto;
}

/* Bounds for that mode, following CodeMirror's own recipes.

   max-height goes on .cm-editor: its theme already gives .cm-scroller
   overflow-y: auto, so a capped editor scrolls rather than clips. Putting the
   cap on .cp-editor instead would clip, since the scroller has already sized
   itself to the content.

   min-height goes on .cm-content and .cm-gutter, not on .cm-editor. Both give
   the right outer height, but on .cm-editor the scroller stays at content
   height — so the empty space below a one-line snippet is not part of the
   editor and clicking it does nothing. That empty space is exactly what a
   "write your answer here" box is for. */
.cp-editor .cm-editor { max-height: var(--cp-max-height, none); }

/* Three classes deep on purpose: CodeMirror's base theme sets
   .cm-content { min-height: 100% } through a generated wrapper class, which
   ties on specificity with a two-class selector and wins on order, since its
   stylesheet is injected into the shadow root after this one. */
.cp-editor .cm-editor .cm-content,
.cp-editor .cm-editor .cm-gutter { min-height: var(--cp-min-height, 0); }
.cp-editor .cp-fallback-editor {
  min-height: var(--cp-min-height, 0);
  max-height: var(--cp-max-height, none);
}
.cp-editor .cm-scroller {
  font-family: var(--cp-font-mono);
  font-size: 13px;
  line-height: 1.5;
}
.cp-editor .cm-editor.cm-focused { outline: none; }

.cp-fallback-editor {
  width: 100%;
  height: 100%;
  border: 0;
  padding: 8px;
  resize: none;
  background: var(--cp-bg);
  color: var(--cp-fg);
  font-family: var(--cp-font-mono);
  font-size: 13px;
  line-height: 1.5;
}
.cp-fallback-editor:focus { outline: none; }

.cp-stdin { border-top: 1px solid var(--cp-border); background: var(--cp-surface); }
.cp-stdin[hidden] { display: none; }
.cp-stdin.cp-attention {
  box-shadow: inset 0 0 0 2px var(--cp-accent);
}
.cp-stdin label {
  display: block;
  padding: 6px 8px 0;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--cp-muted);
}
.cp-stdin textarea {
  display: block;
  width: 100%;
  min-height: 52px;
  border: 0;
  padding: 4px 8px 8px;
  background: transparent;
  color: var(--cp-fg);
  font-family: var(--cp-font-mono);
  font-size: 13px;
  resize: vertical;
}
.cp-stdin textarea:focus { outline: none; }

.cp-output {
  border-top: 1px solid var(--cp-border);
  padding: 8px 10px;
  margin: 0;
  max-height: 260px;
  overflow: auto;
  background: var(--cp-surface);
  font-family: var(--cp-font-mono);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.cp-output[hidden] { display: none; }
.cp-output .cp-err { color: var(--cp-danger); }
.cp-output .cp-hint {
  margin-top: 6px;
  padding: 6px 8px;
  border-left: 3px solid var(--cp-accent);
  background: var(--cp-bg);
  color: var(--cp-fg);
  font-family: var(--cp-font-ui);
  font-size: 12.5px;
  white-space: normal;
}
.cp-output .cp-value { color: var(--cp-muted); }
.cp-output .cp-in { color: var(--cp-accent); }

.cp-prompt {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.cp-prompt input {
  font: inherit;
  color: var(--cp-accent);
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--cp-accent);
  padding: 0 2px;
  min-width: 12ch;
  caret-color: var(--cp-accent);
}
.cp-prompt input:focus { outline: none; }
.cp-prompt button {
  padding: 1px 6px;
  font-size: 11px;
  line-height: 1.4;
  border-radius: 4px;
  color: var(--cp-muted);
  font-family: var(--cp-font-mono);
}
.cp-prompt button.cp-send { color: var(--cp-accent); border-color: var(--cp-accent); }

table.cp-table {
  border-collapse: collapse;
  margin: 6px 0;
  font-size: 12px;
}
table.cp-table th, table.cp-table td {
  border: 1px solid var(--cp-border);
  padding: 3px 8px;
  text-align: left;
}
table.cp-table th { background: var(--cp-bg); }

.cp-progress {
  /* Over the content, not above it: a bar that took space would move the preview when it
     goes, and a moved frame misses clicks for a moment in Chrome. */
  position: relative;
  z-index: 1;
  margin-bottom: -2px;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--cp-accent), transparent);
  background-size: 40% 100%;
  background-repeat: no-repeat;
  animation: cp-slide 1.1s ease-in-out infinite;
}
.cp-progress[hidden] { display: none; }

/* language="react". The widget is the container: lesson columns are narrow even
   on a large screen, so the viewport says nothing about the room there is. */
.cp-root.cp-has-preview { container-type: inline-size; }
.cp-preview-pane { display: none; }
.cp-has-preview .cp-preview-pane { display: flex; flex-direction: column; }
.cp-has-preview .cp-preview-pane .cp-output { flex: 1 1 auto; border-top: 0; min-height: 40px; }
.cp-preview {
  position: relative;
  flex: 0 0 var(--cp-preview-height, 320px);
  height: var(--cp-preview-height, 320px);
  border-top: 1px solid var(--cp-border);
  background: var(--cp-surface);
  overflow: hidden;
}
.cp-preview-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: #ffffff;
}
.cp-next-bar {
  display: flex;
  gap: 4px;
  align-items: center;
  height: 32px;
  box-sizing: border-box;
  padding: 3px 6px;
  background: var(--cp-surface);
  border-bottom: 1px solid var(--cp-border);
}
.cp-next-bar button { flex: none; width: 24px; height: 24px; padding: 0; cursor: pointer; }
.cp-next-bar input { flex: 1 1 auto; min-width: 0; height: 24px; box-sizing: border-box; padding: 0 8px; font: 12px ui-monospace, monospace; }
.cp-next-bar + .cp-preview-frame { height: calc(100% - 32px); }
.cp-preview-banner {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  max-height: 60%;
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  border-top: 3px solid var(--cp-danger);
  background: var(--cp-bg);
  color: var(--cp-danger);
  font-family: var(--cp-font-mono);
  font-size: 12.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.cp-preview-notice {
  position: absolute;
  top: 8px;
  left: 8px;
  right: 8px;
  padding: 8px 10px;
  border: 1px solid var(--cp-border);
  border-left: 3px solid var(--cp-accent);
  border-radius: 6px;
  background: var(--cp-bg);
  color: var(--cp-fg);
  font-size: 13px;
  white-space: pre-wrap;
}
.cp-preview-notice[hidden] { display: none; }
.cp-output .cp-warn { color: #9a6700; }
:host([data-resolved-theme="dark"]) .cp-output .cp-warn { color: #d29922; }
/* What hasn't run yet. A filled mark: changed since the last run. A hollow one:
   differs from what the page shipped, but has run. The text after the slash is
   what a screen reader says; browsers without it keep the first rule. */
.cp-tabs button.cp-edited::after { content: ' ○'; color: var(--cp-muted); }
.cp-tabs button.cp-edited::after { content: ' ○' / ', changed'; }
.cp-tabs button.cp-unrun::after { content: ' ●'; color: var(--cp-accent); }
.cp-tabs button.cp-unrun::after { content: ' ●' / ', not run yet'; }
button.cp-primary { position: relative; }
button.cp-primary.cp-unrun::after {
  content: '';
  position: absolute;
  top: -4px;
  right: -4px;
  width: 8px;
  height: 8px;
  border: 2px solid var(--cp-surface);
  border-radius: 50%;
  background: #bf8700;
}
:host([data-resolved-theme="dark"]) button.cp-primary.cp-unrun::after { background: #d29922; }
/* Over the output, so the widget keeps its size; clicks go through to what's under it. */
.cp-output-box { position: relative; }
.cp-has-preview .cp-preview-pane { position: relative; }
.cp-stale-note {
  position: absolute;
  top: 6px;
  right: 8px;
  z-index: 2;
  max-width: calc(100% - 16px);
  padding: 3px 8px;
  border: 1px solid var(--cp-border);
  border-radius: 999px;
  background: var(--cp-bg);
  color: var(--cp-muted);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.12);
}
.cp-stale-note[hidden], .cp-output-box:has(> .cp-output[hidden]) .cp-stale-note { display: none; }
.cp-tab-folder { opacity: 0.65; }

@container (max-width: 480px) {
  .cp-tab-folder { display: none; }
}
/* The dividers between sections. */
.cp-split {
  display: none;
  flex: none;
  background: var(--cp-surface);
  border: solid var(--cp-border);
  border-width: 0 1px;
  touch-action: none;
  cursor: col-resize;
}
.cp-split:hover, .cp-split:focus-visible { background: var(--cp-accent); outline: none; }
.cp-split-main, .cp-split-console {
  width: auto;
  height: 7px;
  border-width: 1px 0;
  cursor: row-resize;
}
.cp-has-preview .cp-split-main { display: block; }
.cp-has-preview .cp-split-console { display: block; }
.cp-split-console:has(+ .cp-output[hidden]) { display: none; }
.cp-dragging .cp-preview-frame { pointer-events: none; }
.cp-dragging { user-select: none; }
.cp-dragging-x { cursor: col-resize; }
.cp-dragging-y { cursor: row-resize; }
.cp-root.cp-editor-sized .cp-editor { height: var(--cp-editor-height) !important; flex: none !important; }
.cp-root.cp-editor-sized .cp-editor .cm-editor { height: 100% !important; max-height: none !important; }

/* Open in window. */
.cp-window-button { display: none; }
.cp-has-preview .cp-window-button { display: inline-flex; }
:host([data-window]) .cp-window-button { display: none; }
.cp-window-note { display: none; align-items: center; gap: 8px; padding: 14px 12px; color: var(--cp-muted); }
.cp-root.cp-popped .cp-window-note { display: flex; }
.cp-root.cp-popped .cp-toolbar, .cp-root.cp-popped .cp-body { display: none; }
:host([data-window]) { height: 100%; margin: 0; contain: strict; }
:host([data-window]) .cp-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  border: 0;
  border-radius: 0;
}
:host([data-window]) .cp-body { flex: 1 1 0; min-height: 0; }
:host([data-window]) .cp-source, :host([data-window]) .cp-preview-pane { min-height: 0; }
:host([data-window]) .cp-root:not(.cp-editor-sized) .cp-editor { flex: 1 1 0; height: auto; min-height: 0; }
:host([data-window]) .cp-editor .cm-editor { height: 100%; max-height: none; }
:host([data-window]) .cp-preview-pane .cp-output { max-height: none; }
:host([data-window]) .cp-body { display: flex; flex-direction: column; }
:host([data-window]) .cp-source { flex: 1 1 0; display: flex; flex-direction: column; }
:host([data-window]) .cp-has-tree .cp-source { display: grid; }
:host([data-window]) .cp-preview-pane { flex: 1 1 0; }
:host([data-window]) .cp-editor-sized .cp-source { flex: none; }

/* file-view="tree": the files in a column beside the editor. */
.cp-root.cp-has-tree { container-type: inline-size; }
.cp-has-tree .cp-source {
  display: grid;
  grid-template-columns: min(var(--cp-tree-width, 200px), calc(100% - 167px)) 7px minmax(0, 1fr);
  grid-template-rows: 1fr auto;
}
/* With a preview, the code gets its own row, so the tree shares only that. */
.cp-has-tree.cp-has-preview .cp-source { grid-template-columns: min(var(--cp-tree-width, 20%), calc(100% - 167px)) 7px minmax(0, 1fr); }
/* A sized row follows the divider, so a long tree scrolls instead of holding it open. */
.cp-editor-sized.cp-has-tree .cp-tabs.cp-tree { height: 0; min-height: 100%; }
.cp-has-tree .cp-source > :not(.cp-tabs, .cp-split-tree, .cp-file-overlay) { grid-column: 3; }
.cp-has-tree .cp-split-tree { display: block; grid-column: 2; grid-row: 1 / span 2; }
.cp-tabs.cp-tree {
  display: block;
  grid-column: 1;
  grid-row: 1 / span 2;
  padding: 6px 0;
  overflow: auto;
  border-bottom: 0;
}
.cp-tabs.cp-tree[hidden] { display: none; }
.cp-tabs.cp-tree button {
  display: block;
  width: 100%;
  padding: 5px 8px 5px calc(22px + var(--cp-depth, 0) * 12px);
  border-bottom: 0;
  border-left: 2px solid transparent;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cp-tabs.cp-tree button[aria-pressed='true'] { border-left-color: var(--cp-accent); }
.cp-tabs.cp-tree button.cp-entry::before {
  content: '▸';
  display: inline-block;
  width: 12px;
  margin: 0 0 0 -12px;
}
.cp-tabs.cp-tree .cp-tree-folder {
  padding-left: calc(8px + var(--cp-depth, 0) * 12px);
  color: var(--cp-fg);
}
.cp-tabs.cp-tree .cp-tree-folder::before {
  content: '⌄';
  display: inline-block;
  width: 14px;
  color: var(--cp-muted);
}
.cp-tabs.cp-tree .cp-tree-folder[aria-expanded='false']::before { content: '›'; }
@container (max-width: 420px) {
  .cp-has-tree .cp-source { display: block; }
  .cp-has-tree .cp-split-tree { display: none; }
  .cp-tabs.cp-tree { max-height: 150px; border-bottom: 1px solid var(--cp-border); }
  .cp-editor-sized.cp-has-tree .cp-tabs.cp-tree { height: auto; min-height: 0; }
}

/* file-actions: files come and go, so the list scrolls and never moves the widget. */
.cp-file-actions .cp-source { position: relative; }
.cp-file-actions .cp-tabs:not(.cp-tree) { scrollbar-width: none; align-items: stretch; }
.cp-file-actions .cp-tabs:not(.cp-tree)::-webkit-scrollbar { display: none; }
.cp-file-actions.cp-has-tree .cp-tabs.cp-tree { height: 0; min-height: 100%; padding-top: 0; }
@container (max-width: 420px) {
  .cp-file-actions.cp-has-tree .cp-tabs.cp-tree { height: 150px; min-height: 0; }
}
.cp-file-row { display: flex; flex: none; align-items: stretch; min-width: 0; }
.cp-tabs.cp-tree .cp-file-row > button:first-child { flex: 1 1 auto; width: auto; min-width: 0; }
.cp-tabs button.cp-file-tool,
.cp-tabs.cp-tree button.cp-file-tool {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  padding: 0;
  border: 0;
  color: var(--cp-muted);
  font-size: 14px;
}
.cp-file-tool svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.cp-tabs button.cp-file-new {
  position: sticky;
  right: -6px;
  background: var(--cp-surface);
}
.cp-tree-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 30px;
  background: var(--cp-surface);
}
.cp-tabs.cp-tree button.cp-tree-root {
  display: block;
  flex: 1 1 auto;
  align-self: stretch;
  width: auto;
  min-width: 0;
  padding: 0 8px;
  border-left: 0;
  font-family: inherit;
}
.cp-tabs.cp-tree button[aria-current='true'] {
  background: var(--cp-bg);
  color: var(--cp-accent);
  font-weight: 600;
}
.cp-file-field {
  display: flex;
  flex: none;
  align-items: stretch;
  padding: 3px 2px;
}
.cp-tree .cp-file-field { padding-left: calc(8px + var(--cp-depth, 0) * 12px); }
.cp-file-field input {
  flex: 1 1 auto;
  width: 170px;
  min-width: 0;
  padding: 2px 5px;
  border: 1px solid var(--cp-accent);
  border-radius: 3px;
  background: var(--cp-bg);
  color: var(--cp-fg);
  font-family: var(--cp-font-mono);
  font-size: 12px;
}
.cp-tree .cp-file-field input { width: 100%; }
.cp-file-overlay {
  position: absolute;
  z-index: 5;
  max-width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--cp-border);
  border-radius: 4px;
  background: var(--cp-bg);
  color: var(--cp-fg);
  font-size: 12px;
  box-shadow: 0 2px 8px rgb(0 0 0 / 20%);
}
.cp-file-overlay[hidden] { display: none; }
.cp-file-message { padding: 5px 8px; }
.cp-file-message.cp-file-refused { border-color: var(--cp-danger); color: var(--cp-danger); }
.cp-file-pop { display: flex; flex-direction: column; gap: 4px; padding: 4px; width: max-content; max-width: min(100%, 280px); }
.cp-file-pop p { margin: 4px; }
.cp-file-pop > button { text-align: left; }
.cp-file-pop-buttons { display: flex; justify-content: flex-end; gap: 6px; }
@media (pointer: coarse) {
  .cp-tabs button.cp-file-tool, .cp-tabs.cp-tree button.cp-file-tool { width: 34px; }
}

/* Only a preview sits beside the code, and only with no tree: three columns leave
   the preview too little room. A tree makes any widget a container. */
@container (min-width: 760px) {
  .cp-has-preview:not(.cp-has-tree) .cp-body { display: flex; align-items: stretch; }
  .cp-has-preview:not(.cp-has-tree) .cp-source { display: flex; flex-direction: column; flex: 0 0 var(--cp-source-width, calc(50% - 4px)); min-width: 0; }
  .cp-has-preview:not(.cp-has-tree) .cp-source .cp-editor { flex: 1 1 auto; }
  .cp-has-preview:not(.cp-has-tree) .cp-preview-pane { flex: 1 1 0; min-width: 0; }
  .cp-has-preview:not(.cp-has-tree) .cp-preview { border-top: 0; }
  .cp-has-preview:not(.cp-has-tree) .cp-split.cp-split-main { width: 7px; height: auto; cursor: col-resize; border-width: 0 1px; }
  :host([data-window]) .cp-root:not(.cp-has-tree) .cp-body { flex-direction: row; }
  :host([data-window]) .cp-root:not(.cp-has-tree) .cp-source { flex: 0 0 var(--cp-source-width, calc(50% - 4px)); }
}

@keyframes cp-slide {
  0% { background-position: -40% 0; }
  100% { background-position: 140% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .cp-progress { animation: none; background-position: 0 0; background-size: 100% 100%; opacity: 0.4; }
}
`,T=e=>()=>import(`@codemirror/lang-javascript`).then(t=>t.javascript(e)),E={py:()=>import(`@codemirror/lang-python`).then(e=>e.python()),pyi:()=>import(`@codemirror/lang-python`).then(e=>e.python()),js:T({}),mjs:T({}),cjs:T({}),jsx:T({jsx:!0}),ts:T({typescript:!0}),mts:T({typescript:!0}),cts:T({typescript:!0}),tsx:T({typescript:!0,jsx:!0}),json:()=>import(`@codemirror/lang-json`).then(e=>e.json()),css:()=>import(`@codemirror/lang-css`).then(e=>e.css()),html:()=>import(`@codemirror/lang-html`).then(e=>e.html()),c:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),h:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),cpp:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),cc:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),cxx:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),hpp:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),hxx:()=>import(`@codemirror/lang-cpp`).then(e=>e.cpp()),go:()=>import(`@codemirror/lang-go`).then(e=>e.go()),java:()=>import(`@codemirror/lang-java`).then(e=>e.java()),cs:()=>Promise.all([import(`@codemirror/language`),import(`@codemirror/legacy-modes/mode/clike`)]).then(([e,t])=>e.StreamLanguage.define(t.csharp)),rs:()=>Promise.all([import(`@codemirror/language`),import(`@codemirror/legacy-modes/mode/rust`)]).then(([e,t])=>e.StreamLanguage.define(t.rust))};async function D(e,t){let n=e.includes(`.`)?e.slice(e.lastIndexOf(`.`)+1).toLowerCase():``,r=(t===`react`||t===`next`)&&n===`js`?E.jsx:E[n];return r?r().catch(()=>null):null}var O=`code-playpad`,k=1,A=`snippets`,j=`progress`,M=null;function N(){return typeof indexedDB>`u`?Promise.reject(/* @__PURE__ */ Error(`IndexedDB unavailable`)):(M||=new Promise((e,t)=>{let n=indexedDB.open(O,k);n.onupgradeneeded=()=>{let e=n.result;e.objectStoreNames.contains(A)||e.createObjectStore(A),e.objectStoreNames.contains(j)||e.createObjectStore(j,{keyPath:`id`})},n.onsuccess=()=>e(n.result),n.onerror=()=>t(n.error)}).catch(e=>{throw M=null,e}),M)}function P(e,t,n){return N().then(r=>new Promise((i,a)=>{let o=n(r.transaction(e,t).objectStore(e));o.onsuccess=()=>i(o.result),o.onerror=()=>a(o.error)}))}function F(e,t){return P(A,`readwrite`,n=>n.put(t,e)).then(()=>void 0)}function I(e){return P(A,`readonly`,t=>t.get(e)).then(e=>e??null)}function L(e){return P(A,`readwrite`,t=>(t.delete(R(e)),t.delete(e))).then(()=>void 0)}var R=e=>`${e}\nstarters`;function z(e,t){return F(R(e),t)}function B(e){return I(R(e))}function V(e,t={}){let n={completed:!0,...t,id:e,updatedAt:Date.now()};return P(j,`readwrite`,e=>e.put(n)).then(()=>n)}function H(e){return P(j,`readonly`,t=>t.get(e)).then(e=>e??null)}function U(){return P(j,`readonly`,e=>e.getAll())}var W=`code-playpad`,G=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v14a2 2 0 0 0 2 2h3M5 10h5"/><rect x="11" y="7" width="9" height="5" rx="1"/><rect x="11" y="17" width="9" height="5" rx="1"/><path d="M4 3h3"/></svg>`,K=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20V6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM11 9H3M14 5h6"/></svg>`,q=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M12 11v6M9 14h6"/></svg>`,J=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM12 11v5M9.5 13.5h5"/></svg>`,Y=(e,t)=>e?`${e}/${t}`:t;function X(e){if(typeof e!=`string`||!e.trim())return`A file needs a name.`;if(e.includes(`\\`))return`"${e}" has a backslash. Use / between folders.`;let t=e.split(`/`);return t.some(e=>!e.trim())?`"${e}" has an empty folder name.`:t.some(e=>e===`.`||e===`..`)?`"${e}" can't use . or .. as a folder.`:e===`__proto__`?`"${e}" can't be used as a file name.`:null}function Z(e,t,n){let r={...e};for(let e of Object.keys(n))Object.hasOwn(t,e)?r[e]===t[e]&&(r[e]=n[e]):Object.hasOwn(r,e)||(r[e]=n[e]);for(let e of Object.keys(t))!Object.hasOwn(n,e)&&r[e]===t[e]&&delete r[e];return r}function ne(e){let t=e.replace(/\t/g,`    `).split(`
`);for(;t.length&&t[0].trim()===``;)t.shift();for(;t.length&&t[t.length-1].trim()===``;)t.pop();let n=t.filter(e=>e.trim()!==``).reduce((e,t)=>Math.min(e,t.match(/^ */)[0].length),1/0);return(n===1/0?t:t.map(e=>e.slice(n))).join(`
`)}var Q=2e5,$=`playpad-file`,re=`playpad-stdin`;function ie(e){let t=[...e.children].find(e=>e.tagName.toLowerCase()===re);return t?t.textContent??``:null}var ae={python:`main.py`,javascript:`main.js`,typescript:`main.ts`,java:`Main.java`,c:`main.c`,cpp:`main.cpp`,go:`main.go`,golang:`main.go`,csharp:`Program.cs`,cs:`Program.cs`,rust:`main.rs`,rs:`main.rs`,react:`src/main.jsx`,next:`app/page.jsx`};function oe(e){return ae[e]??`main.txt`}var se=e=>e.tagName===`SCRIPT`&&e.getAttribute(`type`)===`text/plain`;function ce(e){return[...e.children].filter(e=>e.tagName.toLowerCase()===$&&[...e.children].some(e=>!se(e))).map(e=>e.getAttribute(`name`)??``)}function le(e,t){let n={};for(let t of e.children){if(t.tagName.toLowerCase()!==$)continue;let e=t.getAttribute(`name`),r=[...t.children].find(se);e&&(n[e]=ne((r??t).textContent??``))}if(Object.keys(n).length)return n;let r=[...e.childNodes].filter(e=>e.nodeType!==Node.ELEMENT_NODE||![$,re].includes(e.tagName.toLowerCase())),i=r.some(e=>e.nodeType===Node.ELEMENT_NODE),a=ne(r.filter(e=>!(i&&e.nodeType===Node.TEXT_NODE&&!(e.textContent??``).trim())).map(e=>e.textContent??``).join(``));return{[t]:a}}function ue(e,t){try{let t=JSON.parse(e);if(t&&typeof t==`object`&&!Array.isArray(t)){let e=t;return Object.keys(e).length?e:null}}catch{}return e?{[t]:e}:null}var de=typeof HTMLElement>`u`?class{}:HTMLElement,fe=class extends de{static get observedAttributes(){return[`language`,`height`,`min-height`,`max-height`,`preview-height`,`tree-width`,`file-view`,`file-actions`,`file-view-switch`,`change-marks`,`open-file`,`theme`,`theme-controls`,`readonly`,`autorun`,`stdin`,`persist`,`entry`,`practice`]}#e;#t;#n;#r;#i;#a;#o;#s;#c;#l;#u;#d=null;#f=null;#p=null;#m=null;#h=null;#g=null;#_=!1;#v={};#y={};#b=!1;#x=`main.py`;#S=null;#C;#w=!1;#T=null;#E=!1;#D=null;#O=!1;#k=0;#A=null;#j=null;#M=null;#N=null;#P=()=>this.#ht();#F=null;#I=null;#L=!0;#R=!1;#z=[];#B=null;#V=null;#H=null;#U=0;#W=!1;#G=null;#K;#q;#J=null;#Y=``;#X=[];#Z=/* @__PURE__ */ new Set;#Q=null;#$=null;#ee;#te;#ne=null;#re=null;#ie=null;#ae=null;#oe=null;constructor(){if(super(),this.#e=this.attachShadow({mode:`open`}),Object.hasOwn(this,`stdin`)){let e=this.stdin;delete this.stdin,this.stdin=e}}get code(){return this.#p?this.#p.getCode():this.#v[this.#x]??``}set code(e){this.#v[this.#x]=e,this.#ye(),this.#ut()}get practice(){if(this.#G)return this.#G;let e=this.getAttribute(`practice`);if(!e)return null;try{return JSON.parse(e)}catch{return null}}set practice(e){this.#G=e}get files(){return this.#Te()}set files(e){let t=Object.keys(e);if(!t.length)return;let n=Object.keys(this.#y);n.length===1&&!this.#y[n[0]]&&(this.#y={...e}),this.#v={...e},this.#re=null,this.#Ye(),this.#X=[],t.includes(this.#x)||(this.#x=this.#Ce()),this.#_e(),this.#ve(),this.#Ee(),this.#he()}get entry(){return this.#Ce()}set entry(e){this.setAttribute(`entry`,e)}openFile(e){if(e in this.#v){this.#p&&(e!==this.#x&&this.#ge(),this.#v[this.#x]=this.#p.getCode(),this.#p.openFile(e,this.#v[e]??``)),this.#x=e,this.#Q=null;for(let t=e.indexOf(`/`);t!==-1;t=e.indexOf(`/`,t+1))this.#Z.delete(e.slice(0,t));this.#Ee(),this.#he()}}addFile(e,t=``){if(this.#ie)return this.#ie.widget.addFile(e,t);this.#Ae();let n=this.#je(e);if(n)throw Error(n);this.#Pe(()=>{this.#v[e]=t}),this.openFile(e),this.#Le(`add`,e)}renameFile(e,t){if(this.#ie)return this.#ie.widget.renameFile(e,t);if(this.#Ae(),!Object.hasOwn(this.#v,e))throw Error(`There is no file named "${e}".`);let n=this.#Me(e);if(n)throw Error(`"${e}" can't be renamed: ${n}.`);if(t===e)return;let r=this.#je(t,e);if(r)throw Error(r);let i=this.#Te()[e];this.#Pe(()=>{this.#v=Object.fromEntries(Object.entries(this.#v).map(([n,r])=>n===e?[t,i]:[n,r]))}),this.#p?.renameFile(e,t),this.#X=this.#X.filter(t=>t!==e),this.#x===e&&(this.#x=t,this.#Fe(t)),this.#Ee(),this.#he(),this.#Le(`rename`,t,e)}removeFile(e){if(this.#ie)return this.#ie.widget.removeFile(e);if(this.#Ae(),!Object.hasOwn(this.#v,e))throw Error(`There is no file named "${e}".`);if(Object.keys(this.#v).length===1)throw Error(`"${e}" can't be removed: it's the only file.`);let t=this.#Me(e);if(t)throw Error(`"${e}" can't be removed: ${t}.`);this.#x===e&&this.openFile(this.#Ie(e)),delete this.#v[e],this.#p?.forgetFiles(Object.keys(this.#v)),this.#X=this.#X.filter(t=>t!==e),this.#Ee(),this.#Le(`remove`,e)}get stdin(){return this.#se()?this.#u.value:this.#f?.value??ie(this)??``}set stdin(e){e=e==null?``:String(e),this.#se()?(this.#u.value=e,this.#l.hidden=!1,this.#ut()):this.#f={value:e,shown:!0}}#se(){return this.#W&&!!this.#u}get language(){return this.getAttribute(`language`)||`python`}set language(e){this.setAttribute(`language`,e)}getCode(){return this.code}getFiles(){return this.#Te()}reset(){this.#ge(),this.#Ye(),this.#re=null,this.#v={...this.#y},this.#x=this.#Ce(),this.#d!==null&&(this.#u.value=this.#d),this.#ve(),this.#Ee(),this.#he(),this.#yt(),this.#c.hidden=!0,this.#lt(),this.#J=null,this.#ut(),this.#vt(this.#h?.ready?this.#h.readyMessage??`${this.#h.label} ready`:``,`idle`),this.#ke()&&this.#ft(0)}#ce(){return this.#ie?this.#ie.widget.run():this.#w?Promise.resolve(void 0):null}async run(){let e=this.#ce();if(e)return e;await this.#m;let t=this.#ce();if(t)return t;let n=this.#Te(),r=this.getAttribute(`entry`);if(r&&!(r in n))return this.#xe(r,n);this.#be=!1;let i=this.#Ce(),a=n[i]??``;this.#w=!0,this.#E=!1,this.#n.disabled=!0,this.#r.hidden=!1,this.#yt(),this.#c.hidden=!1;let o=this.practice;this.hasAttribute(`practice`)&&!o&&this.#bt(`The practice attribute is not valid JSON.
`,`cp-err`),this.#J=n,this.#Y=this.#u.value,this.#ut(),this.#ct()&&this.#X.length&&this.#bt(`${this.#X.join(`, `)}: HTML tags in this file's markup were read as elements, so its code is incomplete. Write < as &lt;, or put the code in <script type="text/plain">. A <script> left unescaped runs on the host page.\n`,`cp-err`);let s=this.#k,c=new Promise((e,t)=>{this.#D=()=>t(new S)});c.catch(()=>{}),this.#Et(`py-run`,{code:a,entry:i,files:n,language:this.language,...o?{practice:o}:{}});try{if(s!==this.#k)throw new S;let e=await Promise.race([this.#me(),c]);if(this.#D=null,this.#E||s!==this.#k)throw new S;if(o&&!e.supportsPractice)throw Error(`Practice mode is not available for ${e.label}.`);this.#vt(`Queued…`,`busy`),this.#s.hidden=!1;let t=e.run(a,{stdin:this.#u.value,files:n,entry:i,onStart:()=>this.#vt(`Running…`,`busy`),onProgress:e=>this.#vt(e.message,`busy`),onStdout:e=>this.#bt(e),onStderr:e=>this.#bt(e,`cp-err`,!0),onEcho:e=>this.#bt(e,`cp-in`),onStdinRequest:()=>this.#St(),...o?{practice:o}:{},...this.#ct()?{preview:{host:this.#K,onStart:()=>this.#vt(`Running…`,`busy`),onConsole:(e,t)=>{this.#bt(`${t}\n`,e===`error`?`cp-err`:e===`warn`?`cp-warn`:void 0),this.#Dt(`playpad-console`,{level:e,text:t,language:this.language})},onRender:e=>this.#Dt(`playpad-render`,{rootText:e,language:this.language}),onError:e=>{this.#vt(`Error`,`error`),this.#Et(`py-error`,{...e,language:this.language})}}}:{}});this.#T={runtime:e,run:t};let r=await t;if(r.table&&this.#Tt(r.table),r.value!==void 0&&this.#bt(`${r.value}\n`,`cp-value`),r.hint&&this.#wt(r.hint,C.has(r)),r.failed=e.statusDecidesFailure?r.failed===!0:!!r.stderr,r.failed)this.#vt(`Error · ${r.durationMs} ms`,`error`),this.#Et(`py-error`,{message:r.problem?.message??r.stderr??``,hint:r.hint,language:this.language,...r.problem??{}});else if(r.cases){let e=r.cases.filter(e=>e.expected!==void 0).length,t=r.passed===e;this.#vt(e?`${r.passed} of ${e} passed · ${r.durationMs} ms`:`Done in ${r.durationMs} ms`,t?`ok`:`error`)}else this.#vt(`Done in ${r.durationMs} ms`,`ok`);return this.#Et(`py-output`,{...r,language:this.language}),r}catch(e){if(s!==this.#k&&!this.#T)this.#bt(`
[stopped]
`,`cp-err`);else if(e instanceof S)this.#bt(`
[stopped]
`,`cp-err`),this.#vt(`Stopped`,`error`);else{let t=e instanceof Error?e.message:String(e);this.#bt(t+`
`,`cp-err`),this.#vt(`Failed to start`,`error`),this.#Et(`py-error`,{message:t,language:this.language})}return}finally{let e=s===this.#k||this.#T!==null;this.#D=null,this.#T=null,this.#Ct(null),this.#xt(),this.#w=!1,this.#n.disabled=!1,this.#r.hidden=!(this.#ct()&&this.#h?.hasLivePreview?.(this.#K)),e&&(this.#s.hidden=!0)}}stop(){this.#ie?this.#ie.widget.stop():this.#T?this.#T.runtime.stop?.(this.#T.run):this.#w?this.#E=!0:this.#ct()&&this.#h?.hasLivePreview?.(this.#K)&&(this.#lt(),this.#r.hidden=!0,this.#vt(`Stopped`,`idle`))}openWindow(){if(this.#ie)return this.#ie.window.focus(),!0;if(this.#ae)return!1;let e=window.open(``,`_blank`,`popup,width=1280,height=800`);if(!e)return this.#vt(`The browser blocked the new window`,`error`),!1;let t=this.#Te(),n=this.#x,r=document.createElement(this.localName);for(let e of[`language`,`entry`,`file-view`,`file-view-switch`,`file-actions`,`change-marks`,`preview-height`,`tree-width`,`theme`,`theme-controls`,`readonly`,`stdin`]){let t=this.getAttribute(e);t!==null&&r.setAttribute(e,t)}r.setAttribute(`data-window`,``),r.#ae=this,r.#oe={...this.#y},r.#S=t,r.#re=this.#re,r.#d=this.#d,r.#f={value:this.#u.value,shown:!this.#l.hidden},this.#lt(),this.#r.hidden=!0,e.document.title=`Code playground`,e.document.documentElement.style.height=`100%`,e.document.body.style.cssText=`margin:0;height:100%`,e.document.body.append(r);let i=()=>this.closeWindow();return window.addEventListener(`pagehide`,i),this.#ie={window:e,widget:r,onLeave:i,timer:setInterval(()=>{e.closed&&this.closeWindow()},300)},this.#e.querySelector(`.cp-root`)?.classList.add(`cp-popped`),r.#m?.then(()=>(r.openFile(n),r.run())),!0}closeWindow(){let e=this.#ie;if(!e)return;this.#ie=null,clearInterval(e.timer),window.removeEventListener(`pagehide`,e.onLeave);let{widget:t}=e,n=t.#Te(),r=t.#x,i={value:t.#u.value,shown:!t.#l.hidden};t.#lt(),t.remove(),e.window.closed||e.window.close(),this.#e.querySelector(`.cp-root`)?.classList.remove(`cp-popped`),this.files=n,this.#re=t.#re,this.#u.value=i.value,this.#l.hidden=!i.shown;let a=t.getAttribute(`file-view`);a!==this.getAttribute(`file-view`)&&(a===null?this.removeAttribute(`file-view`):this.setAttribute(`file-view`,a)),this.openFile(r),this.#vt(``,`idle`),this.#ke()&&this.#ft(0)}prewarm(){return this.#me()}connectedCallback(){this.#W?(this.#ht(),this.#pe()):!this.textContent?.trim()&&document.readyState===`loading`?document.addEventListener(`DOMContentLoaded`,()=>this.isConnected&&!this.#W&&this.#le(),{once:!0}):this.#le()}disconnectedCallback(){this.#j?.disconnect(),this.#j=null,this.#M?.removeEventListener(`change`,this.#P),this.#M=null,this.#N?.disconnect(),this.#N=null,this.#F?.(),this.#F=null,this.#I&&clearTimeout(this.#I),this.#Ct(null),setTimeout(()=>{this.isConnected||(this.closeWindow(),this.#lt(),this.#A?.(),this.#A=null,this.#p&&(this.#S=this.#Te(),this.#f={value:this.#u.value,shown:!this.#l.hidden},this.#p.destroy(),this.#p=null,this.#m=null,this.#W=!1))},0)}attributeChangedCallback(e,t,n){if(this.#W)switch(e){case`theme`:case`theme-controls`:this.#ht();break;case`height`:this.#_e(),this.#gt();break;case`min-height`:case`max-height`:case`preview-height`:case`tree-width`:this.#gt();break;case`readonly`:this.#p?.setReadOnly(n!==null),this.hasAttribute(`file-actions`)&&(this.#Ye(),this.#Ee());break;case`stdin`:this.#l.hidden=n===null&&!this.#u.value&&this.#d===null;break;case`file-view`:case`file-actions`:this.#Ye(),this.#Ee();break;case`entry`:case`file-view-switch`:this.#Ee();break;case`change-marks`:this.#ut();break;case`language`:this.#lt(),this.#e.querySelector(`.cp-root`)?.classList.toggle(`cp-has-preview`,this.#ct()),this.#h=null,this.#g=null,this.#O=!1,this.#k++,this.#D?.(),this.#A?.(),this.#A=null,this.#_t(null),this.#me().catch(()=>{})}}#le(){this.#W=!0,this.#y=this.#oe??le(this,this.#Se()),this.#X=this.#ct()?ce(this):[],this.#v=this.#S??{...this.#y},this.#x=this.#we(),this.#de(),this.#ht(),this.#gt();let e=this.getAttribute(`persist`);this.#m=(async()=>{if(e&&this.#S==null){let t=await I(e).catch(()=>null),n=t==null?null:ue(t,this.#Se()),r=n&&this.#ke()?await this.#Re(e):null;if(n&&r){let e=[this.#Ce(),...this.#Ne()],t=Z(n,r,this.#y);for(let n of e)!Object.hasOwn(t,n)&&Object.hasOwn(this.#y,n)&&(t[n]=this.#y[n]);this.#Pe(()=>{this.#v=t}),this.#x=this.#we()}else if(n){let e={},t=Object.keys(this.#y),r=Object.keys(n);for(let r of t)e[r]=n[r]??this.#y[r];t.length===1&&r.length===1&&!(t[0]in n)&&(e[t[0]]=n[r[0]]),this.#v=e,this.#x=this.#we()}}this.#Ee();let t=await x(this.language).catch(()=>null),n=t?await t.editorLanguage().catch(()=>null):null;this.#p=await d({parent:this.#t,doc:this.#v[this.#x]??``,name:this.#x,dark:this.#pt(),themeId:this.#mt(),readOnly:this.hasAttribute(`readonly`),language:n,onRun:()=>void this.run(),onChange:e=>this.#dt(e)}),this.#S=null,this.#ht(),this.#he()})(),this.#pe(),this.#h?.ready&&(this.#O&&!this.#be&&this.#vt(this.#h.readyMessage??`${this.#h.label} ready`,`ok`),this.#ue(this.#h))}#ue(e){this.isConnected&&this.#W&&(this.#A?.(),this.#A=e.watchReadyMessage?.((t,n)=>{this.#h===e&&!this.#w&&this.#a.textContent===n&&this.#vt(t,`ok`)})??null)}#de(){let t=document.createElement(`style`);t.textContent=w;let n=document.createElement(`div`);if(n.className=this.#ct()?`cp-root cp-has-preview`:`cp-root`,n.innerHTML=`
      <div class="cp-toolbar">
        <button class="cp-primary" part="run-button" data-action="run">Run</button>
        <button class="cp-danger" part="stop-button" data-action="stop" hidden>Stop</button>
        <button data-action="reset">Reset</button>
        <span class="cp-spacer"></span>
        <button part="file-view-button" class="cp-icon-button" data-action="file-view" hidden></button>
        <button part="theme-button" class="cp-icon-button" data-action="theme">
          <svg class="cp-theme-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
          <svg class="cp-theme-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
        </button>
        <label part="editor-theme-picker" class="cp-theme-picker" title="Editor theme">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0 0 18c1.4 0 2-.9 2-1.8 0-1.2-1-1.7-1-2.7 0-1 .8-1.5 1.8-1.5H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15.5" cy="7.5" r="1"/></svg>
          <select aria-label="Editor theme">
            ${[`dark`,`light`].map(t=>`<optgroup label="${t===`dark`?`Dark`:`Light`}">${e.filter(e=>e.mode===t).map(e=>`<option value="${e.id}">${e.label}</option>`).join(``)}</optgroup>`).join(``)}
          </select>
        </label>
        <button part="window-button" class="cp-icon-button cp-window-button" data-action="window" aria-label="Open in window" title="Open in a separate window you can resize">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>
        </button>
        <span class="cp-status" data-state="idle"></span>
        <span class="cp-notice" part="notice" hidden></span>
      </div>
      <div class="cp-progress" hidden></div>
      <div class="cp-window-note">
        <span>Running in a separate window.</span>
        <button data-action="show-window">Show window</button>
        <button data-action="close-window">Bring back here</button>
      </div>
      <div class="cp-body">
        <div class="cp-source">
          <div class="cp-tabs" part="tabs" hidden></div>
          <div class="cp-split cp-split-tree" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Resize the file tree"></div>
          <div class="cp-editor"></div>
          <div class="cp-file-overlay cp-file-pop" hidden></div>
          <div class="cp-file-overlay cp-file-message" role="status" hidden></div>
          <div class="cp-stdin" hidden>
            <label>Standard input</label>
            <textarea rows="2" spellcheck="false"></textarea>
          </div>
        </div>
        <div class="cp-split cp-split-main" role="separator" tabindex="0" aria-label="Resize the code and the preview"></div>
        <div class="cp-preview-pane">
          <div class="cp-preview" part="preview"></div>
          <div class="cp-split cp-split-console" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize the preview and the console"></div>
          <pre class="cp-output" part="output" hidden></pre>
          <div class="cp-stale-note" part="stale-note" role="status" hidden></div>
        </div>
      </div>`,this.#e.replaceChildren(t,n),this.#n=n.querySelector(`[data-action="run"]`),this.#r=n.querySelector(`[data-action="stop"]`),this.#i=n.querySelector(`[data-action="reset"]`),this.#a=n.querySelector(`.cp-status`),this.#o=n.querySelector(`.cp-notice`),this.#s=n.querySelector(`.cp-progress`),this.#C=n.querySelector(`.cp-tabs`),this.#t=n.querySelector(`.cp-editor`),this.#l=n.querySelector(`.cp-stdin`),this.#u=n.querySelector(`.cp-stdin textarea`),this.#c=n.querySelector(`.cp-output`),this.#K=n.querySelector(`.cp-preview`),this.#q=n.querySelector(`.cp-stale-note`),this.#ee=n.querySelector(`.cp-file-pop`),this.#te=n.querySelector(`.cp-file-message`),!this.#ct()){let e=document.createElement(`div`);e.className=`cp-output-box`,n.querySelector(`.cp-source`).after(e),e.append(this.#c,this.#q)}this.#ae||(this.#d=ie(this));let r=this.#f;this.#f=null,this.#u.value=r?r.value:this.#d??``,this.#l.hidden=!(this.hasAttribute(`stdin`)||this.#d!==null||r?.shown),this.#u.addEventListener(`input`,()=>{this.#l.classList.remove(`cp-attention`),this.#ut()}),this.#C.addEventListener(`click`,e=>{let t=e.target,n=t.closest(`[data-file-action]`);if(n){this.#Ge(n);return}let r=t.closest(`[data-more]`);if(r){this.#it(r,r.dataset.more);return}if(t.closest(`[data-target-root]`)){this.#Q=``,this.#Ee(),this.#C.querySelector(`[data-target-root]`)?.focus();return}let i=t.closest(`button[data-file]`);i&&this.openFile(i.getAttribute(`data-file`));let a=t.closest(`button[data-folder]`)?.dataset.folder;a!==void 0&&(this.#ke()&&(this.#Q=a),this.#Z.delete(a)||this.#Z.add(a),this.#Ee())}),this.#n.addEventListener(`click`,()=>void this.run()),this.#r.addEventListener(`click`,()=>this.stop()),this.#i.addEventListener(`click`,()=>this.#st()),this.#ee.addEventListener(`keydown`,e=>{let t={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[e.key];if(e.key!==`Escape`&&!t)return;if(e.preventDefault(),!t)return this.#nt(!0);let n=[...this.#ee.querySelectorAll(`button`)];n[(n.indexOf(this.#e.activeElement)+t+n.length)%n.length]?.focus()}),this.#ee.addEventListener(`focusout`,e=>{let t=e.relatedTarget;t&&!this.#ee.contains(t)&&this.#nt(!1)}),n.addEventListener(`pointerdown`,e=>{!this.#ee.hidden&&!e.composedPath().includes(this.#ee)&&this.#nt(!1)}),n.querySelector(`[data-action="theme"]`).addEventListener(`click`,()=>{c({mode:this.#pt()?`light`:`dark`})}),n.querySelector(`.cp-theme-picker select`).addEventListener(`change`,t=>{let n=t.target.value,r=e.find(e=>e.id===n)?.mode;r&&c({mode:r,[r]:n})}),n.querySelector(`[data-action="file-view"]`).addEventListener(`click`,()=>{this.setAttribute(`file-view`,this.getAttribute(`file-view`)===`tree`?`tabs`:`tree`)}),n.querySelector(`[data-action="window"]`).addEventListener(`click`,()=>this.openWindow()),n.querySelector(`[data-action="show-window"]`).addEventListener(`click`,()=>this.openWindow()),n.querySelector(`[data-action="close-window"]`).addEventListener(`click`,()=>this.closeWindow()),this.#fe(n);let i=()=>void this.#me().catch(()=>{});this.#t.addEventListener(`pointerdown`,i,{once:!0}),this.#t.addEventListener(`focusin`,i,{once:!0})}#fe(e){let t=e.querySelector(`.cp-body`),n=e.querySelector(`.cp-source`),r=e.querySelector(`.cp-preview`),i=e.querySelector(`.cp-preview-pane`),a=this.#C,o=(e,t,n)=>Math.round(Math.max(t,Math.min(e,Math.max(t,n)))),s=(t,n)=>e.style.setProperty(t,`${n}px`),c=(t,n,r,i,a)=>{let o=()=>t.setAttribute(`aria-orientation`,n()===`x`?`vertical`:`horizontal`);t.addEventListener(`pointerdown`,a=>{a.preventDefault();let o=n()===`x`,s=o?a.clientX:a.clientY,c=r();t.setPointerCapture(a.pointerId),e.classList.add(`cp-dragging`,o?`cp-dragging-x`:`cp-dragging-y`);let l=e=>i(c+(o?e.clientX:e.clientY)-s),u=()=>{e.classList.remove(`cp-dragging`,`cp-dragging-x`,`cp-dragging-y`),t.removeEventListener(`pointermove`,l),t.removeEventListener(`pointerup`,u),t.removeEventListener(`pointercancel`,u)};t.addEventListener(`pointermove`,l),t.addEventListener(`pointerup`,u),t.addEventListener(`pointercancel`,u)}),t.addEventListener(`keydown`,e=>{let t={ArrowLeft:-24,ArrowUp:-24,ArrowRight:24,ArrowDown:24}[e.key];t&&(e.preventDefault(),i(r()+t))}),t.addEventListener(`dblclick`,a),t.addEventListener(`focus`,o),t.addEventListener(`pointerenter`,o)},l=()=>getComputedStyle(t).flexDirection===`row`&&getComputedStyle(t).display===`flex`;c(e.querySelector(`.cp-split-tree`),()=>`x`,()=>a.getBoundingClientRect().width,e=>s(`--cp-tree-width`,o(e,90,n.getBoundingClientRect().width-160)),()=>e.style.removeProperty(`--cp-tree-width`)),c(e.querySelector(`.cp-split-main`),()=>l()?`x`:`y`,()=>l()?n.getBoundingClientRect().width:this.#t.getBoundingClientRect().height,n=>{l()?s(`--cp-source-width`,o(n,200,t.getBoundingClientRect().width-200)):(s(`--cp-editor-height`,o(n,80,this.#ae?t.getBoundingClientRect().height-100:2e3)),e.classList.add(`cp-editor-sized`))},()=>{e.style.removeProperty(`--cp-source-width`),e.style.removeProperty(`--cp-editor-height`),e.classList.remove(`cp-editor-sized`)}),c(e.querySelector(`.cp-split-console`),()=>`y`,()=>r.getBoundingClientRect().height,e=>s(`--cp-preview-height`,o(e,60,l()||this.#ae?i.getBoundingClientRect().height-40:2e3)),()=>e.style.removeProperty(`--cp-preview-height`))}#pe(){this.#ae||this.#j||typeof IntersectionObserver>`u`||(this.#j=new IntersectionObserver(e=>{e.some(e=>e.isIntersecting)&&(this.#j?.disconnect(),this.#j=null,this.#me().then(()=>{this.hasAttribute(`autorun`)&&this.run()}).catch(()=>{}))},{rootMargin:`300px`}),this.#j.observe(this))}#me(){if(!this.#g||this.#_){this.#_=!1;let e=this.#k,t=()=>e===this.#k,n=()=>this.#g,r=e=>{if(!t())return n();this.#_=!0,this.#s.hidden=!0,this.#vt(`Runtime unavailable`,`error`);let r=e instanceof Error?e.message:String(e);throw this.#bt(r+`
`,`cp-err`),this.#c.hidden=!1,e};this.#g=(async()=>{let e;try{e=await x(this.language)}catch(e){return r(e)}if(!t())return n();this.#h=e,this.#_t(e),!e.ready&&!this.#be&&(this.#s.hidden=!1,this.#vt(`Loading ${e.label}…`,`busy`));try{await e.load(e=>{t()&&!this.#w&&!this.#be&&this.#vt(e.message,e.phase===`ready`?`ok`:`busy`)})}catch(e){return r(e)}finally{t()&&(this.#s.hidden=!0)}return!t()||(this.#he(),!this.#O&&(this.#O=!0,this.#be||this.#vt(e.readyMessage??`${e.label} ready`,`ok`),this.#Et(`py-ready`,{language:e.id,label:e.label}),!t()))?n():(this.#ue(e),e)})()}return this.#g}async#he(){if(!this.#p)return;let e=this.#x,t=await D(e,this.language);if(t){this.#x===e&&this.#p?.setLanguage(t);return}let n=e.includes(`.`)?null:await(this.#h??await x(this.language).catch(()=>null))?.editorLanguage().catch(()=>null);this.#x===e&&this.#p?.setLanguage(n??[])}#ge(){if(this.getAttribute(`height`)!==`auto`||this.#ae)return;let e=this.#e.querySelector(`.cp-root`),t=this.#t.getBoundingClientRect().height;e&&t&&!e.classList.contains(`cp-editor-sized`)&&(e.style.setProperty(`--cp-editor-height`,`${t}px`),e.classList.add(`cp-editor-sized`),this.#b=!0)}#_e(){if(!this.#b)return;this.#b=!1;let e=this.#e.querySelector(`.cp-root`);e?.style.removeProperty(`--cp-editor-height`),e?.classList.remove(`cp-editor-sized`)}#ve(){this.#p?.openFile(this.#x,this.#v[this.#x]??``),this.#p?.forgetFiles([]),this.#ye()}#ye(){this.#p?this.#p.setCode(this.#v[this.#x]??``):this.#m?.then(()=>{this.#p?.setCode(this.#v[this.#x]??``),this.#Ee()})}#be=!1;#xe(e,t){let n=Object.keys(t),r=`This widget's entry is "${e}", but it has no file of that name${n.length?` (its files: ${n.join(`, `)})`:``}. Set entry to one of its files.\n`;this.#yt(),this.#c.hidden=!1,this.#bt(r,`cp-err`),this.#be=!0,this.#vt(`Error · entry not found`,`error`);let i={stdout:``,stderr:r,durationMs:0,failed:!0};return this.#Et(`py-error`,{message:r,language:this.language}),this.#Et(`py-output`,{...i,language:this.language}),i}#Se(){return this.getAttribute(`entry`)||oe(this.language)}#Ce(){let e=Object.keys(this.#v),t=this.getAttribute(`entry`);if(t&&e.includes(t))return t;if(this.#re&&e.includes(this.#re))return this.#re;let n=this.#ct()&&e.includes(`index.html`)?`index.html`:oe(this.language);if(e.includes(n))return n;if(this.language===`next`){let t=e.filter(e=>/^(src\/)?app\/(\([^/]+\)\/)*page\.(jsx?|tsx?)$/.test(e)).sort((e,t)=>e.split(`/`).length-t.split(`/`).length)[0];if(t)return t}return e[0]??n}#we(){let e=this.getAttribute(`open-file`);return e&&e in this.#v?e:this.#Ce()}#Te(){if(this.#ie)return this.#ie.widget.#Te();let e={...this.#v};if(this.#p)for(let t of Object.keys(e))e[t]=this.#p.fileCode(t,e[t]);return e}#Ee(){let e=Object.keys(this.#v),t=this.#ke();this.#C.hidden=e.length<2&&!t,this.#e.querySelector(`.cp-root`)?.classList.toggle(`cp-file-actions`,t),this.#De();let n=t?this.#He():null,r=!this.#C.hidden&&this.getAttribute(`file-view`)===`tree`;if(this.#C.classList.toggle(`cp-tree`,r),this.#e.querySelector(`.cp-root`)?.classList.toggle(`cp-has-tree`,r),this.#C.hidden){this.#C.replaceChildren();return}if(r){this.#Oe(e),this.#ut(),t&&this.#Ue(n);return}let i=this.#Ce();if(this.#C.replaceChildren(...e.map(e=>{if(this.#$?.from===e)return this.#Ve();let n=document.createElement(`button`);n.dataset.file=e;let r=e.lastIndexOf(`/`)+1;if(r){let t=document.createElement(`span`);t.className=`cp-tab-folder`,t.textContent=e.slice(0,r),n.setAttribute(`aria-label`,e),n.append(t)}return n.append(e.slice(r)),n.setAttribute(`aria-pressed`,String(e===this.#x)),e===i&&(n.classList.add(`cp-entry`),n.title=`entry point — this is the file Run executes`),t?this.#Be(n,e):n})),t){if(this.#$&&this.#$.kind!==`rename`)this.#C.append(this.#Ve());else{let e=this.#ze(`new-file`,`New file`,`+`);e.classList.add(`cp-file-new`),this.#C.append(e)}}this.#ut(),t&&this.#Ue(n)}#De(){let e=this.#e.querySelector(`[data-action="file-view"]`);if(!e)return;e.hidden=!this.hasAttribute(`file-view-switch`)||this.#C.hidden;let t=this.getAttribute(`file-view`)===`tree`,n=t?`Show files as tabs`:`Show files as a tree`;e.setAttribute(`aria-label`,n),e.title=n,e.innerHTML=t?K:G}#Oe(e){let t=this.#Ce(),n=this.#ke(),r=[],i=this.#$,a=i?.folder?[...e,`${i.folder}/`]:e;if(n){let e=document.createElement(`div`);e.className=`cp-tree-head`;let t=document.createElement(`button`);t.type=`button`,t.className=`cp-tree-root`,t.dataset.targetRoot=``,t.textContent=`Files`,t.title=`Add new files and folders at the top level`,this.#Q===``&&t.setAttribute(`aria-current`,`true`);let n=this.#Ke(),i=n?`in ${n}`:`at the top level`,a=this.#ze(`new-file`,`New file`,q);a.title=`New file ${i}`;let o=this.#ze(`new-folder`,`New folder`,J);o.title=`New folder ${i}`,e.append(t,a,o),r.push(e)}let o=(e,s)=>{let c=a.filter(t=>t.startsWith(e)).map(t=>t.slice(e.length));i&&i.kind!==`rename`&&`${i.folder}/`===(e||`/`)&&r.push(this.#Ve(s));let l=[...new Set(c.filter(e=>e.includes(`/`)).map(e=>e.slice(0,e.indexOf(`/`))))].sort();for(let t of l){let i=e+t,a=!this.#Z.has(i),c=document.createElement(`button`);if(c.className=`cp-tree-folder`,c.dataset.folder=i,c.textContent=t,c.setAttribute(`aria-expanded`,String(a)),n&&this.#Q===i&&c.setAttribute(`aria-current`,`true`),c.style.setProperty(`--cp-depth`,String(s)),n){let e=this.#ze(`new-file`,`New file in ${i}`,`+`);e.dataset.in=i;let t=document.createElement(`div`);t.className=`cp-file-row`,t.append(c,e),r.push(t)}else r.push(c);a&&o(`${i}/`,s+1)}for(let a of c.filter(e=>e&&!e.includes(`/`)).sort()){let o=e+a;if(i?.from===o){r.push(this.#Ve(s));continue}let c=document.createElement(`button`);c.dataset.file=o,c.textContent=a,c.setAttribute(`aria-label`,o),c.setAttribute(`aria-pressed`,String(o===this.#x)),c.style.setProperty(`--cp-depth`,String(s)),o===t&&(c.classList.add(`cp-entry`),c.title=`entry point — this is the file Run executes`),r.push(n?this.#Be(c,o):c)}};o(``,0),this.#C.replaceChildren(...r)}#ke(){return this.hasAttribute(`file-actions`)&&!this.hasAttribute(`readonly`)}#Ae(){if(!this.#W)throw Error(`Add the widget to the page before changing its files.`)}#je(e,t){let n=X(e);if(n)return n;let r=Object.keys(this.#v).filter(e=>e!==t);if(r.includes(e))return`A file named "${e}" already exists.`;if(r.some(t=>t.startsWith(`${e}/`)))return`"${e}" is a folder.`;let i=r.find(t=>e.startsWith(`${t}/`));return i?`"${i}" is a file, so it can't hold other files.`:null}#Me(e){return e===this.#Ce()?`it's the entry file`:this.#Ne().has(e)?`this ${this.language} project needs it`:null}#Ne(){let e=/* @__PURE__ */ new Set,t=Object.keys(this.#v);if(this.language===`next`)for(let n of t)/^(src\/)?app\/layout\.(jsx?|tsx?)$/.test(n)&&e.add(n);if(this.language!==`react`)return e;for(let n of[`src/main.jsx`,`src/main.js`])t.includes(n)&&e.add(n);let n=this.#Te()[`index.html`];if(n===void 0)return e;e.add(`index.html`);let r=new DOMParser().parseFromString(n,`text/html`);for(let n of r.querySelectorAll(`script[src], link[rel="stylesheet"][href]`)){let r=(n.getAttribute(`src`)??n.getAttribute(`href`)).replace(/^\.?\//,``);t.includes(r)&&e.add(r)}return e}#Pe(e){let t=this.#Ce();e(),this.#Ce()!==t&&Object.hasOwn(this.#v,t)&&(this.#re=t)}#Fe(e){for(let t=e.indexOf(`/`);t!==-1;t=e.indexOf(`/`,t+1))this.#Z.delete(e.slice(0,t))}#Ie(e){let t=[...this.#C.querySelectorAll(`button[data-file]`)].map(e=>e.dataset.file),n=t.indexOf(e);return(n===-1?void 0:t[n+1]??t[n-1])??Object.keys(this.#v).find(t=>t!==e)}#Le(e,t,n){this.#ft(0),this.#Dt(`playpad-files-change`,{action:e,name:t,...n?{previousName:n}:{},files:this.#Te()})}async#Re(e){let t=await B(e).catch(()=>null);if(!t)return null;try{return JSON.parse(t)}catch{return null}}#ze(e,t,n){let r=document.createElement(`button`);return r.type=`button`,r.className=`cp-file-tool`,r.dataset.fileAction=e,r.setAttribute(`aria-label`,t),r.title=t,r.innerHTML=n,r}#Be(e,t){let n=document.createElement(`div`);if(n.className=`cp-file-row`,n.append(e),this.#Me(t))return n;let r=document.createElement(`button`);return r.type=`button`,r.className=`cp-file-tool cp-file-more`,r.dataset.more=t,r.textContent=`⋯`,r.setAttribute(`aria-label`,`Actions for ${t}`),r.setAttribute(`aria-expanded`,`false`),r.title=`Rename or remove`,n.append(r),n}#Ve(e=0){let t=this.#$,n=document.createElement(`form`);n.className=`cp-file-field`,n.style.setProperty(`--cp-depth`,String(e));let r=document.createElement(`input`);r.type=`text`,r.value=t.value,r.autocapitalize=`off`,r.autocomplete=`off`,r.spellcheck=!1,r.placeholder=t.kind===`folder`?`components`:`TaskLine.jsx`;let i=t.folder?` in ${t.folder}`:``;r.setAttribute(`aria-label`,t.kind===`rename`?`New name for ${t.from}`:t.kind===`folder`?`Name of the new folder${i}`:`Name of the new file${i}`),r.addEventListener(`input`,()=>{t.value=r.value,this.#Qe(``)}),r.addEventListener(`keydown`,e=>{e.key===`Escape`&&(e.preventDefault(),this.#Xe())});let a=document.createElement(`button`);return a.type=`button`,a.className=`cp-file-tool`,a.dataset.fileAction=`cancel`,a.textContent=`×`,a.setAttribute(`aria-label`,`Cancel`),n.addEventListener(`submit`,e=>{e.preventDefault(),this.#Ze()}),n.append(r,a),n}#He(){let e=this.#e.activeElement;if(!e||!this.#C.contains(e))return null;if(e.closest(`.cp-file-field`))return{field:!0};let{file:t,folder:n,more:r}=e.dataset;return{file:t,folder:n,more:r}}#Ue(e){let t=this.#C.querySelector(`.cp-file-field input`);if(t&&this.#$?.fresh){this.#$.fresh=!1,t.focus();let e=this.#$.kind===`rename`?t.value.lastIndexOf(`.`):-1;e>0?t.setSelectionRange(t.value.lastIndexOf(`/`)+1,e):t.setSelectionRange(t.value.length,t.value.length)}else e?.field?t?.focus():e&&this.#We(e)?.focus();let n=this.#C.querySelector(`button[aria-pressed="true"]`);if(n&&!t){let e=this.#C.getBoundingClientRect(),t=n.getBoundingClientRect();t.left<e.left?this.#C.scrollLeft-=e.left-t.left:t.right>e.right-32&&(this.#C.scrollLeft+=t.right-e.right+32),t.top<e.top?this.#C.scrollTop-=e.top-t.top:t.bottom>e.bottom&&(this.#C.scrollTop+=t.bottom-e.bottom)}}#We(e){return[...this.#C.querySelectorAll(`button`)].find(({dataset:t})=>e.file!==void 0&&t.file===e.file||e.folder!==void 0&&t.folder===e.folder||e.more!==void 0&&t.more===e.more)}#Ge(e){let t=e.dataset.fileAction;if(t===`cancel`)return this.#Xe();let n=this.getAttribute(`file-view`)===`tree`,r=e.dataset.in??this.#Ke();this.#Fe(`${r}/`),this.#qe(t===`new-folder`?{kind:`folder`,folder:r,value:``,fresh:!0}:n?{kind:`file`,folder:r,value:``,fresh:!0}:{kind:`file`,folder:``,value:r&&`${r}/`,fresh:!0})}#Ke(){let e=this.#Q;return e===``||e&&Object.keys(this.#v).some(t=>t.startsWith(`${e}/`))?e:this.#x.includes(`/`)?this.#x.slice(0,this.#x.lastIndexOf(`/`)):``}#qe(e){this.#nt(!1),this.#Qe(``),this.#$=e,this.#Ee()}#Je(e){let t=this.getAttribute(`file-view`)===`tree`?e.lastIndexOf(`/`):-1;this.#qe({kind:`rename`,from:e,folder:t===-1?``:e.slice(0,t),value:e.slice(t+1),fresh:!0})}#Ye(){this.#$=null,this.#Q=null,this.#ee&&(this.#ee.hidden=!0,this.#Qe(``))}#Xe(){let e=this.#$?.from;this.#$=null,this.#Qe(``),this.#Ee(),(e&&this.#We({more:e})||this.#We({file:this.#x}))?.focus()}#Ze(){let e=this.#$;if(!e)return;let t=e.value.trim(),n=this.getAttribute(`file-view`)===`tree`;if(e.kind===`folder`||e.kind===`file`&&t.endsWith(`/`)){if(!n)return this.#Qe(`Add a file name after the folder.`,!0);if(!t)return this.#Qe(`A folder needs a name.`,!0);let r=Y(e.folder,t.replace(/\/$/,``)),i=Object.keys(this.#v).some(e=>e.startsWith(`${r}/`))?null:this.#je(r);return i?this.#Qe(i,!0):(this.#Fe(`${r}/`),this.#qe({kind:`file`,folder:r,value:``,fresh:!0}))}if(!t)return this.#Qe(`A file needs a name.`,!0);let r=Y(e.folder,t);if(e.kind===`rename`&&r===e.from)return this.#Xe();if(Object.hasOwn(this.#v,r))return this.#$=null,this.openFile(r),this.#p?.focus(),this.#Qe(`"${r}" already exists, so it's open now.`,!1,4e3);let i=this.#je(r,e.from);if(i)return this.#Qe(i,!0);if(this.#$=null,this.#Qe(``),e.kind===`rename`){let t=this.#x===e.from;this.renameFile(e.from,r),t?this.#p?.focus():this.#We({file:r})?.focus()}else this.addFile(r),this.#p?.focus()}#Qe(e,t=!1,n=0){this.#ne&&clearTimeout(this.#ne),this.#ne=n?setTimeout(()=>this.#Qe(``),n):null,this.#te.textContent=e,this.#te.hidden=!e,this.#te.classList.toggle(`cp-file-refused`,t),this.#C.querySelector(`.cp-file-field input`)?.setAttribute(`aria-invalid`,String(!!e&&t)),e&&this.#$e(this.#te,t&&this.#C.querySelector(`.cp-file-field`)||this.#C)}#$e(e,t){e.hidden=!1;let n=e.parentElement.getBoundingClientRect(),r=t.getBoundingClientRect();e.style.top=`${Math.max(0,Math.min(r.bottom-n.top+2,n.height-e.offsetHeight))}px`,e.style.left=`${Math.max(0,Math.min(r.left-n.left,n.width-e.offsetWidth))}px`}#et=null;#tt(e,t){this.#nt(!1),this.#et=e,this.#ee.replaceChildren(...t),this.#$e(this.#ee,e),this.#ee.querySelector(`button`)?.focus()}#nt(e){this.#ee&&!this.#ee.hidden&&(this.#ee.hidden=!0,this.#ee.replaceChildren(),this.#ee.removeAttribute(`role`),this.#ee.removeAttribute(`aria-label`),this.#et?.setAttribute(`aria-expanded`,`false`),e&&this.#et?.focus(),this.#et=null)}#rt(e,t,n=``){let r=document.createElement(`button`);return r.type=`button`,r.textContent=e,r.className=n,r.addEventListener(`click`,t),r}#it(e,t){let n=()=>{this.#Te()[t]?.trim()?this.#at(e,`Remove ${t}? Its code will be lost.`,`Remove`,()=>this.#ot(t)):this.#ot(t)},r=this.#rt(`Rename`,()=>{this.#nt(!1),this.#Je(t)});this.#tt(e,[r,this.#rt(`Remove`,n)]),e.setAttribute(`aria-expanded`,`true`)}#at(e,t,n,r){let i=document.createElement(`p`);i.textContent=t;let a=document.createElement(`div`);a.className=`cp-file-pop-buttons`,a.append(this.#rt(`Cancel`,()=>this.#nt(!0)),this.#rt(n,()=>{this.#nt(!1),r()},`cp-danger`)),this.#tt(e,[i,a]),this.#ee.setAttribute(`role`,`alertdialog`),this.#ee.setAttribute(`aria-label`,t)}#ot(e){this.#nt(!1);let t=this.#Ie(e);this.removeFile(e),this.#We({file:t})?.focus()}#st(){let e=Object.keys(this.#v),t=Object.keys(this.#y),n=e.length===t.length&&e.every(e=>Object.hasOwn(this.#y,e));if(!this.#ke()||n)return this.reset();this.#at(this.#i,`Reset the project? Files you added go away, and files you removed come back.`,`Reset`,()=>{this.reset(),this.#i.focus()})}#ct(){return this.language===`react`||this.language===`next`}#lt(){this.#K&&(this.#h?.dispose?.(this.#K),this.#K.replaceChildren())}#ut(){if(!this.#q)return;let e=this.getAttribute(`change-marks`)!==`off`,t=this.#Te(),n=this.#J,r=n??this.#y;for(let n of this.#C.querySelectorAll(`button[data-file]`)){let i=n.dataset.file;n.classList.toggle(`cp-unrun`,e&&t[i]!==r[i]),n.classList.toggle(`cp-edited`,e&&t[i]!==this.#y[i])}let i=Object.keys(t),a=i.length!==Object.keys(r).length||i.some(e=>t[e]!==r[e])||n!==null&&this.#u.value!==this.#Y,o=e&&a;this.#n.classList.toggle(`cp-unrun`,o),o?this.#n.title=`Run to see your changes (${/Mac|iPhone|iPad/.test(navigator.platform)?`⌘`:`Ctrl`}+Enter)`:this.#n.removeAttribute(`title`);let s=o&&n!==null?`Code changed since this run`:``;this.#q.textContent!==s&&(this.#q.hidden=!s,this.#q.textContent=s)}#dt(e){this.#v[this.#x]=e,this.#ut(),this.#ft()}#ft(e=400){let t=this.getAttribute(`persist`);if(!t)return;this.#I&&clearTimeout(this.#I);let n=JSON.stringify(this.#Te()),r=this.#ke()?JSON.stringify(this.#y):null,i=()=>{r&&z(t,r).catch(()=>{}),F(t,n).catch(()=>{})};e?this.#I=setTimeout(i,e):i()}#pt(){let e=this.getAttribute(`theme`)??`auto`;if(e===`dark`)return!0;if(e===`light`)return!1;let t=s().mode;if(t)return t===`dark`;let n=typeof document>`u`?``:getComputedStyle(document.documentElement).colorScheme,r=n.includes(`dark`);return r===n.includes(`light`)?!!this.#M?.matches:r}#mt(){return s()[this.#pt()?`dark`:`light`]}#ht(){this.#F??=l(this.#P),!this.#M&&typeof matchMedia==`function`&&(this.#M=matchMedia(`(prefers-color-scheme: dark)`),this.#M.addEventListener(`change`,this.#P)),!this.#N&&typeof MutationObserver==`function`&&typeof document<`u`&&(this.#N=new MutationObserver(this.#P),this.#N.observe(document.documentElement,{attributes:!0,attributeFilter:[`class`,`style`,`data-theme`,`data-color-scheme`,`color-scheme`]}));let e=this.#pt(),t=this.#mt();this.setAttribute(`data-resolved-theme`,e?`dark`:`light`),this.setAttribute(`data-editor-theme`,t),this.#p?.setTheme(e,t);let n=this.getAttribute(`theme`),r=n===`light`||n===`dark`||this.getAttribute(`theme-controls`)===`off`,i=this.#e.querySelector(`[data-action="theme"]`),a=this.#e.querySelector(`.cp-theme-picker`);if(i&&a){let n=e?`Switch to the light theme`:`Switch to the dark theme`;i.hidden=a.hidden=r,i.title=n,i.setAttribute(`aria-label`,n),a.querySelector(`select`).value=t}}#gt(){for(let[e,t]of[[`height`,`--cp-height`],[`min-height`,`--cp-min-height`],[`max-height`,`--cp-max-height`],[`preview-height`,`--cp-preview-height`]]){let n=this.getAttribute(e);n===null||n===``?this.style.removeProperty(t):this.style.setProperty(t,/^\d+$/.test(n)?`${n}px`:n)}let e=this.getAttribute(`tree-width`)?.trim();e?/^(\d+(px)?|\d+(\.\d+)?%)$/.test(e)?this.style.setProperty(`--cp-tree-width`,/\d$/.test(e)?`${e}px`:e):(this.style.removeProperty(`--cp-tree-width`),console.warn(`code-playpad: tree-width="${e}" is not a size. Use a percentage like "20%" or pixels like "240".`)):this.style.removeProperty(`--cp-tree-width`)}#_t(e){let t=e?.notice??``;this.#o.textContent=t,this.#o.title=t,this.#o.hidden=!t}#vt(e,t){this.#a.textContent=e,this.#a.dataset.state=t}#yt(){this.#H&&clearTimeout(this.#H),this.#H=null,this.#z=[],this.#U=0,this.#c.replaceChildren(),this.#L=!0,this.#R=!1}#bt(e,t,n=!1){if(!e)return;let r=n&&this.#R,i=t===`cp-err`&&!this.#L&&!r?`\n${e}`:e;this.#L=i.endsWith(`
`),this.#R=n,this.#z.push({text:i,className:t}),this.#H??=setTimeout(()=>this.#xt(),16)}#xt(){if(this.#H&&clearTimeout(this.#H),this.#H=null,!this.#z.length)return;let e=this.#z;this.#z=[];let t=document.createDocumentFragment(),n=``,r,i=()=>{if(!n)return;let e=document.createElement(`span`);r&&(e.className=r),e.textContent=n,t.appendChild(e),n=``};for(let t of e){if(this.#U>=Q)break;let e=t.text;this.#U+e.length>Q&&(e=e.slice(0,Q-this.#U)+`
… output truncated for display — the full text is in the playpad-output event
`),this.#U+=t.text.length,r!==t.className&&(i(),r=t.className),n+=e}i(),this.#c.hidden=!1;let a=this.#c.querySelector(`.cp-prompt`);a?this.#c.insertBefore(t,a):this.#c.appendChild(t),this.#c.scrollTop=this.#c.scrollHeight}#St(){return this.#xt(),this.#Ct(null),new Promise(e=>{let t=document.createElement(`form`);t.className=`cp-prompt`;let n=document.createElement(`input`);n.type=`text`,n.setAttribute(`aria-label`,`Program input — press Enter to send`),n.autocapitalize=`off`,n.autocomplete=`off`,n.spellcheck=!1;let r=document.createElement(`button`);r.type=`submit`,r.className=`cp-send`,r.textContent=`⏎`,r.title=`Send this line (Enter)`;let i=document.createElement(`button`);i.type=`button`,i.className=`cp-eof`,i.textContent=`EOF`,i.title=`End of input (Ctrl-D) — makes input() raise EOFError`;let a=n=>{this.#B===e&&(this.#B=null,this.#V=null,t.remove(),n===null?this.#bt(`
`,`cp-in`):this.#bt(n+`
`,`cp-in`),this.#xt(),e(n))};t.addEventListener(`submit`,e=>{e.preventDefault(),a(n.value)}),i.addEventListener(`click`,()=>a(null)),n.addEventListener(`keydown`,e=>{(e.key===`Escape`||e.key===`d`&&e.ctrlKey)&&(e.preventDefault(),a(null))}),t.append(n,r,i),this.#c.hidden=!1,this.#c.appendChild(t),this.#c.scrollTop=this.#c.scrollHeight,this.#B=e,this.#V=a,n.focus({preventScroll:!0})})}#Ct(e){this.#V?.(e),this.#V=null,this.#B=null}#wt(e,t){this.#xt();let n=document.createElement(`div`);n.className=`cp-hint`,n.textContent=e,this.#c.hidden=!1,this.#c.appendChild(n),this.#c.scrollTop=this.#c.scrollHeight,t&&(this.#l.hidden=!1,this.#l.classList.add(`cp-attention`))}#Tt(e){this.#xt();let t=document.createElement(`table`);t.className=`cp-table`;let n=t.createTHead().insertRow();for(let t of e.columns){let e=document.createElement(`th`);e.textContent=t,n.appendChild(e)}let r=t.createTBody();for(let t of e.rows){let e=r.insertRow();for(let n of t)e.insertCell().textContent=n==null?``:String(n)}this.#c.hidden=!1,this.#c.appendChild(t)}#Et(e,t){this.#Dt(e,t),this.#Dt(`playpad-${e.slice(3)}`,t)}#Dt(e,t){this.dispatchEvent(new CustomEvent(e,{detail:t,bubbles:!0,composed:!0})),this.#ae?.dispatchEvent(new CustomEvent(e,{detail:t,bubbles:!0,composed:!0}))}};function pe(e=W){typeof window<`u`&&typeof customElements<`u`&&(customElements.get(e)||customElements.define(e,fe))}pe();export{e as _,H as a,c as b,V as c,S as d,te as f,d as g,y as h,L as i,D as l,b as m,pe as n,I as o,x as p,U as r,F as s,fe as t,C as u,s as v,l as y};