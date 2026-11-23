// @vitest-environment jsdom
import { useLayoutEffect, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import { act, cleanup, render } from "@/platform/i18n/renderWithI18n.fixture";

import type { PortfolioChartPoint } from "./displays";
import { PortfolioHistoryChart } from "./PortfolioHistoryChart";

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  const ActualResponsiveContainer = actual.ResponsiveContainer;
  return {
    ...actual,
    ResponsiveContainer: ({
      children,
      onResize,
    }: {
      readonly children: ReactElement;
      readonly onResize?: (width: number, height: number) => void;
    }) => {
      useLayoutEffect(() => onResize?.(640, 240), [onResize]);
      return (
        <ActualResponsiveContainer width={640} height={240}>
          {children}
        </ActualResponsiveContainer>
      );
    },
  };
});

function points(plotValues: readonly number[]): readonly PortfolioChartPoint[] {
  return plotValues.map((plotValue, index) => ({
    timestamp: Date.UTC(2026, 7, 18 + index),
    rawValue: String(plotValue),
    plotValue,
  }));
}

/** recharts 把刻度文案渲到独立 z-index layer，不是 `.recharts-yAxis` 的后代；X 轴隐藏，故全局选即 Y 轴刻度。 */
function tickTexts(container: HTMLElement): readonly string[] {
  return Array.from(container.querySelectorAll(".recharts-cartesian-axis-tick-value")).map(
    (tick) => tick.textContent ?? "",
  );
}

describe("PortfolioHistoryChart", () => {
  it("全平序列（min===max）不崩且刻度无重复", () => {
    const { container } = render(
      <PortfolioHistoryChart
        points={points([100, 100, 100])}
        color="var(--fill)"
        metric="value"
        range="day"
      />,
    );

    const ticks = tickTexts(container);
    expect(ticks.length).toBeGreaterThan(0);
    expect(new Set(ticks).size).toBe(ticks.length);
  });

  it("窄幅区间（小数差）取整后刻度不重复", () => {
    const { container } = render(
      <PortfolioHistoryChart
        points={points([100.1, 100.2, 100.3, 100.4])}
        color="var(--fill)"
        metric="value"
        range="day"
      />,
    );

    const ticks = tickTexts(container);
    expect(ticks.length).toBeGreaterThan(0);
    expect(new Set(ticks).size).toBe(ticks.length);
  });

  it("空序列不崩", () => {
    const { container } = render(
      <PortfolioHistoryChart points={[]} color="var(--fill)" metric="value" range="day" />,
    );

    expect(container.querySelector('[data-testid="portfolio-history-chart"]')).not.toBeNull();
  });

  describe("× Hide Balances（SIGLA-1254）", () => {
    afterEach(() => {
      cleanup();
      act(() => setHideBalances(false));
    });

    it("开时 Y 轴刻度印掩码而非数字", () => {
      act(() => setHideBalances(true));
      const { container } = render(
        <PortfolioHistoryChart
          points={points([100, 200, 300])}
          color="var(--fill)"
          metric="value"
          range="day"
        />,
      );

      const ticks = tickTexts(container);
      expect(ticks.length).toBeGreaterThan(0);
      expect(ticks.every((tick) => tick === BALANCE_MASK)).toBe(true);
    });
  });
});
