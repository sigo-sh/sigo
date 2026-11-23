// Outcome 详情页的展示格式化（纯函数，可单测）。
// 概率 / 金额全程 BigNumber：缺失 `undefined` 与 0 是两回事（0 渲 `0%`，缺失渲 `—`），不把缺失当 0 画。
import type BigNumber from "bignumber.js";

import { withThousands } from "@sigla/shared-kernel";

export const OUTCOME_DETAIL_DASH = "—";

/** 隐含赔率（1 / 概率）→ `1.31x`；缺失 → `—`。倍数不是 quote 金额，不走 kernel 四门。 */
export function multiplierText(multiplier: BigNumber | undefined): string {
  if (multiplier === undefined || !multiplier.isFinite() || multiplier.lte(0)) {
    return OUTCOME_DETAIL_DASH;
  }
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 赔率倍数（1/概率）不是 quote 金额，也不是百分比
  return `${withThousands(multiplier.toFixed(2))}x`;
}

const endTimeFormatters = new Map<string, Intl.DateTimeFormat>();

/** 结算时刻（epoch ms）→ 本地「日期 + 时:分」；无依据（非 recurring）→ undefined，调用方渲真实缺失。 */
export function formatOutcomeEndTime(
  settlesAt: number | undefined,
  locale: string,
): string | undefined {
  if (settlesAt === undefined || !Number.isFinite(settlesAt)) return undefined;
  // formatter 构造时固化系统时区 ⇒ 缓存键带时区；`calendar: "gregory"` 防 th-TH 渲成佛历（同 prediction 的教训）。
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = `${locale}@${timeZone}`;
  let formatter = endTimeFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      calendar: "gregory",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    endTimeFormatters.set(key, formatter);
  }
  return formatter.format(new Date(settlesAt));
}
