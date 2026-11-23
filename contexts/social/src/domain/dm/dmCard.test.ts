import { describe, expect, it } from "vitest";

import { dmCardDerivedOf } from "../calculators/dmCardView";
import { dmCardPreviewOf, dmCardTargetOf, parseDmCard, type DmCardInput } from "./dmCard";

const SNAPSHOT = "2026-11-09T10:00:00.000Z";
const ULID = "01KS1G1A0000000000000000BX";

function position(overrides: Record<string, unknown> = {}): DmCardInput {
  return {
    kind: "position",
    ref: "BTC",
    payload: {
      kind: "position",
      snapshotAt: SNAPSHOT,
      coin: "BTC",
      displayName: "BTC-USD",
      isLong: true,
      leverage: 5,
      roePct: "5.1",
      entryPrice: "60000",
      markPrice: "63060",
      ...overrides,
    },
  } as DmCardInput;
}

function order(overrides: Record<string, unknown> = {}): DmCardInput {
  return {
    kind: "order",
    ref: "123",
    payload: {
      kind: "order",
      snapshotAt: SNAPSHOT,
      coin: "ETH",
      displayName: "ETH-USD",
      isBuy: true,
      directionLabel: "Long",
      orderType: "Limit",
      size: "2",
      originalSize: "2",
      price: "2500",
      triggerPrice: null,
      isTrigger: false,
      isTrailingStop: false,
      reduceOnly: false,
      closesEntirePosition: false,
      ...overrides,
    },
  } as DmCardInput;
}

function strategy(overrides: Record<string, unknown> = {}): DmCardInput {
  return {
    kind: "strategy",
    ref: ULID,
    payload: {
      kind: "strategy",
      snapshotAt: SNAPSHOT,
      publishedId: ULID,
      publishedAt: "2026-11-01T00:00:00.000Z",
      title: "EMA trend BTC 4h",
      summary: null,
      authorName: "alice",
      versionNumber: 3,
      backtestReturnPct: "12.5",
      backtestMaxDrawdownPct: "-4.2",
      backtestTrades: 41,
      unpublished: false,
      ...overrides,
    },
  } as DmCardInput;
}

function market(overrides: Record<string, unknown> = {}): DmCardInput {
  return {
    kind: "market",
    ref: "BTC",
    payload: {
      kind: "market",
      snapshotAt: SNAPSHOT,
      coin: "BTC",
      displayName: "BTC-USD",
      markPrice: "63060",
      oraclePrice: "63000",
      change24hPct: "2.1",
      volume24hUsd: "1200000",
      openInterestUsd: "900000",
      fundingRatePct: "0.001",
      ...overrides,
    },
  } as DmCardInput;
}

function botRun(overrides: Record<string, unknown> = {}): DmCardInput {
  return {
    kind: "bot_run",
    ref: "run_1",
    payload: {
      kind: "bot_run",
      snapshotAt: SNAPSHOT,
      botId: "bot_1",
      botName: "Trend bot",
      runId: "run_1",
      title: "Chat",
      status: "completed",
      model: "deepseek-v3",
      startedAt: "2026-11-09T09:59:00.000Z",
      inputTokens: 1200,
      outputTokens: 340,
      costUsd: "0.012",
      ...overrides,
    },
  } as DmCardInput;
}

