/**
 * Sitemap 生成器配置
 * 单一数据源：静态路由 + locale 列表写在这；交易对从 API 拉取。
 */

export const ORIGIN = "https://sigla.pro";

// perp 用 V2 网关（USDC 后缀合约，与生产 pro.sigla.pro UI 一致）
// V1 (pro.sigla.pro/api/v1/...) 是 legacy USD 列表，不对应当前生产路由
export const PERP_META_URL = "https://prod-v2.sigla.pro/api/v2/public/meta/getMetaData";
export const SPOT_META_URL = "https://spot.sigla.pro/api/v1/public/meta/getMetaData";

export const LOCALES = [
  "en-US",
  "zh-CN",
  "zh-TW",
  "ja-JP",
  "ru-RU",
  "de-DE",
  "fr-FR",
  "es-LA",
  "it-IT",
];

/**
 * 静态路由：与具体交易对无关的页面
 * path 为 locale 之后的路径。
 *
 * 🔴 **不含 locale 根**（曾有一条 `path: ""`）。ADR-0105 之后单段 `/{locale}` 已经不是 app 入口，
 * 而是 landing 发布面的一部分，三条去向都不该进 `sitemap-{locale}.xml`：
 *   · landing-ready 且非默认（`/zh-CN`）—— 自己的静态 landing 产物，由 `sitemap-root.xml`
 *     按 `LANDING_READY_LOCALES` 声明；这里再出一条就是同一 URL 两份 sitemap、两套
 *     lastmod/changefreq/priority。
 *   · 默认 locale（`/en-US`）—— `apps/web/worker.ts` 308 归一回 `/`。
 *   · 其余（`/ja-JP` `/de-DE` …）—— 同一个 Worker 302 回 `/`，即**未发布 locale**。
 *     它们此前照旧以 priority 1.0 进 sitemap，等于把爬虫往一串重定向上送，也正是
 *     「sitemap 不得声明未发布 locale」这条要消掉的东西。
 */
export const STATIC_ROUTES = [
  { path: "/home", priority: 1.0, changefreq: "monthly" },
  { path: "/perpetuals", priority: 0.9, changefreq: "monthly" },
  { path: "/spot", priority: 0.9, changefreq: "monthly" },
  { path: "/rewards", priority: 0.7, changefreq: "monthly" },
  { path: "/explorer", priority: 0.6, changefreq: "monthly" },
  { path: "/messenger", priority: 0.6, changefreq: "monthly" },
  { path: "/event", priority: 0.6, changefreq: "monthly" },
  { path: "/epicser", priority: 0.5, changefreq: "monthly" },
  { path: "/buyback", priority: 0.5, changefreq: "monthly" },
  { path: "/download", priority: 0.5, changefreq: "monthly" },
  { path: "/points", priority: 0.5, changefreq: "monthly" },
  { path: "/xp", priority: 0.5, changefreq: "monthly" },
  { path: "/vip", priority: 0.5, changefreq: "monthly" },
];

export const PAIR_ROUTE_DEFAULTS = {
  priority: 0.8,
  changefreq: "weekly",
};

export const PUBLIC_DIR = "apps/web/public";
export const SNAPSHOT_FILE = "apps/web/scripts/gen-sitemap/pairs-snapshot.json";
