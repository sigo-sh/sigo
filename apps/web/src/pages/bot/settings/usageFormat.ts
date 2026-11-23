// 用量面的纯展示派生（SIGLA-1815）：近 7 个 UTC 日的柱高与约花费 / token 文案。
// token 数与金额一律走 BigNumber，不 Number() 中转；柱高是比例，同样不用 Math.round。
import BigNumber from "bignumber.js";

import type { UsageBucket } from "@sigla/bot";
import { formatOfficialQuote, formatPercent, safeBN, withThousands } from "@sigla/shared-kernel";

const DAY_MS = 86_400_000;
const SUB_CENT = "0.01";
const DASH = "--";

/** 以 `to`（UTC 日 `YYYY-MM-DD`）结尾的连续 7 个 UTC 日，旧日在前。 */
export function lastSevenDays(to: string): string[] {
  const end = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(end)) return [];
  return Array.from({ length: 7 }, (_, index) =>
    new Date(end - (6 - index) * DAY_MS).toISOString().slice(0, 10),
  );
}

export interface UsageBar {
  readonly day: string;
  readonly tokens: BigNumber;
  /** 柱高百分比（0–100，整数串）；全 0 时恒 0。 */
  readonly heightPct: string;
}

/** 服务端按日 × bot 聚合的桶 → 7 根柱（同日多个 bot 的 input+output 相加）。 */
export function usageBars(buckets: readonly UsageBucket[], to: string): UsageBar[] {
  const days = lastSevenDays(to);
  const totals = days.map((day) =>
    buckets
      .filter((bucket) => bucket.day === day)
      .reduce(
        (sum, bucket) => sum.plus(safeBN(bucket.inputTokens)).plus(safeBN(bucket.outputTokens)),
        safeBN(0),
      ),
  );
  const max = BigNumber.max(safeBN(0), ...totals);
  return days.map((day, index) => {
    const tokens = totals[index] ?? safeBN(0);
    const pct = max.isZero() ? safeBN(0) : tokens.dividedBy(max).times(100);
    // 柱高是比例展示，不是金融值；至少给非零日 4% 的可见高度
    const floor = tokens.isZero() ? safeBN(0) : BigNumber.max(pct, 4);
    return { day, tokens, heightPct: formatPercent(floor, 0) };
  });
}

/** token 数 → 紧凑串（"41.3k"）；缺失 / 非有限印 `--`。 */
export function formatTokensCompact(value: BigNumber): string {
  if (!value.isFinite()) return DASH;
  const thousand = safeBN(1000);
  const million = safeBN(1_000_000);
  /* eslint-disable quote-format-gate/no-manual-quote-rounding -- token 计数的紧凑展示：位数随量级变，不是金额四门的定长 2dp 口径 */
  if (value.gte(million)) return `${withThousands(value.dividedBy(million).toFixed(1))}M`;
  if (value.gte(thousand)) return `${withThousands(value.dividedBy(thousand).toFixed(1))}k`;
  return withThousands(value.toFixed(0));
  /* eslint-enable quote-format-gate/no-manual-quote-rounding -- token 紧凑展示段结束 */
}

/**
 * 约花费：带 `≈`，舍位走镜像门（HALF_UP）；不足一分印 `< $0.01`（不印读作「免费」的 `$0.00`）。
 * 缺失 / 非有限 / 负值印 `--`。
 */
export function formatEstimatedUsd(value: BigNumber | undefined): string {
  if (value === undefined || !value.isFinite() || value.isNegative()) return DASH;
  if (value.isGreaterThan(0) && value.isLessThan(SUB_CENT)) return "< $0.01";
  return `≈ $${formatOfficialQuote(value)}`;
}
