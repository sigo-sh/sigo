import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { lingui } from "@lingui/vite-plugin";
import babelPlugin from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, loadEnv, transformWithOxc, type Plugin } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { reactClickToComponent } from "vite-plugin-react-click-to-component";

// 走 `/manifest` 而不是 `.` 门：本文件由 vite 的 config 加载器交给 **node 执行**，而 `.` 门是 TS 源，
// bare Node 只有 ≥22.18 才剥类型（本仓 CI 钉 node 20）。见该文件头注。
import { DEFAULT_LOCALE, LANDING_READY_LOCALES } from "@sigla/i18n-locales/manifest";
import { assertMainnetSentryBuild } from "@sigla/observability/build";

import { WEB_BABEL_PASS_OPTIONS } from "./babel-pass.config.mjs";
import { bundleStatsPlugin } from "./scripts/bundle-stats-plugin.mjs";
import { resolveDevBackendOrigins } from "./scripts/dev-backend.mjs";
import { devBannerPlugin } from "./scripts/dev-banner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configRequire = createRequire(import.meta.url);

// Lingui 编译期配置住 packages/i18n-catalog（ADR-0332）：壳内不再有 lingui.config。
// vite 插件按 configPath 编译生成到壳内的 .po；macro 插件经 LINGUI_CONFIG 找到同一份。
const linguiConfigPath = path.resolve(
  __dirname,
  "../../packages/i18n-catalog/lingui.shells.config.ts",
);
process.env["LINGUI_CONFIG"] = linguiConfigPath;

const isProduction = process.env["NODE_ENV"] === "production";
const mode = process.env["APP_ENV"] || process.env["NODE_ENV"] || "development";

// 资源 base（ADR-0064）：Cloudflare 是唯一部署平台，资源与站点同源托管 → 默认 `/`。
// （旧 S3/docker 生产已退役，`https://s3.sigla.pro/` 默认随之删除。）ASSET_BASE env 仍留作覆盖口。
// vite `base` 与运行时 assets.ts 同源此值（后者经下面 define 的 import.meta.env.VITE_ASSET_BASE 注入，构建期定值）。
const assetBase = process.env["ASSET_BASE"] ?? "/";
// dev 监听端口（ADR-0083 D6：dev 与 prod 同构跨源，壳与 API 是两个 origin）；API / Bot 端口只在
// `SIGLA_DEV_BACKEND=local` 时进 origin。
// 本地 / staging Worker 的 CORS 放行 localhost 任意端口（@sigla/cors-policy，ADR-0222），换端口无需同步 allowlist。
function devPort(name: string, fallback: string): string {
  const value = process.env[name] ?? fallback;
  // 不校验就 `Number(...)` = NaN → vite 回落到它自己的默认端口 → 掉出 allowlist → 整站 CORS 红：
  // 正是这两行注释要防的症状，故打错值时启动即炸。
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65_535) {
    throw new Error(`${name} must be a valid TCP port`);
  }
  return value;
}
const webDevPort = Number(devPort("SIGLA_WEB_PORT", "7001"));
const apiDevPort = devPort("SIGLA_API_PORT", "8787");
const botDevPort = devPort("SIGLA_BOT_PORT", "8788");
const strategyDevPort = devPort("SIGLA_STRATEGY_PORT", "8789");
const executionDevPort = devPort("SIGLA_EXECUTION_PORT", "8790");

// 构建目标（ADR-0210 §2）：`web` = 部署到 Cloudflare 的站点；`desktop` = apps/desktop 经 `app://sigla/` 加载的
// 渲染产物（入口是 `pnpm -F web build:desktop`，见 scripts/build-desktop.mjs）。经 define 进 bundle，
// 由 `boot/selectShellAdapter.ts` 在构建期挑平台适配器。打错值启动即炸，免得静默出一份 web 产物进安装包。
const shellTarget = process.env["VITE_SIGLA_SHELL"] ?? "web";
if (shellTarget !== "web" && shellTarget !== "desktop") {
  throw new Error(`VITE_SIGLA_SHELL must be "web" or "desktop", got "${shellTarget}"`);
}
const isDesktopShell = shellTarget === "desktop";

