#!/usr/bin/env node
// Cloudflare Workers Static Assets 部署的 post-build 收尾（ADR-0064：双环境）。
//
// 在 `pnpm build:web`（ASSET_BASE=/）产出 dist/client 之后、`wrangler deploy` 之前跑。
// 只动 dist/client，不碰 public/（源）。按 NETWORK 分两条路：
//   1.（两网络共用）SPA 回退目标接线：`_shell.html` → `index.html`。TanStack Start SPA 模式吐的
//      引导壳叫 `_shell.html`，而 Workers `not_found_handling: "single-page-application"` 只认根
//      `/index.html` 作回退目标——**那条路径伺候整个 app 的 URL 空间，不能动**。
//      landing 产物落在 `/landing/`（vite.config.mts 的 prerender `outputPath`），由下面写的
//      **一条** `_redirects` 200 代理把 `/` 接过去。详见 wireLandingProxy()。
//   2.（两网络共用）从最终 HTML 产物计算内联 script hash，写**强制** CSP（SIGLA-1397）+ 违规上报端点，
//      另写防 iframe 嵌入 / HSTS / nosniff / Referrer-Policy 安全头。
//   3. NETWORK=testnet（staging，内部）：额外写 X-Robots-Tag: noindex + 覆盖 robots.txt(Disallow: /)。
//      NETWORK=mainnet（生产，对外可收录）：保留 build 从 public/ 拷进 dist/client 的
//      生产版 robots.txt（公开页 Allow + 私密页 Disallow + Sitemap: sigla.pro），不写 noindex 头。
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildContentSecurityPolicy,
  chartingLibraryInlineScriptHashes,
  htmlDocuments,
  inlineScriptHashes,
  reportingEndpointsHeader,
} from "./content-security-policy.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const CLIENT = resolve(here, "../dist/client");
const isMainnet = process.env.NETWORK === "mainnet";

const shell = resolve(CLIENT, "_shell.html");
const indexHtml = resolve(CLIENT, "index.html");
if (!existsSync(shell)) {
  throw new Error(`[cf-postbuild] 缺 ${shell}——是不是没先跑 pnpm build:web？`);
}

/**
 * SPA 回退目标接线：`_shell.html` → 根 `index.html`。
 *
 * 🔴 **`/` 目前落不到 landing 产物上**（landing 在 `/landing/`，由 vite prerender 的
 * `outputPath` 产出）。原本打算用 `_redirects` 的 200 代理把 `/` 接过去，**实测在
 * Workers Static Assets 上不生效**（2026-08-16 staging，两种目标写法都退化成 3xx：
 * 目标 `/_shell.html` → `307 /_shell`；目标 `/landing` → `307 /landing/`）——CF 文档的
 * 支持表把 Proxying(200) 标 ✅，实际不是。它会**改写浏览器 URL**，首页地址栏变成
 * `/landing/`，比首页转圈更坏，故整条规则拿掉。
 *
 * 现状 = landing 化之前的行为：`/` 命中根 `index.html`（SPA 壳）→ 客户端渲 landing（CSR，
 * 先转一圈、SEO 拿不到正文）。产物 `/landing/index.html` 照样产出、照样过构建门，
 * 等接线换成 Worker 侧 rewrite 后即可生效（ADR-0098 D5）。
 */
function wireSpaFallback() {
  copyFileSync(shell, indexHtml);
  console.log("[cf-postbuild] _shell.html → index.html（SPA 回退目标）");
}

wireSpaFallback();

// CSP 拼装与桌面壳同源（ADR-0210 §4）：来源清单、内联 hash 规则见 content-security-policy.mjs。
const scriptHashes = [
  ...inlineScriptHashes(htmlDocuments(CLIENT).map((file) => readFileSync(file, "utf8"))),
  ...chartingLibraryInlineScriptHashes(CLIENT),
];
const policy = buildContentSecurityPolicy({
  shell: "web",
  network: isMainnet ? "mainnet" : "testnet",
  apiBaseUrl: process.env.SIGLA_PUBLIC_API_BASE_URL,
  scriptHashes,
});
/**
 * 整份 CSP **强制**（SIGLA-1397）：来源清单清点自 testnet Report-Only 线上违规 + 代码端点常量，
 * script-src 只有 'self' + 内联 hash（不加 'unsafe-inline' / 'unsafe-eval'）。违规经 report-to / report-uri
 * 报给 apps/server `/api/csp-report/v1`，`wrangler tail` 可见——漏列的源在用户侧是静默被拦，只能靠它发现。
 *
 * 🔴 `frame-ancestors` 防点击劫持（交易页下单 / Close All 走 agent key 不弹窗，被透明 iframe 叠上去一次诱导
 * 点击就是真实成交）：取 `'self'` 而非 `'none'`，TradingView 图表库在本源内用 blob iframe 自嵌。
 * `X-Frame-Options` 给不认 CSP `frame-ancestors` 的旧浏览器兜底。
 */
