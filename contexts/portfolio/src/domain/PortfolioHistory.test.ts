import { describe, expect, it } from "vitest";

import { safeBN } from "@sigla/shared-kernel";

import { summarizePortfolioHistory, type PortfolioHistorySnapshot } from "./PortfolioHistory";

describe("summarizePortfolioHistory", () => {
  it("计算最新权益、PNL、变化和最大回撤", () => {
    const snapshot: PortfolioHistorySnapshot = {
      range: "week",
      accountValueHistory: [
        { timestamp: 1, value: "100" },
        { timestamp: 2, value: "120" },
        { timestamp: 3, value: "90" },
        { timestamp: 4, value: "110" },
      ],
      pnlHistory: [
        { timestamp: 1, value: "10.5" },
        { timestamp: 2, value: "20" },
        { timestamp: 3, value: "-10" },
        { timestamp: 4, value: "10.5" },
      ],
      volumeUsdc: "1234.56",
    };

    expect(summarizePortfolioHistory(snapshot)).toEqual({
      latestAccountValueUsdc: "110",
      latestPnlUsdc: "10.5",
      accountValueChangeUsdc: "10",
      accountValueChangePct: "10",
      pnlChangeUsdc: "0",
      pnlChangePct: "0",
      maxDrawdownPct: "25",
      volumeUsdc: "1234.56",
    });
  });

  it("空历史和 NaN 字段不泄漏 NaN", () => {
    const snapshot: PortfolioHistorySnapshot = {
      range: "day",
      accountValueHistory: [{ timestamp: 1, value: "bad" }],
      pnlHistory: [],
      volumeUsdc: "bad",
    };

    expect(summarizePortfolioHistory(snapshot)).toEqual({
      latestAccountValueUsdc: "0",
      latestPnlUsdc: "0",
      accountValueChangeUsdc: "0",
      accountValueChangePct: "0",
      pnlChangeUsdc: "0",
      pnlChangePct: undefined,
      maxDrawdownPct: "0",
      volumeUsdc: "0",
    });
  });

  it("起点账户价值 ≤ 0（含 allTime 从零起步的账户）：区间盈亏百分比为 undefined，不印 '0'", () => {
    const snapshot: PortfolioHistorySnapshot = {
      range: "allTime",
      accountValueHistory: [
        { timestamp: 1, value: "0" },
        { timestamp: 2, value: "3082.46" },
      ],
      pnlHistory: [
        { timestamp: 1, value: "0" },
        { timestamp: 2, value: "3082.46" },
      ],
      volumeUsdc: "0",
    };

    const summary = summarizePortfolioHistory(snapshot);
    expect(summary.pnlChangeUsdc).toBe("3082.46");
    expect(summary.pnlChangePct).toBeUndefined();
  });

  it("单点序列：首尾同一点，区间盈亏为 0", () => {
    const snapshot: PortfolioHistorySnapshot = {
      range: "day",
      accountValueHistory: [{ timestamp: 1, value: "500" }],
      pnlHistory: [{ timestamp: 1, value: "12.34" }],
      volumeUsdc: "0",
    };

    const summary = summarizePortfolioHistory(snapshot);
    expect(summary.pnlChangeUsdc).toBe("0");
    expect(summary.pnlChangePct).toBe("0");
  });

  it("采样缺口退化：pnlHistory 为空时 latestPnlUsdc / pnlChange 退化为 0，不泄漏 NaN", () => {
    const snapshot: PortfolioHistorySnapshot = {
      range: "day",
      accountValueHistory: [
        { timestamp: 1, value: "200" },
        { timestamp: 2, value: "210" },
      ],
      pnlHistory: [],
      volumeUsdc: "0",
    };

    const summary = summarizePortfolioHistory(snapshot);
    expect(summary.latestPnlUsdc).toBe("0");
    expect(summary.pnlChangeUsdc).toBe("0");
    expect(summary.pnlChangePct).toBe("0");
  });

  it("区间盈亏：pnlHistory 首尾差 ÷ 起点账户价值，出入金已由 HL 端净调整", () => {
    const snapshot: PortfolioHistorySnapshot = {
      range: "day",
      accountValueHistory: [
        { timestamp: 1, value: "463.294236" },
        { timestamp: 2, value: "454.262275" },
      ],
      pnlHistory: [
        { timestamp: 1, value: "0.0" },
        { timestamp: 2, value: "-9.031961" },
      ],
      volumeUsdc: "0",
    };

    const summary = summarizePortfolioHistory(snapshot);
    expect(summary.pnlChangeUsdc).toBe("-9.031961");
    expect(summary.pnlChangePct).toBe(
      safeBN("-9.031961").dividedBy("463.294236").multipliedBy(100).toFixed(),
    );
  });

  it.each([
    "day",
    "week",
    "month",
    "allTime",
    "perpDay",
    "perpWeek",
    "perpMonth",
    "perpAllTime",
  ] as const)("%s 使用统一的 PnL 最大回撤公式", (range) => {
    const snapshot: PortfolioHistorySnapshot = {
      range,
      accountValueHistory: [
        { timestamp: 1, value: "200" },
        { timestamp: 2, value: "100" },
      ],
      pnlHistory: [
        { timestamp: 1, value: "20" },
        { timestamp: 2, value: "0" },
      ],
      volumeUsdc: "0",
    };

    expect(summarizePortfolioHistory(snapshot).maxDrawdownPct).toBe("10");
  });
});
