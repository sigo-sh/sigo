import { describe, expect, it } from "vitest";

import type { BacktestRecord } from "../../domain/entities/strategy";
import type { DeploymentRun, StrategyDetail } from "./performance";
import { strategySummary } from "./strategySummary";

// 对话里点策略卡看到的摘要（SIGLA-2189）：谁建的、是不是这段对话、几个版本、在跑的部署各自到哪一步、最新回测是哪个版本。

const HOUR = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 13, 10, 0); // 10:00 UTC，1h 的整点

function run(
  id: string,
  status: "running" | "paused" | "stopped",
  overrides: { versionId?: string; startedAt?: number; interval?: string } = {},
): DeploymentRun {
  return {
    deployment: {
      id,
      status,
      versionId: overrides.versionId ?? "v1",
      startedAt: overrides.startedAt ?? T0,
      config: { interval: overrides.interval ?? "1h" },
    },
  } as unknown as DeploymentRun;
}

function detail(overrides: Partial<Record<keyof StrategyDetail, unknown>> = {}): StrategyDetail {
  return {
    bot: null,
    versions: [
      { id: "v1", number: 1 },
      { id: "v2", number: 2 },
    ],
    deploymentRuns: [],
    ...overrides,
  } as unknown as StrategyDetail;
}

const backtest = (versionId: string) => ({ id: "bt1", versionId }) as unknown as BacktestRecord;

describe("strategySummary", () => {
  it("当前 Bot 在对话里建的 → inThisConversation，带版本数", () => {
    const summary = strategySummary(detail({ bot: { botId: "b1", threadId: "bot-b1" } }), null, {
      botId: "b1",
      now: T0,
    });
    expect(summary.createdBy).toEqual({ botId: "b1", inThisConversation: true });
    expect(summary.versionCount).toBe(2);
  });

  it("别的 Bot 建的、或这个 Bot 的 Routine 建的（没有对话）都不算这段对话", () => {
    const other = strategySummary(detail({ bot: { botId: "b2", threadId: "bot-b2" } }), null, {
      botId: "b1",
      now: T0,
    });
    expect(other.createdBy).toEqual({ botId: "b2", inThisConversation: false });
    const routine = strategySummary(detail({ bot: { botId: "b1", threadId: null } }), null, {
      botId: "b1",
      now: T0,
    });
    expect(routine.createdBy).toEqual({ botId: "b1", inThisConversation: false });
  });

  it("没有 Bot 出处（所有者自己建的 / 旧策略）→ createdBy 为 null", () => {
    expect(strategySummary(detail(), null, { botId: "b1", now: T0 }).createdBy).toBeNull();
  });

  it("只列在跑的部署（运行中 + 暂停中），保持输入顺序，带上版本号与暂停数", () => {
    const summary = strategySummary(
      detail({
        deploymentRuns: [
          run("d3", "running", { versionId: "v2" }),
          run("d2", "stopped"),
          run("d1", "paused"),
        ],
      }),
      null,
      { botId: "b1", now: T0 + 5 * HOUR },
    );
    expect(summary.activeRuns.map((item) => [item.run.deployment.id, item.versionNumber])).toEqual([
      ["d3", 2],
      ["d1", 1],
    ]);
    expect(summary.pausedCount).toBe(1);
  });

  it("版本找不到时版本号为 null，不崩", () => {
    const summary = strategySummary(
      detail({ deploymentRuns: [run("d1", "running", { versionId: "gone" })] }),
      backtest("gone"),
      { botId: "b1", now: T0 },
    );
    expect(summary.activeRuns[0]?.versionNumber).toBeNull();
    expect(summary.latestBacktestVersion).toBeNull();
  });

  it("最新回测是哪个版本；没有回测为 null", () => {
    expect(
      strategySummary(detail(), backtest("v2"), { botId: "b1", now: T0 }).latestBacktestVersion,
    ).toBe(2);
    expect(
      strategySummary(detail(), null, { botId: "b1", now: T0 }).latestBacktestVersion,
    ).toBeNull();
  });

  it("启动后还没收过一根 → awaitingFirstClose；到下一根收盘那一刻起就不算了", () => {
    const startedAt = T0 + 5 * 60 * 1000; // 10:05 启动，下一根 1h 在 11:00 收
    const input = detail({ deploymentRuns: [run("d1", "running", { startedAt })] });
    const before = strategySummary(input, null, { botId: "b1", now: T0 + HOUR - 1 });
    expect(before.activeRuns[0]?.awaitingFirstClose).toBe(true);
    const atClose = strategySummary(input, null, { botId: "b1", now: T0 + HOUR });
    expect(atClose.activeRuns[0]?.awaitingFirstClose).toBe(false);
  });

  it("按部署自己的周期算下一根收盘（4h 部署在 1h 整点还没收）", () => {
    const summary = strategySummary(
      detail({
        deploymentRuns: [run("d1", "running", { startedAt: T0 + 60_000, interval: "4h" })],
      }),
      null,
      { botId: "b1", now: T0 + HOUR },
    );
    // 10:01 启动的 4h 部署：下一根在 12:00 收，11:00 时还在等
    expect(summary.activeRuns[0]?.awaitingFirstClose).toBe(true);
  });
});
