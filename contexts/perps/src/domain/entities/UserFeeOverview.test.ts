import { describe, expect, it } from "vitest";

import { projectUserFeeOverview } from "./UserFeeOverview";

describe("projectUserFeeOverview", () => {
  it("只聚合最近 14 个已完成 UTC 日的 taker + maker volume", () => {
    const dailyUserVlm = Array.from({ length: 16 }, (_, index) => ({
      date: `2026-08-${String(23 - index).padStart(2, "0")}`,
      exchange: "0",
      userAdd: "0.1",
      userCross: index === 15 ? "999999" : "0.2",
    }));

    const overview = projectUserFeeOverview(
      {
        dailyUserVlm,
        takerRate: "0.00045",
        makerRate: "0.00015",
        spotTakerRate: "0.0007",
        spotMakerRate: "0.0004",
      },
      new Date("2026-08-23T00:30:00.000Z"),
    );

    expect(overview?.rollingVolumeUsdc?.toFixed()).toBe("4.2");
    expect(overview?.perps).toEqual({ takerRate: "0.00045", makerRate: "0.00015" });
    expect(overview?.spot).toEqual({ takerRate: "0.0007", makerRate: "0.0004" });
  });

  it("缺少查询结果或 dailyUserVlm 字段时保持未知", () => {
    expect(projectUserFeeOverview(undefined, new Date("2026-08-23T00:30:00.000Z"))).toBeUndefined();
    expect(
      projectUserFeeOverview(
        { takerRate: "0.00045", makerRate: "0.00015" },
        new Date("2026-08-23T00:30:00.000Z"),
      )?.rollingVolumeUsdc,
    ).toBeUndefined();
  });
});
