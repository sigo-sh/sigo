import { describe, expect, it } from "vitest";

import { costMicroUsd, dailyBudgetExceeded, providerBalanceVerdict } from "./hostedCircuit";

describe("dailyBudgetExceeded（平台软闸：当日总花费达到预算即熔断，托管与云电脑共用）", () => {
  it("花费 < 预算 → 不熔断；= / > 预算 → 熔断", () => {
    expect(dailyBudgetExceeded("29.999999", "30")).toBe(false);
    expect(dailyBudgetExceeded("30", "30")).toBe(true);
    expect(dailyBudgetExceeded("30.000001", "30")).toBe(true);
  });

  it("预算 0 = 只关这一面的开关（当日一分钱没花也熔断）", () => {
    expect(dailyBudgetExceeded("0", "0")).toBe(true);
  });
});

describe("costMicroUsd（扣账指标的单位：micro-USD 整数，float64 下加总无漂移）", () => {
  it("向上取整到 1 micro-USD（宁高勿低）", () => {
    expect(costMicroUsd("0.0000105")).toBe("11");
    expect(costMicroUsd("0.1")).toBe("100000");
    expect(costMicroUsd("0")).toBe("0");
  });
});

describe("providerBalanceVerdict（provider 预付余额按币种比阈值，SIGLA-2119）", () => {
  const thresholds = { CNY: "50", USD: "7" };
  const amounts = (...entries: [string, string][]) => ({
    kind: "amounts" as const,
    amounts: entries.map(([currency, amount]) => ({ currency, amount })),
  });

  it("CNY 低 → low（不换算）", () => {
    expect(providerBalanceVerdict(amounts(["CNY", "49.99"]), thresholds)).toEqual({
      kind: "low",
      currency: "CNY",
      amount: "49.99",
      threshold: "50",
    });
  });

  it("CNY 够 → ok（恰等于阈值也算够）；USD 同理走 USD 阈值", () => {
    expect(providerBalanceVerdict(amounts(["CNY", "137"]), thresholds)).toMatchObject({
      kind: "ok",
      currency: "CNY",
    });
    expect(providerBalanceVerdict(amounts(["CNY", "50"]), thresholds).kind).toBe("ok");
    expect(providerBalanceVerdict(amounts(["USD", "6.9"]), thresholds)).toMatchObject({
      kind: "low",
      threshold: "7",
    });
  });

  it("多币种取余额里第一个有阈值的；没阈值的币种被跳过", () => {
    expect(providerBalanceVerdict(amounts(["EUR", "1"], ["CNY", "10"]), thresholds)).toMatchObject({
      kind: "low",
      currency: "CNY",
    });
  });

  it("只有未配置币种 → unknown，带实际返回的币种", () => {
    expect(providerBalanceVerdict(amounts(["EUR", "1000"]), thresholds)).toEqual({
      kind: "unknown",
      currencies: ["EUR"],
    });
  });

  it("端点失败 / 无限额 / 金额读不懂 → unknown（不当成充足）", () => {
    expect(providerBalanceVerdict(null, thresholds)).toEqual({ kind: "unknown", currencies: [] });
    expect(providerBalanceVerdict({ kind: "unlimited" }, thresholds)).toEqual({
      kind: "unknown",
      currencies: [],
    });
    expect(providerBalanceVerdict(amounts(["CNY", "abc"]), thresholds)).toEqual({
      kind: "unknown",
      currencies: ["CNY"],
    });
  });

  it("币种名撞 Object 原型键也不会命中", () => {
    expect(providerBalanceVerdict(amounts(["constructor", "1"]), thresholds).kind).toBe("unknown");
  });
});
