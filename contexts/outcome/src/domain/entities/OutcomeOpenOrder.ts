import type BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

export interface OutcomeOpenOrderFields {
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPrice: Numeric;
  readonly size: Numeric;
  readonly originalSize: Numeric;
  readonly timestamp: number;
  readonly orderType: string;
  /** HL 触发条件串；缺省 = 非触发单（HL 回 `"N/A"`）。 */
  readonly triggerCondition?: string;
}

/** HIP-4 当前挂单读投影。 */
export class OutcomeOpenOrder {
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPrice: BigNumber;
  readonly size: BigNumber;
  readonly originalSize: BigNumber;
  readonly timestamp: number;
  readonly orderType: string;
  /** HL 触发条件串，原样透传（非触发单 HL 回 `"N/A"`）。 */
  readonly triggerCondition: string;

  constructor(fields: OutcomeOpenOrderFields) {
    this.oid = fields.oid;
    this.coin = fields.coin;
    this.side = fields.side;
    this.limitPrice = safeBN(fields.limitPrice);
    this.size = safeBN(fields.size);
    this.originalSize = safeBN(fields.originalSize);
    this.timestamp = fields.timestamp;
    this.orderType = fields.orderType;
    this.triggerCondition = fields.triggerCondition ?? "N/A";
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  /** 是否有真实限价；FrontendMarket 单（`orderType: "Market"`）的 limitPx 仅是滑点保护价。同 perps `Order.hasLimitPrice`。 */
  get hasLimitPrice(): boolean {
    return this.orderType.endsWith("Limit");
  }

  get filledSize(): BigNumber {
    return this.originalSize.minus(this.size);
  }

  get orderValue(): BigNumber {
    return this.limitPrice.multipliedBy(this.size);
  }
}