describe("parseDmCard", () => {
  it("五种卡片都接受，并保留 kind / ref / 快照时刻", () => {
    for (const card of [position(), order(), strategy(), market(), botRun()]) {
      const parsed = parseDmCard(card.kind, card.ref, card.payload);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.card.kind).toBe(card.kind);
      expect(parsed.card.ref).toBe(card.ref);
      expect(parsed.card.payload.snapshotAt).toBe(SNAPSHOT);
    }
  });

  it("kind 与 payload.kind 不一致 / 未知 kind / 空 ref 一律 INVALID_CARD", () => {
    expect(parseDmCard("position", "BTC", { ...position().payload, kind: "market" })).toEqual({
      ok: false,
      error: "INVALID_CARD",
    });
    expect(parseDmCard("mystery", "x", { kind: "mystery", snapshotAt: SNAPSHOT })).toEqual({
      ok: false,
      error: "INVALID_CARD",
    });
    expect(parseDmCard("position", " ", position().payload)).toEqual({
      ok: false,
      error: "INVALID_CARD",
    });
  });

  it("金融字段必须是可解析的十进制串（NaN / 空串 / number 都拒）", () => {
    for (const value of ["abc", "", Number.POSITIVE_INFINITY, 63060]) {
      expect(parseDmCard("position", "BTC", position({ markPrice: value }).payload)).toEqual({
        ok: false,
        error: "INVALID_CARD",
      });
    }
    expect(parseDmCard("order", "1", order({ size: "NaN" }).payload).ok).toBe(false);
    expect(parseDmCard("market", "BTC", market({ markPrice: "1e" }).payload).ok).toBe(false);
  });

  it("快照时刻必须是 ISO instant", () => {
    expect(parseDmCard("market", "BTC", market({ snapshotAt: "yesterday" }).payload).ok).toBe(
      false,
    );
    expect(parseDmCard("market", "BTC", market({ snapshotAt: undefined }).payload).ok).toBe(false);
  });

  it("策略只能引用已发布快照：缺 publishedId / publishedAt 或 ID 非 ULID → CARD_NOT_PUBLISHED", () => {
    expect(parseDmCard("strategy", ULID, strategy({ publishedId: null }).payload)).toEqual({
      ok: false,
      error: "CARD_NOT_PUBLISHED",
    });
    expect(parseDmCard("strategy", ULID, strategy({ publishedId: "not-a-ulid" }).payload)).toEqual({
      ok: false,
      error: "CARD_NOT_PUBLISHED",
    });
    expect(parseDmCard("strategy", ULID, strategy({ publishedAt: null }).payload)).toEqual({
      ok: false,
      error: "CARD_NOT_PUBLISHED",
    });
  });

  it("超大载荷拒绝（4096 字节上限）", () => {
    const huge = strategy({ summary: "x".repeat(5000) });
    expect(parseDmCard("strategy", ULID, huge.payload)).toEqual({
      ok: false,
      error: "INVALID_CARD",
    });
  });
});

describe("dmCardPreviewOf / dmCardTargetOf", () => {
  it("列表摘要带类型与对象名", () => {
    expect(dmCardPreviewOf(parseOk(position()))).toBe("Position · BTC-USD");
    expect(dmCardPreviewOf(parseOk(order()))).toBe("Order · ETH-USD");
    expect(dmCardPreviewOf(parseOk(strategy()))).toBe("Strategy · EMA trend BTC 4h");
    expect(dmCardPreviewOf(parseOk(botRun()))).toBe("Bot Run · Trend bot");
    expect(dmCardPreviewOf(parseOk(market()))).toBe("Market · BTC-USD");
  });

  it("实时去向：仓位 / 订单 / 市场去交易页；Bot Run 带 bot + run；策略只带已发布快照 ID", () => {
    expect(dmCardTargetOf(parseOk(position()))).toEqual({ kind: "trade", coin: "BTC" });
    expect(dmCardTargetOf(parseOk(order()))).toEqual({ kind: "trade", coin: "ETH" });
    expect(dmCardTargetOf(parseOk(botRun()))).toEqual({
      kind: "bot_run",
      botId: "bot_1",
      runId: "run_1",
    });
    expect(dmCardTargetOf(parseOk(strategy()))).toEqual({
      kind: "strategy",
      publishedId: ULID,
    });
  });
});

describe("dmCardDerivedOf（派生归 calculator）", () => {
  it("订单名义价值 = size × price，全程 BigNumber", () => {
    expect(dmCardDerivedOf(parseOk(order())).notional).toBe("5000");
    expect(dmCardDerivedOf(parseOk(order({ price: "2500.5" }))).notional).toBe("5001");
    expect(dmCardDerivedOf(parseOk(order({ price: null }))).notional).toBeNull();
  });

  it("Bot Run 总 token = input + output；仓位 ROE 带符号", () => {
    expect(dmCardDerivedOf(parseOk(botRun())).totalTokens).toBe(1540);
    expect(dmCardDerivedOf(parseOk(position())).roeSignedPct).toBe("+5.1");
    expect(dmCardDerivedOf(parseOk(position({ roePct: "-2.3" }))).roeSignedPct).toBe("-2.3");
  });
});

function parseOk(input: DmCardInput) {
  const parsed = parseDmCard(input.kind, input.ref, input.payload);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.card;
}
