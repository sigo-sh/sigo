import { describe, expect, it } from "vitest";

import type { AllowanceBucket } from "../../entities/allowance";
import {
  activeBuckets,
  allowanceUsedRatio,
  availableAllowanceUsd,
  dailyAllowanceBucket,
  dailyUsageHistory,
  deductAllowance,
  isAllowanceExhausted,
  isRoutineAllowanceReached,
  microUsdToUsd,
  nextUtcMidnight,
  routineAllowanceCapUsd,
  starterAllowanceBucket,
  starterAllowanceExpiresAt,
} from "./platformAllowance";

const NOW = new Date("2026-11-04T10:30:00.000Z");

function bucket(overrides: Partial<AllowanceBucket> & Pick<AllowanceBucket, "bucketId">) {
  return {
    kind: "daily",
    amountUsd: "0.1",
    usedUsd: "0",
    startsAt: "2026-11-04T00:00:00.000Z",
    expiresAt: "2026-11-05T00:00:00.000Z",
    sourceRef: null,
    ...overrides,
  } satisfies AllowanceBucket;
}

const STARTER = bucket({
  bucketId: "starter:g1",
  kind: "starter",
  amountUsd: "1",
  startsAt: "2026-11-01T08:00:00.000Z",
  expiresAt: "2026-11-08T08:00:00.000Z",
});

