import { describe, expect, it } from "vitest";

import { projectDailyUserVolumeHistory } from "../entities/DailyUserVolume";
import { calculateMakerVolumeShare } from "./makerVolumeShare";

describe("calculateMakerVolumeShare", () => {
  it("按 Σ weightedMakerVolume / Σ exchangeVolume 算出百分比", () => {
    const history = projectDailyUserVolumeHistory(
      [
        { date: "2026-08-21", exchange: "100", userAdd: "25", userCross: "75" },
        { date: "2026-08-22", exchange: "200", userAdd: "50", userCross: "150" },
      ],
      new Date("2026-08-23T00:30:00.000Z"),
    );

    expect(calculateMakerVolumeShare(history)?.toFixed()).toBe("25");
  });

  it("去掉当日：传入的历史已由 projectDailyUserVolumeHistory 排除当日，不会被计入", () => {
    const history = projectDailyUserVolumeHistory(
      [
        { date: "2026-08-22", exchange: "100", userAdd: "25", userCross: "75" },
        // 当日（2026-08-23）即使 maker 占比不同也不应进入分子/分母
        { date: "2026-08-23", exchange: "1000", userAdd: "1000", userCross: "0" },
      ],
      new Date("2026-08-23T00:30:00.000Z"),
    );

    expect(calculateMakerVolumeShare(history)?.toFixed()).toBe("25");
  });

  it("分母为 0（无历史）时返回 undefined，不伪造成 0", () => {
    expect(calculateMakerVolumeShare([])).toBeUndefined();
  });

  it("分母为 0（全 0 量）时返回 undefined", () => {
    const history = projectDailyUserVolumeHistory(
      [{ date: "2026-08-22", exchange: "0", userAdd: "0", userCross: "0" }],
      new Date("2026-08-23T00:30:00.000Z"),
    );

    expect(calculateMakerVolumeShare(history)).toBeUndefined();
  });
});
