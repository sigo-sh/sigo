import type { InfoClient } from "@nktkas/hyperliquid";

import type { Address } from "@sigla/shared-kernel";

import { EarnInterestRecord } from "../domain/EarnInterest";
import { LendingAccountState, LendingReserve } from "../domain/LendingModels";

/** 同官方 CSV 导出的续页上限（bundle `S8`：最多 200 页）。 */
const MAX_INTEREST_PAGES = 200;

export class LendingRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  async getReserves(): Promise<ReadonlyArray<LendingReserve>> {
    const reserves = await this.client.allBorrowLendReserveStates();
    return reserves.map(
      ([token, reserve]) =>
        new LendingReserve({
          token,
          supplyYearlyRate: reserve.supplyYearlyRate,
          borrowYearlyRate: reserve.borrowYearlyRate,
          oraclePx: reserve.oraclePx,
          ltv: reserve.ltv,
          totalSupplied: reserve.totalSupplied,
          totalBorrowed: reserve.totalBorrowed,
        }),
    );
  }

  async getAccountState(address: Address): Promise<LendingAccountState> {
    const state = await this.client.borrowLendUserState({ user: address });
    return new LendingAccountState(
      state.tokenToState.map(([token, position]) => ({
        token,
        supplyBasis: position.supply.basis,
        supplyValue: position.supply.value,
        borrowBasis: position.borrow.basis,
        borrowValue: position.borrow.value,
      })),
      state.healthFactor,
    );
  }

  /**
   * HL `/info type:userBorrowLendInterest` 全量利息历史（Earn Interest 读模型），新→旧。
   * Endpoint 未进公开 Info 文档，合同取自 `@nktkas/hyperliquid` 0.33.1（ADR-0165）。
   * 协议对较早记录按日聚合，故全量有界；仍照官方 bundle 的 CSV 续页法防单页截断：
   * 自 `startTime: 0` 升序取，以上页末行 `time` 续页，去掉重叠行，无新行即止。
   */
  async getInterestHistory(user: Address): Promise<ReadonlyArray<EarnInterestRecord>> {
    const records: EarnInterestRecord[] = [];
    // 续页去重键 = record.id（同一时刻同一 token 只有一条记录）。
    const seen = new Set<string>();
    let startTime = 0;
    for (let page = 0; page < MAX_INTEREST_PAGES; page += 1) {
      const rows = await this.client.userBorrowLendInterest({ user, startTime });
      const fresh = rows
        .map((row) => new EarnInterestRecord(row))
        .filter((record) => !seen.has(record.id));
      if (fresh.length === 0) break;
      for (const record of fresh) {
        seen.add(record.id);
        records.push(record);
      }
      startTime = fresh[fresh.length - 1]!.time;
    }
    // 页内升序；先反转再稳定排序 ⇒ 新→旧，同刻保持协议序的倒序。
    return records.reverse().sort((a, b) => b.time - a.time);
  }
}
