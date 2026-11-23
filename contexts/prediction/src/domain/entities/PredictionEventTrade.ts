/**
 * PredictionEventTrade — 一个 `PredictionEvent` 下的一条公开成交参与者记录（ADR-0090）。
 *
 * 它与账户级 `PredictionActivity` 无关：同一 transaction 可以包含 maker、taker、互补 outcome 或多 maker
 * fill 多行，`transactionHash` 只标识 transaction group。上游没有可证明唯一的 row id，因此本 entity
 * **刻意不伪造 `id`**。
 */
import type BigNumber from "bignumber.js";

import type { ProfileDisplayName } from "../value-objects/profileDisplayName";

export type PredictionEventTradeSide = "BUY" | "SELL";
export type PredictionEventTradeAction = "bought" | "sold";

export interface PredictionEventTradeFields {
  readonly proxyWallet: string | null;
  readonly displayName: ProfileDisplayName;
  readonly avatarUrl: string | null;
  readonly side: PredictionEventTradeSide;
  readonly assetId: string;
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly timestamp: BigNumber;
  readonly marketTitle: string;
  readonly outcome: string;
  /** transaction group identity，**不是 row identity**。 */
  readonly transactionHash: string;
}

export class PredictionEventTrade implements PredictionEventTradeFields {
  readonly proxyWallet: string | null;
  readonly displayName: ProfileDisplayName;
  readonly avatarUrl: string | null;
  readonly side: PredictionEventTradeSide;
  readonly assetId: string;
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly timestamp: BigNumber;
  readonly marketTitle: string;
  readonly outcome: string;
  readonly transactionHash: string;

  constructor(fields: PredictionEventTradeFields) {
    this.proxyWallet = fields.proxyWallet;
    this.displayName = fields.displayName;
    this.avatarUrl = fields.avatarUrl;
    this.side = fields.side;
    this.assetId = fields.assetId;
    this.price = fields.price;
    this.size = fields.size;
    this.timestamp = fields.timestamp;
    this.marketTitle = fields.marketTitle;
    this.outcome = fields.outcome;
    this.transactionHash = fields.transactionHash;
  }

  /** UI 动作语义；壳不再从协议 side 裸判。 */
  get action(): PredictionEventTradeAction {
    return this.side === "BUY" ? "bought" : "sold";
  }

  /** 成交名义 USD = shares × price；内禀派生保持 getter，React 只格式化。 */
  get usdAmount(): BigNumber {
    return this.price.times(this.size);
  }
}
