import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  outcomeMultiplier,
  outcomePotentialReturn,
  outcomeSlotVolume24h,
} from "./outcomeCardCalculators";

const bn = (value: number) => new BigNumber(value);

describe("outcomeMultiplier", () => {
  it("赔率 = 1 / chance", () => {
    expect(outcomeMultiplier(bn(0.5))?.toString()).toBe("2");
    expect(outcomeMultiplier(bn(0.25))?.toString()).toBe("4");
  });

  it("chance 缺失或非正 → undefined（不可派生有效赔率）", () => {
    expect(outcomeMultiplier(undefined)).toBeUndefined();
    expect(outcomeMultiplier(bn(0))).toBeUndefined();
    expect(outcomeMultiplier(bn(-0.1))).toBeUndefined();
  });
});

describe("outcomePotentialReturn", () => {
  it("回报率 = 1 / 均价 − 1（每份结算 1）", () => {
    expect(outcomePotentialReturn(bn(0.5))?.toString()).toBe("1");
    expect(outcomePotentialReturn(bn(0.8))?.toString()).toBe("0.25");
  });

  it("均价缺失或非正 → undefined", () => {
    expect(outcomePotentialReturn(undefined)).toBeUndefined();
    expect(outcomePotentialReturn(bn(0))).toBeUndefined();
  });
});

describe("outcomeSlotVolume24h", () => {
  it("Yes + No 两侧量之和", () => {
    expect(
      outcomeSlotVolume24h({ volume24h: bn(1200.5), noVolume24h: bn(300.25) })?.toFixed(),
    ).toBe("1500.75");
  });
});
