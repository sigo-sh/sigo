// Outcome 展示口径的跨屏纯函数（浏览卡 / 详情页共用）：概率、24h 量、结算日。
// 归属 `platform/format/`（AGENTS「跨屏横切（纯函数格式化 / 身份）→ platform」），两屏不再互引同层格式化。
import type BigNumber from "bignumber.js";

import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";

import { compactUsd } from "./compactUsd";

/** 缺失值占位（不臆造 0）：概率 / 成交量共用。 */
export const OUTCOME_FORMAT_DASH = "—";

/** 概率 0~1 → `63%`；缺失 → `—`，0 → `0%`。 */
export function outcomeChanceText(chance: BigNumber | undefined): string {
  return chance === undefined
    ? OUTCOME_FORMAT_DASH
    : `${withThousands(formatRatioPercent(chance, 0))}%`;
}

/** 卡片 / 详情 footer 的 24h 量：`$13.1K`；实时数据未到 → `—`。 */
export function outcomeVolumeText(volume: BigNumber | undefined): string {
  return volume === undefined ? OUTCOME_FORMAT_DASH : compactUsd(volume);
}

const settlementDateFormatters = new Map<string, Intl.DateTimeFormat>();

/** 结算日（`Dec 16`）；无 `settlesAt` → undefined（不猜时间）。 */
export function outcomeSettlementDateText(
  settlesAt: number | undefined,
  locale: string,
): string | undefined {
  if (settlesAt === undefined || !Number.isFinite(settlesAt)) return undefined;
  // formatter 构造时固化系统时区 ⇒ 缓存键带时区；`calendar: "gregory"` 防 th-TH 渲成佛历。
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = `${locale}@${timeZone}`;
  let formatter = settlementDateFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      calendar: "gregory",
      month: "short",
      day: "numeric",
    });
    settlementDateFormatters.set(key, formatter);
  }
  return formatter.format(new Date(settlesAt));
}
