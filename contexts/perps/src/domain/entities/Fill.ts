/**
 * Fill entity —— 单笔成交（trade history fill）的 domain 视角。
 *
 * 来源：`UserFill` DTO（HL `userFills`，REST 快照 + WS 增量同 mapper）。
 * 目的：收编 Trade History 表的派生——Trade Value（px×sz）、显示费用（fee）、
 * 净 Closed PNL（closedPnl − 总费用）、explorer 可链性（全 0 hash 守卫），让 UI 吃读模型而非裸 DTO。
 * 口径决策见 contexts/perps/CONTEXT.md「成交历史读投影（Fill）」。
 *
 * 设计要点（对齐 Order/Position 读模型）：
 * - 金融值构造时归一化成 BigNumber，NaN/空串守卫到 0
 * - Direction 直接采信 HL `dir` 原文（缺省回退 Buy/Sell），不自行从 side 推导细方向
 */
import type BigNumber from "bignumber.js";

import {
  isExplorerTransactionHash,
  safeBN,
  type Cloid,
  type Numeric,
} from "@sigla/shared-kernel/server";

import type { UserFill } from "./AccountDto";

export interface FillFields {
  readonly oid: number;
  readonly cloid?: Cloid;
  readonly tid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly price: Numeric;
  readonly size: Numeric;
  readonly timestamp: number;
  readonly crossed?: boolean;
  /** HL `dir` 原文（"Open Long" / "Close Short" / …）。 */
  readonly dir?: string;
  /** HL `fee`（总费用，已含 builderFee；负数 = maker 返佣）。 */
  readonly fee: Numeric;
  /** HL `builderFee`（fee 中的可选 breakdown），缺省按 0。 */
  readonly builderFee?: Numeric;
  /** HL `closedPnl`（实现盈亏，不含手续费）。 */
  readonly closedPnl: Numeric;
  /** L1 tx hash。 */
  readonly hash: string;
}

export class Fill {
  readonly oid: number;
  readonly cloid?: Cloid;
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
  readonly builderFee: BigNumber;
  readonly closedPnl: BigNumber;
  readonly hash: string;

  constructor(fields: FillFields) {
    this.oid = fields.oid;
    if (fields.cloid !== undefined) this.cloid = fields.cloid;
    this.tid = fields.tid;
    this.coin = fields.coin;
    this.side = fields.side;
    this.rawPrice = String(fields.price);
    this.rawSize = String(fields.size);
    this.price = safeBN(fields.price);
    this.size = safeBN(fields.size);
    this.timestamp = fields.timestamp;
    this.crossed = fields.crossed === true;
    if (fields.dir !== undefined) this.dir = fields.dir;
    this.fee = safeBN(fields.fee);
    this.builderFee = safeBN(fields.builderFee ?? 0);
    this.closedPnl = safeBN(fields.closedPnl);
    this.hash = fields.hash;
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  get role(): "maker" | "taker" {
    return this.crossed ? "taker" : "maker";
  }

  /**
   * 成交事件身份。HL 的 tid 在 liquidation fills 中可能退化为 0，故保留完整稳定 wire
   * fingerprint，避免同 tx / 同 order 的部分成交相撞。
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

  /** 方向展示：HL `dir` 原文优先（权威细方向），缺省回退 Buy/Sell。颜色按 isBuy。 */
  get directionLabel(): string {
    return this.dir ?? (this.isBuy ? "Buy" : "Sell");
  }

  /** 成交价值 = 成交价 × 成交量（BigNumber，USDC 计价）。 */
  get tradeValue(): BigNumber {
    return this.price.multipliedBy(this.size);
  }

  /** 显示费用 = fee（HL wire 已包含 builderFee）。 */
  get totalFee(): BigNumber {
    return this.fee;
  }

  /** 显示 Closed PNL = closedPnl − 总费用（净额口径：开仓 fill 即 -fee）。 */
  get netClosedPnl(): BigNumber {
    return this.closedPnl.minus(this.totalFee);
  }

  /** 是否实现了仓位盈亏（raw closedPnl ≠ 0，平仓/减仓 fill）——控制 PNL 列 explorer 链接。 */
  get hasRealizedPnl(): boolean {
    return !this.closedPnl.isZero();
  }

  /** hash 是否可链 explorer（TWAP 子单全 0 占位符不可链）。 */
  get hasExplorerLink(): boolean {
    return isExplorerTransactionHash(this.hash);
  }
}

/** 从 `UserFill` DTO 构造 Fill entity。 */
export function fillFromUserFill(raw: UserFill): Fill {
  return new Fill({
    oid: raw.oid,
    ...(raw.cloid !== undefined ? { cloid: raw.cloid } : {}),
    tid: raw.tid,
    coin: raw.coin,
    side: raw.side,
    price: raw.px,
    size: raw.sz,
    timestamp: raw.timestamp,
    ...(raw.crossed !== undefined ? { crossed: raw.crossed } : {}),
    ...(raw.dir !== undefined ? { dir: raw.dir } : {}),
    fee: raw.fee,
    ...(raw.builderFee !== undefined ? { builderFee: raw.builderFee } : {}),
    closedPnl: raw.closedPnl,
    hash: raw.hash,
  });
}
