import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { PerpsDexAccountRiskSlice } from "../../domain/entities/PerpsAccountRiskSlice";
import type { PerpsDexPositionsSlice } from "../../domain/entities/PerpsDexPositions";
import { dexFreshnessAfterPoll, mergeDexSlices, planDexPolls } from "./perDexFallback";

function risk(dex: string, accountValue: string): PerpsDexAccountRiskSlice {
  const summary = {
    accountValue: new BigNumber(accountValue),
    totalNotionalPosition: new BigNumber(0),
  };
  return {
    dex,
    marginSummary: summary,
    crossMarginSummary: summary,
    crossMaintenanceMargin: new BigNumber(0),
    withdrawable: new BigNumber(0),
    isolatedMargin: new BigNumber(0),
    positions: [],
  };
}

const positioned = (dex: string) => ({ dex }) as unknown as PerpsDexPositionsSlice;

describe("planDexPolls", () => {
  it("冷启动只查主 DEX", () => {
    expect(planDexPolls(undefined, undefined)).toEqual({ polled: [""], overflow: [], idle: [] });
  });

  it("主 DEX 恒在首位；有仓优先于只有资金；空账户归 idle；超上限归 overflow", () => {
    const slices = [
      risk("", "0"),
      risk("empty", "0"),
      ...Array.from({ length: 4 }, (_, i) => risk(`f${i}`, "1")),
      ...Array.from({ length: 7 }, (_, i) => risk(`p${i}`, "1")),
    ];
    const plan = planDexPolls(
      slices,
      Array.from({ length: 7 }, (_, i) => positioned(`p${i}`)),
    );
    expect(plan.polled).toEqual(["", "p0", "p1", "p2", "p3", "p4", "p5", "p6", "f0", "f1"]);
    expect(plan.overflow).toEqual(["f2", "f3"]);
    expect(plan.idle).toEqual(["empty"]);
  });
});

describe("dexFreshnessAfterPoll", () => {
  it("查到 fresh、查失败 / 超上限 lost、空账户 stale", () => {
    const byDex = dexFreshnessAfterPoll(
      { polled: ["", "a"], overflow: ["b"], idle: ["c"] },
      new Set([""]),
    );
    expect(Object.fromEntries(byDex)).toEqual({ "": "fresh", a: "lost", b: "lost", c: "stale" });
  });
});

describe("mergeDexSlices", () => {
  const a = { dex: "a", v: 1 };
  const b = { dex: "b", v: 1 };

  it("没有切片换身份 ⇒ 交回 prev 本身", () => {
    const prev = [a, b];
    expect(mergeDexSlices(prev, new Set(["a"]), [a])).toBe(prev);
  });

  it("settled 的 DEX 以 next 为准（缺席即删），未查的原样，新 DEX 追加末尾", () => {
    const a2 = { dex: "a", v: 2 };
    const c = { dex: "c", v: 1 };
    expect(mergeDexSlices([a, b], new Set(["a", "b", "c"]), [c, a2])).toEqual([a2, c]);
    expect(mergeDexSlices([a, b], new Set(["a"]), [a2])).toEqual([a2, b]);
  });
});
