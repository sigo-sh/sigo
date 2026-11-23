import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { ModelUsageView } from "../../value-objects/chatProtocol";

// 设置 / 用量页的「Daily usage limit」卡（稿 web-bot-settings · mobile-bot-usage，ADR-0239 §9）：经 `.` 门给两壳用，壳只格式化。

const DAY_MS = 86_400_000;

export type HostedUsageTone = "normal" | "low" | "exhausted";

export interface HostedUsageCard {
  /** 已用百分比整数（向下取整：没用完就不显示 100）；耗尽恒为 100。 */
  readonly usedPercent: number;
  /** 进度条色：≥ 80% 预警、耗尽转红（与稿同阈值）。 */
  readonly tone: HostedUsageTone;
  /** 每日额度下一次重置（ISO）。 */
  readonly resetsAt: string;
  /** 「新人加赠 · N 天后到期」的 N（不足一天算一天）；没有生效中的起步额度 → null，标注不显示。 */
  readonly welcomeBonusDaysLeft: number | null;
}

export function hostedUsageCard(usage: ModelUsageView, now: Date): HostedUsageCard {
  const usedPercent = usage.exhausted ? 100 : percentOf(usage.usedRatio);
  return {
    usedPercent,
    tone: usedPercent >= 100 ? "exhausted" : usedPercent >= 80 ? "low" : "normal",
    resetsAt: usage.resetsAt,
    welcomeBonusDaysLeft:
      usage.starterExpiresAt === null ? null : daysLeft(usage.starterExpiresAt, now),
  };
}

/** 托管用量页近 7 日柱的一根（稿 web-bot-settings · access=hosted / mobile-bot-usage）。 */
export interface HostedUsageDay {
  /** UTC `YYYY-MM-DD`；壳按 UTC 取星期作标签。 */
  readonly day: string;
  /** 当天每日额度已用百分比整数（向下取整），兼作柱高（满格 = 100%）。 */
  readonly usedPercent: number;
  /** 最后一根（今天）高亮。 */
  readonly today: boolean;
}

export function hostedUsageHistory(history: ModelUsageView["history"]): readonly HostedUsageDay[] {
  return history.map((entry, index) => ({
    day: entry.day,
    usedPercent: percentOf(entry.usedRatio),
    today: index === history.length - 1,
  }));
}

/** 服务端已把比例夹在 [0, 1]，向下取整后至多 100（没用完就不显示 100）。 */
function percentOf(ratio: string): number {
  return safeBN(ratio).times(100).integerValue(BigNumber.ROUND_FLOOR).toNumber();
}

/** 到期前剩余的天数，不足一天进一；已到期 → null。 */
function daysLeft(expiresAt: string, now: Date): number | null {
  const remainingMs = Date.parse(expiresAt) - now.getTime();
  if (!(remainingMs > 0)) return null;
  // 毫秒是整数：整除后有余数就进一（不经浮点；lint 只许 BigNumber 取整，这里不是金额，用整数算术）。
  const whole = (remainingMs - (remainingMs % DAY_MS)) / DAY_MS;
  return remainingMs % DAY_MS === 0 ? whole : whole + 1;
}
