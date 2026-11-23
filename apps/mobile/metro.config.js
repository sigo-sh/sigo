/* eslint-disable @typescript-eslint/no-require-imports -- Metro 配置由 Node CommonJS 加载（非 app bundle），require 是生态强制约定 */
// Metro × pnpm(hoisted) monorepo 配置（ADR-0033 §Consequences）。
// 布局事实：本仓 `.npmrc` + `pnpm-workspace.yaml` 双写 `node-linker=hoisted`（扁平，非 pnpm 默认的
// isolated/symlink）——这是 Expo 官方对 pnpm monorepo 的推荐布局，见两处配置文件自身的注释。
//
// Expo SDK 57（`expo/metro-config`）起，monorepo 由默认配置自动识别：`watchFolders` 已列全每个
// workspace 包 + 根 `node_modules`，`nodeModulesPaths` 已含 app 自身 + 根，`unstable_enablePackageExports`
// 默认为 true，`unstable_enableSymlinks` 则被 Metro 移除（再写会被 expo-doctor 判为非法覆盖）。
// 故历史上手写的「watchFolders / nodeModulesPaths / symlink+packageExports / extraNodeModules」四段
// 垫片在本 SDK 上全部退役——删除即回到默认值，不是放弃能力。其中 watchFolders / nodeModulesPaths /
// extraNodeModules 三项官方明写该删（<https://docs.expo.dev/guides/monorepos/>，该清单另含本仓从未
// 写过的 `disableHierarchicalLookup`）；symlink+packageExports 两项不在该清单上，退役理由是上一段
// 那两条 SDK 57 事实。最后退役的 `extraNodeModules`（React/RN 单例 pin）删于 SIGLA-624：它是 pnpm
// isolated/symlink 下防「双实例 hook 崩溃」的，而全仓切 hoisted 后 react / react-native 各只剩根
// `node_modules` 一份物理副本，无双实例可防；且它的 `react-native` 项指向的
// `apps/mobile/node_modules/react-native` 根本不存在（实际解析到根那份），兜底从未命中。
// 下面留存的都是默认配置**给不了**的东西
//（各段自带成因注释；第 1 段 `.worktrees` blockList 已降级为防御性兜底，见该段）。
const { getSentryExpoConfig } = require("@sentry/react-native/metro");
const { withNativeWind } = require("nativewind/metro");
const fs = require("fs");
const path = require("path");

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, "../..");

// Sentry（ADR-0317，SIG-57）：`getSentryExpoConfig` = expo 默认配置 + 给产物与 source map 注入 Debug ID（source map 上传按它配对）。
// 选项全按「不外泄」收：不做组件注解（会把组件名烧进产物，ADR-0126 §4 明令关）、不读 `sentry.options.json`（初始化只走
// `platform/observability/sentry.ts` → `buildSentryOptions` 一处）、dev 不接源码上下文中间件、不拉 web 端 replay / feedback。
const config = getSentryExpoConfig(projectRoot, {
  annotateReactComponents: false,
  optionsFile: false,
  enableSourceContextInDevelopment: false,
  includeWebReplay: false,
  includeWebFeedback: false,
});

// NativeWind v4（ADR-0037）：注入 Tailwind v3 编译（input = global.css 的 @tailwind 指令）。
const nwConfig = withNativeWind(config, { input: "./global.css" });

// Lingui（ADR-0012）：.po catalog 由 @lingui/metro-transformer 在 metro transform 期编译为 { messages }
// ——对称 apps/web 的 @lingui/vite-plugin。babelTransformerPath 是「上游 metro worker 跑 babel」的那层；
// NativeWind v4（react-native-css-interop）占的是 worker 级 transformerPath（内部 chain 回原 worker），
// 与本处 babelTransformerPath 正交、不冲突——非 .po 文件该 transformer 透传回 expo 默认 babel transformer
// （含 babel-preset-expo + jsxImportSource:nativewind + 上面挂的 lingui macro 插件）。
// 须把 po/pot 加进 sourceExts，metro 才会把 `.po` import 当源码模块解析。
// 编译期 Lingui 配置住 packages/i18n-catalog（ADR-0332）：壳内不再有 lingui.config，transformer 与 macro
// 都经 LINGUI_CONFIG 找它；metro worker 是本进程 fork 出的子进程，继承这里设的 env。
process.env.LINGUI_CONFIG = path.join(
  monorepoRoot,
  "packages/i18n-catalog/lingui.shells.config.ts",
);
nwConfig.transformer.babelTransformerPath = require.resolve("@lingui/metro-transformer/expo");
nwConfig.resolver.sourceExts = [...nwConfig.resolver.sourceExts, "po", "pot"];

// K 线 WebView 资产：vendor 打的 .zip（M0）+ esbuild 打的 datafeed .jsbundle（M1，浏览器 datafeed，
// 独立 esbuild 产物、非 RN 源码，当二进制资产运行时写进沙箱）。metro 默认 assetExts 不含这两者。
nwConfig.resolver.assetExts = [...nwConfig.resolver.assetExts, "zip", "jsbundle"];

