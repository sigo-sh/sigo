import type { AccountAbstractionMode } from "@sigla/account";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import type { LendingTokenMetadata } from "../../application/earnTables";
import {
  buildEarnActionHistoryCsv,
  buildEarnInterestCsv,
  EARN_ACTION_HISTORY_CSV_FILE_NAME,
  EARN_INTEREST_CSV_FILE_NAME,
} from "../../application/export/earnCsv";
import {
  projectEarnActionRows,
  type EarnActionRow,
} from "../../application/history/earnActionRows";
import {
  projectEarnInterestRows,
  type EarnInterestRow,
} from "../../application/interest/earnInterestRows";
import {
  formatEarnActionValueChange,
  formatEarnTokenAmount,
} from "../../domain/earnQuantityFormat";
import { useEarnActions } from "../useEarnActions";
import { useEarnInterest } from "../useLendingState";

/** 全量 CSV 导出（官方 bundle 口径，不随分页截断）：`build(locale)` 出文件内容。 */
export interface EarnCsvExport {
  readonly fileName: string;
  readonly build: (locale: string) => string;
}

/** Interest 展示行：投影行 + 按 token `weiDecimals` 向下截断的金额串（0 由壳显示 `--`）。 */
export interface EarnInterestDisplayRow extends EarnInterestRow {
  readonly paidText: string;
  readonly earnedText: string;
}

/** Earn Action History 展示行：投影行 + 带符号的 Account Value Change 串（`<数量> <ticker>`）。 */
export interface EarnActionDisplayRow extends EarnActionRow {
  readonly valueChangeText: string;
}

/**
 * Earn Interest 历史读模型（两壳共用）：读 Interest（新→旧）→ 行投影（显示名 / 精度）+ 金额串 + 全量 CSV。
 * `interest` 是底层查询（loading / error / refetch 归壳渲染）。
 */
export function useEarnInterestHistory(
  address: Address | undefined,
  demand: MarketDataDemand,
  tokens: ReadonlyArray<LendingTokenMetadata>,
) {
  const interest = useEarnInterest(address, demand);
  const projected = projectEarnInterestRows(interest.data ?? [], tokens);
  const rows: ReadonlyArray<EarnInterestDisplayRow> = projected.map((row) => ({
    ...row,
    paidText: formatEarnTokenAmount(row.paid, row.decimals),
    earnedText: formatEarnTokenAmount(row.earned, row.decimals),
  }));
  const csv: EarnCsvExport = {
    fileName: EARN_INTEREST_CSV_FILE_NAME,
    build: (locale) => buildEarnInterestCsv(projected, locale),
  };
  return { interest, rows, csv };
}

/**
 * Earn Action History 读模型（两壳共用）：账本（REST + WS 增量）→ 行投影 + Account Value Change 串 + 全量 CSV。
 * 账户模式未知时不出行（现货侧叫 Trading Account 还是 Spot 取决于它，避免错标）。
 */
export function useEarnActionHistory(
  address: Address | undefined,
  demand: MarketDataDemand,
  context: {
    readonly accountMode: AccountAbstractionMode | undefined;
    readonly tokens: ReadonlyArray<Pick<LendingTokenMetadata, "name" | "displayName">>;
  },
) {
  const actions = useEarnActions(address, demand);
  const projected =
    actions.data === undefined || context.accountMode === undefined
      ? []
      : projectEarnActionRows(actions.data, context.accountMode, context.tokens);
  const rows: ReadonlyArray<EarnActionDisplayRow> = projected.map((row) => ({
    ...row,
    valueChangeText: formatEarnActionValueChange(row),
  }));
  const csv: EarnCsvExport = {
    fileName: EARN_ACTION_HISTORY_CSV_FILE_NAME,
    build: (locale) => buildEarnActionHistoryCsv(projected, locale),
  };
  return { actions, rows, csv };
}
