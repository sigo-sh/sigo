import { describe, expect, it } from "vitest";

import type { StrategyListItem } from "@sigla/strategy";

import { botStrategyRows } from "./botStrategyRows";

// Bot 资料页的 Strategies 区（SIGLA-2190，稿 `mobile-bot-detail`）：这个 Bot 建的策略，实盘与模拟各自一行、不合计（Paper 是
// 模拟资金），没在跑的一行看最近一次回测；不再写归属 Bot（都是它建的）。

const run = (mode: "live" | "paper", status: "running" | "paused", startedAt: number) =>
  ({
    deployment: {
      mode,
      status,
      startedAt,
      config: { coin: mode === "live" ? "ETH" : "BTC", interval: mode === "live" ? "4h" : "1h" },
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
    bot: { botId: "b1", threadId: null },
    templateId: null,
    ...overrides,
  } as unknown as StrategyListItem;
}

describe("botStrategyRows", () => {
  it("同一个策略既有实盘又有模拟：拆成两行，各看各的合计与市场，不写归属", () => {
    const rows = botStrategyRows([
      item({
        performance: { live: totals("-1.37", "-27.4"), paper: totals("4.82", "482.1") },
        activeRuns: [
          run("live", "running", 30),
          run("paper", "paused", 10),
          run("paper", "running", 20),
        ],
      }),
    ]);

    expect(rows.map(({ scriptId, row }) => [scriptId, row.id])).toEqual([
      ["s1", "s1-live"],
      ["s1", "s1-paper"],
    ]);
    expect(rows[0]!.row).toMatchObject({
      name: "RSI swing",
      live: true,
      paper: false,
      origin: null,
      status: { kind: "running", running: 1, paused: 0, market: { coin: "ETH", interval: "4h" } },
      curve: ["1000", "1048.2"],
      value: { kind: "running", returnPct: "-1.37", netPnl: "-27.4" },
    });
    expect(rows[1]!.row).toMatchObject({
      live: false,
      paper: true,
      status: { kind: "running", running: 1, paused: 1, market: null },
      value: { kind: "running", returnPct: "4.82", netPnl: "482.1" },
    });
  });

  it("没在跑：一行，看最近一次回测；保留策略列表的顺序", () => {
    const rows = botStrategyRows([
      item({ script: { id: "s2", name: "ETH RSI dip", description: "", createdAt: 0 } }),
      item({
        performance: { live: null, paper: totals("1", "10") },
        activeRuns: [run("paper", "running", 5)],
      }),
    ]);

    expect(rows.map(({ row }) => row.id)).toEqual(["s2", "s1-paper"]);
    expect(rows[0]!.row).toMatchObject({
      origin: null,
      status: { kind: "idle" },
      value: { kind: "none" },
      curve: null,
    });
  });
});
