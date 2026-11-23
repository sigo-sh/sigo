import type { InfoClient } from "@nktkas/hyperliquid";

import type { Address } from "@sigla/shared-kernel";

import type {
  SpotAccountStateFields,
  SpotLendingSupplyMetadataFields,
} from "../domain/account/SpotAccountState";
import type { SpotEarnSummaryAccountStateFields } from "../domain/calculators/SpotEarnBalanceCalculator";
import {
  mapLendingAccountState,
  mapLendingSupplyMetadata,
  mapSpotAccountState,
} from "./account/spotAccountMappers";

export class SpotAccountRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  /**
   * 与 WS `spotState` 同口径的 HTTP 快照：余额（total/hold 完整精度）与 PM 风险字段逐字相同。
   *
   * 🔴 不要换回 `webData2`：其 `spotState` 是陈旧缓存（`hold` 恒 0，SIGLA-702），且 portfolio
   * margin 账户下**不带** `portfolioMarginRatio` / `tokenToPortfolioBorrowRatio` /
   * `tokenToAvailableAfterMaintenance`（SIGLA-704 testnet PM 账户三方对拍）。
   */
  async getSpotAccountState(address: Address): Promise<SpotAccountStateFields> {
    const state = await this.client.spotClearinghouseState({ user: address });
    // SDK 0.33 起 balances 为联合：标准 spot 余额（带 token）+ builder/EVM dex 余额（coin `+${n}`，无 token）。
    // 后者非标准 spot token，按升级前行为只保留带 token 的标准余额。
    return mapSpotAccountState(state);
  }

  async getLendingSupplyMetadata(): Promise<ReadonlyArray<SpotLendingSupplyMetadataFields>> {
    const reserves = await this.client.allBorrowLendReserveStates();
    return mapLendingSupplyMetadata(reserves);
  }

  async getLendingAccountState(address: Address): Promise<SpotEarnSummaryAccountStateFields> {
    const state = await this.client.borrowLendUserState({ user: address });
    return mapLendingAccountState(state);
  }
}