describe("每日额度窗口", () => {
  it("当个 UTC 日建桶：[当日 0 点, 次日 0 点)，id 按日派生", () => {
    expect(dailyAllowanceBucket(NOW, "0.1")).toEqual({
      bucketId: "daily:2026-11-04",
      kind: "daily",
      amountUsd: "0.1",
      usedUsd: "0",
      startsAt: "2026-11-04T00:00:00.000Z",
      expiresAt: "2026-11-05T00:00:00.000Z",
      sourceRef: "2026-11-04",
    });
  });

  it("重置时刻 = 下一个 UTC 0 点（跨月）", () => {
    expect(nextUtcMidnight(new Date("2026-11-30T23:59:59.999Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });

  it("micro-USD 整数 → USD 十进制串（free 档 100000 = $0.10）", () => {
    expect(microUsdToUsd("100000")).toBe("0.1");
    expect(microUsdToUsd("1")).toBe("0.000001");
  });
});

describe("生效桶与可用余额", () => {
  it("跨 UTC 日：昨天的每日桶不再生效、不计入可用", () => {
    const yesterday = bucket({
      bucketId: "daily:2026-11-03",
      startsAt: "2026-11-03T00:00:00.000Z",
      expiresAt: "2026-11-04T00:00:00.000Z",
    });
    const today = bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.04" });
    expect(activeBuckets([yesterday, today], NOW).map((b) => b.bucketId)).toEqual([
      "daily:2026-11-04",
    ]);
    expect(availableAllowanceUsd([yesterday, today], NOW)).toBe("0.06");
  });

  it("先到期的排前面：当日每日额度先于 7 天起步额度", () => {
    const today = bucket({ bucketId: "daily:2026-11-04" });
    expect(activeBuckets([STARTER, today], NOW).map((b) => b.bucketId)).toEqual([
      "daily:2026-11-04",
      "starter:g1",
    ]);
  });

  it("负余额由下一个桶承接；全部见底 ⇒ 耗尽", () => {
    const overdrawn = bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.13" });
    expect(availableAllowanceUsd([overdrawn, STARTER], NOW)).toBe("0.97");
    expect(isAllowanceExhausted([overdrawn, STARTER], NOW)).toBe(false);
    expect(isAllowanceExhausted([overdrawn], NOW)).toBe(true);
    expect(isAllowanceExhausted([bucket({ bucketId: "d", usedUsd: "0.1" })], NOW)).toBe(true);
    expect(isAllowanceExhausted([], NOW)).toBe(true);
  });
});

describe("FEFO 扣账", () => {
  it("当日桶够扣：只动当日桶", () => {
    const today = bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.01" });
    expect(deductAllowance([STARTER, today], "0.02", NOW)).toEqual([
      { bucketId: "daily:2026-11-04", usedUsd: "0.03" },
    ]);
  });

  it("当日桶不够：扣到见底，余下往起步额度走", () => {
    const today = bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.09" });
    expect(deductAllowance([today, STARTER], "0.05", NOW)).toEqual([
      { bucketId: "daily:2026-11-04", usedUsd: "0.1" },
      { bucketId: "starter:g1", usedUsd: "0.04" },
    ]);
  });

  it("全部见底后的透支记在最后一个生效桶上（可为负余额）", () => {
    const today = bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.09" });
    expect(deductAllowance([today], "0.05", NOW)).toEqual([
      { bucketId: "daily:2026-11-04", usedUsd: "0.14" },
    ]);
    expect(availableAllowanceUsd([{ ...today, usedUsd: "0.14" }], NOW)).toBe("-0.04");
  });

  it("已透支的当日桶不再承接：直接扣起步额度", () => {
    const overdrawn = bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.12" });
    expect(deductAllowance([overdrawn, STARTER], "0.01", NOW)).toEqual([
      { bucketId: "starter:g1", usedUsd: "0.01" },
    ]);
  });

  it("过期桶不扣；没有生效桶 / 花费 ≤ 0 → 不扣", () => {
    const yesterday = bucket({
      bucketId: "daily:2026-11-03",
      startsAt: "2026-11-03T00:00:00.000Z",
      expiresAt: "2026-11-04T00:00:00.000Z",
    });
    expect(deductAllowance([yesterday], "0.01", NOW)).toEqual([]);
    expect(deductAllowance([STARTER], "0", NOW)).toEqual([]);
  });

  it("十进制精确：0.1 − 0.0000123 不出浮点尾巴", () => {
    const today = bucket({ bucketId: "daily:2026-11-04" });
    const [debit] = deductAllowance([today], "0.0000123", NOW);
    expect(availableAllowanceUsd([{ ...today, usedUsd: debit!.usedUsd }], NOW)).toBe("0.0999877");
  });
});

describe("已用比例", () => {
  it("Σ 已用 / Σ 金额，只算生效桶", () => {
    expect(allowanceUsedRatio([bucket({ bucketId: "d", usedUsd: "0.028" }), STARTER], NOW)).toBe(
      "0.02545454545454545455",
    );
    expect(allowanceUsedRatio([bucket({ bucketId: "d", usedUsd: "0.028" })], NOW)).toBe("0.28");
  });

  it("夹在 [0, 1]：透支记 1；没有生效桶记 1", () => {
    expect(allowanceUsedRatio([bucket({ bucketId: "d", usedUsd: "0.2" })], NOW)).toBe("1");
    expect(allowanceUsedRatio([bucket({ bucketId: "d" })], NOW)).toBe("0");
    expect(allowanceUsedRatio([], NOW)).toBe("1");
  });
});

describe("起步额度回执 → 额度桶", () => {
  const RECEIPT = {
    grantId: "g1",
    kind: "starter",
    amountUsd: "0.5",
    startsAt: "2026-11-04T10:00:00.000Z",
    expiresAt: "2026-11-11T10:00:00.000Z",
    created: true,
  } as const;

  it("新领的：starter 桶，id 带发放种类，已用 0，到期同回执", () => {
    expect(starterAllowanceBucket(RECEIPT, NOW)).toEqual({
      bucketId: "starter:g1",
      kind: "starter",
      amountUsd: "0.5",
      usedUsd: "0",
      startsAt: RECEIPT.startsAt,
      expiresAt: RECEIPT.expiresAt,
      sourceRef: "g1",
    });
  });

  it("入金加赠也是 starter 桶（按到期参与 FEFO），id 前缀区分", () => {
    expect(
      starterAllowanceBucket({ ...RECEIPT, kind: "starter_deposit_bonus", grantId: "g2" }, NOW),
    ).toMatchObject({ bucketId: "starter_deposit_bonus:g2", kind: "starter" });
  });

  it("原记录（硬删后重领）：记作已用尽，到期不变", () => {
    expect(starterAllowanceBucket({ ...RECEIPT, created: false }, NOW)).toMatchObject({
      usedUsd: "0.5",
      expiresAt: RECEIPT.expiresAt,
    });
  });

  it("回执的生效时刻晚于本地此刻（两边时钟差）→ 取本地此刻，领到即生效", () => {
    const bucket = starterAllowanceBucket(
      { ...RECEIPT, startsAt: "2026-11-04T10:30:00.200Z" },
      NOW,
    );
    expect(bucket.startsAt).toBe(NOW.toISOString());
    expect(activeBuckets([bucket], NOW)).toHaveLength(1);
  });
});

describe("starterAllowanceExpiresAt：「新人加赠 · N 天后到期」的到期", () => {
  const daily = bucket({ bucketId: "daily:2026-11-04" });
  const starter = bucket({
    bucketId: "starter:g1",
    kind: "starter",
    amountUsd: "0.5",
    startsAt: "2026-11-04T09:00:00.000Z",
    expiresAt: "2026-11-11T09:00:00.000Z",
  });

  it("生效且有余额的起步额度 → 它的到期", () => {
    expect(starterAllowanceExpiresAt([daily, starter], NOW)).toBe("2026-11-11T09:00:00.000Z");
  });

  it("用尽、已到期或没有 → null", () => {
    expect(starterAllowanceExpiresAt([daily, { ...starter, usedUsd: "0.5" }], NOW)).toBe(null);
    expect(starterAllowanceExpiresAt([starter], new Date("2026-11-11T09:00:00.000Z"))).toBe(null);
    expect(starterAllowanceExpiresAt([daily], NOW)).toBe(null);
  });
});

describe("近 N 日的每日额度已用比例（托管用量柱，SIGLA-1948）", () => {
  it("按 UTC 日从早到晚、今天在最后；当日没建桶记 0；夹在 [0, 1]", () => {
    const buckets = [
      bucket({ bucketId: "daily:2026-11-04", usedUsd: "0.028" }),
      bucket({
        bucketId: "daily:2026-11-02",
        usedUsd: "0.13",
        startsAt: "2026-11-02T00:00:00.000Z",
        expiresAt: "2026-11-03T00:00:00.000Z",
      }),
      bucket({
        bucketId: "daily:2026-11-01",
        usedUsd: "-0.01",
        startsAt: "2026-11-01T00:00:00.000Z",
        expiresAt: "2026-11-02T00:00:00.000Z",
      }),
      STARTER,
    ];
    expect(dailyUsageHistory(buckets, NOW, 5)).toEqual([
      { day: "2026-10-31", usedRatio: "0" },
      { day: "2026-11-01", usedRatio: "0" },
      { day: "2026-11-02", usedRatio: "1" },
      { day: "2026-11-03", usedRatio: "0" },
      { day: "2026-11-04", usedRatio: "0.28" },
    ]);
  });

  it("每日额度为 0 的那天记 1（当天无额度可用）", () => {
    expect(
      dailyUsageHistory([bucket({ bucketId: "daily:2026-11-04", amountUsd: "0" })], NOW, 1),
    ).toEqual([{ day: "2026-11-04", usedRatio: "1" }]);
  });
});

describe("Routine 日内上限（SIGLA-1949）", () => {
  const DAILY = bucket({ bucketId: "daily:2026-11-04" });

  it("上限 = 占比 × 生效桶金额合计（含起步额度），与已用无关", () => {
    expect(routineAllowanceCapUsd([DAILY, STARTER], "50", NOW)).toBe("0.55");
    expect(routineAllowanceCapUsd([{ ...DAILY, usedUsd: "0.09" }], "50", NOW)).toBe("0.05");
  });

  it("没到期但尚未生效 / 已过期的桶不算进总额", () => {
    const tomorrow = bucket({
      bucketId: "daily:2026-11-05",
      startsAt: "2026-11-05T00:00:00.000Z",
      expiresAt: "2026-11-06T00:00:00.000Z",
    });
    expect(routineAllowanceCapUsd([DAILY, tomorrow], "50", NOW)).toBe("0.05");
  });

  it("Routine 花费达到上限即判到（等于也算），未到不算", () => {
    expect(isRoutineAllowanceReached([DAILY], "0.049", "50", NOW)).toBe(false);
    expect(isRoutineAllowanceReached([DAILY], "0.05", "50", NOW)).toBe(true);
    expect(isRoutineAllowanceReached([DAILY], "0.07", "50", NOW)).toBe(true);
  });

  it("占比 0 或没有生效桶 = 上限 0，Routine 恒停", () => {
    expect(isRoutineAllowanceReached([DAILY], "0", "0", NOW)).toBe(true);
    expect(isRoutineAllowanceReached([], "0", "50", NOW)).toBe(true);
  });

  it("跨 UTC 日：昨天的桶过期、新一天花费从 0 起算，自动恢复", () => {
    const tomorrowNow = new Date("2026-11-05T00:00:01.000Z");
    const next = dailyAllowanceBucket(tomorrowNow, "0.1");
    expect(isRoutineAllowanceReached([DAILY, next], "0", "50", tomorrowNow)).toBe(false);
  });
});
