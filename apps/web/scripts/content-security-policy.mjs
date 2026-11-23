// web 与桌面两壳共用的 CSP 拼装（ADR-0210 §4）。
//
// 同一份来源清单、两种下发方式：
//   - web（cf-postbuild.mjs）→ 写进 `_headers` 的 `Content-Security-Policy` **enforce**（SIGLA-1397），
//     违规经 report-to / report-uri 报给 apps/server 的 `/api/csp-report/v1`
//   - desktop（build-desktop.mjs）→ 写进产物旁的 DESKTOP_CSP_FILE，由 apps/desktop 的 `app://` 协议处理器
//     作为 `Content-Security-Policy` 响应头 **enforce**
// 两壳的唯一差异是 Cloudflare Web Analytics：它由 CF zone 层往 web 页面里注入，桌面产物里没有，不放行。
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * 桌面产物根目录下的 CSP 文件名（单行策略文本）。apps/desktop `src/main/protocol.ts` 的
 * `DESKTOP_CSP_FILE` 同引此值——两个 app 不能互相 import，改名两处一起改。
 */
export const DESKTOP_CSP_FILE = "content-security-policy.txt";

/** 目录下所有 HTML 产物（landing / SPA 壳 / 各预渲染页）。 */
export function htmlDocuments(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...htmlDocuments(full));
    else if (entry.endsWith(".html")) files.push(full);
  }
  return files;
}

/**
 * 内联 `<script>` 的 sha256 源，取全部 HTML 产物的并集：landing 与 SPA 壳自 ADR-0098 起是两份不同产物
 * （deep link 拿到的是壳），只按 index.html 算会漏掉壳自己的内联脚本 → 壳被 CSP 拦。
 *
 * 🔴 hash 要按**浏览器解析后的文本**算，不是文件原字节：HTML 解析器先把 CRLF / CR 归一成 LF，script data
 * 里的 U+0000 再替换成 U+FFFD（HTML 规范 §13.2.3.5 / §13.2.5.4）。TanStack Router 的 `$tsr` 引导脚本
 * 在 match id 里用 U+0000 作分隔符，按原字节算出来的 hash 浏览器永远不认（SIGLA-1763 桌面 enforce 实测）。
 * @param {string[]} documents HTML 文本
 */
export function inlineScriptHashes(documents) {
  const hashes = new Set();
  const tagPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const html of documents) {
    for (const match of html.matchAll(tagPattern)) {
      if (/\bsrc\s*=/i.test(match[1])) continue;
      const parsed = match[2].replace(/\r\n?/g, "\n").replaceAll("\0", "�");
      const digest = createHash("sha256").update(parsed).digest("base64");
      hashes.add(`'sha256-${digest}'`);
    }
  }
  return [...hashes];
}

/** 产物里 TradingView 图表库的入口文件（`@sigla/charting-library` 的 runtime-assets 拷到 `chart_library/`）。 */
const CHARTING_LIBRARY_ENTRY = join("chart_library", "charting_library.esm.js");

/**
 * TradingView 图表 iframe 的内联 script hash。图表库把 iframe 文档写成 JS 模板字符串、经 blob URL 加载，
 * blob 文档**继承**宿主页的 CSP——那几段内联脚本不在任何 HTML 产物里，不单独放行就被 script-src 拦
 * （桌面 enforce 实测：图表 iframe 3 段脚本被拦）。模板里的内联脚本不含插值，hash 只随图表库版本变，
 * 故从产物里的图表库源码抽出来按同一规则算；抽不到即抛，免得升级图表库后静默白屏。
 * @param {string} clientDir 静态产物根目录
 */
