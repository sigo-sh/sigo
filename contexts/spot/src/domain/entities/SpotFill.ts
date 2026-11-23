import type BigNumber from "bignumber.js";

import { isExplorerTransactionHash, safeBN, type Numeric } from "@sigla/shared-kernel";

export interface SpotFillFields {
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

/** HL userFills 的 Spot 成交读投影。 */
export class SpotFill {
  readonly oid: number;
  readonly tid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  /** 成交记录展示保留协议原串，不按市场 tick 舍入。 */
  readonly rawPrice: string;
  readonly rawSize: string;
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

  constructor(fields: SpotFillFields) {
    this.oid = fields.oid;
    this.tid = fields.tid;
    this.coin = fields.coin;
    this.side = fields.side;
    this.rawPrice = String(fields.price);
    this.rawSize = String(fields.size);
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

  /**
   * fee 是否以 quote token 计价（L1 名比较）。HL spot 买单 fee 以 base 计、卖单以 quote 计
   * （`userFills.feeToken` 逐笔给出）。
   */
  isFeeInQuote(quoteToken: string): boolean {
    return this.feeToken === quoteToken;
  }

  /** fee 折成 quote：quote 计价原样，base 计价按成交价折算（官方前端同口径）。 */
  feeInQuote(quoteToken: string): BigNumber {
    return this.isFeeInQuote(quoteToken) ? this.fee : this.fee.multipliedBy(this.price);
  }

  /**
   * 净 Closed PNL（quote 计）= closedPnl − fee（折 quote）。必须显式给 quote 身份——
   * 无参默认「fee 即 quote」正是 SIGLA-1242 把 base 数量当 USDC 扣的成因。
   */
  netClosedPnl(quoteToken: string): BigNumber {
    return this.closedPnl.minus(this.feeInQuote(quoteToken));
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
