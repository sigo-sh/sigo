/**
 * `edgeCache` —— 把**本服务自己生成的**读聚合响应放进 CF 边缘缓存（ADR-0084 D5 的 L2 层）。
 *
 * 🔴 **这一层不能靠 zone Cache Rule 办到，是架构事实、不是配错了**：Cloudflare 官方文档原话
 * 「Cloudflare Workers run before the cache」（https://developers.cloudflare.com/workers/reference/how-the-cache-works/），
 * 且 cache rule「must match the properties of the URL in the `fetch()` request … **not the original visitor
 * URL/host**」（https://developers.cloudflare.com/cache/interaction-cloudflare-products/workers/）。
 * ⇒ zone 上按 `http.host eq "api.sigla.pro"` 写的规则只圈得住 Worker **发出去的** subrequest（那是
 * `gammaClient` 那层 L1 的事），圈不住 eyeball 打到 Worker 的这一发。**实测同形**：规则配上、传播完，
 * `/api/prediction/v1/*` 仍整个没有 `cf-cache-status`，而同 apex 的静态壳照样 `HIT`。
 * 唯一文档化的路子就是本文件用的 Cache API（`cache.put()`）。
 *
 * 三层别混（记账用）：
 * - **L1** Worker→Gamma：`gammaClient` 的 `cf.cacheEverything`，归 zone cache 管，报 `cf-cache-status`。
 * - **L2** 浏览器→Worker：**本文件**。Cache API 不产生 `cf-cache-status` ⇒ 自报 `x-sigla-cache: HIT|MISS`。
 * - **L3** 浏览器本地：响应的 `cache-control: max-age`，单浏览器内生效，不共享。
 *
 * ⚠️ Cache API **逐 colo**、不走 Tiered Cache，且在 `*.workers.dev` 上是空操作 ⇒ 冒烟只认自定义域。
 */
import type { MiddlewareHandler } from "hono";

import type { ServerEnv } from "../bindings";
import { defaultEdgeCache } from "../platform/cacheStorage";

/**
 * 命中标记头。`cf-cache-status` 是 zone cache 的专属产物，这一层永远不会有它——拿它当验收判据
 * 会永远等不到（票 05/12/13/14 的 `cf-cache-status` 措辞即因此订正）。
 */
const CACHE_STATUS_HEADER = "x-sigla-cache";

/**
 * 什么准进缓存：**显式 opt-in**。
 *
 * - 只认 200：上游抖动出的 502 一旦进缓存，就会被扇给这个 colo 上 TTL 内的所有人
 *   （同 `gammaClient` 里 `cacheTtlByStatus` 把 4xx/5xx 钉成 0 的理由）。
 * - 必须自带 `public`：新路由默认**不**可缓存，得自己声明。少一条「顺手加了个端点就被共享缓存」的路。
 * - 🔴 有 `Vary` 一律不缓存：CF 边缘只认 `Vary: Accept-Encoding`，`Vary: Origin` 白写 ⇒ 逐请求回显
 *   `Origin` 的响应进了共享缓存就是**串源**。公开读端 ACAO 钉 `*` 正是为此（`middleware/cors.ts`），
 *   这条守卫是它的兜底：哪天有人把 `Vary` 加回来，缓存自动停，而不是静默串号。
 */
function isCacheable(res: Response): boolean {
  if (res.status !== 200) return false;
  if (res.headers.has("vary")) return false;
  const cacheControl = res.headers.get("cache-control") ?? "";
  return /(?:^|,\s*)public(?:\s*(?:,|$))/i.test(cacheControl);
}

/** 带命中标记的副本（标记只加在**发给本次请求**的那份上，绝不写进缓存里的那份）。 */
function tagged(res: Response, status: "HIT" | "MISS"): Response {
  const out = new Response(res.body, res);
  out.headers.set(CACHE_STATUS_HEADER, status);
  return out;
}

/**
 * 缓存键 = 完整请求 URL（含 query）。这正是 ADR-0072/0084 D4 那条收益的落点：`/counts` 不认
 * `facet`/`offset` ⇒ 全站切多少次档都只有 ≤5 个键；crypto 网格的 `end_date_min` 已量化到 60s 网格
 * ⇒ 同一分钟内全世界共用一个键。
 */
export const edgeCache: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const cache = defaultEdgeCache();
  if (cache === undefined || c.req.method !== "GET") {
    await next();
    return;
  }

  const key = c.req.url;
  const hit = await cache.match(key);
  if (hit !== undefined) {
    c.res = tagged(hit, "HIT");
    return;
  }

  await next();
  if (!isCacheable(c.res)) return;

  // 先存**没有标记**的那份，再把标记贴到发出去的副本上（顺序反了会把 MISS 烙进缓存）。
  // `.catch` 不可省：写缓存是尽力而为，失败不该变成 unhandled rejection、更不该影响本次响应。
  // `c.executionCtx` 在 Worker 宿主里恒存在（`index.ts` 的 `app.fetch(req, env, ctx)`）；
  // 测试里用 `app.request()` 时必须自己喂一个。
  c.executionCtx.waitUntil(cache.put(key, c.res.clone()).catch(() => undefined));
  c.res = tagged(c.res, "MISS");
};
