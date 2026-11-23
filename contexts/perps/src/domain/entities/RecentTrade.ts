import type BigNumber from "bignumber.js";

import {
  isExplorerTransactionHash,
  safeBN,
  type Address,
  type Numeric,
} from "@sigla/shared-kernel/server";

export interface RecentTradeFields {
  readonly coin: string;
  readonly price: Numeric;
  readonly size: Numeric;
  readonly side: "buy" | "sell";
  readonly hash: string;
  readonly timestamp: number;
  readonly tid: number;
  /** 成交买方地址；wire 缺 `users` 或地址畸形时为空。 */
  readonly buyer?: Address;
  /** 成交卖方地址；wire 缺 `users` 或地址畸形时为空。 */
  readonly seller?: Address;
}

/** HL 公开成交流的单笔只读投影。 */
export class RecentTrade {
  readonly coin: string;
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly side: "buy" | "sell";
  readonly hash: string;
  readonly timestamp: number;
  readonly tid: number;
  readonly buyer?: Address;
  readonly seller?: Address;

  constructor(fields: RecentTradeFields) {
    this.coin = fields.coin;
    this.price = safeBN(fields.price);
    this.size = safeBN(fields.size);
    this.side = fields.side;
    this.hash = fields.hash;
    this.timestamp = fields.timestamp;
    this.tid = fields.tid;
    if (fields.buyer !== undefined) this.buyer = fields.buyer;
    if (fields.seller !== undefined) this.seller = fields.seller;
  }

  /** HL 官方定义的全局身份组合：block time + coin + tid。 */
  get identity(): string {
    return `${String(this.timestamp)}:${this.coin}:${String(this.tid)}`;
  }

  /** 兼容领域中立 feed 的排序与去重契约。 */
  get time(): number {
    return this.timestamp;
  }

  get hasExplorerLink(): boolean {
    return isExplorerTransactionHash(this.hash);
  }
}