export function chartingLibraryInlineScriptHashes(clientDir) {
  const source = readFileSync(join(clientDir, CHARTING_LIBRARY_ENTRY), "utf8");
  const start = source.indexOf("<!DOCTYPE html>");
  const end = source.indexOf("</html>`", start);
  if (start < 0 || end < 0)
    throw new Error(`[csp] ${CHARTING_LIBRARY_ENTRY} 里找不到图表 iframe 模板`);

  const scripts = [];
  for (const match of source.slice(start, end).matchAll(/<script>([\s\S]*?)<\\\/script>/g)) {
    if (match[1].includes("${"))
      throw new Error("[csp] 图表 iframe 内联脚本含插值，hash 不再是静态的");
    // 模板字面量源码 → 运行时字符串（还原 `\n` / `\\` 等转义），与图表库写进 blob 的文本一致。
    scripts.push(`<script>${new Function(`return \`${match[1]}\`;`)()}</script>`);
  }
  if (scripts.length === 0)
    throw new Error(`[csp] ${CHARTING_LIBRARY_ENTRY} 的图表 iframe 模板里没有内联脚本`);
  return inlineScriptHashes(scripts);
}

/** 构建期 env 里的 URL → origin（缺省 / 非法返回 null，不写进策略）。 */
function originOf(value) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * connect-src 白名单——按网络分开，只放该网络真会访问的源（清点自 testnet 线上 Report-Only 违规 +
 * 代码里的端点常量，2026-10-10，SIGLA-1397；2026-10-29 SIGLA-1763 删掉随 SIGLA-1706 下线的 Privy /
 * 外部钱包腿遗留源）。新增外部端点必须同步加到这里，否则 enforce 的桌面壳里请求被拦。
 */
const NETWORK_CONNECT_SOURCES = {
  mainnet: [
    "https://api.hyperliquid.xyz",
    "https://rpc.hyperliquid.xyz", // HyperEVM 999
    "https://iris-api.circle.com", // CCTP fee
    "https://api.hyperunit.xyz", // Unit 充提
    "https://arb1.arbitrum.io", // Arbitrum One 公共 RPC（NetworkConfig.getRpcUrl）
    "https://li.quest", // USDT 兑换充值报价
    "https://bot.sigla.pro", // Bot Worker REST（chat WS 走下面的 wss:）
    "https://strategy.sigla.pro", // 策略脚本 Worker（模板 / 脚本 / 配额，webStrategyRuntime）
    "https://execution.sigla.pro", // 交易执行环境 Worker REST（委托 / 交易策略 / 交易审批结算，webTradeExecutionRuntime）
    "https://indexer.api.across.to", // Across 桥腿查询（portfolio 活动，NetworkConfig.getAcrossIndexerApiUrl）
  ],
  testnet: [
    "https://api.hyperliquid-testnet.xyz",
    "https://rpc.hyperliquid-testnet.xyz", // HyperEVM 998
    "https://iris-api-sandbox.circle.com",
    "https://api.hyperunit-testnet.xyz",
    "https://sepolia-rollup.arbitrum.io",
    "https://bot.testnet.sigla.pro", // Bot Worker REST（chat WS 走下面的 wss:）
    "https://strategy.testnet.sigla.pro", // 策略脚本 Worker（模板 / 脚本 / 配额，webStrategyRuntime）
    "https://execution.testnet.sigla.pro", // 交易执行环境 Worker REST（委托 / 交易策略 / 交易审批结算，webTradeExecutionRuntime）
    "https://dev.indexer.api.across.to",
  ],
};

/** apps/server 的 CSP 违规上报端点（`src/routes/security/cspReport.ts`），挂在 API origin 下。 */
const CSP_REPORT_PATH = "/api/csp-report/v1";

/** Reporting API 的端点组名：`report-to` 指令与 `Reporting-Endpoints` 响应头两处同名。 */
const CSP_REPORT_GROUP = "csp";

/**
 * web 壳 `Reporting-Endpoints` 响应头的值（`report-to` 指令靠它找到上报地址）；没有 API origin 返回 null。
 * @param {string | undefined} apiBaseUrl
 */
export function reportingEndpointsHeader(apiBaseUrl) {
  const apiOrigin = originOf(apiBaseUrl);
  return apiOrigin ? `${CSP_REPORT_GROUP}="${apiOrigin}${CSP_REPORT_PATH}"` : null;
}

/**
 * @param {{
 *   shell: "web" | "desktop";
 *   network: "mainnet" | "testnet";
 *   apiBaseUrl?: string;
 *   scriptHashes: string[];
 * }} options
 * @returns {string} 单行策略（`; ` 分隔指令）
 */
export function buildContentSecurityPolicy({ shell, network, apiBaseUrl, scriptHashes }) {
  const isWeb = shell === "web";
  const apiOrigin = originOf(apiBaseUrl);

  const connectSources = [
    "connect-src 'self'",
    ...NETWORK_CONNECT_SOURCES[network],
    apiOrigin,
    // 配对 / 待签请求的实时通道（ADR-0207）：同一 API origin 的 wss。
    apiOrigin?.replace(/^http/, "ws"),
    "https://stats-data.hyperliquid.xyz", // leaderboard / vault 列表（两网同源）
    "https://assets.sigla.pro", // 行情图标 manifest
    "https://*.polymarket.com",
    "https://polygon-bor-rpc.publicnode.com", // prediction 链上读
    // Sentry 错误上报直连 ingest（ADR-0317 §「tunnel」：v1 不经 apps/server 转发）。组织在 US region，
    // DSN 主机形如 `o<org>.ingest.us.sentry.io`；两网同一组织（网络用 Sentry environment 区分）。
    "https://*.ingest.us.sentry.io",
    isWeb && "https://cloudflareinsights.com", // Cloudflare Web Analytics beacon 上报
    "wss:",
  ].filter(Boolean);

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    // script-src 只放 'self' + 内联 hash（web 另加 CF zone 层注入、带 SRI integrity 的 Web Analytics）；
    // 不放任何可由第三方后台推任意代码的源（GTM 已移除，SIGLA-87）。'report-sample' 让违规报告带上脚本开头，可定位来源。
    [
      "script-src 'self'",
      ...scriptHashes,
      isWeb && "https://static.cloudflareinsights.com",
      "'report-sample'",
    ]
      .filter(Boolean)
      .join(" "),
    // style-src 放 'unsafe-inline'：toast / 图表库运行时注入 <style> 与 style 属性（线上实测），
    // hash 覆盖不了。样式注入不能执行代码，这是业界通行取舍；注意 hash 与 'unsafe-inline' 并存时
    // 浏览器会忽略后者，故这里不再列 style hash。data: 给 TradingView iframe 的主题样式表。
    "style-src 'self' 'unsafe-inline' data: 'report-sample'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    connectSources.join(" "),
    // TradingView 图表库在本源内用 blob iframe 自嵌。
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    // 违规上报只给 web：Chromium 认 report-to（配 `Reporting-Endpoints` 头），Firefox / Safari 只认 report-uri，
    // 两条都写。桌面壳的策略由 `app://` 协议处理器下发、没有 Reporting-Endpoints，暂不上报。
    isWeb && apiOrigin && `report-uri ${apiOrigin}${CSP_REPORT_PATH}`,
    isWeb && apiOrigin && `report-to ${CSP_REPORT_GROUP}`,
  ]
    .filter(Boolean)
    .join("; ");
}
