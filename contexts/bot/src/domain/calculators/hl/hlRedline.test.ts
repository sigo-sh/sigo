import { describe, expect, it } from "vitest";

import { DEFAULT_HL_REDLINE, hlRedlineOf } from "../../value-objects/botConfig";
import { evaluateHlRedlines } from "./hlRedline";

describe("hlRedlineOf", () => {
  it("缺键 / 读失败 / 形状不对 → 缺省（HKG 4800/min、未知 colo 按最小池、50%、1%）", () => {
    expect(hlRedlineOf(null)).toEqual(DEFAULT_HL_REDLINE);
    expect(hlRedlineOf(undefined)).toEqual(DEFAULT_HL_REDLINE);
    expect(hlRedlineOf({ v: 1, weightRatio: 2 })).toEqual(DEFAULT_HL_REDLINE);
    expect(DEFAULT_HL_REDLINE.coloBudgetPerMin["HKG"]).toBe(4800);
  });

  it("只覆盖给了的键", () => {
    const config = hlRedlineOf({ v: 1, coloBudgetPerMin: { HKG: 10 }, minRequestsForRate: 5 });
    expect(config.coloBudgetPerMin).toEqual({ HKG: 10 });
    expect(config.minRequestsForRate).toBe(5);
    expect(config.weightRatio).toBe(0.5);
  });
});

describe("evaluateHlRedlines", () => {
  it("权重：峰值分钟权重严格大于 预算 × 50% 才越线；表外 colo 用缺省预算", () => {
    const breaches = evaluateHlRedlines(
      [
        { colo: "HKG", peakWeightPerMin: 2400 },
        { colo: "NRT", peakWeightPerMin: 2401 },
      ],
      [],
      DEFAULT_HL_REDLINE,
    );
    expect(breaches).toEqual([
      {
        kind: "weight",
        colo: "NRT",
        peakWeightPerMin: 2401,
        budgetPerMin: 4800,
        limitPerMin: 2400,
      },
    ]);
  });

  it("429 率：> 1% 且样本够才越线", () => {
    const breaches = evaluateHlRedlines(
      [],
      [
        { colo: "HKG", requests: 1000, rateLimited: 10 },
        { colo: "LHR", requests: 1000, rateLimited: 11 },
        { colo: "SEA", requests: 99, rateLimited: 50 },
      ],
      DEFAULT_HL_REDLINE,
    );
    expect(breaches).toEqual([
      { kind: "rate_limited", colo: "LHR", requests: 1000, rateLimited: 11, limitRatio: 0.01 },
    ]);
  });

  it("压红线：KV 把 HKG 预算调低即越线（SIGLA-1665 人工演练的口径）", () => {
    const config = hlRedlineOf({ v: 1, coloBudgetPerMin: { HKG: 1 } });
    expect(
      evaluateHlRedlines([{ colo: "HKG", peakWeightPerMin: 2 }], [], config).map((b) => b.kind),
    ).toEqual(["weight"]);
  });
});