// 不引 dotenv/CJS，避免 Vite8 config bundler 在 .vite-temp 解析 require 失败）。
const ENV_DEFAULTS: Record<string, string> = {
  NETWORK: "testnet",
  SYSTEM_NAME: "Sigla",
};
// ⚠️ 往这里加变量 = 只做完了一半：turbo 2 默认 strict env mode，没同时进 turbo.json 的
// build task `env` 的变量，在进 vite 之前就被剥掉了（托管构建上「构建绿、功能静默失效」）。
// CI gates 的 scripts/build-env-allowlist.mjs 会拦——豁免要在那里写明理由。
const ENV_WHITELIST = new Set([
  "NETWORK",
  "WS_HOST",
  "SYSTEM_NAME",
  "401_RESET",
  "FAUCET",
  "V2",
  "CCTP_API_BASEURL",
  "DISABLE_V2",
  "HTTP_HEADERS",
  "WS_HOST_V2",
  "V2_API_BASEURL",
  "EVENT_API_BASEURL",
  "OPT_API_BASEURL",
  // Polymarket builder 归因码（bytes32，公开、上链、非机密）——落 CLOB order struct 的 `builder`
  // 字段赚 builder fee（消费点 pages/prediction/detail/trading/PredictionTicket.tsx）。**所有构建都要**（生产才真收费），
  // 故进公开白名单而非 DEV-only 块。缺它 = 单子不带归因 = builder fee 空。
  "POLYMARKET_BUILDER_CODE",
  "ENV",
  "MESSAGES_SERVER",
]);
const rawEnv = { ...ENV_DEFAULTS, ...loadEnv(mode, __dirname, ""), ...process.env };
const publicEnv: Record<string, string> = {};
for (const key of Object.keys(rawEnv)) {
  if (ENV_WHITELIST.has(key) || key.startsWith("SIGLA_PUBLIC_")) {
    publicEnv[key] = rawEnv[key] as string;
  }
}
// dev 的 API + Bot origin 由 `SIGLA_DEV_BACKEND=remote|local` 成对决定（SIGLA-1843，默认 remote = staging 两 Worker）；
// 单配一轴的旧变量在 dev 下直接拒，错配组合不可表达。生产构建不经过这里：API 由 Workers Build variables
// 显式给 SIGLA_PUBLIC_API_BASE_URL（下面的闸），Bot 按网络取常量（platform/bot/webBotRuntime）。
const devBackend = isProduction
  ? null
  : resolveDevBackendOrigins({
      env: rawEnv,
      apiPort: apiDevPort,
      botPort: botDevPort,
      strategyPort: strategyDevPort,
      executionPort: executionDevPort,
    });
if (devBackend) publicEnv["SIGLA_PUBLIC_API_BASE_URL"] = devBackend.apiOrigin;
// 🔴 生产构建缺 API origin = 整站 `/api/*` 静默 404。`apps/web` 已回归纯静态（ADR-0083 D2；
// 旧 `apps/web/worker` 连同 `run_worker_first` 随 D9 单向 cutover 删除）⇒ 同源不再有任何 server 面接住请求，
// 而生产侧也没有上面那条 dev 兜底。漏配只会在用户点开预测面/收藏时才暴露，故构建期即炸。
// 唯一的配置口是 Workers Build 项目的 **Build variables**（构建期，非 wrangler `vars` 运行时变量）。
if (isProduction && !publicEnv["SIGLA_PUBLIC_API_BASE_URL"]) {
  throw new Error(
    "生产构建缺 SIGLA_PUBLIC_API_BASE_URL：apps/web 是纯静态壳，同源没有 /api/* 面（ADR-0083 D2）。" +
      "去 Workers Build 项目的 Build variables 配该 env 的 API origin" +
      "（testnet → https://api.testnet.sigla.pro，mainnet → https://api.sigla.pro）。",
  );
}
// 对外 web origin（ADR-0210 §5）：分享 / 推荐等发给别人的链接一律从它拼，不用 `location.origin`
// （桌面壳下那是 `app://sigla`，发出去打不开）。不配 = 按 NETWORK 取官方站点；显式配置只许是纯 origin。
// 生产构建还必须与 NETWORK 同网——testnet 包发出 mainnet 链接 = 读者落到另一套账户 / 推荐码体系。
const PUBLIC_WEB_ORIGINS = {
  mainnet: "https://sigla.pro",
  testnet: "https://testnet.sigla.pro",
} as const;
const buildNetwork = publicEnv["NETWORK"] === "mainnet" ? "mainnet" : "testnet";
const publicWebOrigin =
  publicEnv["SIGLA_PUBLIC_WEB_ORIGIN"]?.trim() || PUBLIC_WEB_ORIGINS[buildNetwork];
