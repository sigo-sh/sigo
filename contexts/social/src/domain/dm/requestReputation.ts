// 请求卡的信誉档位（ADR-0252 §4，SIGLA-2138）：账户价值只给档位，不给具体金额。
// 数值来自 HL（`useAccountSummary` 的账户价值，权威源），这里只做「落到哪一档」的纯判定；文案归两壳。
import { safeBNNullable, type NumericInput } from "@sigla/shared-kernel";

/** 账户价值档位（升序）。`null` = 读不到（不拿未知冒充 0）。 */
export const ACCOUNT_VALUE_TIERS = [
  "under_1k",
  "1k_10k",
  "10k_100k",
  "100k_1m",
  "over_1m",
] as const;
export type AccountValueTier = (typeof ACCOUNT_VALUE_TIERS)[number];

/** 每档下界（含）；最后一档无上界。 */
const TIER_FLOORS: ReadonlyArray<{ readonly tier: AccountValueTier; readonly floor: string }> = [
  { tier: "over_1m", floor: "1000000" },
  { tier: "100k_1m", floor: "100000" },
  { tier: "10k_100k", floor: "10000" },
  { tier: "1k_10k", floor: "1000" },
  { tier: "under_1k", floor: "0" },
];

/**
 * 账户价值 → 档位。负值 / 读不到 → null（不印档位冒充有钱）。
 * 这里用 `safeBNNullable`：NaN / 空串 / null 一律当「读不到」，不像 `safeBN` 那样归 0 印成最矮一档。
 */
export function accountValueTierOf(value: NumericInput): AccountValueTier | null {
  const amount = safeBNNullable(value);
  if (amount === null || amount.isNegative()) return null;
  const matched = TIER_FLOORS.find(({ floor }) => amount.gte(floor));
  return matched?.tier ?? null;
}
