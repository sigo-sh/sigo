import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomeProbabilityPoint } from "@sigla/outcome";

import {
  buildOutcomeDetailChartGeometry,
  OUTCOME_DETAIL_CHART_HEIGHT,
  type OutcomeDetailChartSeriesInput,
} from "./outcomeDetailChartGeometry";

const point = (t: number, probability: string): OutcomeProbabilityPoint => ({
  t,
  probability: new BigNumber(probability),
});

const line = (
  coin: string,
  points: ReadonlyArray<OutcomeProbabilityPoint>,
  selected = false,
): OutcomeDetailChartSeriesInput => ({
  coin,
  label: coin,
  color: "#5B8DEF",
  selected,
  points,
});

describe("buildOutcomeDetailChartGeometry", () => {
  it("无历史 → 无线无终点，只剩固定 25/50/75 网格", () => {
    const geometry = buildOutcomeDetailChartGeometry([line("#1", [])], 402);
    expect(geometry.series[0]?.path).toBe("");
    expect(geometry.series[0]?.endPoint).toBeNull();
    expect(geometry.series[0]?.value).toBeUndefined();
    expect(geometry.grid.map((g) => g.pct)).toEqual([25, 50, 75]);
  });

  it("阶梯折线 + 终点：x 按时间铺满实际绘制宽度（扣掉右侧胶囊区）", () => {
    const geometry = buildOutcomeDetailChartGeometry(
      [line("#1", [point(0, "0.5"), point(10, "0.75")])],
      402,
    );
    const series = geometry.series[0];
    expect(geometry.plotWidth).toBe(402 - 56);
    expect(series?.path).toBe("M0.0,87.0H346.0V47.5");
    expect(series?.endPoint?.x).toBe(346);
    expect(series?.value?.toString()).toBe("0.75");
  });

  it("y 轴固定 0~100%：0% 贴底、100% 贴顶、越界夹紧", () => {
    const geometry = buildOutcomeDetailChartGeometry(
      [
        line("#1", [point(0, "0"), point(10, "1")]),
        line("#2", [point(0, "1.2"), point(10, "-0.1")]),
      ],
      402,
    );
    expect(geometry.series[0]?.endPoint?.y).toBe(8);
    expect(geometry.series[1]?.endPoint?.y).toBe(166);
    expect(geometry.grid.map((g) => g.y)).toEqual(["126.5", "87.0", "47.5"]);
  });

  it("单点只画圆点、不拉假线", () => {
    const geometry = buildOutcomeDetailChartGeometry([line("#1", [point(0, "0.5")])], 402);
    expect(geometry.series[0]?.path).toBe("");
    expect(geometry.series[0]?.endPoint).not.toBeNull();
  });

  it("终点胶囊防重叠：线挤在一起时按顺序推开，且不越出图高", () => {
    const geometry = buildOutcomeDetailChartGeometry(
      [line("#1", [point(0, "0.5")]), line("#2", [point(0, "0.5")]), line("#3", [point(0, "0.5")])],
      402,
      OUTCOME_DETAIL_CHART_HEIGHT,
    );
    const tops = geometry.series.map((s) => s.labelTop);
    // 三个终点同 y：按 22 + 4 的步长依次排开，且都不超过 174 - 22。
    expect(tops[0]).toBeCloseTo(76, 5);
    expect(tops[1]).toBeCloseTo(102, 5);
    expect(tops[2]).toBeCloseTo(128, 5);
    expect(Math.max(...tops)).toBeLessThanOrEqual(OUTCOME_DETAIL_CHART_HEIGHT - 22);
  });

  it("终点贴近上缘时整体下移，所有胶囊仍在图内", () => {
    const geometry = buildOutcomeDetailChartGeometry(
      [line("#1", [point(0, "1")]), line("#2", [point(0, "0.98")]), line("#3", [point(0, "0.96")])],
      402,
      OUTCOME_DETAIL_CHART_HEIGHT,
    );
    const tops = geometry.series.map((s) => s.labelTop);
    expect(Math.min(...tops)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...tops)).toBeLessThanOrEqual(OUTCOME_DETAIL_CHART_HEIGHT - 22);
  });
});
