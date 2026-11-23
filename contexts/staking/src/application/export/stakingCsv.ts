/**
 * 两张历史表的 CSV 构建(官方同款能力)。序列化原语在 `@sigla/shared-kernel`(`toCsv`),
 * 落盘 / 分享归各壳。金额原样输出未格式化的十进制值 —— 导出物给的是数据不是展示串。
 */
import { formatDateTime, toCsv } from "@sigla/shared-kernel";

import type { StakingAction, StakingRewardEntry } from "../../domain/Staking";

export const STAKING_REWARD_CSV_FILE_NAME = "rewardHistory.csv";
export const STAKING_ACTION_CSV_FILE_NAME = "actionHistory.csv";

export function buildStakingRewardCsv(rows: readonly StakingRewardEntry[], locale: string): string {
  return toCsv(
    ["time", "source", "amount"],
    rows.map((row) => [formatDateTime(row.timeMs, locale), row.source, row.amountHype]),
  );
}

export function buildStakingActionCsv(rows: readonly StakingAction[], locale: string): string {
  return toCsv(
    ["time", "action", "validator", "amount"],
    rows.map((row) => [
      formatDateTime(row.timeMs, locale),
      row.withdrawalPhase === null ? row.kind : `${row.kind}:${row.withdrawalPhase}`,
      row.validator === null ? "" : row.validator,
      row.amountHype,
    ]),
  );
}
