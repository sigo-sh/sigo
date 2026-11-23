import { describe, expect, it } from "vitest";

import type { VenueExecution } from "../../entities/venueExecution";
import { submittedExecutionOf, tradingUsageOf, usageWindowStart } from "./tradingUsage";

const NOW = new Date("2026-10-31T00:00:30.000Z");

describe("tradingUsageOf", () => {
  it("当日（UTC）累计：每次提交算一个 action；notional 只算没被拒的（结果未知按已成交保守计）", () => {
    expect(
      tradingUsageOf(
        [
          {
            submittedAt: "2026-10-31T00:00:01.000Z",
            actions: 1,
            notionalUsd: "100.5",
            rejected: false,
          },
          {
            submittedAt: "2026-10-31T00:00:10.000Z",
            actions: 1,
            notionalUsd: "40",
            rejected: true,
          },
          {
            submittedAt: "2026-10-31T00:00:20.000Z",
            actions: 1,
            notionalUsd: "0.25",
            rejected: false,
          },
        ],
        NOW,
      ),
    ).toEqual({ dailyNotionalUsd: "100.75", dailyActions: 3, minuteActions: 3 });
  });

  it("每分钟窗口跨 UTC 零点：昨天最后 60 s 的提交算进分钟、不算进当日", () => {
    expect(
      tradingUsageOf(
        [
          {
            submittedAt: "2026-10-30T23:59:40.000Z",
            actions: 1,
            notionalUsd: "10",
            rejected: false,
          },
          {
            submittedAt: "2026-10-30T23:59:00.000Z",
            actions: 1,
            notionalUsd: "10",
            rejected: false,
          },
        ],
        NOW,
      ),
    ).toEqual({ dailyNotionalUsd: "0", dailyActions: 0, minuteActions: 1 });
  });

  it("撤单一次提交可含多个 L1 action（cancel + 每个 TWAP 一个 twapCancel），按 action 数计（SIGLA-1836）", () => {
    expect(
      tradingUsageOf(
        [
          {
            submittedAt: "2026-10-31T00:00:01.000Z",
            actions: 3,
            notionalUsd: "0",
            rejected: false,
          },
          {
            submittedAt: "2026-10-31T00:00:02.000Z",
            actions: 1,
            notionalUsd: "20",
            rejected: false,
          },
        ],
        NOW,
      ),
    ).toEqual({ dailyNotionalUsd: "20", dailyActions: 4, minuteActions: 4 });
  });

  it("查询起点取当日零点与 60 s 前的较早者", () => {
    expect(usageWindowStart(NOW).toISOString()).toBe("2026-10-30T23:59:30.000Z");
    expect(usageWindowStart(new Date("2026-10-31T12:00:00.000Z")).toISOString()).toBe(
      "2026-10-31T00:00:00.000Z",
    );
  });
});

describe("submittedExecutionOf：策略部署来源的只减仓写不计入用量（SIGLA-2042，spec §12 第 10 / 11 条）", () => {
  const row = (overrides: Partial<VenueExecution>): VenueExecution => ({
    clientOrderId: "0xc",
    approvalId: "a",
    leg: 0,
    botId: null,
    deploymentId: "dep-1",
    venue: "hl",
    network: "testnet",
    account: "0xmaster",
    status: "submitted",
    request: null,
    outcome: null,
    createdAt: "2026-10-31T00:00:01.000Z",
    updatedAt: "2026-10-31T00:00:01.000Z",
    submittedAt: "2026-10-31T00:00:01.000Z",
    ...overrides,
  });
  const order = (reduceOnly: boolean) => ({
    wire: { asset: 0, grouping: "na", legs: [{ reduceOnly }] },
    quote: { notionalUsd: "250" },
  });

  it("reduce-only 下单、撤单、仓位止盈止损：不占 action、不计名义", () => {
    expect(submittedExecutionOf(row({ request: order(true) }))).toBeNull();
    expect(
      submittedExecutionOf(row({ request: { kind: "cancel", targets: [], actions: 2 } })),
    ).toBeNull();
    expect(
      submittedExecutionOf(row({ request: { kind: "position_tpsl", actions: 2 } })),
    ).toBeNull();
  });

  it("策略的开仓与调杠杆照常计入（和 bot 的写合并成所有者的用量）", () => {
    expect(submittedExecutionOf(row({ request: order(false) }))).toMatchObject({
      actions: 1,
      notionalUsd: "250",
    });
    expect(submittedExecutionOf(row({ request: { kind: "leverage", actions: 1 } }))).toMatchObject({
      actions: 1,
      notionalUsd: "0",
    });
  });

  it("bot 自己的 reduce-only 与撤单照旧计入", () => {
    const bot = { botId: "b1", deploymentId: null };
    expect(submittedExecutionOf(row({ ...bot, request: order(true) }))).toMatchObject({
      actions: 1,
      notionalUsd: "250",
    });
    expect(
      submittedExecutionOf(row({ ...bot, request: { kind: "cancel", targets: [], actions: 2 } })),
    ).toMatchObject({ actions: 2 });
  });
});
