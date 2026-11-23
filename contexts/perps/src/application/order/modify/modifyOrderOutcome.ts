/**
 * modifyOrderOutcome —— 一笔 HL `modify` 相对交易所的终态（SIGLA-514）。
 *
 * 为什么另立一份、不复用下单的 `OrderSubmissionOutcome`：那份表达的是「这笔**新单**成交了多少 /
 * 挂上了没有」，字段（成交量、均价、resting oid、拒单 kind）在改单上一个都不成立——改单只问
 * 「原来那笔的参数换没换成」。把下单矩阵生搬过来，壳就得对着一堆恒空的字段写分支。
 *
 * 三态取自 SIGLA-498 为 `updateLeverage` 立的同一条口径（{@link ExchangeWriteAck}）：
 *   - `accepted`：HL 明确受理，改动已生效；
 *   - `rejected`：HL 明确拒绝，或请求根本没离开客户端（签名者未就绪 / schema 失败）⇒ 原样重试安全；
 *   - `unknown`：请求发出去了但没拿到确定 ack ⇒ **可能已经生效**，必须先按权威读模型 reconcile，
 *     期间不得重发同一 action，UI 也不得宣称失败。
 *
 * 「把 unknown 当失败」正是「写成功却报失败、用户再改一次」这条老路的入口，故它是独立一态，
 * 不是 `rejected` 的一种。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 */
export type ModifyOrderOutcome =
  | { readonly kind: "accepted"; readonly oid: number }
  | { readonly kind: "rejected"; readonly oid: number; readonly message: string }
  | { readonly kind: "unknown"; readonly oid: number; readonly message: string };

/**
 * 一笔未确认的 modify 是否已被权威挂单投影收敛。
 *
 * HL `modify` = 撤掉原 oid + 以**新 oid** 挂出改后单（官方 exchange endpoint 文档），故
 * 「原 oid 从权威挂单里消失」就是「那次 modify 确实落地了」的判据——不需要去猜新 oid 是哪个。
 * 权威快照还没到（`undefined`）时不算收敛：没有数据不等于订单没了。
 */
export function isModifyOrderSettled(
  oid: number,
  openOrderOids: ReadonlyArray<number> | undefined,
): boolean {
  return openOrderOids !== undefined && !openOrderOids.includes(oid);
}
