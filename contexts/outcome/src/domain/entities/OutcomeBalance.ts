/**
 * OutcomeBalance — 用户 spot 余额读投影（outcome context）。
 *
 * 来源 `spotClearinghouseState.balances[]`：quoteToken（USDC/USDH）可用余额，以及
 * outcome token 持仓（按 `token === outcomeId*10 + sideIndex` 匹配）。镜像 spot `SpotBalance`
 * 的「available = total − hold」边界归一化，**不复用**（跨 context 铁律）。
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

export interface OutcomeBalanceFields {
  readonly coin: string;
  readonly token: number;
  readonly total: string;
  readonly hold: string;
  readonly entryNotional?: string;
}

export class OutcomeBalance {
  readonly coin: string;
  readonly token: number;
  readonly total: BigNumber;
  readonly hold: BigNumber;
  readonly entryNotional: BigNumber;

  constructor(fields: OutcomeBalanceFields) {
    this.coin = fields.coin;
    this.token = fields.token;
    this.total = safeBN(fields.total);
    this.hold = safeBN(fields.hold);
    this.entryNotional = safeBN(fields.entryNotional ?? "0");
  }

  /** 可用余额 = total − hold。 */
  get available(): BigNumber {
    return this.total.minus(this.hold);
  }
}