if (URL.parse(publicWebOrigin)?.origin !== publicWebOrigin) {
  throw new Error(
    `SIGLA_PUBLIC_WEB_ORIGIN 必须是不带路径 / 结尾斜杠的 origin（如 https://testnet.sigla.pro），got "${publicWebOrigin}"`,
  );
}
if (isProduction && publicWebOrigin !== PUBLIC_WEB_ORIGINS[buildNetwork]) {
  throw new Error(
    `生产构建的 SIGLA_PUBLIC_WEB_ORIGIN 与 NETWORK=${buildNetwork} 不同网：` +
      `应为 ${PUBLIC_WEB_ORIGINS[buildNetwork]}，got ${publicWebOrigin}（ADR-0210 §5）。`,
  );
}
publicEnv["SIGLA_PUBLIC_WEB_ORIGIN"] = publicWebOrigin;

// 预渲染白名单**两档，判据不同**（ADR-0098 D6 修订 ADR-0064 §7）：
//
//   1. marketing landing（`/` 与每个非默认 landing-ready locale 的 `/{locale}`）—— **恒预渲染，
//      不受 `PRERENDER_PAGES` 管**。它们是白名单里唯一
//      真正渲染出**正文**的页（landing 路由绕开根壳的 ClientOnly + lazy，见 routes/__root.tsx
//      的逃生口），产物 HTML 含真实 hero 文案；SEO / OG / 首屏三个目标全由这一条静态化满足，
//      不引入运行时 SSR（ADR-0070 否决继续成立）。
//      🔴 `PRERENDER_PAGES=0` **刻意不管它**：那个开关当初立的理由是「省 8 个 trade 页的构建
//      时间 + 消掉多页 burst 打 HL」（ADR-0064 §7），而 landing 预渲染期**一次 HL 都不打**
//      （行情是 ClientOnly + lazy 的客户端岛，服务端根本不求值），成本约等于零。摘掉它只会
//      让 staging 的首页退化成 CSR ⇒ 与生产不同构、且构建门在 staging 上无产物可断。
//      同理适用于每一个 landing-ready locale：少一份产物，那个 URL 在生产上就是 404。
//   2. 8 个 `/{locale}/trade/{coin}-USDC` —— 只预渲染 `head`（正文照旧 client 挂载），纯 SEO
//      资产。staging 本就 noindex ⇒ 传 `PRERENDER_PAGES=0` 摘掉，零损失。
//
// 🔴 默认 locale 的 landing 产物**落 `/landing/index.html`，不落根 `index.html`**（`outputPath`）。
// 根 `index.html` 必须留给 SPA 回退壳——CF 的 `not_found_handling: "single-page-application"`
// 硬编码回退到它，那条路径伺候着整个 app 的 URL 空间，不能动。`/` 由 `worker.ts` 一次真 rewrite
// 接到 `/landing/`（`_redirects` 的 200 代理实测走不通，同文件有详注 + 血的教训）。
// 渲染的仍是路由 `/`（prerender 请求的是 `page.path`，`outputPath` 只改产物落点）。
//
// 非默认的 landing-ready locale 各落自己的 `/{locale}/index.html`，**不需要 outputPath**：
// 那些路径上没有别的产物要抢，Worker 直接把 `/{locale}` 交给 ASSETS 即可（ADR-0105 决策 3/4）。
// 🔴 页表**逐字派生自 `LANDING_READY_LOCALES`**：发布清单是唯一资格源，路由 / hreflang /
// sitemap / 产物 guard 全从它派生，这里再列第二份名单就会出现「声明了却没生成」的 locale。
const PRERENDER_COINS = ["BTC", "ETH", "SOL", "HYPE"];
const PRERENDER_LOCALES = ["en-US", "zh-CN"];
const ENABLE_TRADE_PRERENDER = process.env["PRERENDER_PAGES"] !== "0";
// 桌面产物只要 SPA 壳（ADR-0210 §2）：landing 与交易页预渲染都是 SEO / 首屏资产，`app://` 下无人收录、
// 首启直接进交易页，一页都不渲。
const prerenderPages = isDesktopShell
  ? []
  : [
      ...LANDING_READY_LOCALES.map((locale) =>
        locale === DEFAULT_LOCALE
          ? { path: "/", prerender: { enabled: true, outputPath: "/landing" } }
          : { path: `/${locale}`, prerender: { enabled: true } },
      ),
      ...(ENABLE_TRADE_PRERENDER
        ? PRERENDER_COINS.flatMap((coin) =>
            PRERENDER_LOCALES.map((locale) => ({
              path: `/${locale}/trade/${coin}-USDC`,
              prerender: { enabled: true },
            })),
          )
        : []),
    ];

