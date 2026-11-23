// 设计系统 artifact 的 `project/` 树生成器（ADR-0184 决策 6）：token 产物 + 组件产物。
// 组件：把 @sigla/uikit 的选定组件打成「一个 classic script + 一份样式表」，供 artifact 的 live preview 加载（window.Sigla.*）。
//
// 产物（写到 --out，默认 tooling/design-system/dist；路径与 artifact 的 project/ 一一对应）：
//   project/tokens.json              从 @sigla/design-tokens 生成（src/artifact.ts）
//   project/tokens.css               同一份 token 按 DS 页面的编译规则落成 CSS（页面不发布它，canvas 拷贝要用）
//   project/README.md                artifact/README.md 校验 token 引用后 + 生成的对比度豁免段
//   project/components/bundle.js     IIFE，读 window.React / window.ReactDOM（React 18 由 artifact 侧加载），赋 window.Sigla
//   project/components/bundle.css    只扫打进 bundle 的 uikit 源文件（含 *.card.tsx）与 src/ 运行时的 Tailwind v4 utilities；**不含取值**——
//                                    颜色 / 阴影等值归 artifact 的 tokens.css，这里只带 theme.css 的 `@theme inline` 桥接
//   project/components/<Card>/preview.html  由 uikit 里的 *.card.tsx 生成（src/kit.ts，ADR-0228 决策 2）
//   project/components/Cover/preview.html   原样拷自 artifact/Cover.html
//
// 用法（经 tsx 跑，才能直接 import src/*.ts）：
//   pnpm --filter @sigla/design-system build [-- --out <dir>]
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwind from "@tailwindcss/postcss";
import * as esbuild from "esbuild";
import postcss from "postcss";

import {
  DARK_THEME_IDS,
  renderArtifactReadme,
  renderArtifactTokens,
  renderArtifactTokensCss,
} from "./src/artifact.ts";
import { listCardFiles, loadCards } from "./src/cards.ts";
import { deriveExports, renderEntry } from "./src/exports.ts";
import { BOARD_WIDTH } from "./src/kit-layout.ts";
import { kitBoardTitle, renderDsPreview, renderKitBoards } from "./src/kit.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const UIKIT_SRC = path.dirname(require.resolve("@sigla/uikit"));

function parseOut(argv) {
  const i = argv.indexOf("--out");
  return path.resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : path.join(HERE, "dist"));
}

// React 走全局：artifact 的 preview 帧先加载 React 18 UMD，bundle 不自带一份。
const JSX_RUNTIME_SHIM = `const R = window.React;
function jsx(type, props, key) { const p = Object.assign({}, props); if (key !== undefined) p.key = key; return R.createElement(type, p); }
module.exports = { jsx, jsxs: jsx, Fragment: R.Fragment };`;
const GLOBAL_SHIMS = {
  react: "module.exports = window.React;",
  "react-dom": "module.exports = window.ReactDOM;",
  "react-dom/client": "module.exports = window.ReactDOM;",
  "react/jsx-runtime": JSX_RUNTIME_SHIM,
  "react/jsx-dev-runtime": JSX_RUNTIME_SHIM,
};
const reactGlobals = {
  name: "react-globals",
  setup(build) {
    build.onResolve(
      { filter: /^react(-dom)?(\/(client|jsx-runtime|jsx-dev-runtime))?$/ },
      (args) => ({
        path: args.path,
        namespace: "react-globals",
      }),
    );
    build.onLoad({ filter: /.*/, namespace: "react-globals" }, (args) => ({
      contents: GLOBAL_SHIMS[args.path],
      loader: "js",
    }));
  },
};

// 内联进 <script> 的产物不得出现能提前闭合或逃逸的序列。
function escapeForInlineScript(code) {
  return code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "\\x3C!--");
}

