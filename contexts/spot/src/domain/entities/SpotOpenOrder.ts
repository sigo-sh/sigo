import type BigNumber from "bignumber.js";

import { safeBN, type Cloid, type Numeric } from "@sigla/shared-kernel";
import { decodeChaseCloid } from "@sigla/trading-kernel";

/**
 * HL 挂单的 time-in-force 原值（WS `openOrders` 富 shape 的 `tif`）。改单（`modify`）要回传完整 order body，
 * 缺它就只能猜 Gtc、把 ALO 单静默改成 GTC，故读模型必须带出。
 */
export type SpotOpenOrderTif =
  "Gtc" | "Ioc" | "Alo" | "FrontendMarket" | "LiquidationMarket" | null;

export interface SpotOpenOrderFields {
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPx: Numeric;
  readonly sz: Numeric;
  readonly origSz: Numeric;
  readonly timestamp: number;
  readonly orderType: string;
  /** 缺省 = 线上帧没带 tif（精简 shape）；改单计划器遇缺省一律 blocked，不猜 Gtc。 */
  readonly tif?: SpotOpenOrderTif;
  readonly cloid?: Cloid;
}

/** HL openOrders 的 Spot 挂单读投影。 */
export class SpotOpenOrder {
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPrice: BigNumber;
  readonly size: BigNumber;
  readonly originalSize: BigNumber;
  readonly timestamp: number;
  readonly orderType: string;
  readonly tif?: SpotOpenOrderTif;
  readonly cloid?: Cloid;

  constructor(fields: SpotOpenOrderFields) {
    this.oid = fields.oid;
    this.coin = fields.coin;
    this.side = fields.side;
    this.limitPrice = safeBN(fields.limitPx);
    this.size = safeBN(fields.sz);
    this.originalSize = safeBN(fields.origSz);
    this.timestamp = fields.timestamp;
    this.orderType = fields.orderType;
    if (fields.tif !== undefined) this.tif = fields.tif;
    if (fields.cloid !== undefined) this.cloid = fields.cloid;
  }

  get orderValue(): BigNumber {
    return this.limitPrice.multipliedBy(this.size);
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  get filledPercent(): BigNumber {
    return this.originalSize.minus(this.size).dividedBy(this.originalSize).times(100);
  }

  /**
   * 是否 Chase 腿（按 cloid 解码判，非协议字段）：spot Chase 会话腿的 wire `orderType` 原样是
   * `Limit`，靠 cloid 里编码的元数据区分，官方 Open Orders 把它识别为 `Chase` 类型（SIGLA-1316）。
   */
  get isChaseLeg(): boolean {
    return this.cloid !== undefined && decodeChaseCloid(this.cloid, this.timestamp) !== null;
  }
}