// env：构建时注入（grill Q5，弃 window.ENV 运行时注入，per-env build）。
// 过渡期同时提供 import.meta.env.VITE_* 与 process.env.*，让未迁移的消费点不立刻爆。
const isIdent = (k: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k);
const envDefine = Object.entries(publicEnv).reduce<Record<string, string>>((acc, [key, value]) => {
  acc[`import.meta.env.VITE_${key}`] = JSON.stringify(value);
  // 裸 process.env.<key> 仅对合法标识符注入（如 401_RESET 数字开头不合法，
  // 读取方用 process.env["401_RESET"] 括号语法，不依赖 define 字面替换）。
  if (isIdent(key)) acc[`process.env.${key}`] = JSON.stringify(value);
  return acc;
}, {});

// dev 的 Bot / strategy / execution origin 与上面的 API origin 成组来自 SIGLA_DEV_BACKEND；生产包不注入（两者都按网络取常量）。
if (devBackend) {
  envDefine["import.meta.env.VITE_DEV_BOT_ORIGIN"] = JSON.stringify(devBackend.botOrigin);
  envDefine["import.meta.env.VITE_DEV_STRATEGY_ORIGIN"] = JSON.stringify(devBackend.strategyOrigin);
  envDefine["import.meta.env.VITE_DEV_EXECUTION_ORIGIN"] = JSON.stringify(
    devBackend.executionOrigin,
  );
}

// DEV-only 自动登录私钥：仅非生产构建注入 → 私钥永不进生产 bundle（消费点见
// apps/web/src/platform/wallet/devWalletSources.ts，不进 ENV_WHITELIST 通用暴露路径）。
if (!isProduction) {
  if (rawEnv["DEV_WALLET_PK"]) {
    envDefine["import.meta.env.VITE_DEV_WALLET_PK"] = JSON.stringify(rawEnv["DEV_WALLET_PK"]);
  }
  if (rawEnv["DEV_AUTO_AUTH"]) {
    envDefine["import.meta.env.VITE_DEV_AUTO_AUTH"] = JSON.stringify(rawEnv["DEV_AUTO_AUTH"]);
  }
  // DEV-only Polymarket 账户覆盖：My Predictions 是只读面，身份 seam 未接通前（ticket 09）
  // 只能靠一个真实地址验证整条数据链。**常驻设施非一次性 hack**（消费点见
  // apps/web/src/pages/prediction/mine/usePredictionIdentity.ts）。仅非生产构建注入。
  if (rawEnv["POLYMARKET_DEBUG_ADDRESS"]) {
    envDefine["import.meta.env.VITE_POLYMARKET_DEBUG_ADDRESS"] = JSON.stringify(
      rawEnv["POLYMARKET_DEBUG_ADDRESS"],
    );
  }
}

// Sentry release 名（ADR-0317 §1）：`sigla-web@<版本>+<构建>`。构建号取发布管线的 git sha（scripts/release/bundle.mjs 注入
// `SIGLA_RELEASE_SHA`），本地 / CI 校验构建没有 → `local`。运行时与 source map 上传共用这一个名字，事件才能对上 map。
// 桌面渲染层（SIG-58）用 `sigla-desktop@<桌面版本>+<构建>`，与 apps/desktop main 进程（electron.vite.config.ts）同一公式、同一名字：
// 桌面版本 = 发版序号 `SIGLA_DESKTOP_VERSION`（desktop-release.yml 注入），本地缺省 apps/desktop/package.json 的 version。
const webVersion = (configRequire("./package.json") as { version: string }).version;
const sentryBuild = process.env["SIGLA_RELEASE_SHA"] || "local";
const sentryRelease = isDesktopShell
  ? `sigla-desktop@${
      process.env["SIGLA_DESKTOP_VERSION"] ||
      (configRequire("../desktop/package.json") as { version: string }).version
    }+${sentryBuild}`
  : `sigla-web@${webVersion}+${sentryBuild}`;
