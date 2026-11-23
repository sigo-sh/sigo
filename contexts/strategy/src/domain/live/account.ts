// 实盘对账读到的 HL 账户数据（SIGLA-2045，spec §11.5）：适配器把 HL wire 解码成这些形状，领域只认它们。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint（userFills / userFillsByTime）、
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals（userFunding）。

/** 一笔成交（HL `userFillsByTime` 的一项）。 */
export interface LiveAccountFill {
  /** 成交 id，同一时刻多笔成交靠它去重。 */
  readonly tid: number;
  /** 所属订单；触发单被触发后成交仍带原 oid（SIGLA-2040 实测，见 spike FINDINGS）。 */
  readonly oid: number;
  readonly coin: string;
  readonly px: string;
  readonly sz: string;
  readonly side: "buy" | "sell";
  /** HL 成交前的有符号仓位，用来确认反手前是否有外部成交平掉旧仓。 */
  readonly startPosition?: string;
  readonly time: number;
  /** HL 的 `fee`：总手续费，**已含** builder fee；负数 = 返佣。 */
  readonly fee: string;
  /** HL 的 `builderFee`（缺省 0）：`fee` 里归 builder 的那部分，只用于分开展示，不再另扣。 */
  readonly builderFee: string;
  /**
   * 强平单的成交才有：HL `liquidation.liquidatedUser`，被强平的账户。对手方（接盘的）成交也带这个字段，写的是被强平的那个人，
   * 所以要和本账户比对（SIGLA-2048，mainnet 实测见 spike FINDINGS §9）。
   */
  readonly liquidatedUser?: string;
}

/** 一笔整点资金费（HL `userFunding` 的一项）。`usdc` 正 = 收到、负 = 付出，与账本口径一致。 */
export interface LiveAccountFunding {
  readonly time: number;
  readonly coin: string;
  readonly usdc: string;
  /** 结算时该币在账户上的有符号仓位（多正空负）。 */
  readonly szi: string;
}

/** 该币在账户上的仓位（HL `clearinghouseState`）：有符号数量（多正空负，空仓 "0"）与开仓价（空仓为 null）。 */
export interface LiveAccountPosition {
  readonly size: string;
  readonly entryPrice: string | null;
}

/**
 * 按 cloid 查到的单子（HL `orderStatus`，SIGLA-2049）：oid 与状态（`open`、`filled`、`canceled`、各种 `…Rejected` /
 * `…Canceled`，照抄 HL）。HL 不认识这个 cloid 时查询结果为 null。
 */
export interface LiveOrderStatus {
  readonly oid: number;
  readonly status: string;
  readonly remainingSize?: string;
}

export function isLiveOrderActive(status: LiveOrderStatus): boolean {
  return status.status === "open" || status.status === "triggered";
}

/** 交易所上挂着的仓位级止盈 / 止损（HL `frontendOpenOrders` 里 `isPositionTpsl` 的那些）。 */
export interface LiveTriggerOrder {
  readonly oid: number;
  readonly role: "tp" | "sl";
  readonly triggerPx: string;
}
