import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { AggregatedMarketFundingRate } from "@sigla/perps";
import { formatChartDate } from "@sigla/shared-kernel";

import { fundingChartGeometry } from "./fundingChartGeometry";
import { fundingScrubReadings, type FundingScrubFormat } from "./fundingScrubReadings";

/** 与 `FundingRateChart` 的 `formatPercent` 同形（本文件不测格式化本身，只测对齐与符号）。 */
const format: FundingScrubFormat = {
  time: (time) => `t${String(time)}`,
  rate: (value) => `${value.times(100).toFixed(4)}%`,
};

function row(time: number, funding: string, cumulative: string): AggregatedMarketFundingRate {
  return {
    time,
    fundingRate: new BigNumber(funding),
    cumulativeFundingRate: new BigNumber(cumulative),
  };
}

describe("fundingScrubReadings", () => {
  it.each([false, true])("预计算短日期表，withTime=%s，保留真实行序", (withTime) => {
    const times = [new Date(2026, 5, 10, 23, 30).getTime(), new Date(2026, 5, 11, 0, 5).getTime()];
    const readings = fundingScrubReadings(
      times.map((time) => row(time, "0.0001", "0.0001")),
      {
        ...format,
        time: (time) => formatChartDate(time, "en-US", { withTime }),
      },
    );
    expect(readings.timestamps).toEqual(
      withTime ? ["Jun 10, 23:30", "Jun 11, 00:05"] : ["Jun 10", "Jun 11"],
    );
  });

  it("两条序列各读自己的值，时间戳与行同序", () => {
    const readings = fundingScrubReadings(
      [row(1, "0.0001", "0.0001"), row(2, "-0.00005", "0.00005")],
      format,
    );

    expect(readings.timestamps).toEqual(["t1", "t2"]);
    expect(readings.funding.texts).toEqual(["0.0100%", "-0.0050%"]);
    expect(readings.cumulative.texts).toEqual(["0.0100%", "0.0050%"]);
    // 同一索引上费率为负、累计仍为正 —— 两条序列各判各的符号，不共享一个 tone。
    expect(readings.funding.isNegative).toEqual([false, true]);
    expect(readings.cumulative.isNegative).toEqual([false, false]);
  });

  it("符号判定与图上零轴逐点同侧（含 0 / -0 / 舍入到 0 的负值）", () => {
    const values = ["0.0003", "-0.0002", "0", "-0", "-0.0000001", "0.0000001"];
    const rows = values.map((value, index) => row(index, value, value));
    const readings = fundingScrubReadings(rows, format);
    const geometry = fundingChartGeometry(
      rows.map((entry) => entry.fundingRate.times(100).toNumber()),
      300,
      72,
    );

    expect(geometry.points).toHaveLength(values.length);
    geometry.points.forEach((point, index) => {
      const isNegative = readings.funding.isNegative[index];
      const text = readings.funding.texts[index] ?? "";
      // 零轴下方 ⇔ 判定为负 ⇔ 文案带负号：三者不许出现任何一组不同向。
      expect(isNegative).toBe(point.y > geometry.zeroY);
      expect(text.startsWith("-")).toBe(isNegative);
    });
  });

  it("单点行复制成两个索引（对齐几何把端点复制成两点）", () => {
    const readings = fundingScrubReadings([row(7, "-0.0001", "-0.0001")], format);

    expect(fundingChartGeometry([-0.01], 100, 72).points).toHaveLength(2);
    expect(readings.timestamps).toEqual(["t7", "t7"]);
    expect(readings.funding.texts).toEqual(["-0.0100%", "-0.0100%"]);
    expect(readings.funding.isNegative).toEqual([true, true]);
  });

  it("空行不生成读数", () => {
    const readings = fundingScrubReadings([], format);

    expect(readings.timestamps).toEqual([]);
    expect(readings.funding.texts).toEqual([]);
    expect(readings.cumulative.isNegative).toEqual([]);
  });
});