envDefine["import.meta.env.VITE_SIGLA_SENTRY_RELEASE"] = JSON.stringify(sentryRelease);

// web 的发布序号（ADR-0319 §6 最低客户端版本闸的 `web/<release>`）：发布管线 bundle 时注入 `SIGLA_RELEASE`（GitHub run id），
// 本地 / CI 校验构建没有 → 空，运行时报 `web/dev`。桌面渲染层不用它（报 `desktop/<App 版本>`）。
envDefine["import.meta.env.VITE_SIGLA_WEB_RELEASE"] = JSON.stringify(
  isDesktopShell ? "" : (process.env["SIGLA_RELEASE"] ?? ""),
);

// source map 上传（ADR-0317）：只在生产构建且同时给了 `SENTRY_AUTH_TOKEN` 与 `SENTRY_ORG` 时开。开了才生成 map
// （`hidden`：产物不带 sourceMappingURL 注释）；没 token = 不生成、不上传。web 与桌面渲染层都不挂 vite 插件：插件在
// `generateBundle` 暂存 chunk 与 map，之后 chunk 还会被改写（SIG-58 桌面实测传上去的 AppRoot chunk 比落盘的大 435 字节），
// Sentry 拿旧 map 还原出错位的栈。改由 scripts/sentry-sourcemaps.mjs 在产物落盘后用 sentry-cli 注入 debug id、上传、
// 删 map（web：`build` 脚本链在 `vite build` 后；桌面：scripts/build-desktop.mjs，SIG-45 review #6）。
const sentryAuthToken = process.env["SENTRY_AUTH_TOKEN"];
const sentryOrg = process.env["SENTRY_ORG"];
const uploadSourceMaps = Boolean(isProduction && sentryAuthToken && sentryOrg);
if (isProduction && sentryAuthToken && !sentryOrg) {
  console.warn(
    "[sentry] 给了 SENTRY_AUTH_TOKEN 但缺 SENTRY_ORG：本次构建不生成、不上传 source map。",
  );
}
// mainnet 生产构建 fail-closed（ADR-0317，SIG-60）：缺 DSN / token / org、或带了探针，直接失败。桌面渲染层
//（scripts/build-desktop.mjs 起的 vite build）同样经这里。testnet / 本地照旧只是没有遥测。
if (isProduction) {
  assertMainnetSentryBuild({
    target: isDesktopShell ? "desktop-renderer" : "web",
    network: buildNetwork,
    dsn: publicEnv["SIGLA_PUBLIC_SENTRY_DSN"],
    authToken: sentryAuthToken,
    org: sentryOrg,
    probe: isDesktopShell && publicEnv["SIGLA_PUBLIC_SENTRY_PROBE"] === "1",
  });
}

// babel pass（React Compiler + Lingui 宏）；babelPlugin 返回 Promise，故顶层 await 后注入 plugins。
// 选项本体住 `./babel-pass.config.mjs`（唯一来源），`tooling/compiler-coverage` 的静态体检读同一份。
const babelPass = await babelPlugin(WEB_BABEL_PASS_OPTIONS);
const vitePluginSvgrDir = path.dirname(configRequire.resolve("vite-plugin-svgr"));
const svgrCoreUrl = pathToFileURL(
  configRequire.resolve("@svgr/core", { paths: [vitePluginSvgrDir] }),
).href;
const svgrPluginJsxUrl = pathToFileURL(
  configRequire.resolve("@svgr/plugin-jsx", { paths: [vitePluginSvgrDir] }),
).href;

