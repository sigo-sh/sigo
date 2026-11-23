import { describe, expect, it } from "vitest";

import { projectDailyUserVolumeHistory, type DailyUserVolumeDto } from "./DailyUserVolume";

const DAILY_VOLUME_ROWS: readonly DailyUserVolumeDto[] = [
  { date: "2026-08-23", exchange: "23.01", userAdd: "23.02", userCross: "23.03" },
  { date: "2026-08-10", exchange: "10.01", userAdd: "10.02", userCross: "10.03" },
  { date: "2026-08-22", exchange: "22.01", userAdd: "22.02", userCross: "22.03" },
  { date: "2026-08-09", exchange: "9.01", userAdd: "9.02", userCross: "9.03" },
  { date: "2026-08-21", exchange: "21.01", userAdd: "21.02", userCross: "21.03" },
  { date: "2026-08-20", exchange: "20.01", userAdd: "20.02", userCross: "20.03" },
  { date: "2026-08-19", exchange: "19.01", userAdd: "19.02", userCross: "19.03" },
  { date: "2026-08-18", exchange: "18.01", userAdd: "18.02", userCross: "18.03" },
  { date: "2026-08-17", exchange: "17.01", userAdd: "17.02", userCross: "17.03" },
  { date: "2026-08-16", exchange: "16.01", userAdd: "16.02", userCross: "16.03" },
  { date: "2026-08-15", exchange: "15.01", userAdd: "15.02", userCross: "15.03" },
  { date: "2026-08-14", exchange: "14.01", userAdd: "14.02", userCross: "14.03" },
  { date: "2026-08-13", exchange: "13.01", userAdd: "13.02", userCross: "13.03" },
  { date: "2026-08-12", exchange: "12.01", userAdd: "12.02", userCross: "12.03" },
  { date: "2026-08-11", exchange: "11.01", userAdd: "11.02", userCross: "11.03" },
];

describe("projectDailyUserVolumeHistory", () => {
  it("排除当前 UTC 日并把最近 14 日按日期降序投影为 BigNumber", () => {
    const history = projectDailyUserVolumeHistory(
      DAILY_VOLUME_ROWS,
      new Date("2026-08-23T00:30:00.000Z"),
    );

    expect(history).toHaveLength(14);
    expect(history.map((row) => row.date)).toEqual([
      "2026-08-22",
      "2026-08-21",
      "2026-08-20",
      "2026-08-19",
      "2026-08-18",
      "2026-08-17",
      "2026-08-16",
      "2026-08-15",
      "2026-08-14",
      "2026-08-13",
      "2026-08-12",
      "2026-08-11",
      "2026-08-10",
      "2026-08-09",
    ]);
    expect(history[0]?.exchangeVolume.toFixed()).toBe("22.01");
    expect(history[0]?.weightedMakerVolume.toFixed()).toBe("22.02");
    expect(history[0]?.weightedTakerVolume.toFixed()).toBe("22.03");
  });
});
