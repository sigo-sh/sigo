import { describe, expect, it } from "vitest";

import {
  computerArtifactLimitsOf,
  computerCircuitOf,
  computerDailyBudgetUsdOf,
  computerMaxConcurrentOf,
  contextThresholdsOf,
  dailyAllowanceOverrideMicroUsdOf,
  DEFAULT_COMPUTER_ARTIFACT_MAX_MB,
  DEFAULT_COMPUTER_ARTIFACTS_PER_RUN,
  DEFAULT_COMPUTER_DAILY_BUDGET_USD,
  DEFAULT_COMPUTER_MAX_CONCURRENT,
  DEFAULT_MAX_ACTIVE_ROUTINES,
  hostedCircuitOf,
  hostedDailyBudgetUsdOf,
  maxActiveRoutinesOf,
  nightlyEvalBudgetUsdOf,
  providerBalanceAlertOf,
  pushQuotaOf,
  resolveBotAccess,
  routineSharePercentOf,
  starterAllowanceMicroUsdOf,
  webhookLimitsOf,
} from "./botConfig";

describe("resolveBotAccess（KV 全局 paused，fail-closed）", () => {
  it("paused = false → ok", () => {
    expect(resolveBotAccess({ v: 1, paused: false })).toBe("ok");
  });

  it("paused = true → paused", () => {
    expect(resolveBotAccess({ v: 1, paused: true, reason: "x" })).toBe("paused");
  });

  it.each([
    ["读失败", undefined],
    ["缺键", null],
    ["版本不对", { v: 2, paused: false }],
    ["形状不对", { v: 1, paused: "false" }],
  ])("paused %s → paused", (_label, paused) => {
    expect(resolveBotAccess(paused)).toBe("paused");
  });
});

describe("maxActiveRoutinesOf（KV quota.maxActiveRoutines，读失败用缺省 20）", () => {
  it("给了就用；缺键 / 读失败 / 形状不对 → 20", () => {
    expect(maxActiveRoutinesOf({ v: 1, maxActiveRoutines: 5, searchPerDay: 30 })).toBe(5);
    expect(maxActiveRoutinesOf({ v: 1 })).toBe(DEFAULT_MAX_ACTIVE_ROUTINES);
    expect(maxActiveRoutinesOf(undefined)).toBe(20);
    expect(maxActiveRoutinesOf(null)).toBe(20);
    expect(maxActiveRoutinesOf({ v: 1, maxActiveRoutines: -1 })).toBe(20);
  });
});

describe("pushQuotaOf（KV quota.pushPerDay / cooldownMin，读失败用缺省 30 条 / 60 分钟）", () => {
  it("缺键 / 读失败 / 形状不对 → 缺省值；各键独立覆盖", () => {
    expect(pushQuotaOf({ v: 1, pushPerDay: 5 })).toEqual({ perDay: 5, cooldownMin: 60 });
    expect(pushQuotaOf({ v: 1, cooldownMin: 0 })).toEqual({ perDay: 30, cooldownMin: 0 });
    expect(pushQuotaOf(undefined)).toEqual({ perDay: 30, cooldownMin: 60 });
    expect(pushQuotaOf({ v: 1, pushPerDay: -1 })).toEqual({ perDay: 30, cooldownMin: 60 });
  });
});

describe("dailyAllowanceOverrideMicroUsdOf（KV hosted.dailyAllowanceMicroUsd，free 档的运营覆盖）", () => {
  it("给了就用；缺键 / 读失败 / 形状不对 → null（按权益 / 缺省）", () => {
    expect(dailyAllowanceOverrideMicroUsdOf({ v: 1, dailyAllowanceMicroUsd: 0 })).toBe("0");
    expect(dailyAllowanceOverrideMicroUsdOf({ v: 1, paused: true })).toBe(null);
    expect(dailyAllowanceOverrideMicroUsdOf(undefined)).toBe(null);
    expect(dailyAllowanceOverrideMicroUsdOf({ v: 1, dailyAllowanceMicroUsd: 1.5 })).toBe(null);
  });
});

