import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import type { ProbabilitySeries } from "@sigla/prediction";

import { probabilityScrubReadings, type ProbabilityScrubFormat } from "./probabilityScrubReadings";

vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/chart-scrub-layer/chartScrubMath")),
}));

const format: ProbabilityScrubFormat = {
  time: (t) => `t${t}`,
  chance: (probability) => `${probability.times(100).toFixed(0)}%`,
};

function line(tokenId: string, points: readonly [number, string][]): ProbabilitySeries {
  return {
    tokenId,
    label: tokenId,
    colorIndex: 0,
    points: points.map(([t, probability]) => ({ t, probability: new BigNumber(probability) })),
    latest: new BigNumber(points[points.length - 1]?.[1] ?? "0"),
  };
}

describe("probabilityScrubReadings", () => {
  it("时间戳取锚线（第一条）的采样点，索引空间随它", () => {
    const readings = probabilityScrubReadings(
      [
        line("a", [[100, "0.4"]]),
        line("b", [
          [100, "0.6"],
          [200, "0.7"],
        ]),
      ],
      format,
    );
    expect(readings.timestamps).toEqual(["t100"]);
    expect(readings.lines[1]?.chances).toEqual(["60%"]);
  });

  it("各腿时间戳差几秒时各取自己最近的点（实测 batch 响应会差 ~1s）", () => {
    const readings = probabilityScrubReadings(
      [
        line("a", [
          [100, "0.4"],
          [200, "0.5"],
        ]),
        line("b", [
          [101, "0.6"],
          [199, "0.7"],
        ]),
      ],
      format,
    );
    expect(readings.lines[0]?.chances).toEqual(["40%", "50%"]);
    expect(readings.lines[1]?.chances).toEqual(["60%", "70%"]);
    expect(readings.lines[1]?.probabilities).toEqual([0.6, 0.7]);
  });

  it("采样更稀的腿在锚线多个索引上重复读同一个点", () => {
    const readings = probabilityScrubReadings(
      [
        line("a", [
          [100, "0.4"],
          [150, "0.45"],
          [200, "0.5"],
        ]),
        line("b", [
          [100, "0.6"],
          [200, "0.7"],
        ]),
      ],
      format,
    );
    expect(readings.lines[1]?.chances).toEqual(["60%", "60%", "70%"]);
  });

  it("空 series → 空表；无采样点的线给空数组而不是假读数", () => {
    expect(probabilityScrubReadings([], format)).toEqual({ timestamps: [], lines: [] });
    const readings = probabilityScrubReadings([line("a", [[100, "0.4"]]), line("b", [])], format);
    expect(readings.lines[1]).toEqual({ chances: [], probabilities: [] });
  });
});
