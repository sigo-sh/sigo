/**
 * fetchEventsByKeyset —— Gamma `/events/keyset` 的**游标翻页取全**（ADR-0084 D1）。
 *
 * 单列一个模块**不是分层洁癖**：它今天有两个 caller，且两者住在**两条互不认识的管道**上——
 * 浏览脊柱 `fetchFacetSurface`（BFF 侧的窄查询）与足球行的跨 event 归组 `siblingGameMarkets`
 * （浏览与**详情页**两条取数路径共用，票 13）。留在脊柱里就会形成 `fetchFacetSurface ↔
 * siblingGameMarkets` 的循环依赖，而复制一份翻页逻辑等于让「撞顶抛不抛」这类判据出现两套说法。
 */
import { gammaClient } from "../client/gammaClient";
import type { GammaLocale } from "../client/gammaLocale";
import { toSearchParams, type GammaQueryParams } from "../client/gammaQuery";
import type { EventsKeysetResponse, GammaEventDto } from "../map/gammaDto";

/** 单页 Gamma 上限（硬顶，`limit=500` 仍回 100，findings/01）。 */
export const GAMMA_PAGE_SIZE = 100;

/**
 * `keyset` 游标翻页的防爆上限——它只是个「跑飞了」的护栏，**不是上游的物理限制**（已退役的 offset 翻页
 * 那条才有：`offset>2000` 返 422，票 10 退役 `full-scan` 时一并消失）。现实用量是 1 页（选了 type 的宇宙
 * 实测 14~47 行）；给 50 页 = 5000 行的余量，撞顶即**抛**（见下）。
 */
const KEYSET_MAX_PAGES = 50;

/** 一发 keyset 翻页的取消信号与超时。 */
export interface KeysetFetchOptions {
  readonly locale?: GammaLocale;
  readonly signal?: AbortSignal;
  /**
   * 上游超时；**省略 = `gammaClient` 的 10s 默认**。
   *
   * 🔴 **默认不是 `SURFACE_UPSTREAM_TIMEOUT_MS`（25s）是刻意的**：那个常量是给「一次请求扇出 4~22 发」的
   * 读聚合放宽的，它的 docblock 明文写着「⛔ 别让详情页也等 25s」。本模块有两类调用方（BFF 的读聚合 /
   * 详情页壳侧的单发补档），把 25s 当默认 = 让新调用方**静默继承**一条与它无关的放宽。
   */
  readonly timeoutMs?: number;
}

/**
 * 游标翻页拉**一条 `keyset` 语义窄查询的完整集合**（ADR-0084 D1「翻页从 offset 换 keyset」）。
 *
 * 为什么不是 offset：`/events` 的 offset 端点 `deprecation: true` + `sunset: 2026-05-01`（已过期），
 * 且 `offset>2000` 直接 **422**；offset 分页在并列排序键上还不稳（实测 2000 行里 95 行重复）。keyset
 * 实测 3462 行零重复、`next_cursor` 空即到底。
 *
 * ⚠️ 游标参名是 **`after_cursor`**（响应回的字段却叫 `next_cursor`），且 keyset **拒绝 `offset`**（422）。
 * 单页同样顶 100（文档写 `maximum: 500`，与实况不符）。撞 `KEYSET_MAX_PAGES` 仍没到底 → **抛**。
 */
export async function fetchEventsByKeyset(
  params: GammaQueryParams,
  pageRows: number,
  { locale, signal, timeoutMs }: KeysetFetchOptions = {},
): Promise<GammaEventDto[]> {
  const all: GammaEventDto[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < KEYSET_MAX_PAGES; page++) {
    const body: EventsKeysetResponse = await gammaClient
      .get("events/keyset", {
        searchParams: toSearchParams({
          ...params,
          limit: Math.min(GAMMA_PAGE_SIZE, pageRows),
          ...(cursor !== null ? { after_cursor: cursor } : {}),
          ...(locale === undefined ? {} : { locale }),
        }),
        ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
        ...(signal ? { signal } : {}),
      })
      .json<EventsKeysetResponse>();
    const rows = body.events ?? [];
    all.push(...rows);
    cursor = body.next_cursor ?? null;
    if (cursor === null || cursor === "" || rows.length === 0) return all;
  }
  // 🔴 抛而非 warn+返回残缺集：这条查询的语义就是「取全」，残缺集**看起来像真值**——正是今天线上
  // 侧栏算错数的形态。调用方（路由）转 502，人看得见；返回 200 + 少算的数字则没人看得见。
  throw new Error(
    `[fetchEventsByKeyset] keyset query ${JSON.stringify(params)} still had a cursor after ${KEYSET_MAX_PAGES} pages (${all.length} rows); refusing to return a truncated "complete" set`,
  );
}