function svgReactComponentPlugin(): Plugin {
  const postfixRE = /[?#].*$/s;
  return {
    name: "sigla-svg-react-component",
    enforce: "pre",
    async load(id) {
      const filePath = id.replace(postfixRE, "");
      if (!filePath.endsWith(".svg") || id.includes("?url") || id.includes("?raw")) {
        return null;
      }

      const { transform } = (await import(svgrCoreUrl)) as typeof import("@svgr/core");
      const { default: jsx } = (await import(
        svgrPluginJsxUrl
      )) as typeof import("@svgr/plugin-jsx");
      const svgCode = await fs.readFile(filePath, "utf8");
      const componentCode = await transform(
        svgCode,
        { exportType: "default", ref: true },
        { filePath, caller: { defaultPlugins: [jsx] } },
      );
      // Vite 8（Rolldown）弃 transformWithEsbuild → 改 transformWithOxc：
      // loader → lang，jsx:"automatic" → jsx:{ runtime:"automatic" }（oxc JsxOptions）。
      const result = await transformWithOxc(componentCode, `${filePath}.tsx`, {
        lang: "tsx",
        jsx: { runtime: "automatic" },
      });
      return { code: result.code, map: null };
    },
  };
}

export default defineConfig({
  base: assetBase,

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
    // React/viem/RQ 单实例（替代 rsbuild 时代硬编码 dist 路径的 alias）。
    // workspace 包必须复用 app 侧 Provider context，否则双实例导致状态错乱。
    dedupe: ["react", "react-dom", "viem", "@tanstack/react-query"],
  },

  define: {
    PRODUCTION: JSON.stringify(isProduction),
    // 运行时资源 base（assets.ts 消费）：与上面 vite `base` 同源 assetBase，构建期定值。
    "import.meta.env.VITE_ASSET_BASE": JSON.stringify(assetBase),
    "import.meta.env.VITE_SIGLA_SHELL": JSON.stringify(shellTarget),
    ...envDefine,
  },

  // vite-plugin-node-polyfills 的 shim 是在 transform 阶段才注入进各模块的，
  // Vite 启动时的静态依赖扫描扫不到 → 首屏加载到一半才被「晚发现」并触发
  // re-optimize，导致正在请求的 esm-*.js chunk 被改名 → 504 Outdated Optimize Dep
  // → TanStack Start 的 lazy 路由 await import() reject 把 React 树打崩。
  // 预声明这三个 shim（对应上面 globals 启用的 Buffer/global/process），让它们在
  // 启动 pre-bundle 阶段就进缓存，首屏前到稳定态，杜绝中途 re-optimize。
  optimizeDeps: {
    // ky 1/2 并存且选项不兼容；保留各调用包的 ESM 解析，避免预打包把 baseUrl 客户端并到旧版。
    exclude: ["ky"],
    include: [
      "vite-plugin-node-polyfills/shims/buffer",
      "vite-plugin-node-polyfills/shims/global",
      "vite-plugin-node-polyfills/shims/process",
    ],
  },

  plugins: [
    nodePolyfills({
      // Buffer/process/global 是 web3 栈刚需；exclude stream —— Start 的 server/prerender
      // bundle 需要真实 node:stream/web，stream-browserify 无对应 subpath（spike FINDINGS）。
      globals: { Buffer: true, global: true, process: true },
      // exclude —— Start 的 server/prerender bundle 跑在 Node，需要真实 node builtin，
      // 不能被 browser mock 覆盖：stream（无 subpath）、module（createRequire 运行时助手）。
      exclude: ["stream", "module"],
      protocolImports: true,
    }),
    tailwindcss(),
    // SVG：default import 直接拿 React 组件。强制用 esbuild 把 SVGR JSX 编成 JS，
    // 避免 Vite 8 / Rolldown 对 .svg 虚拟模块按纯 JS 解析时报 Unexpected JSX。
    svgReactComponentPlugin(),
    tanstackStart({
      // router 入口随目录重排迁入 boot/（TanStack Start 默认约定 <srcDirectory>/router.tsx，须显式声明）。
      // quoteStyle/semicolons 对齐 prettier（singleQuote:false + semi:true），让生成器直接吐 prettier
      // 风格 → routeTree.gen.ts 独占生成器权威（已 .prettierignore），杜绝「生成器 vs prettier」互冲 churn。
      router: { entry: "boot/router.tsx", quoteStyle: "double", semicolons: true },
      // 🔴 `maskPath` 必须 ≠ `/`（默认值就是 `/`）：post-build 会把 SPA 壳作为一个 page 追加进
      // `pages`，而 prerender 的任务去重键是 **path**——壳与上面的 landing 同为 `/` 时，先入队的
      // landing 会把壳整个吞掉 ⇒ `_shell.html` 根本不生成 ⇒ cf-postbuild 直接抛错。
      // 取默认交易页做壳的渲染路径：壳内容与路径无关（子 match 在壳模式下一律 ssr:false），
      // 只有 `<head>` 跟着走——deep link 引导期的标题因此仍是交易页那份，与改动前一致。
      spa: { enabled: true, maskPath: "/en-US/trade/ETH" },
      prerender: {
        enabled: true,
        autoStaticPathsDiscovery: false,
        crawlLinks: false,
        // 根治并发 burst 崩构建（ADR-0064 §7）：串行化预渲染，消掉「多页同时 burst 打 HL /info」
        // 这个真因（旧默认并发 = CPU 数）。构建略慢但确定性，不靠运气。
        concurrency: 1,
        // 单页韧性：预渲染期若遇 HL 抖动重试；仍失败则 failOnError:false 让该页回退 SPA 壳
        // （dist/client/index.html，cf-postbuild 落地），响亮 warning 但不崩整个生产构建
        // —— 生产上线不耦死在 HL 可用性上。
        retryCount: 2,
        failOnError: false,
      },
      pages: prerenderPages,
    }),
    // @vitejs/plugin-react v6 是 oxc/Rolldown 版，**不再消费 babel 选项**（旧 `babel:{plugins}`
    // 被静默忽略 → React Compiler 与 Lingui 宏都不会跑）。babel pass 改由 @rolldown/plugin-babel
    // 独立接（v6 官方 React Compiler 路子），enforce:pre 在 oxc 剥 JSX/TS 之前先跑（ADR-0012）。
    viteReact(),
    // 一趟 babel（选项见 ./babel-pass.config.mjs）。它到底有没有跑起来由
    // `tooling/compiler-coverage/` 静态兜底——静默失效正是 v6 那个坑的形状。
    babelPass,
    // .po catalog 直接 import（插件运行时编译）。.po 是 packages/i18n-catalog 的 i18n:split 生成物。
    lingui({ configPath: linguiConfigPath }),
    // 包体预算闸的 chunk → 模块清单（只在 SIGLA_BUNDLE_STATS=1 时落盘，见插件头注）。
    ...(process.env["SIGLA_BUNDLE_STATS"] === "1" ? [bundleStatsPlugin()] : []),
    // dev-only：Alt+右键页面元素 → 弹组件链菜单 → 点击在编辑器打开源码（仅 serve 注入，
    // 不进 build）。须配合 AppRoot.tsx 顶部的 client import——TanStack Start 自渲 document、
    // 不走 transformIndexHtml，运行时只能靠那行手动注入。
    reactClickToComponent(),
    // dev-only 启动横幅（SIGLA-1844）：打印连的哪套后端；local 探本地 Worker 有没有起，
    // remote 对 staging `/version` 的 SHA 判本地后端改动有没有生效。
    ...(devBackend
      ? [
          devBannerPlugin({
            repoRoot: path.resolve(__dirname, "../.."),
            network: publicEnv["NETWORK"] ?? "testnet",
            backend: devBackend.backend,
            apiOrigin: devBackend.apiOrigin,
            botOrigin: devBackend.botOrigin,
            autoAuth: rawEnv["DEV_AUTO_AUTH"] === "1",
          }),
        ]
      : []),
  ],

  server: {
    port: webDevPort,
    // strictPort：端口被占时**报错**而不是静默顺延。跨源之后壳的 origin 进了 API 的 CORS
    // allowlist，端口一漂移就是「页面起来了但每个请求都被 CORS 拦」这种最难归因的红——
    // 宁可在启动时就炸，换端口走 SIGLA_WEB_PORT（同时改 allowlist）。
    strictPort: true,
    // `/api` proxy 已随 ADR-0083 D6 删除：prod 跨源而 dev 同源 = 亲手造「本地绿、线上红」的缝，
    // CORS 与 preflight 在本地永远测不到。dev 直接跨源打 `apps/server`（wrangler dev :8787）。
  },

  build: {
    // 桌面另落一处，不覆盖同检出的 web `dist/`；build-desktop.mjs 再从这里整理出 `dist-desktop/`。
    outDir: isDesktopShell ? "dist-desktop-build" : "dist",
    sourcemap: uploadSourceMaps ? "hidden" : !isProduction,
    // 包体预算闸（scripts/arch-bundle-budget.mjs，ADR-0331 §6）读 `.vite/manifest.json` 的 chunk 图算交易首屏闭包。
    manifest: true,
  },
});
