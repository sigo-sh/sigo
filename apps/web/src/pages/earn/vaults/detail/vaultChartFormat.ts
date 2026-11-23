import BigNumber from "bignumber.js";

import { safeBN, withThousands } from "@sigla/shared-kernel";
import type { VaultHistoryPoint } from "@sigla/vaults";

export function roundVaultChartCoordinate(value: string): BigNumber {
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 仅绘图投影镜像官方 toFixed(0)，不改 DTO、tooltip 或协议金额
  return safeBN(value).integerValue(BigNumber.ROUND_HALF_UP);
}

/** 图上整数美元读数（舍位同绘图坐标 HALF_UP；负零归零，负号在美元符后）：只服务轴刻度与悬浮读数这层绘图展示。 */
function formatChartIntegerUsd(value: string): string {
  const rounded = roundVaultChartCoordinate(value);
  return `$${withThousands((rounded.isZero() ? safeBN(0) : rounded).toFixed())}`;
}

/** 坐标域保留 BN；只有传给 Recharts 的绘制坐标才转 number。 */
export function getVaultChartAxis(values: readonly string[]): {
  readonly ticks: readonly string[];
  readonly domain: readonly [string, string];
} {
  // 官方先用 toFixed(0) 量化绘图；DTO 和 tooltip 仍保留原始金额。
  const amounts = values.map(roundVaultChartCoordinate);
  const min = amounts.reduce(
    (current, value) => (value.lt(current) ? value : current),
    amounts[0] ?? safeBN(0),
  );
  const max = amounts.reduce(
    (current, value) => (value.gt(current) ? value : current),
    amounts[0] ?? safeBN(0),
  );
  if (min.eq(max)) {
    const lower = min.isZero() ? min : min.minus(1);
    const ticks = [0, 1, 2, 3].map((index) => lower.plus(index).toString());
    return { ticks, domain: [lower.toString(), lower.plus(3).toString()] };
  }
  // Recharts adaptive 四刻度算法留在 BN；小跨度步长至少1，避免重复整数标签。
  const roughStep = max.minus(min).dividedBy(3);
  const digitCount = (roughStep.e ?? 0) + 1;
  const magnitude = safeBN(10).pow(digitCount);
  const ratioScale = safeBN(digitCount === 1 ? "0.1" : "0.05");
  const baseRatio = roughStep
    .dividedBy(magnitude)
    .dividedBy(ratioScale)
    // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- adaptive 步长比例向上取档，无量纲几何
    .integerValue(BigNumber.ROUND_CEIL);
  for (let correction = 0; ; correction += 1) {
    const adaptiveStep = baseRatio.plus(correction).times(ratioScale).times(magnitude);
    const step = adaptiveStep.lt(1) ? safeBN(1) : adaptiveStep;
    const center = min.lte(0) && max.gte(0) ? safeBN(0) : min.plus(max).dividedBy(2);
    const middle = center.minus(center.modulo(step));
    // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 中点以下的刻度数量向上取整，无量纲计数
    let below = middle.minus(min).dividedBy(step).integerValue(BigNumber.ROUND_CEIL);
    // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 中点以上的刻度数量向上取整，无量纲计数
    let above = max.minus(middle).dividedBy(step).integerValue(BigNumber.ROUND_CEIL);
    const count = below.plus(above).plus(1);
    if (count.gt(4)) continue;
    if (count.lt(4)) {
      if (max.gt(0)) above = above.plus(safeBN(4).minus(count));
      else below = below.plus(safeBN(4).minus(count));
    }
    const lower = middle.minus(below.times(step));
    const upper = middle.plus(above.times(step));
    const ticks = [0, 1, 2, 3].map((index) => lower.plus(step.times(index)).toString());
    return { ticks, domain: [lower.toString(), upper.toString()] };
  }
}

export function formatVaultAxisValue(value: string): string {
  return formatChartIntegerUsd(value).slice(1);
}

export function formatVaultChartTooltip(point: VaultHistoryPoint, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).formatToParts(point.timestamp);
  const month = new Intl.DateTimeFormat(locale, { month: "short" }).format(point.timestamp);
  const date = ["year", "month", "day"]
    .map((type) =>
      type === "month" ? month : (parts.find((part) => part.type === type)?.value ?? ""),
    )
    .join(" ");
  return `${date}: ${formatChartIntegerUsd(point.value)}`;
}