describe("starterAllowanceMicroUsdOf（KV hosted.starterAllowanceMicroUsd，缺省交给 billing）", () => {
  it("给了正整数就用；缺键 / 读失败 / 非正整数 → null", () => {
    expect(starterAllowanceMicroUsdOf({ v: 1, starterAllowanceMicroUsd: 800000 })).toBe("800000");
    expect(starterAllowanceMicroUsdOf({ v: 1, dailyAllowanceMicroUsd: 1 })).toBe(null);
    expect(starterAllowanceMicroUsdOf(undefined)).toBe(null);
    expect(starterAllowanceMicroUsdOf({ v: 1, starterAllowanceMicroUsd: 0 })).toBe(null);
    expect(starterAllowanceMicroUsdOf({ v: 1, starterAllowanceMicroUsd: 0.5 })).toBe(null);
  });
});

describe("routineSharePercentOf（KV hosted.routineSharePercent，缺省 50）", () => {
  it("合法整数 0–100 → 原值", () => {
    expect(routineSharePercentOf({ v: 1, routineSharePercent: 30 })).toBe("30");
    expect(routineSharePercentOf({ v: 1, routineSharePercent: 0 })).toBe("0");
  });

  it.each([
    ["读失败", undefined],
    ["缺键", null],
    ["缺字段", { v: 1 }],
    ["越界", { v: 1, routineSharePercent: 120 }],
    ["小数", { v: 1, routineSharePercent: 12.5 }],
    ["字符串", { v: 1, routineSharePercent: "30" }],
  ])("%s → 50", (_label, raw) => {
    expect(routineSharePercentOf(raw)).toBe("50");
  });

  it("别的键写坏不连累它", () => {
    expect(
      routineSharePercentOf({ v: 1, routineSharePercent: 0, dailyAllowanceMicroUsd: -1 }),
    ).toBe("0");
  });

  it("写坏它不连累每日额度", () => {
    expect(
      dailyAllowanceOverrideMicroUsdOf({
        v: 1,
        dailyAllowanceMicroUsd: 7,
        routineSharePercent: -1,
      }),
    ).toBe("7");
  });
});

describe("hostedCircuitOf（KV hostedCircuit，托管熔断标记，ADR-0239 §8）", () => {
  const judged = { v: 1, day: "2026-11-04", spentUsd: "31", budgetUsd: "30", checkedAt: "x" };

  it("cron 判过：paused 即熔断，否则放行", () => {
    expect(hostedCircuitOf({ ...judged, paused: true })).toBe("paused");
    expect(hostedCircuitOf({ ...judged, paused: false })).toBe("ok");
  });

  it("读失败 / 形状不对 → fail-closed（同全局暂停口径）", () => {
    expect(hostedCircuitOf(undefined)).toBe("paused");
    expect(hostedCircuitOf({ v: 1 })).toBe("paused");
    expect(hostedCircuitOf({ v: 2, paused: false })).toBe("paused");
    expect(hostedCircuitOf("false")).toBe("paused");
  });

  it("缺键（cron 还没判过）→ 放行：没有超预算的证据，物理上限是 provider 预付余额", () => {
    expect(hostedCircuitOf(null)).toBe("ok");
  });
});

describe("hostedDailyBudgetUsdOf（KV hosted.dailyBudgetUsd，缺省 $30，SIGLA-1942）", () => {
  it("非负十进制串 → 原值", () => {
    expect(hostedDailyBudgetUsdOf({ v: 1, dailyBudgetUsd: "45" })).toBe("45");
    expect(hostedDailyBudgetUsdOf({ v: 1, dailyBudgetUsd: "12.5" })).toBe("12.5");
    expect(hostedDailyBudgetUsdOf({ v: 1, dailyBudgetUsd: "0" })).toBe("0");
  });

  it.each([
    ["读失败", undefined],
    ["缺键", null],
    ["缺字段", { v: 1 }],
    ["负数", { v: 1, dailyBudgetUsd: "-1" }],
    ["非数字", { v: 1, dailyBudgetUsd: "abc" }],
    ["number 不收（金额只走十进制串）", { v: 1, dailyBudgetUsd: 30 }],
  ])("%s → 30", (_label, raw) => {
    expect(hostedDailyBudgetUsdOf(raw)).toBe("30");
  });

  it("写坏它不连累别的键，别的键写坏也不连累它", () => {
    expect(routineSharePercentOf({ v: 1, routineSharePercent: 10, dailyBudgetUsd: "x" })).toBe(
      "10",
    );
    expect(hostedDailyBudgetUsdOf({ v: 1, dailyBudgetUsd: "9", routineSharePercent: -1 })).toBe(
      "9",
    );
  });
});

