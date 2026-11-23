// web 壳（apps/web）的 React Compiler 覆盖。
//
// 🔴 web 侧的 Babel 配置解析路径与 mobile **完全不同**，别照 mobile 那条猜：
//   mobile：Expo config → Metro caller → `apps/mobile/babel.config.js`（一份磁盘上的 babel 配置文件）。
//   web：**没有 babel 配置文件**。`@vitejs/plugin-react` v6 是 oxc/Rolldown 版，早已不消费 babel 选项
//        （旧 `babel:{plugins}` 被**静默忽略** = ADR-0133 D6 那个坑的真身）；babel 这趟改由
//        `@rolldown/plugin-babel` 独立接，选项在 `apps/web/babel-pass.config.mjs`。
//
// 故本模块的做法是：
//   ① 直接 import `apps/web/babel-pass.config.mjs` —— 与真实构建**同一份选项对象**，抄不出漂移；
//   ② 复刻 `@rolldown/plugin-babel` 自己加的那几项（include/exclude 默认值 + transform hook 里的
//      `babelrc:false` / `configFile:false` / parserOpts / `.jsx|.ts|.tsx` overrides），
//      见 node_modules/@rolldown/plugin-babel/dist/index.mjs 的 `DEFAULT_INCLUDE` / `DEFAULT_EXCLUDE`
//      与 transform handler。🔴 这几项是**抄的**，会随插件版本过期——`ROLLDOWN_BABEL_REPLICATED_RANGE`
//      钉住已核对过的版本区间，测试断言 `apps/web` 声明的范围没漂出去，跨大版本时强制重核；
//   ③ 复刻 `reactCompilerPreset` 自带的两道 rolldown 门：
//      `filter.code` 正则（不命中就不上 Compiler preset）与 `applyToEnvironmentHook`
//      （只对 `consumer === "client"` 的环境生效，即浏览器产物）。
//   ④ 解析 `vite.config.mts` 的 **AST**（不是正则扫文本），确认那份选项确实喂给了
//      `@rolldown/plugin-babel` 而不是喂回被静默忽略的 `viteReact({ babel })` —— 这一条是 D6 的守门人，
//      走 AST 才不会被注释掉的 `// babelPass,` 骗出假绿。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { classify, repositoryRoot, resolveRepoFile } from "./classify.mjs";
import { SHARED_WORKSPACE_HOOKS } from "./shared-workspace-hooks.mjs";

// 下面几处 require 都从 **apps/web 的 package.json** 起解析：本包刻意不声明被测壳的依赖
// （声明了就是第二份版本真相，反而会与壳漂移）。故 import-x/no-extraneous-dependencies 逐处豁免。
const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 解析被测 web 壳的 Babel。
const { parseSync, transformFileSync, traverse, types: t } = require("@babel/core");

const root = path.join(repositoryRoot, "apps/web");
const VITE_CONFIG = path.join(root, "vite.config.mts");

/** 交易页热组件（下单卡 perps/spot、盘口、行情头）+ 两壳共享的 perps/spot workspace hook。 */
const FILES = [
  { file: "apps/web/src/pages/trade/order-form/PerpsOrderForm.tsx", scope: "hot-component" },
  { file: "apps/web/src/pages/trade/spot/SpotOrderForm.tsx", scope: "hot-component" },
  { file: "apps/web/src/pages/trade/market-data/OrderBookView.tsx", scope: "hot-component" },
  { file: "apps/web/src/pages/trade/market-data/MarketHeaderView.tsx", scope: "hot-component" },
  ...SHARED_WORKSPACE_HOOKS,
];

/**
 * 已核对过内部实现的 `@rolldown/plugin-babel` 版本区间。下面那三坨复刻值只对这个区间成立；
 * 跨出去就得重读它的 dist 再更新（测试会拦，见 compiler-coverage.test.mjs）。
 */
export const ROLLDOWN_BABEL_REPLICATED_RANGE = "^0.2.3";

