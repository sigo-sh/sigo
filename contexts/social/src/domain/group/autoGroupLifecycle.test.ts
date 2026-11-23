import { describe, expect, it } from "vitest";

import { AUTO_GROUP_GRACE_MS, autoGroupLifecycleStep } from "./autoGroupLifecycle";
import {
  groupMarketTradable,
  recurringSeriesGroupKey,
  recurringSeriesMarkets,
  type GroupMarketUniverse,
} from "./groupMarketBinding";

const DAY = 86_400_000;
const T0 = Date.parse("2026-11-01T00:00:00.000Z");

/**
 * 夹具化 HL 元数据快照（形状同 `groupMarketUniverse` 的三 context 投影）：
 * - perp `OLD` 已下架（`universe[].isDelisted`）、spot `DEAD` 不是任何在架 pair 的 base；
 * - outcome 只出现在可交易投影里，结算后（question 全部 `settledNamedOutcomes` / standalone 从 `outcomeMeta` 下架）
 *   就不在快照里——对账只看「还在不在」，不需要结算事件。
 * 协议事实：HL 没有上架 / 下架 / 结算推送，只能读快照（ADR-0280 Context）。
 */
const UNIVERSE: GroupMarketUniverse = {
  perps: [
    { coin: "BTC", tradable: true },
    { coin: "OLD", tradable: false },
  ],
  spotTokens: [
    {
      tokenId: "0x8f254b963e8468305d409b33aa137c67",
      index: 197,
      name: "UBTC",
      displayName: "BTC",
      tradable: true,
    },
    {
      tokenId: "0x2222222222222222222222222222222b",
      index: 401,
      name: "DEAD",
      displayName: "DEAD",
      tradable: false,
    },
  ],
  outcomes: [
    { outcomeId: 900, questionId: null, series: null, name: "Fed cut in Dec?", tradable: true },
    {
      outcomeId: 3001,
      questionId: null,
      series: { className: "priceBinary", underlying: "BTC", period: "1d" },
      name: "BTC above 84601 on Oct 4?",
      tradable: true,
    },
  ],
};

const asset = (input: Partial<Parameters<typeof autoGroupLifecycleStep>[0]> = {}) =>
  autoGroupLifecycleStep({
    canRevive: true,
    archivedAtMs: null,
    untradableSinceMs: null,
    anyTradable: false,
    hasBindings: true,
    nowMs: T0,
    ...input,
  });

const outcome = (input: Partial<Parameters<typeof autoGroupLifecycleStep>[0]> = {}) =>
  autoGroupLifecycleStep({
    canRevive: false,
    archivedAtMs: null,
    untradableSinceMs: null,
    anyTradable: false,
    hasBindings: true,
    nowMs: T0,
    ...input,
  });