describe("providerBalanceAlertOf（KV hosted.providerBalanceAlert 币种→阈值，SIGLA-2119）", () => {
  const defaults = { CNY: "700", USD: "100" };
  it("给了合法映射就用", () => {
    expect(providerBalanceAlertOf({ v: 1, providerBalanceAlert: { CNY: "50", USD: "7" } })).toEqual(
      { CNY: "50", USD: "7" },
    );
  });
  it("非法币种项丢弃，其余照用", () => {
    expect(providerBalanceAlertOf({ v: 1, providerBalanceAlert: { CNY: "50", USD: "x" } })).toEqual(
      {
        CNY: "50",
      },
    );
  });
  it("缺键 / 形状不对 / 全非法 → 缺省", () => {
    expect(providerBalanceAlertOf(undefined)).toEqual(defaults);
    expect(providerBalanceAlertOf({ v: 1, providerBalanceAlert: "50" })).toEqual(defaults);
    expect(providerBalanceAlertOf({ v: 1, providerBalanceAlert: { USD: "-1" } })).toEqual(defaults);
  });
});

describe("nightlyEvalBudgetUsdOf（KV nightlyEval.budgetUsd，上限 $2 只能往下调，SIGLA-2017）", () => {
  it("低于 2 的合法值照用；高于 2、非法、缺键都按 2", () => {
    expect(nightlyEvalBudgetUsdOf({ v: 1, budgetUsd: "0.01" })).toBe("0.01");
    expect(nightlyEvalBudgetUsdOf({ v: 1, budgetUsd: "5" })).toBe("2");
    expect(nightlyEvalBudgetUsdOf({ v: 1, budgetUsd: "-1" })).toBe("2");
    expect(nightlyEvalBudgetUsdOf(undefined)).toBe("2");
  });
});

describe("contextThresholdsOf（KV contextBudget，ADR-0242 §6）", () => {
  const DEFAULTS = {
    hosted: { softTokens: 64_000, hardTokens: 80_000, tailTokens: 16_000 },
    byok: { softTokens: 100_000, hardTokens: 128_000, tailTokens: 20_000 },
  };

  it.each([
    ["读失败", undefined],
    ["缺键", null],
    ["版本不对", { v: 2, hosted: { softTokens: 50_000 } }],
    ["不是对象", "64000"],
  ])("%s → 两档都是代码缺省", (_label, raw) => {
    expect(contextThresholdsOf(raw)).toEqual(DEFAULTS);
  });

  it("合法覆盖按档生效，没写的键沿用缺省", () => {
    expect(contextThresholdsOf({ v: 1, hosted: { softTokens: 60_000 } })).toEqual({
      ...DEFAULTS,
      hosted: { softTokens: 60_000, hardTokens: 80_000, tailTokens: 16_000 },
    });
  });

  it.each([
    ["软阈值 ≥ 硬上限", { softTokens: 80_000 }],
    ["软阈值 > 硬上限", { softTokens: 90_000, hardTokens: 85_000 }],
    // 16K 尾部 + 17K 基线 = 33K，不小于软阈值
    ["尾部 + 基线 ≥ 软阈值", { softTokens: 33_000 }],
    ["尾部太大", { tailTokens: 50_000 }],
    ["非整数", { softTokens: 60_000.5 }],
    ["负数", { tailTokens: -1 }],
    ["字符串", { hardTokens: "90000" }],
  ])("托管档非法（%s）→ 整档回退缺省，不连累 BYOK 档", (_label, hosted) => {
    const byok = { softTokens: 110_000, hardTokens: 150_000, tailTokens: 24_000 };
    expect(contextThresholdsOf({ v: 1, hosted, byok })).toEqual({ hosted: DEFAULTS.hosted, byok });
  });
});

describe("computerCircuitOf（KV computerCircuit，云电脑熔断标记，ADR-0255 §8）", () => {
  const judged = { v: 1, day: "2026-11-04", spentUsd: "31", budgetUsd: "30", checkedAt: "x" };

  it("cron 判过：paused 即熔断，否则放行", () => {
    expect(computerCircuitOf({ ...judged, paused: true })).toBe("paused");
    expect(computerCircuitOf({ ...judged, paused: false })).toBe("ok");
  });

  it("读失败 / 形状不对 → fail-closed（不起新机）", () => {
    expect(computerCircuitOf(undefined)).toBe("paused");
    expect(computerCircuitOf({ v: 1 })).toBe("paused");
    expect(computerCircuitOf({ v: 2, paused: false })).toBe("paused");
    expect(computerCircuitOf("false")).toBe("paused");
  });

  it("缺键（cron 还没判过）→ 放行：没有超预算的证据", () => {
    expect(computerCircuitOf(null)).toBe("ok");
  });
});

