/**
 * gammaQuery — Gamma 查询参的**线格式原语**（`/events` 与 `/events/pagination` 共用）。
 *
 * 单独成文件而非藏在某个 fetcher 里：数组值那条规则是**实测出来的上游契约**，两条取数路径（网格窄查询、
 * 侧栏计数 pagination）都必须逐字遵守，抄第二份就会有一份先漂。
 */

/**
 * gamma 查询参数。**数组值 = 同名参数重复传**（`exclude_tag_id` 必须这么传：实测逗号分隔回
 * `422 invalid integer`，重复传才逐个生效）。
 */
export type GammaQueryParams = Record<
  string,
  string | number | boolean | readonly (string | number)[]
>;

/**
 * facet 面读聚合专用的**上游超时**（覆盖 `gammaClient` 的 10s 默认）。
 *
 * 为什么必须放宽：一次面请求会**并发扇出 4~22 发**（4~5 个网格窄查询 + `type=all` 时 17 个计数查询，
 * ADR-0084 D1/D2），而单发窄查询本身实测就要 **1.4~5.8s / 128 KB**（`x-envoy-upstream-service-time`
 * 恒 34~143ms ⇒ 慢在传输不在 origin）。并发下尾部必然越过 10s：实测 `LIVE_GAMMA=1` 的滚动档契约测试
 * **2/2 次**都在 `tag_slug=4h` 那发上 `TimeoutError`，而同一条查询单发只需 2.9~4.7s。
 *
 * 10s 那个默认值是给「一次请求 = 一两发上游」的调用方定的（trending / 详情页），本文件的扇出把它的前提
 * 换掉了 ⇒ **只在读聚合这条路径上放宽**，不动 `gammaClient` 默认（别让详情页也等 25s）。
 *
 * ⚠️ 这是**缓解不是根治**：真正的解法是拆 `events`/`counts` 端点 + 开边缘缓存（ADR-0084 D4/D5，票 04/05）
 * ——那时单个请求的扇出回到 1~5 发，且 TTL 内根本不打上游。
 */
export const SURFACE_UPSTREAM_TIMEOUT_MS = 25_000;

/**
 * **有第二道闸**的查询用的对齐网格（ADR-0084 D5 的 L0 层）。**60s 不是随手取的**：滚动 cadence
 * （5M/15M/1H/4h）的窗口边界全落在整分钟上 ⇒ 网格与窗口轮换同相位，量化不会把「跨轮换」的两个时刻
 * 并成一个 URL。取数放宽出来的 ≤59s 全部由 `selectLiveMarkets`（用真 `now`）剔掉。
 */
export const WORKING_SET_CACHE_GRID_MS = 60_000;

/**
 * **没有第二道闸**的查询用的对齐网格 —— 侧栏计数左项（`/events/pagination` 的 `totalResults`）。
 *
 * 🔴 **为什么必须比 60s 细**：`totalResults` 是上游直接给的数，不过 `selectLiveMarkets` ⇒ 量化放宽多少，
 * 计数就可能多算多少。而**同一 cadence 的非滚动窗口是同刻一起结束的**（daily 全体在同一秒翻）⇒ 刚过
 * 轮换点的那段时间里，多算的不是 1 条而是**整整一批**（daily 22 条可能报成 44）。这正是票 03 刚修掉的
 * 那类错值 bug 的形态。
 *
 * 10s 是票面「兜不住就把网格调细并说明取舍」的落点：错值窗口 60s → ≤10s，且远小于计数端点自身声明的
 * 60s TTL；同时 10s 内的并发请求仍共享同一个上游 URL（这些是 `limit=1` 的小响应，本就不是字节大头）。
 */
export const COUNT_QUERY_CACHE_GRID_MS = 10_000;

/**
 * 时间过滤参（`end_date_min`）的**缓存对齐时刻**：把注入的 `now` 向下取整到 `gridMs` 网格，返回 ISO 串。
 *
 * 🔴 这一行是「上游缓存复活」的全部：毫秒精度下**每发请求 URL 都不同** ⇒ Gamma 自己那层
 * `cache-control: public, max-age=300` 的 CDN **100% MISS**（实测固定 URL 第 2 发 `cf-cache-status: HIT`，
 * TTFB 2.31s → 0.74s）。量化后同一格内全世界共享同一个 URL，我们自家边缘缓存（`gammaClient` 的
 * `cf.cacheEverything`）也才有键可命中。
 *
 * 🔴 **必须从注入的 `now` 派生，不许自己读时钟**：gamma 查询与 `selectLiveMarkets` 得是同一个时刻的
 * 两种取整，各读各的时钟就会出现「查询按 A 格、判活按 B 格」的漂移。
 *
 * ⚠️ **向下取整 = 放宽过滤**，故网格粗细取决于**这条查询有没有第二道闸**——见上面两个常量，别混用。
 */
export function cacheAlignedIso(now: Date, gridMs: number): string {
  // 取模而非 `Math.floor(t / grid) * grid`：epoch 毫秒是整数，取模是精确的整数运算（也不必去碰
  // 那条「取整走 BigNumber」的金融算术闸——这里量的是时间不是钱）。
  const ms = now.getTime();
  return new Date(ms - (ms % gridMs)).toISOString();
}

/** 参数 → `URLSearchParams`（数组值 = 同名重复传；插入序即 URL 序，见 `GammaQueryParams`）。 */
export function toSearchParams(params: GammaQueryParams): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) for (const item of value) search.append(key, String(item));
    else search.append(key, String(value));
  }
  return search;
}
