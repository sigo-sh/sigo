import { formatDateTime, toCsv } from "@sigla/shared-kernel";

import type { EarnActionLocation, EarnActionRow } from "../history/earnActionRows";
import type { EarnInterestRow } from "../interest/earnInterestRows";

export const EARN_INTEREST_CSV_FILE_NAME = "borrow_lend_interest.csv";
export const EARN_ACTION_HISTORY_CSV_FILE_NAME = "earn_action_history.csv";

/**
 * Interest 导出列照官方 bundle：time, token, paid, earned；token 列用官方显示名（SIGLA-1380：
 * 官方表格与 CSV 同口径，如 TZERO 显示为 USDT），查不到显示名时退回 L1 名（同表格 `asset` 字段）。
 * paid 输出**原始 borrow**（不取负，即 `row.paid` 的反号——`row.paid` 本身已是 `-borrow`），
 * earned 为原始 supply——数值部分仍是协议数据，不是表格展示串。按时间升序输出，不依赖上游顺序。
 */
export function buildEarnInterestCsv(rows: ReadonlyArray<EarnInterestRow>, locale: string): string {
  return toCsv(
    ["time", "token", "paid", "earned"],
    [...rows]
      .sort((a, b) => a.time - b.time)
      .map((row) => [
        formatDateTime(row.time, locale),
        row.asset,
        row.paid.negated().toFixed(),
        row.earned.toFixed(),
      ]),
  );
}

/** 官方 CSV 输出位置的原始值（`trading` / `spot` / `earn`），不是表格展示串。 */
const CSV_LOCATION: Record<EarnActionLocation, string> = {
  tradingAccount: "trading",
  spot: "spot",
  earn: "earn",
};

/**
 * Earn Action History 导出照官方 bundle：列 time, action, source, destination, accountValueChange, fee
 * （去掉 status），按时间升序；action / 位置为原始值，accountValueChange 为 `<带符号数量> <官方显示名>`
 * （SIGLA-1380：token 列同 Interest CSV 改走显示名，查不到时退回 L1 名），fee 恒 `0 USDC`
 * （borrowLend 无手续费，官方 fee 后缀缺省 USDC）。
 */
export function buildEarnActionHistoryCsv(
  rows: ReadonlyArray<EarnActionRow>,
  locale: string,
): string {
  return toCsv(
    ["time", "action", "source", "destination", "accountValueChange", "fee"],
    [...rows]
      .sort((a, b) => a.time - b.time)
      .map((row) => [
        formatDateTime(row.time, locale),
        row.operation,
        CSV_LOCATION[row.source],
        CSV_LOCATION[row.destination],
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- CSV 导出物是协议数据不是表格展示串（见上方注释），本地化分隔符会破坏可解析性
        `${row.accountValueChange.toFixed()} ${row.asset}`,
        "0 USDC",
      ]),
  );
}