describe("computerDailyBudgetUsdOf（KV computer.dailyBudgetUsd，缺省 $30）", () => {
  it("非负十进制串 → 原值（0 = 只关云电脑）", () => {
    expect(computerDailyBudgetUsdOf({ v: 1, dailyBudgetUsd: "45" })).toBe("45");
    expect(computerDailyBudgetUsdOf({ v: 1, dailyBudgetUsd: "0" })).toBe("0");
  });

  it.each([
    ["读失败", undefined],
    ["缺键", null],
    ["缺字段", { v: 1 }],
    ["非法", { v: 1, dailyBudgetUsd: "-1" }],
    ["形状不对", "30"],
  ])("%s → 缺省 $30", (_label, raw) => {
    expect(computerDailyBudgetUsdOf(raw)).toBe(DEFAULT_COMPUTER_DAILY_BUDGET_USD);
    expect(DEFAULT_COMPUTER_DAILY_BUDGET_USD).toBe("30");
  });
});

describe("computerMaxConcurrentOf（KV computer.maxConcurrent，缺省 4，ADR-0254 §5）", () => {
  it("KV 覆盖生效", () => {
    expect(computerMaxConcurrentOf({ v: 1, maxConcurrent: 6 })).toBe(6);
    expect(computerMaxConcurrentOf({ v: 1, maxConcurrent: 1 })).toBe(1);
  });

  it.each([
    ["读失败", undefined],
    ["缺键", null],
    ["缺字段", { v: 1 }],
    ["0", { v: 1, maxConcurrent: 0 }],
    ["超过上限 16", { v: 1, maxConcurrent: 17 }],
    ["非整数", { v: 1, maxConcurrent: 2.5 }],
    ["形状不对", "4"],
  ])("%s → 缺省 4（不放大上限）", (_label, raw) => {
    expect(computerMaxConcurrentOf(raw)).toBe(DEFAULT_COMPUTER_MAX_CONCURRENT);
    expect(DEFAULT_COMPUTER_MAX_CONCURRENT).toBe(4);
  });
});

describe("computerArtifactLimitsOf（KV computer.artifactMaxMb / artifactsPerRun，缺省 25 MB / 10）", () => {
  it("KV 覆盖生效（MB → 字节）", () => {
    expect(computerArtifactLimitsOf({ v: 1, artifactMaxMb: 2, artifactsPerRun: 3 })).toEqual({
      maxBytes: 2 * 1024 * 1024,
      perRun: 3,
    });
  });

  it("缺键 / 读失败 / 非法值都回缺省（不放大上限）", () => {
    expect(DEFAULT_COMPUTER_ARTIFACT_MAX_MB).toBe(25);
    expect(DEFAULT_COMPUTER_ARTIFACTS_PER_RUN).toBe(10);
    for (const raw of [
      undefined,
      null,
      { v: 1 },
      { v: 1, artifactMaxMb: 0 },
      { v: 1, artifactMaxMb: 101 },
      { v: 1, artifactsPerRun: 0 },
      { v: 1, artifactsPerRun: 51 },
      "25",
    ]) {
      expect(computerArtifactLimitsOf(raw)).toEqual({
        maxBytes: 25 * 1024 * 1024,
        perRun: 10,
      });
    }
  });
});

describe("webhookLimitsOf（SIGLA-2444，ADR-0305 §7）", () => {
  it("缺键 / 形状不对用缺省 200 / 5；给了就覆盖", () => {
    expect(webhookLimitsOf(undefined)).toEqual({ dailyAcceptedPerRoutine: 200, queueDepth: 5 });
    expect(webhookLimitsOf({ v: 2, queueDepth: 1 })).toEqual({
      dailyAcceptedPerRoutine: 200,
      queueDepth: 5,
    });
    expect(webhookLimitsOf({ v: 1, queueDepth: 2 })).toEqual({
      dailyAcceptedPerRoutine: 200,
      queueDepth: 2,
    });
    expect(webhookLimitsOf({ v: 1, dailyAcceptedPerRoutine: 50, queueDepth: 0 })).toEqual({
      dailyAcceptedPerRoutine: 50,
      queueDepth: 0,
    });
  });
});
