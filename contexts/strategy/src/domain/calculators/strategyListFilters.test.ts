import { describe, expect, it } from "vitest";

import type { StrategyListItem } from "../../application/authoring";
import {
  ALL_BOTS,
  botFilterOptions,
  dormantPausedCount,
  effectiveBotFilter,
  matchesBot,
  matchesRun,
  runFilterCounts,
} from "./strategyListFilters";

type Item = Pick<StrategyListItem, "bot" | "templateId" | "activeRuns">;

const run = (status: "running" | "paused", pauseReason: string | null = null) =>
  ({ deployment: { status, pauseReason } }) as unknown as StrategyListItem["activeRuns"][number];

const BOT_A = { botId: "a", threadId: "t1" };
const items: Item[] = [
  { bot: BOT_A, templateId: null, activeRuns: [run("running")] },
  { bot: BOT_A, templateId: null, activeRuns: [] },
  { bot: { botId: "b", threadId: "t2" }, templateId: null, activeRuns: [run("paused", "dormant")] },
  { bot: null, templateId: "rsi-reversion", activeRuns: [] },
  { bot: null, templateId: null, activeRuns: [run("paused", "user")] },
];

describe("策略列表筛选", () => {
  it("Bot 菜单：全部 + 出现过的 Bot（按首次出现）+ 模板建的，各带条数", () => {
    expect(botFilterOptions(items)).toEqual([
      { filter: ALL_BOTS, count: 5 },
      { filter: { kind: "bot", botId: "a" }, count: 2 },
      { filter: { kind: "bot", botId: "b" }, count: 1 },
      { filter: { kind: "template" }, count: 1 },
    ]);
    expect(botFilterOptions(items.slice(0, 2))).toHaveLength(2);
  });

  it("Running = 有活跃部署（含暂停中）；Not running = 没有", () => {
    expect(runFilterCounts(items)).toEqual({ all: 5, running: 3, idle: 2 });
    expect(items.filter((item) => matchesRun(item, "running"))).toHaveLength(3);
    expect(
      items.filter(
        (item) => matchesBot(item, { kind: "bot", botId: "a" }) && matchesRun(item, "idle"),
      ),
    ).toHaveLength(1);
  });

  it("筛到的 Bot 不在列表里了 → 回到全部", () => {
    expect(effectiveBotFilter(items, { kind: "bot", botId: "a" })).toEqual({
      kind: "bot",
      botId: "a",
    });
    expect(effectiveBotFilter(items, { kind: "bot", botId: "gone" })).toEqual(ALL_BOTS);
  });

  it("休眠暂停的模拟部署数（别的原因暂停的不算）", () => {
    expect(dormantPausedCount(items)).toBe(1);
  });
});
