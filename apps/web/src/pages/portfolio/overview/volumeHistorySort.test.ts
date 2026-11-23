import { describe, expect, it } from "vitest";

import { projectDailyUserVolumeHistory } from "@sigla/perps/testing";

import {
  DEFAULT_VOLUME_HISTORY_SORT,
  nextVolumeHistorySort,
  sortVolumeHistory,
} from "./volumeHistorySort";

const HISTORY = projectDailyUserVolumeHistory(
  [
    { date: "2026-08-20", exchange: "30", userAdd: "5", userCross: "25" },
    { date: "2026-08-21", exchange: "10", userAdd: "9", userCross: "1" },
    { date: "2026-08-22", exchange: "20", userAdd: "1", userCross: "19" },
  ],
  new Date("2026-08-23T00:30:00.000Z"),
);

describe("sortVolumeHistory", () => {
  it("默认 Date desc，与 projectDailyUserVolumeHistory 的既有降序一致", () => {
    const sorted = sortVolumeHistory(HISTORY, DEFAULT_VOLUME_HISTORY_SORT);
    expect(sorted.map((row) => row.date)).toEqual(["2026-08-22", "2026-08-21", "2026-08-20"]);
  });

  it("Date asc 翻成升序", () => {
    const sorted = sortVolumeHistory(HISTORY, { key: "date", direction: "asc" });
    expect(sorted.map((row) => row.date)).toEqual(["2026-08-20", "2026-08-21", "2026-08-22"]);
  });

  it("数值列按 BigNumber 比较，不是字符串序", () => {
    const sorted = sortVolumeHistory(HISTORY, { key: "exchangeVolume", direction: "asc" });
    expect(sorted.map((row) => row.exchangeVolume.toFixed())).toEqual(["10", "20", "30"]);
  });

  it("weightedMakerVolume / weightedTakerVolume 各自独立排序", () => {
    const byMaker = sortVolumeHistory(HISTORY, {
      key: "weightedMakerVolume",
      direction: "desc",
    });
    expect(byMaker.map((row) => row.weightedMakerVolume.toFixed())).toEqual(["9", "5", "1"]);

    const byTaker = sortVolumeHistory(HISTORY, {
      key: "weightedTakerVolume",
      direction: "desc",
    });
    expect(byTaker.map((row) => row.weightedTakerVolume.toFixed())).toEqual(["25", "19", "1"]);
  });
});

describe("nextVolumeHistorySort", () => {
  it("点同一列翻向", () => {
    expect(nextVolumeHistorySort(DEFAULT_VOLUME_HISTORY_SORT, "date")).toEqual({
      key: "date",
      direction: "asc",
    });
  });

  it("点新列换列并从 asc 起", () => {
    expect(nextVolumeHistorySort(DEFAULT_VOLUME_HISTORY_SORT, "exchangeVolume")).toEqual({
      key: "exchangeVolume",
      direction: "asc",
    });
  });
});
