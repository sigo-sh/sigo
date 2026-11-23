import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { isActiveDex, MAIN_DEX, type PerpsDexAccountRiskSlice } from "./PerpsAccountRiskSlice";

function slice(dex: string, accountValue: string): PerpsDexAccountRiskSlice {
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

describe("isActiveDex（SIG-50 R8 归入 domain）", () => {
  it("有仓即在用，哪怕权益为 0", () => {
    expect(isActiveDex(slice("xyz", "0"), new Set(["xyz"]))).toBe(true);
  });

  it("无仓但权益 > 0（挂单保证金 / 逐仓划入）即在用", () => {
    expect(isActiveDex(slice("xyz", "12.5"), new Set())).toBe(true);
  });

  it("无仓且权益为 0 即空账户", () => {
    expect(isActiveDex(slice("xyz", "0"), new Set(["abc"]))).toBe(false);
  });

  it("主 DEX 名是空串（HL 约定）", () => {
    expect(MAIN_DEX).toBe("");
  });
});