async function buildScript(cards) {
  // window.Sigla 的导出面从 uikit 推导（ADR-0228 决策 1），排除名单与理由见 src/exports.ts；
  // OverlayScope 是 canvas 专用运行时件（浮层挂载点 + data-theme），不属 uikit。
  // 卡片声明（*.card.tsx）与 uikit 同一次构建打进 bundle，浮层 context 才与组件同一份；KitCard / KitGroup 见 src/kit-runtime.tsx。
  const cardFiles = listCardFiles(UIKIT_SRC);
  const entry = [
    renderEntry(await deriveExports(UIKIT_SRC)),
    'export { OverlayScope } from "./src/overlay-scope.tsx";',
    'import { createKit } from "./src/kit-runtime.tsx";',
    ...cardFiles.map((f, i) => `import * as card${i} from ${JSON.stringify(f)};`),
    `const kit = createKit([${cardFiles.map((_, i) => `card${i}`).join(", ")}].flatMap((m) => m.cards ?? [m.card]));`,
    "export const KitCard = kit.KitCard;",
    "export const KitGroup = kit.KitGroup;",
  ].join("\n");
  const result = await esbuild.build({
    stdin: { contents: entry, resolveDir: HERE, loader: "js" },
    bundle: true,
    format: "iife",
    globalName: "Sigla",
    minify: true,
    jsx: "automatic",
    target: "es2020",
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [reactGlobals],
    metafile: true,
    absWorkingDir: HERE,
    write: false,
  });
  const code = escapeForInlineScript(result.outputFiles[0].text).replace(
    /^var Sigla=/,
    "window.Sigla=",
  );
  const header = {
    format: 4,
    namespace: "Sigla",
    components: cards.map((c) => ({ name: c.name })),
  };
  // Tailwind 扫描面 = 实际打进 bundle 的 uikit 源文件与本包运行时（含传递依赖），不手抄清单。
  const uikitInputs = Object.keys(result.metafile.inputs)
    .map((p) => path.resolve(HERE, p))
    .filter(
      (p) => p.startsWith(UIKIT_SRC + path.sep) || p.startsWith(path.join(HERE, "src") + path.sep),
    );
  return { script: `/* @ds-bundle: ${JSON.stringify(header)} */\n${code}`, uikitInputs };
}

async function buildStyles(uikitInputs) {
  // 只取 theme.css 的 `@theme inline` 桥接块：:root / .dark 的取值块归 artifact 的 tokens.css，
  // 两边都带会让后加载的 bundle.css 覆盖页面上的 token 编辑。
  const themeCss = fs.readFileSync(path.join(UIKIT_SRC, "styles/theme.css"), "utf8");
  const bridge = themeCss.match(/^@theme inline \{[\s\S]*?^\}/m);
  if (!bridge) throw new Error("theme.css 里找不到 `@theme inline { … }` 桥接块");
  // 字号角色梯（ADR-0223 决策 1）：与 Tailwind 默认字号一样，值随 utility 进 bundle.css
  const typeRamp = themeCss.match(/^@theme \{[\s\S]*?^\}/m);
  if (!typeRamp) throw new Error("theme.css 里找不到 `@theme { … }` 字号块");

  const sources = uikitInputs;
  const input = [
    // source(none)：关掉自动探测，扫描面只认下面显式列出的 @source。
    '@import "tailwindcss" source(none);',
    // artifact 的主题开关是 <html data-theme>（id = design-tokens 的 mode），不是 web 壳的 .dark class。
    `@custom-variant dark (&:where(${DARK_THEME_IDS.flatMap((id) => [`[data-theme="${id}"]`, `[data-theme="${id}"] *`]).join(", ")}));`,
    ...sources.map((p) => `@source "${p}";`),
    // 与 apps/web/src/style/global.css 的 @theme 对齐（font-mono = tnum）。
    "@theme {",
    // 稿不用等宽字体：font-mono = Inter + tnum（同 apps/web global.css），否则 DataTable 数字列在 canvas 上落成 ui-monospace
    "  --font-mono: var(--font-sans);",
    '  --font-mono--font-feature-settings: "tnum";',
    "}",
    typeRamp[0],
    bridge[0],
  ].join("\n");
  const from = path.join(HERE, "bundle.input.css");
  const result = await postcss([tailwind({ base: HERE })]).process(input, { from });
  if (/<\/style/i.test(result.css)) throw new Error("bundle.css 含 </style，内联会提前闭合");
  return `/* Sigla uikit — Tailwind v4 utilities for the bundled components; values come from tokens.css */\n${result.css}`;
}

