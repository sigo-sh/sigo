import { describe, expect, it } from "vitest";

import type { StrategyListItem } from "@sigla/strategy";

import { strategyRow } from "./strategyRows";

const run = (mode: "live" | "paper", status: "running" | "paused", startedAt: number) =>
  ({
    deployment: {
      mode,
      status,
      startedAt,
      config: { coin: mode === "live" ? "ETH" : "BTC", interval: "4h" },
    },
  }) as unknown as StrategyListItem["activeRuns"][number];

const totals = (returnPct: string, netPnl: string) => ({
  deployments: 1,
  capital: "1000",
  equity: "1000",
  netPnl,
  returnPct,
  todayPnl: "0",
  curve: [
    { time: 1, equity: "1000" },
    { time: 2, equity: "1048.2" },
  ],
});

function item(overrides: Partial<StrategyListItem>): StrategyListItem {
  return {
    script: { id: "s1", name: "RSI swing", description: "", createdAt: 0 },
    versionCount: 7,
    latestVersion: { number: 7, createdAt: 50 },
    deployments: [],
    liveDeployments: [],
    performance: { live: null, paper: null },
    activeRuns: [],
    latestBacktest: null,
    bot: null,
    templateId: null,
    ...overrides,
  } as unknown as StrategyListItem;
}

describe("strategyRow", () => {
  it("在跑：有实盘看实盘的合计；Live / Paper 徽标看有没有活跃部署；运行 / 暂停分开数；多个部署不写市场", () => {
    const row = strategyRow(
      item({
        performance: { live: totals("-1.37", "-27.4"), paper: totals("4.82", "482.1") },
        activeRuns: [
          run("paper", "paused", 30),
          run("live", "running", 20),
          run("paper", "running", 40),
        ],
        bot: { botId: "b1", threadId: "t1" },
      }),
    );
    expect(row).toMatchObject({
      live: true,
      paper: true,
      status: { kind: "running", running: 2, paused: 1, market: null },
      origin: { kind: "bot", bot: { botId: "b1" } },
      curve: ["1000", "1048.2"],
      value: { kind: "running", returnPct: "-1.37", netPnl: "-27.4" },
    });
  });

  it("只有一个模拟部署：看模拟的合计，状态句带它的市场", () => {
    const row = strategyRow(
      item({
        performance: { live: null, paper: totals("4.82", "482.1") },
        activeRuns: [run("paper", "running", 5)],
      }),
    );
    expect(row).toMatchObject({
      live: false,
      paper: true,
      status: { kind: "running", running: 1, paused: 0, market: { coin: "BTC", interval: "4h" } },
      value: { kind: "running", returnPct: "4.82" },
    });
  });

  it("没在跑：看最近一次回测（失败单列）；没有回测记 none；模板建的记模板 id", () => {
    const completed = {
      outcome: { status: "completed", result: { summary: { totalReturnPct: "9.84" } } },
    } as unknown as StrategyListItem["latestBacktest"];
    const failed = {
      outcome: { status: "failed" },
    } as unknown as StrategyListItem["latestBacktest"];
    expect(
      strategyRow(item({ latestBacktest: completed, templateId: "rsi-reversion" })),
    ).toMatchObject({
      status: { kind: "idle" },
      curve: null,
      origin: { kind: "template", templateId: "rsi-reversion" },
      value: { kind: "backtest", returnPct: "9.84" },
    });
    expect(strategyRow(item({ latestBacktest: failed })).value).toEqual({
      kind: "backtest-failed",
    });
    expect(strategyRow(item({})).value).toEqual({ kind: "none" });
    expect(strategyRow(item({})).origin).toBeNull();
  });
});