/** 复刻 @rolldown/plugin-babel 的 `DEFAULT_INCLUDE` / `DEFAULT_EXCLUDE`（头注 ②）。 */
const DEFAULT_INCLUDE = [/\.(?:[jt]sx?|[cm][jt]s)(?:$|\?)/];
const DEFAULT_EXCLUDE = [/[/\\]node_modules[/\\]|^\0rolldown\/runtime\.js$/];

/** 复刻 @rolldown/plugin-babel transform handler 的固定项（头注 ②）。 */
const ROLLDOWN_BABEL_FIXED_OPTIONS = {
  babelrc: false,
  configFile: false,
  parserOpts: { sourceType: "module", allowAwaitOutsideFunction: true },
  overrides: [
    { test: /\.jsx(?:$|\?)/, parserOpts: { plugins: ["jsx"] } },
    { test: /\.ts(?:$|\?)/, parserOpts: { plugins: ["typescript"] } },
    { test: /\.tsx(?:$|\?)/, parserOpts: { plugins: ["typescript", "jsx"] } },
  ],
};

/** 文件 id 落不落进 babel pass：include 命中且 exclude 不命中（头注 ②）。 */
function passesPluginFilter(id, options) {
  const include = options.include ?? DEFAULT_INCLUDE;
  const exclude = options.exclude ?? DEFAULT_EXCLUDE;
  return include.some((p) => p.test(id)) && !exclude.some((p) => p.test(id));
}

function subtreeReferences(argumentPath, name) {
  if (argumentPath.isIdentifier({ name })) return true;
  let found = false;
  argumentPath.traverse({
    Identifier(identifierPath) {
      if (identifierPath.node.name === name) found = true;
    },
  });
  return found;
}

/**
 * D6 守门（头注 ④）：那份 babel 选项必须走 `@rolldown/plugin-babel` 且真的进了 vite 的 `plugins`，
 * 同时 `viteReact()` 不得再收 babel 选项（v6 会静默丢掉 → Compiler 无声失效）。
 */
function readViteWiring() {
  const ast = parseSync(readFileSync(VITE_CONFIG, "utf8"), {
    babelrc: false,
    configFile: false,
    filename: VITE_CONFIG,
    parserOpts: {
      sourceType: "module",
      allowAwaitOutsideFunction: true,
      plugins: ["typescript"],
    },
  });
  let feedsRolldownBabel = false;
  let registersBabelPass = false;
  let leaksToViteReact = false;
  traverse(ast, {
    CallExpression(callPath) {
      const { callee } = callPath.node;
      if (!t.isIdentifier(callee)) return;
      if (callee.name === "babelPlugin") {
        if (
          callPath.get("arguments").some((arg) => subtreeReferences(arg, "WEB_BABEL_PASS_OPTIONS"))
        )
          feedsRolldownBabel = true;
      }
      if (callee.name === "viteReact") {
        const takesBabelOption = callPath.node.arguments.some(
          (argument) =>
            t.isObjectExpression(argument) &&
            argument.properties.some(
              (property) =>
                t.isObjectProperty(property) && t.isIdentifier(property.key, { name: "babel" }),
            ),
        );
        if (takesBabelOption) leaksToViteReact = true;
      }
    },
    ObjectProperty(propertyPath) {
      const { key, value } = propertyPath.node;
      if (!t.isIdentifier(key, { name: "plugins" }) || !t.isArrayExpression(value)) return;
      if (value.elements.some((element) => t.isIdentifier(element, { name: "babelPass" })))
        registersBabelPass = true;
    },
  });
  return {
    feedsRolldownBabel,
    registersBabelPass,
    leaksToViteReact,
    enabled: feedsRolldownBabel && registersBabelPass && !leaksToViteReact,
  };
}