describe("自动群生命周期状态机（ADR-0280 §5，SIGLA-2300）", () => {
  it("asset：全部绑定市场不可交易 → 记宽限起点，连续满 7 天才归档", () => {
    const started = asset();
    expect(started).toMatchObject({ archivedAtMs: null, untradableSinceMs: T0, changed: true });

    // 宽限期内重复观测：不改任何东西（幂等）。
    expect(asset({ untradableSinceMs: T0, nowMs: T0 + 3 * DAY })).toMatchObject({
      archivedAtMs: null,
      untradableSinceMs: T0,
      changed: false,
    });
    // 差 1 毫秒不归档。
    expect(asset({ untradableSinceMs: T0, nowMs: T0 + AUTO_GROUP_GRACE_MS - 1 }).archivedNow).toBe(
      false,
    );
    // 满 7 天归档。
    expect(asset({ untradableSinceMs: T0, nowMs: T0 + AUTO_GROUP_GRACE_MS })).toMatchObject({
      archivedAtMs: T0 + AUTO_GROUP_GRACE_MS,
      untradableSinceMs: null,
      changed: true,
      archivedNow: true,
    });
  });

  it("asset：宽限期内重新可交易 → 清掉宽限；归档后重新可交易 → 同一个群复活", () => {
    expect(asset({ untradableSinceMs: T0, anyTradable: true, nowMs: T0 + 2 * DAY })).toMatchObject({
      archivedAtMs: null,
      untradableSinceMs: null,
      changed: true,
      archivedNow: false,
      revivedNow: false,
    });
    expect(
      asset({ archivedAtMs: T0, untradableSinceMs: null, anyTradable: true, nowMs: T0 + 30 * DAY }),
    ).toMatchObject({
      archivedAtMs: null,
      untradableSinceMs: null,
      changed: true,
      revivedNow: true,
    });
    // 归档后仍不可交易：保持归档。
    expect(
      asset({
        archivedAtMs: T0,
        untradableSinceMs: null,
        anyTradable: false,
        nowMs: T0 + 30 * DAY,
      }),
    ).toMatchObject({ archivedAtMs: T0, changed: false });
  });

  it("outcome：结算（快照里已没有可交易选项）后 7 天赛后期再归档；归档即终态不复活", () => {
    const started = outcome();
    expect(started.untradableSinceMs).toBe(T0);
    expect(outcome({ untradableSinceMs: T0, nowMs: T0 + AUTO_GROUP_GRACE_MS })).toMatchObject({
      archivedNow: true,
    });
    // 归档时绑定已关闭（hasBindings = false）；即使快照里又出现同 id 的可交易市场，也不复活旧群（ADR-0280 §5）。
    expect(
      outcome({
        archivedAtMs: T0,
        anyTradable: true,
        hasBindings: false,
        nowMs: T0 + 30 * DAY,
      }),
    ).toMatchObject({ archivedAtMs: T0, revivedNow: false, changed: false });
    expect(
      outcome({
        archivedAtMs: T0,
        anyTradable: true,
        hasBindings: true,
        nowMs: T0 + 30 * DAY,
      }).revivedNow,
    ).toBe(false);
  });

  it("recurring 系列：连续 7 天没有在架期才归档；新一期按系列群键补绑定", () => {
    // 系列群的全部绑定（上一期）已下架 → 与 question / standalone 同一条宽限。
    expect(outcome({ untradableSinceMs: T0, nowMs: T0 + AUTO_GROUP_GRACE_MS }).archivedNow).toBe(
      true,
    );
    // 新一期在架 → 系列群有可交易绑定，复活同一个群。
    expect(
      outcome({ archivedAtMs: T0, canRevive: true, anyTradable: true, nowMs: T0 + DAY }).revivedNow,
    ).toBe(true);
    expect(
      recurringSeriesGroupKey({ className: "priceBinary", underlying: "BTC", period: "1d" }),
    ).toBe("outcome:recurring:priceBinary:BTC:1d");
    expect(recurringSeriesMarkets(UNIVERSE)).toEqual([
      { groupKey: "outcome:recurring:priceBinary:BTC:1d", marketRef: "outcome:3001" },
    ]);
  });

  it("没有绑定的 active 群不推进（运营拆光绑定不是「全部不可交易」的判据）", () => {
    expect(asset({ hasBindings: false })).toMatchObject({
      archivedAtMs: null,
      untradableSinceMs: null,
      changed: false,
    });
  });
});

describe("绑定市场可交易判据（对账输入）", () => {
  it("perp / spot / outcome 各自按快照判；不在快照里与不可交易同义", () => {
    expect(groupMarketTradable(UNIVERSE, "perp:BTC")).toBe(true);
    expect(groupMarketTradable(UNIVERSE, "perp:OLD")).toBe(false);
    expect(groupMarketTradable(UNIVERSE, "perp:NOPE")).toBe(false);
    expect(groupMarketTradable(UNIVERSE, "spot:0x8f254b963e8468305d409b33aa137c67")).toBe(true);
    expect(groupMarketTradable(UNIVERSE, "spot:0x2222222222222222222222222222222b")).toBe(false);
    expect(groupMarketTradable(UNIVERSE, "outcome:900")).toBe(true);
    // 结算的 standalone 从 outcomeMeta 下架 → 快照里没有。
    expect(groupMarketTradable(UNIVERSE, "outcome:77")).toBe(false);
    expect(groupMarketTradable(UNIVERSE, "not-a-market")).toBe(false);
  });
});
