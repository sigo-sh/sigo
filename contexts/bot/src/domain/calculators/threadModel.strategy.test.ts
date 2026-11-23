import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { threadCardKey, threadCardsOf, type StrategyBacktestCard } from "@sigla/agent-tooling";

import { THREAD_CARDS } from "./__fixtures__/threadCardRegistry";

// 线程卡片 × 策略脚本（SIGLA-1876）：`run_backtest` 的 `strategy.backtest` 卡按 kind 解码（kind 管道见 threadModel.test.ts）。

function botMessage(parts: unknown[]): UIMessage {
  return { id: "m", role: "assistant", parts } as UIMessage;
}

describe("线程卡片 × strategy.backtest", () => {
  const backtest = {
    kind: "strategy.backtest",
    backtestId: "11111111-1111-4111-8111-111111111111",
    strategyId: "22222222-2222-4222-8222-222222222222",
    strategyName: "BTC RSI dip",
    versionNumber: 3,
    coin: "BTC",
    interval: "4h",
    leverage: 2,
    from: "2025-01-01T00:00:00.000Z",
    to: "2025-04-01T00:00:00.000Z",
    truncated: false,
    status: "completed",
    totalReturnPct: "12.4000",
    maxDrawdownPct: "8.2000",
    winRatePct: "55.0000",
    tradeCount: 18,
    buyAndHoldReturnPct: "9.1000",
    liquidations: 0,
    equity: ["10000", "10420.5", "11240"],
    error: null,
  };
  const failedBacktest = {
    ...backtest,
    backtestId: "33333333-3333-4333-8333-333333333333",
    status: "failed",
    totalReturnPct: null,
    maxDrawdownPct: null,
    winRatePct: null,
    tradeCount: null,
    buyAndHoldReturnPct: null,
    liquidations: null,
    equity: [],
    error: { code: "script_error", line: 4, column: 7 },
  };

  it("strategy.backtest 按 kind 解码（SIGLA-1876）：成功 / 失败两种形状，同一条回测（复用）只留一张，坏形状走兜底卡", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-run_backtest",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: { backtest: {}, cards: [{ ...backtest, href: "x" }] },
        },
        {
          type: "tool-run_backtest",
          toolCallId: "c2",
          state: "output-available",
          input: {},
          output: { backtest: {}, cards: [backtest] },
        },
        {
          type: "tool-run_backtest",
          toolCallId: "c3",
          state: "output-available",
          input: {},
          output: {
            cards: [
              failedBacktest,
              { ...backtest, backtestId: "x", interval: "3m" },
              { ...backtest, backtestId: "y", equity: ["1", 2] },
            ],
          },
        },
        {
          type: "tool-save_strategy_version",
          toolCallId: "c4",
          state: "output-available",
          input: {},
          output: { strategy: {}, version: {} },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      backtest,
      failedBacktest,
      { kind: "unknown", cardKind: "strategy.backtest", tool: "run_backtest" },
    ]);
    expect(threadCardKey(backtest as StrategyBacktestCard, THREAD_CARDS.kinds)).toBe(
      "strategy.backtest:11111111-1111-4111-8111-111111111111",
    );
  });
});