// react-native-css-interop（NativeWind v4 运行时）必须单例。其样式 registry + Text 颜色继承 Context 都是
// 模块级单例。不同 import 链命中不同物理副本 → metro 当两个模块 → registry 分裂：NativeWind 编译期
// injectData 写进「构建副本」、组件/Text 却从另一份的空 Context 读 → className 颜色（尤其 text-*）静默失效
// （View 的 bg/layout 直接应用、不走继承 Context，故仍生效——这正是「只有文字不变色」的症状根源）。
// 当前 hoisted 布局下物理上只有根 node_modules 一份；版本分叉 / 布局变更会让第二份回来，本段即为那时收敛。
// 构建副本 = nativewind/metro 实际加载并写入 .cache（编译 CSS）的那一份；解析自 nativewind 上下文取其 realpath。
// 修：把任何解析到「非构建副本」的 css-interop **运行时（dist/）** 文件重写到构建副本，强制全部收敛到单一实例。
// 仅限 dist/——`.cache/` 是编译产物虚拟模块，须留在构建副本原位（重写会让 metro getSha1 找不到内容而崩）。
// 闸（SIGLA-716）：
//   - 构建期 `pnpm arch:metro-singletons`（进 arch:audit ⇒ CI gates）：加载本配置、把每份物理副本和一份
//     合成副本喂进 resolveRequest，断言全部落到构建副本。红了看它打印的「输入 → 实际 / 期望」：实际不在
//     构建副本 = 重写正则或构建副本推导失配，修这里；🔒 不许改 pnpm 布局。
//   - 运行时 `src/boot/metroSingletonSelfCheck.ts`（__DEV__ only，bootstrap 调用）：数 metro 模块表，同包
//     来自 >1 个副本目录即红屏 `[METRO_SINGLETON_SELF_CHECK]` 并列出各副本路径——那些路径就是漏网的 import 链落点。
const cssInteropBuildDir = fs.realpathSync(
  path.resolve(
    path.dirname(
      require.resolve("react-native-css-interop/metro", {
        paths: [path.dirname(require.resolve("nativewind/metro"))],
      }),
    ),
    "../..",
  ),
);
const CSS_INTEROP_DIST_RE = /[/\\]react-native-css-interop[/\\](dist[/\\].*)$/;
const canonicalizeCssInterop = (resolved) => {
  if (
    resolved &&
    typeof resolved.filePath === "string" &&
    !resolved.filePath.startsWith(cssInteropBuildDir)
  ) {
    const m = resolved.filePath.match(CSS_INTEROP_DIST_RE);
    if (m) return { ...resolved, filePath: path.join(cssInteropBuildDir, m[1]) };
  }
  return resolved;
};

// metro 只允许一个 resolveRequest：在上游（NativeWind）之上叠 css-interop 单例收敛。
// 注：v5-preview 时代为 `nativewind/jsx-runtime` 幽灵子路径加的回退垫片已随 v4 迁移移除——
// v4 真正提供该出口（babel jsxImportSource:nativewind 依赖它），不可再回退到 react/jsx-runtime。
// Privy / Reown 依赖图的兼容垫片（isows / valtio / jose / @privy-io 的 package-exports 覆盖）随 ADR-0182 退役。
const upstreamResolveRequest = nwConfig.resolver.resolveRequest;
nwConfig.resolver.resolveRequest = (context, moduleName, platform) =>
  canonicalizeCssInterop(
    upstreamResolveRequest
      ? upstreamResolveRequest(context, moduleName, platform)
      : context.resolveRequest(context, moduleName, platform),
  );

// 1) 排除 monorepo 根下的 `.worktrees/`。`worktree` skill 会在 `<root>/.worktrees/<branch>/` 下建
//    完整 checkout（含各自 node_modules）；worktree 攒到上百个时，凡是把它们纳入 file map 的配置都会
//    让 metro 爬一遍：watchman 侧表现为 `Waiting for Watchman watch-project` 无限挂起，退回 node
//    crawler 侧表现为 bundle 请求永不返回。
//    SDK 57 起这条已不是承重墙——默认 watchFolders 只列各 workspace 包 + 根 node_modules，不含仓库
//    根，`.worktrees/` 本就进不来（原先把它拖进来的是已退役的「watch 整个 monorepo 根」那段）。保留
//    为防御性兜底：万一日后有人再把仓库根加回 watchFolders，不必重新踩一遍这个挂死。
nwConfig.resolver.blockList = [
  ...(Array.isArray(nwConfig.resolver.blockList)
    ? nwConfig.resolver.blockList
    : nwConfig.resolver.blockList
      ? [nwConfig.resolver.blockList]
      : []),
  new RegExp(`^${monorepoRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\.worktrees/.*`),
];

// 2) 从 worktree（`<主仓>/.worktrees/<branch>/`）里跑 metro 时必须**关掉 watchman**。
//    `watchman watch-project <worktree>` 不会给 worktree 自己开 watch root——它复用已存在的、
//    覆盖该路径的父 watch，也就是主仓根。于是生效的是**主仓** `.watchmanconfig` 的
//    `ignore_dirs: [".worktrees"]`（第 1 条那对挂死修法的另一半），worktree 里每个文件都被
//    排除出 file map：bundle 请求返 404 `Unable to resolve module ./apps/mobile/index`，
//    而该文件明明存在。第 1 条的 blockList 不背这锅——worktree 里 `monorepoRoot` 就是 worktree
//    本身，那条正则压根不匹配。
//    关掉后退回 node crawler：crawl 根是 worktree 自身（单个 checkout，非上百个），实测能出
//    完整 bundle。主仓路径不受影响，仍走 watchman 快路径。
if (/\/\.worktrees\//.test(projectRoot)) {
  nwConfig.resolver.useWatchman = false;
}

module.exports = nwConfig;
/* eslint-enable @typescript-eslint/no-require-imports -- 配对文件级 disable（disable-enable-pair） */
