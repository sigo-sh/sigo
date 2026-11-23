import type { HlRedlineConfig } from "../../value-objects/botConfig";

// HL 两条红线（SIGLA-1619 / SIGLA-1649 出口条件）：任一 colo 估算权重 > 预算 50%，或任一 colo 当日 REST 429 率 > 1%。
// 原料是 Analytics Engine `hl_request` 指标按 colo 的聚合（apps/bot 每小时 cron 查）；这里只做判定，不碰 IO。
// 权重与请求数是 HL 限流计数，不是金融值。

/** 某 colo 过去 1 h 内的峰值分钟权重（AE 已按采样权重还原）。 */
export interface ColoWeightSample {
  readonly colo: string;
  readonly peakWeightPerMin: number;
}

/** 某 colo 当日（UTC）的 HL REST 请求数与其中 429 的数量。 */
export interface ColoRateLimitSample {
  readonly colo: string;
  readonly requests: number;
  readonly rateLimited: number;
}

export type HlRedlineBreach =
  | {
      readonly kind: "weight";
      readonly colo: string;
      readonly peakWeightPerMin: number;
      readonly budgetPerMin: number;
      /** 红线 = 预算 × `weightRatio`。 */
      readonly limitPerMin: number;
    }
  | {
      readonly kind: "rate_limited";
      readonly colo: string;
      readonly requests: number;
      readonly rateLimited: number;
      readonly limitRatio: number;
    };

export function coloBudgetPerMin(config: HlRedlineConfig, colo: string): number {
  return config.coloBudgetPerMin[colo] ?? config.defaultBudgetPerMin;
}

/** 越线的 colo（权重在前，各自按 colo 排序）；没越线 = 空数组。 */
export function evaluateHlRedlines(
  weights: readonly ColoWeightSample[],
  rates: readonly ColoRateLimitSample[],
  config: HlRedlineConfig,
): HlRedlineBreach[] {
  const weightBreaches: HlRedlineBreach[] = weights.flatMap((sample) => {
    const budgetPerMin = coloBudgetPerMin(config, sample.colo);
    const limitPerMin = budgetPerMin * config.weightRatio;
    return sample.peakWeightPerMin > limitPerMin
      ? [
          {
            kind: "weight" as const,
            colo: sample.colo,
            peakWeightPerMin: sample.peakWeightPerMin,
            budgetPerMin,
            limitPerMin,
          },
        ]
      : [];
  });
  const rateBreaches: HlRedlineBreach[] = rates.flatMap((sample) =>
    sample.requests >= config.minRequestsForRate &&
    sample.rateLimited > sample.requests * config.rateLimitedRatio
      ? [
          {
            kind: "rate_limited" as const,
            colo: sample.colo,
            requests: sample.requests,
            rateLimited: sample.rateLimited,
            limitRatio: config.rateLimitedRatio,
          },
        ]
      : [],
  );
  const byColo = (a: HlRedlineBreach, b: HlRedlineBreach) => a.colo.localeCompare(b.colo);
  return [...weightBreaches.sort(byColo), ...rateBreaches.sort(byColo)];
}
