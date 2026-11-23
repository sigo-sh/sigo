/**
 * fetchEventsTotal — Gamma `/events/pagination` 的**全库计数**取数（ADR-0084 D2 的左项唯一 I/O 出口）。
 *
 * `/events/pagination` 与 `/events` 参数形态完全一致，只是响应多一层 `{data, pagination}` 包装，
 * `pagination.totalResults` 是**满足该查询条件的全部 event 数**（不受单页 100 硬顶影响）。这直接推翻
 * ADR-0072 背景第 3 条「Gamma 无全库 count 端点」（`fetchFacetSurface.ts` 文件头已订正）。
 *
 * ⚠️ **无官方文档**：docs.polymarket.com 上搜不到该端点页（直连 `api-reference/events/list-events-with-pagination`
 * 也 404），只有运行时 `link: rel="describedBy"` 的 JSON schema 自描述。好消息是它**不带** `/events` 那组
 * `deprecation: true` / `sunset` / `warning` 头。契约哨兵见 `cryptoNarrowQueryContract.live.test.ts`。
 */
import { gammaClient } from "../client/gammaClient";
import {
  SURFACE_UPSTREAM_TIMEOUT_MS,
  toSearchParams,
  type GammaQueryParams,
} from "../client/gammaQuery";

/**
 * 计数请求固定的取行数。🔴 **必须是 1，不能是 0**：`limit=0` **不是** count-only 模式——实测
 * `limit=0&tag_slug=pre-market` 回 **399 836 B**，`limit=1` 只回 28 934 B。省不掉这一行 data。
 */
const COUNT_ONLY_LIMIT = 1;

/** `/events/pagination` 响应（`totalResults` 在 `pagination` 下、**不在顶层**）。 */
interface EventsPaginationResponse {
  readonly pagination?: { readonly hasMore?: boolean; readonly totalResults?: number };
}

/**
 * 某组查询条件下的**全库匹配总数**。上游形状异常（缺 `pagination.totalResults`）→ 抛，不静默回 0——
 * 侧栏静默显 0 与「真的一档都没有」分不出来，而这正是今天线上那个错值 bug 的失败模式。
 */
export async function fetchEventsTotal(
  params: GammaQueryParams,
  signal?: AbortSignal,
): Promise<number> {
  const body = await gammaClient
    .get("events/pagination", {
      searchParams: toSearchParams({ ...params, limit: COUNT_ONLY_LIMIT }),
      timeout: SURFACE_UPSTREAM_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
    .json<EventsPaginationResponse>();
  const total = body.pagination?.totalResults;
  if (typeof total !== "number" || !Number.isFinite(total)) {
    throw new Error("[fetchEventsTotal] gamma /events/pagination missing pagination.totalResults");
  }
  return total;
}
