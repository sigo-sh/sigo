/**
 * SpotRecentTrade —— HL spot 公开成交流的单笔只读投影（parallel to perps `RecentTrade`）。
 *
 * 存在的理由是派生归读模型：`identity`（HL 官方身份组合）与 `hasExplorerLink`（占位 hash 不可追溯）
 * 都是业务判断，不该散落在两壳的成交列表里。金融值构造即归一化成 BigNumber。
 */
import type BigNumber from "bignumber.js";

import {
  isExplorerTransactionHash,
  safeBN,
  type Address,
  type Numeric,
} from "@sigla/shared-kernel";

export interface SpotRecentTradeFields {
  /** HL spot pair identifier（`SpotMarket.wsCoin`，如 `@107` / `PURR/USDC`）。 */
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

export class SpotRecentTrade {
  readonly coin: string;
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly side: "buy" | "sell";
  readonly hash: string;
  readonly timestamp: number;
  readonly tid: number;
  readonly buyer?: Address;
  readonly seller?: Address;

  constructor(fields: SpotRecentTradeFields) {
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

  get hasExplorerLink(): boolean {
    return isExplorerTransactionHash(this.hash);
  }
}
