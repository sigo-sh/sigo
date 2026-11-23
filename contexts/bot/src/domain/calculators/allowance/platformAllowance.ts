import { safeBN } from "@sigla/shared-kernel/server";

import type {
  AllowanceBucket,
  DailyUsageRatio,
  StarterGrantReceipt,
} from "../../entities/allowance";

// 平台额度的纯函数（ADR-0239 §3 / §4）：生效桶、可用余额、先到期先扣（FEFO）、已用比例、每日额度的窗口与重置时刻。
// 金额全程 BigNumber、出入都是十进制串（铁律 3）；时刻是 ISO 串，按 UTC 判定。

const MICRO_USD_PER_USD = 1_000_000;

/** 权益 / KV 给的 micro-USD 整数（十进制串）→ USD 十进制串（`bot.platform_allowance_daily` 的单位，ADR-0239 §6）。 */
export function microUsdToUsd(microUsd: string): string {
  return safeBN(microUsd).div(MICRO_USD_PER_USD).toFixed();
}

/** UTC `YYYY-MM-DD`（每日额度与 Routine 日内上限按它分日）。 */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** 下一个 UTC 0 点（每日额度的到期 = 重置时刻）。 */
export function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

const DAY_MS = 86_400_000;

/** 每日额度桶 id：按 UTC 日派生。 */
function dailyBucketId(day: string): string {
  return `daily:${day}`;
}

/** 当个 UTC 日的每日额度桶：id 按日派生，DO 首次用到当日时惰性建（同日重复建是 no-op）。 */
export function dailyAllowanceBucket(now: Date, amountUsd: string): AllowanceBucket {
  const day = utcDay(now);
  return {
    bucketId: dailyBucketId(day),
    kind: "daily",
    amountUsd,
    usedUsd: "0",
    startsAt: `${day}T00:00:00.000Z`,
    expiresAt: nextUtcMidnight(now).toISOString(),
    sourceRef: day,
  };
}

/** 此刻生效的桶，按先到期先扣排序（到期早的在前；同到期按生效早、再按 id，保证顺序确定）。 */
export function activeBuckets(
  buckets: readonly AllowanceBucket[],
  now: Date,
): readonly AllowanceBucket[] {
  const at = now.getTime();
  return buckets
    .filter((bucket) => Date.parse(bucket.startsAt) <= at && at < Date.parse(bucket.expiresAt))
    .sort(
      (a, b) =>
        Date.parse(a.expiresAt) - Date.parse(b.expiresAt) ||
        Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
        a.bucketId.localeCompare(b.bucketId),
    );
}

/** 可用余额 = Σ 生效桶（金额 − 已用）；透支后可为负。 */
export function availableAllowanceUsd(buckets: readonly AllowanceBucket[], now: Date): string {
  return activeBuckets(buckets, now)
    .reduce((sum, bucket) => sum.plus(safeBN(bucket.amountUsd).minus(bucket.usedUsd)), safeBN(0))
    .toFixed();
}

/** 调用前的预检：可用余额 ≤ 0 即耗尽（ADR-0239 §4「调用前查可用 > 0」）。 */
export function isAllowanceExhausted(buckets: readonly AllowanceBucket[], now: Date): boolean {
  return safeBN(availableAllowanceUsd(buckets, now)).lte(0);
}

/** 一次扣账落到某桶上的新「已用」。 */
export interface AllowanceDebit {
  readonly bucketId: string;
  readonly usedUsd: string;
}

/**
 * 先到期先扣（FEFO）：按 {@link activeBuckets} 的顺序，每个桶扣到余额见底为止，剩下的往后一个桶走；所有桶都见底后
 * 还没扣完的部分（末次调用的透支）记到最后一个生效桶上、让它成负——负值随它到期清零。没有生效桶 / 花费 ≤ 0 → 不扣。
 * 只回需要改的桶。
 */
export function deductAllowance(
  buckets: readonly AllowanceBucket[],
  costUsd: string,
  now: Date,
): readonly AllowanceDebit[] {
  const active = activeBuckets(buckets, now);
  let rest = safeBN(costUsd);
  if (active.length === 0 || !rest.gt(0)) return [];
  const debits: AllowanceDebit[] = [];
  active.forEach((bucket, index) => {
    if (!rest.gt(0)) return;
    const last = index === active.length - 1;
    const remaining = nonNegative(safeBN(bucket.amountUsd).minus(bucket.usedUsd));
    const take = last ? rest : remaining.lt(rest) ? remaining : rest;
    if (!take.gt(0)) return;
    debits.push({
      bucketId: bucket.bucketId,
      usedUsd: safeBN(bucket.usedUsd).plus(take).toFixed(),
    });
    rest = rest.minus(take);
  });
  return debits;
}

function nonNegative(value: ReturnType<typeof safeBN>): ReturnType<typeof safeBN> {
  return value.gt(0) ? value : safeBN(0);
}

/**
 * 已用比例（对外口径「28% used」，ADR-0239「修订」）= Σ 已用 / Σ 金额，只算生效桶，夹在 [0, 1]。没有生效桶或总额为 0 → 1
 *（无额度可用）。
 */
