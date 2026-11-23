import { describe, expect, it } from "vitest";

import {
  canUpdateObservationUse,
  observationHasUpdate,
  observationLibraryHasUpdate,
  observationStrategyCount,
} from "./observationUsage";

const usage = (scriptId: string, behind: boolean, latestVersion: boolean) => ({
  scriptId,
  behind,
  latestVersion,
});

describe("observationUsage", () => {
  it("只有策略最新版本落后才能 Update，部署所在的旧版本不行", () => {
    expect(canUpdateObservationUse(usage("a", true, true))).toBe(true);
    expect(canUpdateObservationUse(usage("a", true, false))).toBe(false);
    expect(canUpdateObservationUse(usage("a", false, true))).toBe(false);
  });

  it("一条观察点有任一可更新的用法即提示，库里任一条有即亮页头提示点", () => {
    const behindOnDeployment = { usedBy: [usage("a", true, false), usage("a", false, true)] };
    const behindOnLatest = { usedBy: [usage("b", true, true)] };
    expect(observationHasUpdate(behindOnDeployment)).toBe(false);
    expect(observationHasUpdate(behindOnLatest)).toBe(true);
    expect(observationLibraryHasUpdate([behindOnDeployment])).toBe(false);
    expect(observationLibraryHasUpdate([behindOnDeployment, behindOnLatest])).toBe(true);
    expect(observationLibraryHasUpdate([])).toBe(false);
  });

  it("策略数按策略去重", () => {
    expect(
      observationStrategyCount({
        usedBy: [usage("a", true, false), usage("a", false, true), usage("b", false, true)],
      }),
    ).toBe(2);
    expect(observationStrategyCount({ usedBy: [] })).toBe(0);
  });
});
