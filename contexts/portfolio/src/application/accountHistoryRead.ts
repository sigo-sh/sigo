// 历史表读契约（SIGLA-519）—— 把一张历史表（Order / Trade / Funding History）的读状态归约成
// **一个可穷尽的判别联合**，与账户摘要的 `accountSummaryRead` 同构（五个 kind、同一份 Recovery 形状）。
//
// 🔒 为什么归约要落在 application 而不是各壳：壳拿到的是「行数组」时，**零行**同时是
// 「真的没成交过」和「请求失败、投影兜了个空数组」两件事的表示。审计数据上这两者混同，
// 用户读到的是「这个账户从未下过单」而不是「数据没到」。判别在这里做一次，壳就只能渲染
// 它被告知的状态。
//
// 状态语义（与 `accountSummaryRead` 逐条对齐）：
//   loading      —— 当前身份下这张表还没有任何成功快照，且没有已知失败；不宣称历史为空。
//   ready        —— 该表的权威 query 成功返回；**零行走这里**，那才是真实空历史。
//   degraded     —— 已有上一次成功的行，但最近一次刷新失败；旧行整批保留 + 明确标记 + 可重试。
//   error        —— 终态失败且当前无任何可展示的行；带 Retry。
//   unavailable  —— 非瞬时前提不满足（无 read identity）；不给一个永远无效的 Retry。
//
// 每张表各自持有一份读状态与**只打中自己那条 query** 的 retry：一张表失败不得改变另外两张表。
import type { Address } from "@sigla/shared-kernel";

/** 历史表判别身份（各壳按当前 tab 取用，也是 retry 归属的粒度）。 */
export type AccountHistoryTable = "orderHistory" | "tradeHistory" | "fundingHistory";

/** Retry 只在可恢复状态出现；`isRetrying` 是单飞标记（重试中再点不得二次触发）。 */
export interface AccountHistoryRecovery {
  readonly retry: () => void;
  readonly isRetrying: boolean;
}

export type AccountHistoryRead<TRow> =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | ({ readonly kind: "error" } & AccountHistoryRecovery)
  | { readonly kind: "ready"; readonly rows: ReadonlyArray<TRow> }
  // 有行 + 刷新失败。单一来源的表不存在「部分切片失败」，故降级恒等于 stale，
  // 不再补一个恒为 true 的字段去说同一件事。
  | ({ readonly kind: "degraded"; readonly rows: ReadonlyArray<TRow> } & AccountHistoryRecovery);

/**
 * 投影所依赖的**联表输入**读状态（当前是 perp markets）。
 *
 * 🔒 为什么它必须进判别：历史行按 coin join 市场，join 不上的行被 `projectFillRows` /
 * `projectFundingRows` / `projectHistoricalOrderRows` **整条丢掉**。市场那条 query 还在路上时，
 * 表 query 就算已经成功返回，投影出来的 rows 依然是空的——只看表 query 会把这一帧判成
 * 「真实空历史」，正是本票要消灭的那种谎。市场读失败则更糟：表 query 永远不报错，
 * 空态会永久驻留且没有 Retry。
 */
export interface AccountHistoryJoinRead {
  /** 联表输入已有成功快照（`query.data !== undefined`），不是「!isLoading」。 */
  readonly isReady: boolean;
  readonly isError: boolean;
}

export interface AccountHistoryReadInput<TRow> {
  readonly identity: Address | undefined;
  /** 已投影的展示行。仅在快照成立时才被采信——空数组本身不构成「成功且为空」。 */
  readonly rows: ReadonlyArray<TRow>;
  /** 该表权威 query 是否已有成功返回（`query.data !== undefined`），而不是「rows 非空」。 */
  readonly hasSnapshot: boolean;
  /** 该表权威 query 的终态失败（React Query 已耗尽重试）。 */
  readonly isError: boolean;
  readonly join: AccountHistoryJoinRead;
  readonly recovery: AccountHistoryRecovery;
}

export function resolveAccountHistoryRead<TRow>(
  input: AccountHistoryReadInput<TRow>,
): AccountHistoryRead<TRow> {
  // 无 read identity 是非瞬时前提，不是请求失败——给 Retry 等于给一个永远无效的按钮。
  if (input.identity === undefined) return { kind: "unavailable" };

  // 一份可展示的快照 = 表 query 成功 **且** 联表输入到位；任一来源失败都让这张表进失败态。
  const hasSnapshot = input.hasSnapshot && input.join.isReady;
  const isError = input.isError || input.join.isError;

  if (!hasSnapshot) {
    // 无快照时失败优先于 loading，否则一条挂住的 query 会把失败永久掩盖成加载中。
    if (isError) return { kind: "error", ...input.recovery };
    return { kind: "loading" };
  }

  // 有快照：刷新失败保留整批旧行（React Query 保留上一份成功数据），只加标记，不清空。
  if (isError) return { kind: "degraded", rows: input.rows, ...input.recovery };
  return { kind: "ready", rows: input.rows };
}