export function allowanceUsedRatio(buckets: readonly AllowanceBucket[], now: Date): string {
  const active = activeBuckets(buckets, now);
  const total = active.reduce((sum, bucket) => sum.plus(bucket.amountUsd), safeBN(0));
  if (!total.gt(0)) return "1";
  const used = active.reduce((sum, bucket) => sum.plus(bucket.usedUsd), safeBN(0));
  const ratio = used.div(total);
  if (ratio.lte(0)) return "0";
  if (ratio.gte(1)) return "1";
  return ratio.toFixed();
}

/**
 * 近 `days` 个 UTC 日（含今天，从早到晚）的每日额度已用比例 = 当日 `daily` 桶的已用 / 金额，夹在 [0, 1]；当日没建桶（没用托管）记 0，
 * 金额为 0 记 1。只看每日额度桶：FEFO 下每日额度先于起步额度到期、先被扣，故比例就是「当天的每日额度用掉多少」，起步额度不进柱。
 * 桶须保留到窗口最早一天（{@link DAILY_USAGE_HISTORY_DAYS}）。
 */
export function dailyUsageHistory(
  buckets: readonly AllowanceBucket[],
  now: Date,
  days: number = DAILY_USAGE_HISTORY_DAYS,
): readonly DailyUsageRatio[] {
  const byId = new Map(buckets.map((bucket) => [bucket.bucketId, bucket]));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, index) => {
    const day = utcDay(new Date(today - (days - 1 - index) * DAY_MS));
    const daily = byId.get(dailyBucketId(day));
    return { day, usedRatio: daily === undefined ? "0" : clampedRatio(daily) };
  });
}

/** 托管用量柱的天数（含今天）。 */
export const DAILY_USAGE_HISTORY_DAYS = 7;

function clampedRatio(bucket: AllowanceBucket): string {
  const amount = safeBN(bucket.amountUsd);
  if (!amount.gt(0)) return "1";
  const ratio = safeBN(bucket.usedUsd).div(amount);
  if (ratio.lte(0)) return "0";
  if (ratio.gte(1)) return "1";
  return ratio.toFixed();
}

/**
 * 起步额度回执 → 额度桶（基础起步额度与入金加赠都是 `starter` 桶，按到期参与 FEFO；id 带发放种类区分）。
 * 回执是原记录（`created = false`，发放 id 不是本 DO 的幂等键）= 早由硬删前的旧 DO 领过：桶按原到期建、记作已用尽，
 * 删数据不能把用掉的起步额度变回来（ADR-0239 §7「终身一次」）。
 * 生效时刻取回执与本地此刻的较早者：回执按 server 的时钟，两边时钟差不能让刚领到的桶判成尚未生效。
 */
export function starterAllowanceBucket(receipt: StarterGrantReceipt, now: Date): AllowanceBucket {
  const startsAt =
    Date.parse(receipt.startsAt) <= now.getTime() ? receipt.startsAt : now.toISOString();
  return {
    bucketId: `${receipt.kind}:${receipt.grantId}`,
    kind: "starter",
    amountUsd: receipt.amountUsd,
    usedUsd: receipt.created ? "0" : receipt.amountUsd,
    startsAt,
    expiresAt: receipt.expiresAt,
    sourceRef: receipt.grantId,
  };
}

/** 「新人加赠 · N 天后到期」要的到期时刻：生效且还有余额的起步额度桶里最早的到期；没有 → null（标注消失）。 */
export function starterAllowanceExpiresAt(
  buckets: readonly AllowanceBucket[],
  now: Date,
): string | null {
  const live = activeBuckets(buckets, now).find(
    (bucket) => bucket.kind === "starter" && safeBN(bucket.amountUsd).gt(bucket.usedUsd),
  );
  return live?.expiresAt ?? null;
}

/**
 * Routine 日内上限（ADR-0239 §5，SIGLA-1949）：Routine 来源的托管花费至多占当日可用总额（此刻生效桶的金额合计，含起步额度，
 * 与已用无关）的 `sharePercent`%。占比是 0–100 的整数十进制串（KV 可调）。
 */
export function routineAllowanceCapUsd(
  buckets: readonly AllowanceBucket[],
  sharePercent: string,
  now: Date,
): string {
  const total = activeBuckets(buckets, now).reduce(
    (sum, bucket) => sum.plus(bucket.amountUsd),
    safeBN(0),
  );
  return total.times(sharePercent).div(100).toFixed();
}

/**
 * 当日 Routine 花费（`routineSpentUsd`，按 UTC 日记账）已达上限：达到即停（等于也算）；上限为 0（占比 0 / 无生效桶）恒停。
 * 跨 UTC 日新一天的花费从 0 起算，无需改写 Routine 即自动恢复。
 */
export function isRoutineAllowanceReached(
  buckets: readonly AllowanceBucket[],
  routineSpentUsd: string,
  sharePercent: string,
  now: Date,
): boolean {
  return safeBN(routineSpentUsd).gte(routineAllowanceCapUsd(buckets, sharePercent, now));
}