// 缺 API origin = CSP 的 connect-src 漏了 API、违规上报也没地方去（2026-11-18 testnet 手动部署出过）：硬失败，
// 不只打警告（ADR-0334 Consequences，SIG-74）。构建变量单一来源 apps/web/release-env/<network>.json。
if (!process.env.SIGLA_PUBLIC_API_BASE_URL) {
  throw new Error(
    "[cf-postbuild] 缺 SIGLA_PUBLIC_API_BASE_URL：CSP 会漏掉 API origin、违规上报无处可去——用 scripts/build-web-ci.mjs 构建（变量在 apps/web/release-env/<network>.json）",
  );
}
const reportingEndpoints = reportingEndpointsHeader(process.env.SIGLA_PUBLIC_API_BASE_URL);
const headers = [
  "/*",
  `  Content-Security-Policy: ${policy}`,
  ...(reportingEndpoints ? [`  Reporting-Endpoints: ${reportingEndpoints}`] : []),
  "  X-Frame-Options: SAMEORIGIN",
  "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: strict-origin-when-cross-origin",
];

if (isMainnet) {
  // mainnet 生产要被搜索引擎收录 → 不写 noindex；保留 build 从 public/ 拷进 dist/client 的
  // 生产版 robots.txt + sitemap（已精细放开：公开页 Allow、私密页 Disallow）。
  console.log("[cf-postbuild] NETWORK=mainnet：保留生产 robots.txt + sitemap，不写 noindex");
} else {
  // testnet staging：全站 noindex（内部站不该被搜索引擎收录）。
  headers.push("  X-Robots-Tag: noindex, nofollow");

  // robots.txt：覆盖为全量禁爬（staging 专用；public/robots.txt 是生产版 Allow，源不动）。
  writeFileSync(resolve(CLIENT, "robots.txt"), ["User-agent: *", "Disallow: /", ""].join("\n"));
  console.log("[cf-postbuild] 覆盖 robots.txt（Disallow: /）");
}

// 发布确认探针（ADR-0318 §4.4，scripts/release）：两网都写 `{ ok, release }`，release 由发布管线 bundle 时注入
//（SIGLA_RELEASE = 发布 run id），本地 / 手动构建没有 → null。只回发布序号、不回 git sha，生产也不泄露源码版本。
const release = process.env.SIGLA_RELEASE || null;
writeFileSync(resolve(CLIENT, "version.json"), `${JSON.stringify({ ok: true, release })}\n`);
headers.push("/version.json", "  Cache-Control: no-store");
console.log(`[cf-postbuild] 写 version.json（release=${release ?? "null"}）`);

// Apple universal link 声明（扫码登录的 `/pair/*`，ADR-0207 §3）：无扩展名文件按 JSON 下发。
headers.push("/.well-known/apple-app-site-association", "  Content-Type: application/json");

/**
 * `_headers` 每行上限 2000 字符（含缩进与头名，https://developers.cloudflare.com/workers/static-assets/headers/）。
 * CSP 那行随内联 script hash 增长（mainnet 预渲染页多），超限时 CF 的行为未定义——宁可构建失败，
 * 也不能让强制 CSP 静默消失或被截断。
 */
const HEADERS_LINE_LIMIT = 2000;
const overlong = headers.find((line) => line.length > HEADERS_LINE_LIMIT);
if (overlong) {
  throw new Error(
    `[cf-postbuild] _headers 行长 ${overlong.length} > ${HEADERS_LINE_LIMIT}：${overlong.slice(0, 60)}…——减少内联 script（或改走 Worker 下发 CSP）`,
  );
}

// _headers：Workers Static Assets 支持 Pages 风格 _headers 文件；CSP 与安全头两环境都写。
writeFileSync(resolve(CLIENT, "_headers"), [...headers, ""].join("\n"));
const cspLine = headers.find((line) => line.startsWith("  Content-Security-Policy:")) ?? "";
console.log(
  `[cf-postbuild] 写强制 CSP（${scriptHashes.length} 个 script hash，行长 ${cspLine.length}/${HEADERS_LINE_LIMIT}）`,
);