export async function collectWebCoverage() {
  process.env.LINGUI_CONFIG = path.join(
    root,
    "../../packages/i18n-catalog/lingui.shells.config.ts",
  );
  const { WEB_BABEL_PASS_OPTIONS, REACT_COMPILER_TARGET } = await import(
    new URL("../../apps/web/babel-pass.config.mjs", import.meta.url).href
  );
  const [compilerPreset, ...otherPresets] = WEB_BABEL_PASS_OPTIONS.presets;
  const compilerCodeFilter = compilerPreset.rolldown.filter.code;
  const wiring = readViteWiring();

  const transform = (file) => {
    const filename = resolveRepoFile(file);
    const source = readFileSync(filename, "utf8");
    // 两道门都过才算 Compiler 真的作用到这个文件（头注 ②③）：
    // 插件自己的 include/exclude，以及 reactCompilerPreset 的 rolldown code filter。
    const inBabelPass = passesPluginFilter(filename, WEB_BABEL_PASS_OPTIONS);
    const compilerApplies = wiring.enabled && inBabelPass && compilerCodeFilter.test(source);
    if (!inBabelPass) return { code: source, inBabelPass, compilerApplies };
    const { code } = transformFileSync(filename, {
      ...ROLLDOWN_BABEL_FIXED_OPTIONS,
      cwd: root,
      filename,
      presets: compilerApplies ? [compilerPreset.preset, ...otherPresets] : otherPresets,
      plugins: WEB_BABEL_PASS_OPTIONS.plugins,
    });
    return { code, inBabelPass, compilerApplies };
  };

  const webPackage = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const declared = (name) =>
    webPackage.devDependencies?.[name] ?? webPackage.dependencies?.[name] ?? null;

  return {
    shell: "web",
    configResolution:
      "apps/web/babel-pass.config.mjs（与 vite.config.mts 同一份选项）+ @rolldown/plugin-babel 的 include/exclude 与 transform hook 固定项 + reactCompilerPreset 的 rolldown code filter；vite 接线走 vite.config.mts 的 AST",
    compiler: {
      enabled: wiring.enabled,
      enablementSource:
        "apps/web/vite.config.mts 把 WEB_BABEL_PASS_OPTIONS 交给 @rolldown/plugin-babel 并注册 babelPass",
      viteWiring: wiring,
      // eslint-disable-next-line import-x/no-extraneous-dependencies -- 读被测壳的版本，见文件头注。
      version: require("babel-plugin-react-compiler/package.json").version,
      target: REACT_COMPILER_TARGET,
    },
    build: {
      bundler: "vite (rolldown)",
      vitePluginReact: declared("@vitejs/plugin-react"),
      rolldownPluginBabel: declared("@rolldown/plugin-babel"),
      rolldownPluginBabelReplicatedRange: ROLLDOWN_BABEL_REPLICATED_RANGE,
      // 选项本体自带 include/exclude 的话，上面复刻的那对默认值就不是真实判据了——报出来给测试拦。
      optionsOverrideFilters:
        "include" in WEB_BABEL_PASS_OPTIONS || "exclude" in WEB_BABEL_PASS_OPTIONS,
      // eslint-disable-next-line import-x/no-extraneous-dependencies -- 读被测壳的版本，见文件头注。
      reactVersion: require("react/package.json").version,
      // reactCompilerPreset 的 applyToEnvironmentHook 只对 `consumer === "client"` 的环境生效：
      // SSR/prerender 环境本来就不该编译，浏览器产物才是判据对象。
      environment: "client",
      mode: "production",
    },
    omitted: [
      {
        scope: "node_modules",
        reason: "@rolldown/plugin-babel 默认 exclude `/node_modules/`，第三方依赖不进 babel pass",
      },
      {
        scope: "server / prerender environment",
        reason:
          "reactCompilerPreset 的 applyToEnvironmentHook 限定 consumer === 'client'，服务端产物不编译",
      },
      {
        scope: "react-free domain/application functions",
        reason: "非 React component/hook，不是 React Compiler 优化目标",
      },
    ],
    files: FILES.map(({ file, scope }) => {
      const { code, inBabelPass, compilerApplies } = transform(file);
      return { shell: "web", file, scope, inBabelPass, compilerApplies, ...classify(code) };
    }),
  };
}
