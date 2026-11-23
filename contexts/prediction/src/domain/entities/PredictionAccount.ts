/**
 * PredictionAccount — 一个 `PolymarketWallet` + 它的链上状态（是否已部署 / 持有多少 pUSD）。
 * 见 CONTEXT.md §PredictionAccount。
 *
 * 边界归一化投影（ADR-0009）：链上读出的是 6 位定点整数单位，**在此一次性归一为 human 单位
 * BigNumber**，下游永不再碰单位换算。格式化留 UI。
 *
 * ⚠️ **资金载体是 pUSD 不是 USDC**（ERC-20 / 6 decimals / 1:1 backed by USDC.e，
 * [concepts/pusd](https://docs.polymarket.com/concepts/pusd.md)）。ADR-0065 曾据「链上 balanceOf = 0」
 * 砍掉 Cash 卡，那是**拿 USDC 去量一个以 pUSD 计价的账户**导致的假象——同一地址 pUSD = 12,689,119.11
 * （findings §3.3）。别再用 USDC 余额去量这里的任何东西。
 *
 * ⚠️ **未部署 ≠ 没钱**：pUSD 是 ERC-20，余额只是合约里的一条记录，地址不需要有代码就能持有它。
 * B 档实测：$2.2 落在一个**未部署**的 BEACON 地址上（findings §9.4）。故 `deployed` 与 `pusdBalance`
 * 是两个独立事实，别互相推断。
 *
 * React-free（domain 层铁律）。
 */
import type BigNumber from "bignumber.js";

import type { NumericInput } from "@sigla/shared-kernel";

import { pusdUnitsToBalance } from "../value-objects/pusd";
import type { PolymarketWallet } from "./PolymarketWallet";

export interface PredictionAccountFields {
  readonly wallet: PolymarketWallet;
  /** 该地址链上是否已有代码。**与「有没有钱」无关**（见文件头）。 */
  readonly deployed: boolean;
  /** pUSD 余额，**链上原始整数单位**（6 位定点）——归一在本 entity 内完成。 */
  readonly pusdUnits: NumericInput;
}

export class PredictionAccount {
  readonly wallet: PolymarketWallet;
  readonly deployed: boolean;
  /** pUSD 余额（**human 单位** BigNumber）。 */
  readonly pusdBalance: BigNumber;

  constructor(fields: PredictionAccountFields) {
    this.wallet = fields.wallet;
    this.deployed = fields.deployed;
    this.pusdBalance = pusdUnitsToBalance(fields.pusdUnits);
  }

  get address() {
    return this.wallet.address;
  }

  /** 账户里有钱（严格大于 0）——「要不要告知用户这里有钱」的判据（07 票）。 */
  get isFunded(): boolean {
    return this.pusdBalance.isGreaterThan(0);
  }
}
