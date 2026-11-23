import { computeTwapSchedule } from "@sigla/trading-kernel";

import { computeSpotScaleLadder } from "./spotScaleLadder";

/** 单运行时有界复用，双侧裁决、数量换算与摘要共享现货领域结果。 */
export function createSpotOrderCalculations() {
  const scales: Array<{
    key: string;
    market: Parameters<typeof computeSpotScaleLadder>[1];
    value: ReturnType<typeof computeSpotScaleLadder>;
  }> = [];
  let twap: { key: string; value: ReturnType<typeof computeTwapSchedule> } | undefined;
  const scale: typeof computeSpotScaleLadder = (input, market) => {
    const key = JSON.stringify([
      input.startPrice,
      input.endPrice,
      input.totalOrders,
      input.sizeSkew,
      input.totalSize,
    ]);
    const cached = scales.find((entry) => entry.market === market && entry.key === key);
    if (cached) return cached.value;
    const value = computeSpotScaleLadder(input, market);
    scales.push({ key, market, value });
    if (scales.length > 4) scales.shift();
    return value;
  };
  const schedule: typeof computeTwapSchedule = (fields, sizing = {}) => {
    const key = JSON.stringify([
      fields.days,
      fields.hours,
      fields.minutes,
      sizing.size,
      sizing.price,
    ]);
    if (twap?.key === key) return twap.value;
    const value = computeTwapSchedule(fields, sizing);
    twap = { key, value };
    return value;
  };
  return { scale, schedule };
}
