/**
 * gammaClient — Polymarket Gamma 发现 API 的 `ky` 实例（非-HL REST，ADR-0011 + ADR-0065 决策 3）。
 *
 * 全公共免鉴权（三读面 Gamma/CLOB/Data 读端零 auth）。禁 axios、不走 HL SDK。
 * ky 默认 2 次重试（幂等 GET）+ 10s 超时——不手写重试。base URL 判官 = docs.polymarket.com。
 */
import ky from "ky";

// 尾随 `/` 让相对 input（`"events"`）extend 而非替换末段（ky 2.x baseUrl 建议）。
export const GAMMA_BASE_URL = "https://gamma-api.polymarket.com/";

/**
 * 自家边缘缓存的 TTL（ADR-0084 D5 的 L1 层），**按状态码分档**。
 *
 * - **2xx 缓存 60s**：与 L0 的 60s 量化网格同一个数。带 `end_date_min` 的查询每 60s 就换一次 URL，条目
 *   活得再久也没人再问它；真正吃这 60s 的是**不带时间参的面**（weather / tech / politics 那些常量 URL）
 *   ——取 60 而不是继承 Gamma 自己的 `max-age=300`，免得那些面的数据比它们端点声明的 60s TTL 还旧。
 *   ⚠️ crypto 网格端点声明的是 15s，这一层最多让它拿到 60s 前抓的上游数据。**不构成「僵尸窗口」风险**
 *   ——`selectLiveMarkets` 在每次真执行时用当次真 `now` 重算，上游数据旧只会让**刚新建**的事件晚 ≤60s
 *   露面；15s 那个数字约束的是我们自己那层响应缓存。
 * - 🔴 **4xx/5xx 一律 0（不缓存）**：`cacheTtl` 文档原话是「forces Cloudflare to cache the response for
 *   this request, **regardless of what headers are seen on the response**」⇒ 单写 `cacheTtl` 会把上游一次
 *   抖动钉在边缘上，而 L0 让全世界在同一分钟共用一个 URL —— 那一发 502 会被**扇给所有人**整整 60s。
 *   `cacheTtlByStatus` 正是为此存在，且**不是 Enterprise-only**（Enterprise-only 的是 `cacheKey`）。
 *   判官：https://developers.cloudflare.com/workers/runtime-apis/request/
 */
const EDGE_CACHE_TTL_BY_STATUS = { "200-299": 60, "400-499": 0, "500-599": 0 } as const;

/** CF Workers 的 `fetch` 扩展位（DOM lib 的 `RequestInit` 没有 `cf`；浏览器侧多这个字段会被静默忽略）。 */
interface CloudflareRequestInit extends RequestInit {
  readonly cf?: {
    readonly cacheEverything?: boolean;
    readonly cacheTtlByStatus?: Readonly<Record<string, number>>;
  };
}

/**
 * 打 Gamma 一律带 `cf.cacheEverything`（ADR-0084 D5 L1）。
 *
 * 🔴 **不显式开就是不缓存**：JSON 不在 Cloudflare 默认可缓存的扩展名内 ⇒ Worker 的 subrequest 每发都真打
 * 上游。开了之后同一 colo、TTL 内的第 2..N 个用户直接命中边缘（这正是 L0 把 URL 量化成每格一份的用处）。
 *
 * ⚠️ **浏览路径已全部经 BFF**（ADR-0085 D3 收编最后一个直连面 Trending）⇒ 这条 `cf` 在浏览器里不再
 * 有浏览用户。但**详情页 / 盘口 / 概率图等非浏览路径仍从浏览器直连本 client**（不在 0085 范围，
 * 判据仍是 ADR-0072 那条：服务端有没有只有服务端能提供的价值）——`cf` 在浏览器 `fetch` 里是未知 init
 * 字段，被忽略，那些路径行为逐字节不变。
 */
const gammaFetch: typeof fetch = (input, init) => {
  const withEdgeCache: CloudflareRequestInit = {
    ...init,
    cf: { cacheEverything: true, cacheTtlByStatus: EDGE_CACHE_TTL_BY_STATUS },
  };
  return fetch(input, withEdgeCache);
};

export const gammaClient = ky.create({
  baseUrl: GAMMA_BASE_URL,
  timeout: 10_000,
  fetch: gammaFetch,
});
