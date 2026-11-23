import type BigNumber from "bignumber.js";

import type { EarnInterestRecord } from "../../domain/EarnInterest";
import type { LendingTokenMetadata } from "../earnTables";

/** 官方 bundle：查不到 token 元数据时按 8 位展示。 */
const FALLBACK_INTEREST_DECIMALS = 8;

export interface EarnInterestRow {
  readonly id: string;
  readonly time: number;
  /** HL L1 token 名（CSV 导出等原始口径）。 */
  readonly token: string;
  /** token 显示名（Spot Token Display Name）；渲染用它。 */
  readonly asset: string;
  /** −borrow；0 由壳显示 `--`。 */
  readonly paid: BigNumber;
  readonly earned: BigNumber;
  /** 展示精度 = token `weiDecimals`。 */
  readonly decimals: number;
}

/** Earn Interest tab 行投影：保持读模型的新→旧顺序，联 Spot token 元数据取精度与显示名。 */
export function projectEarnInterestRows(
  records: ReadonlyArray<EarnInterestRecord>,
  tokens: ReadonlyArray<LendingTokenMetadata>,
): ReadonlyArray<EarnInterestRow> {
  const tokenByName = new Map(tokens.map((token) => [token.name, token]));
  return records.map((record) => ({
    id: record.id,
    time: record.time,
    token: record.token,
    asset: tokenByName.get(record.token)?.displayName ?? record.token,
    paid: record.paid,
    earned: record.earned,
    decimals: tokenByName.get(record.token)?.weiDecimals ?? FALLBACK_INTEREST_DECIMALS,
  }));
}
