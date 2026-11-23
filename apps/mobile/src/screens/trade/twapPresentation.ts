import { msg } from "@lingui/core/macro";

import { splitTwapRunningTime, TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";

const TWAP_MAX_DAYS = TWAP_MAX_MINUTES / 24 / 60;

/**
 * 非法 TWAP 时长的提交期 toast（SIGLA-908）：perps 与现货同一条区间文案，区间由 kernel 常量拼出。
 * 本壳保留「点提交 → focus 时长组 + toast」的引导约定，不在时长组下印 inline 报错。
 */
export const twapRunningTimeRangeMessage = msg`Running Time must be between ${TWAP_MIN_MINUTES} minutes and ${TWAP_MAX_DAYS} days`;

/** 总分钟 → `Xd Yh Zm`（只挑非零段；拆分口径归 kernel TWAP Running Time）。下单确认 sheet 与 TWAP 卡共用。 */
export function formatTwapRuntime(totalMinutes: number): string {
  const { days, hours, minutes } = splitTwapRunningTime(totalMinutes);
  const parts = [
    days > 0 ? `${days}d` : "",
    hours > 0 ? `${hours}h` : "",
    minutes > 0 ? `${minutes}m` : "",
  ];
  return parts.filter(Boolean).join(" ") || "0m";
}

export function formatTwapElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.trunc(totalSeconds));
  const hours = Math.trunc(seconds / 3600);
  const minutes = Math.trunc((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours, minutes, rest].map((value) => String(value).padStart(2, "0")).join(":");
}
