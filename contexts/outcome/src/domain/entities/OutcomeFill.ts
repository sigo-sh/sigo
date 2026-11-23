import type BigNumber from "bignumber.js";

import { isExplorerTransactionHash, safeBN, type Numeric } from "@sigla/shared-kernel";

export interface OutcomeFillFields {
  readonly oid: number;
  readonly tid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly price: Numeric;
  readonly size: Numeric;
  readonly timestamp: number;
  readonly crossed: boolean;
  readonly dir?: string;
  /** HL 总费用，已含 builderFee。 */
  readonly fee: Numeric;
  readonly feeToken: string;
  /** fee 中的可选 builder breakdown。 */
  readonly builderFee?: Numeric;
  readonly closedPnl: Numeric;
  readonly hash: string;
}

/** HIP-4 userFills 成交读投影。 */
export class OutcomeFill {
  readonly oid: number;
  readonly tid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly timestamp: number;
  readonly crossed: boolean;
  readonly dir?: string;
  readonly fee: BigNumber;
  readonly feeToken: string;
  readonly builderFee: BigNumber;
  readonly closedPnl: BigNumber;
  readonly hash: string;

  constructor(fields: OutcomeFillFields) {
    this.oid = fields.oid;
    this.tid = fields.tid;
    this.coin = fields.coin;
    this.side = fields.side;
    this.price = safeBN(fields.price);
    this.size = safeBN(fields.size);
    this.timestamp = fields.timestamp;
    this.crossed = fields.crossed;
    if (fields.dir !== undefined) this.dir = fields.dir;
    this.fee = safeBN(fields.fee);
    this.feeToken = fields.feeToken;
    this.builderFee = safeBN(fields.builderFee ?? 0);
    this.closedPnl = safeBN(fields.closedPnl);
    this.hash = fields.hash;
  }

  /**
   * 成交事件身份。HL 的 tid 在 liquidation fills 中可能退化为 0，故保留完整稳定 wire
   * fingerprint，避免同 tx / 同 order 的部分成交相撞（与 perps `Fill.key` 同一口径）。
   */
  get key(): string {
    return JSON.stringify([
      this.hash,
      this.tid,
      this.oid,
      this.timestamp,
      this.coin,
      this.price.toFixed(),
      this.size.toFixed(),
      this.side,
    ]);
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  get role(): "maker" | "taker" {
    return this.crossed ? "taker" : "maker";
  }

  get directionLabel(): string {
    return this.dir ?? (this.isBuy ? "Buy" : "Sell");
  }

  get tradeValue(): BigNumber {
    return this.price.multipliedBy(this.size);
  }

  get totalFee(): BigNumber {
    return this.fee;
  }

  get netClosedPnl(): BigNumber {
    return this.closedPnl.minus(this.totalFee);
  }

  /** 是否实现了仓位盈亏（raw closedPnl ≠ 0，平仓/减仓 fill）——与 perps `Fill.hasRealizedPnl` 同一口径。 */
  get hasRealizedPnl(): boolean {
    return !this.closedPnl.isZero();
  }

  /** hash 是否可链 explorer（TWAP 子单全 0 占位符不可链）。 */
  get hasExplorerLink(): boolean {
    return isExplorerTransactionHash(this.hash);
  }
}
