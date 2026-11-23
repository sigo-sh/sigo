import { describe, expect, it } from "vitest";

import type { BacktestRecord } from "@sigla/strategy";

import {
  backtestLine,
  equitySparkline,
  pnlTone,
  runStatus,
  signedPct,
  signedQuote,
} from "./strategyDisplay";

const DAY = 24 * 60 * 60 * 1000;

describe("收益展示", () => {
  it("带号金额：千分位 2 位小数，零不带号；百分比零记 +", () => {
    expect(signedQuote("1234.5")).toBe("+1,234.50");
    expect(signedQuote("-112")).toBe("-112.00");
    expect(signedQuote("0")).toBe("0.00");
    expect(signedPct("2.3149")).toBe("+2.31%");
    expect(signedPct("-1.12")).toBe("-1.12%");
    expect(signedPct("0")).toBe("+0.00%");
  });

  it("着色：正 long、负 short、零次要色", () => {
    expect(pnlTone("0.01")).toBe("text-long");
    expect(pnlTone("-3")).toBe("text-short");
    expect(pnlTone("0")).toBe("text-muted-foreground");
  });
});

describe("部署状态与回测一行", () => {
  it("运行中 / 暂停（带原因）/ 已停止", () => {
    expect(runStatus({ status: "running", pauseReason: null })).toEqual({ kind: "running" });
    expect(runStatus({ status: "paused", pauseReason: "dormant" })).toEqual({
      kind: "paused",
      reason: "dormant",
    });
    expect(runStatus({ status: "stopped", pauseReason: null })).toEqual({ kind: "stopped" });
  });

  it("完成的回测给收益、市场与跨度；失败的给错误码与源码位置", () => {
    const base = {
      config: { coin: "BTC", interval: "4h" },
      requestedRange: { from: 0, to: 365 * DAY },
    } as unknown as BacktestRecord;
    expect(
      backtestLine({
        ...base,
        outcome: { status: "completed", result: { summary: { totalReturnPct: "18.4200" } } },
      } as unknown as BacktestRecord),
    ).toEqual({
      kind: "completed",
      returnPct: "18.4200",
      coin: "BTC",
      interval: "4h",
      range: { from: 0, to: 365 * DAY },
    });
    expect(
      backtestLine({
        ...base,
        outcome: {
          status: "failed",
          error: { code: "runtime_error", location: { line: 14, column: 9 } },
        },
      } as unknown as BacktestRecord),
    ).toEqual({ kind: "failed", code: "runtime_error", line: 14, column: 9 });
  });
});

describe("迷你权益曲线", () => {
  const geometry = { width: 96, height: 28 };

  it("值域含初始资金；首点在左、末点在右；末点低于初始资金记 down", () => {
    const up = equitySparkline([{ equity: "100" }, { equity: "110" }], "100", geometry);
    expect(up).toEqual({ line: "M0.0 26.0 L96.0 2.0", base: "M0 26.0 H96", down: false });
    const down = equitySparkline([{ equity: "100" }, { equity: "90" }], "100", geometry);
    expect(down?.down).toBe(true);
    expect(down?.base).toBe("M0 2.0 H96");
  });

  it("不足两点不画；全平画中线", () => {
    expect(equitySparkline([{ equity: "100" }], "100", geometry)).toBeNull();
    expect(equitySparkline([{ equity: "5" }, { equity: "5" }], "5", geometry)?.line).toBe(
      "M0.0 14.0 L96.0 14.0",
    );
  });
});
