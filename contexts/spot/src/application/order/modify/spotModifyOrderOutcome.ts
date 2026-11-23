/**
 * spotModifyOrderOutcome —— 一笔 spot HL `modify` 相对交易所的终态（SIGLA-1238）。
 *
 * 与 perps `ModifyOrderOutcome`（SIGLA-514）同口径、各自拥有：`@sigla/spot` 不依赖 `@sigla/perps`，
 * 两个 context 各自守订单不变量；形状一致，壳的 toast 解析因此可以结构化共用。
 *   - `accepted`：HL 明确受理，改动已生效；
 *   - `rejected`：HL 明确拒绝，或请求根本没离开客户端 ⇒ 原样重试安全；
 *   - `unknown`：请求发出但没拿到确定 ack ⇒ **可能已生效**，必须先按权威挂单 reconcile，
 *     期间不得重发同一 action，UI 也不得宣称失败。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 */
export type SpotModifyOrderOutcome =
  | { readonly kind: "accepted"; readonly oid: number }
  | { readonly kind: "rejected"; readonly oid: number; readonly message: string }
  | { readonly kind: "unknown"; readonly oid: number; readonly message: string };

/**
 * 一笔未确认的 modify 是否已被权威挂单收敛。
 *
 * HL `modify` = 撤掉原 oid + 以**新 oid** 挂出改后单，故「原 oid 从权威挂单里消失」就是
 * 「那次 modify 确实落地了」的判据。权威快照还没到（`undefined`）时不算收敛。
 */
export function isSpotModifyOrderSettled(
  oid: number,
  openOrderOids: ReadonlyArray<number> | undefined,
): boolean {
  return openOrderOids !== undefined && !openOrderOids.includes(oid);
}
