import type { TradingMode, TradingPolicy } from "@sigla/trade-execution";

export interface TradingPolicyDraft {
  readonly mode: TradingMode;
  readonly maxOrderNotionalUsd: string;
  readonly maxDailyNotionalUsd: string;
  readonly maxDailyLossUsd: string;
  readonly dailyActionBudget: string;
  readonly perMinuteActionLimit: string;
  readonly maxAdverseDeviationPct: string;
  /** 空 = 只受 HL 自身上限。 */
  readonly maxLeverage: string;
  /** 逗号 / 空格分隔；空 = 不限市场。 */
  readonly marketAllowlist: string;
}

export function draftOf(policy: TradingPolicy): TradingPolicyDraft {
  return {
    mode: policy.mode,
    maxOrderNotionalUsd: policy.maxOrderNotionalUsd,
    maxDailyNotionalUsd: policy.maxDailyNotionalUsd,
    maxDailyLossUsd: policy.maxDailyLossUsd,
    dailyActionBudget: String(policy.dailyActionBudget),
    perMinuteActionLimit: String(policy.perMinuteActionLimit),
    maxAdverseDeviationPct: policy.maxAdverseDeviationPct,
    maxLeverage: policy.maxLeverage === null ? "" : String(policy.maxLeverage),
    marketAllowlist: policy.marketAllowlist?.join(", ") ?? "",
  };
}

const INTEGER = /^\d+$/;

/** 整数档：非整数原样交给服务端拒（回 NaN 会被 JSON 化成 null，改成 -1 让它稳定落 422）。 */
function integerOf(text: string): number {
  const trimmed = text.trim();
  return INTEGER.test(trimmed) ? Number.parseInt(trimmed, 10) : -1;
}

export function policyOf(draft: TradingPolicyDraft): TradingPolicy {
  const symbols = draft.marketAllowlist
    .split(/[\s,，]+/)
    .map((symbol) => symbol.trim())
    .filter((symbol) => symbol.length > 0);
  return {
    mode: draft.mode,
    maxOrderNotionalUsd: draft.maxOrderNotionalUsd.trim(),
    maxDailyNotionalUsd: draft.maxDailyNotionalUsd.trim(),
    maxDailyLossUsd: draft.maxDailyLossUsd.trim(),
    dailyActionBudget: integerOf(draft.dailyActionBudget),
    perMinuteActionLimit: integerOf(draft.perMinuteActionLimit),
    maxAdverseDeviationPct: draft.maxAdverseDeviationPct.trim(),
    maxLeverage: draft.maxLeverage.trim() === "" ? null : integerOf(draft.maxLeverage),
    marketAllowlist: symbols.length === 0 ? null : symbols,
  };
}