// 运行期由组件自己写在元素上的变量：Radix 的定位尺寸、ToggleGroup 的 inline `--gap`。
const RUNTIME_VARS = /^--(radix-|gap$)/;

// bundle.css 引用的 token 必须在 tokens.css 里有定义，否则组件在 canvas 上静默失色。
// 带 fallback 的 `var(--x, …)`（Tailwind 的 --default-* 等）不算。
function assertVarsDefined(styles, tokensCss) {
  const declared = (css) =>
    new Set([...css.matchAll(/(--[A-Za-z0-9_\\.-]+)\s*:/g)].map((m) => m[1]));
  const defined = new Set([...declared(tokensCss), ...declared(styles)]);
  const missing = [
    ...new Set([...styles.matchAll(/var\((--[A-Za-z0-9_-]+)\s*\)/g)].map((m) => m[1])),
  ].filter((name) => !defined.has(name) && !RUNTIME_VARS.test(name));
  if (missing.length > 0) {
    throw new Error(`bundle.css 引用了 tokens.css 未定义的变量：${missing.join(", ")}`);
  }
}

const out = parseOut(process.argv.slice(2));
const projectDir = path.join(out, "project");
const componentsDir = path.join(projectDir, "components");
// canvas 侧产物（Web kit 板）：与 project/ 并列，发布到 canvas 的 project/ 根（不进 DS artifact）
const canvasDir = path.join(out, "canvas");
// 构建产物整目录重来，卡被删 / 改名后不留陈旧的 components/<Card>/
fs.rmSync(componentsDir, { recursive: true, force: true });
fs.rmSync(canvasDir, { recursive: true, force: true });
fs.mkdirSync(componentsDir, { recursive: true });
fs.mkdirSync(canvasDir, { recursive: true });

const tokensJson = renderArtifactTokens();
fs.writeFileSync(path.join(projectDir, "tokens.json"), tokensJson);
fs.writeFileSync(path.join(projectDir, "README.md"), renderArtifactReadme());

const tokensCss = renderArtifactTokensCss();
fs.writeFileSync(path.join(projectDir, "tokens.css"), tokensCss);

const cards = await loadCards(UIKIT_SRC);
const { script, uikitInputs } = await buildScript(cards);
const styles = await buildStyles(uikitInputs);
assertVarsDefined(styles, tokensCss);
fs.writeFileSync(path.join(componentsDir, "bundle.js"), script);
fs.writeFileSync(path.join(componentsDir, "bundle.css"), styles);

for (const card of cards) {
  fs.mkdirSync(path.join(componentsDir, card.name), { recursive: true });
  fs.writeFileSync(path.join(componentsDir, card.name, "preview.html"), renderDsPreview(card));
}

// canvas Web kit 板（ADR-0228 决策 3）+ 摆板清单（canvas.json 的 boards 条目据此写）
const boards = renderKitBoards(cards);
const boardIndex = {};
for (const [file, board] of boards) {
  fs.writeFileSync(path.join(canvasDir, file), board.html);
  boardIndex[file] = {
    title: kitBoardTitle(board.group, board.theme),
    w: BOARD_WIDTH,
    h: board.height,
  };
}
fs.writeFileSync(path.join(canvasDir, "boards.json"), `${JSON.stringify(boardIndex, null, 2)}\n`);

// 封面不是组件卡（不进 bundle 头的 components），按 artifact 约定住 components/Cover/
fs.mkdirSync(path.join(componentsDir, "Cover"), { recursive: true });
fs.copyFileSync(
  path.join(HERE, "artifact/Cover.html"),
  path.join(componentsDir, "Cover", "preview.html"),
);

const kb = (s) => `${(Buffer.byteLength(s) / 1024).toFixed(1)} KB`;
process.stdout.write(
  `tokens.json ${kb(tokensJson)} · tokens.css ${kb(tokensCss)} · README.md · bundle.js ${kb(script)} · bundle.css ${kb(styles)} · ${cards.length} cards · ${boards.size} boards → ${out}\n`,
);
