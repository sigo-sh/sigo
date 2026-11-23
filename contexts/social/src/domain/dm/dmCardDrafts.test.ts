import { describe, expect, it } from "vitest";

import { botRunDmCardOf, marketDmCardOf, orderDmCardOf } from "./dmCardDrafts";

const now = "2026-11-20T00:00:00.000Z";

describe("dmCardDrafts", () => {
  it("订单卡：追单腿的 orderType 固定写 Chase，ref 为 oid 字符串", () => {
    const card = orderDmCardOf({
      oid: 42,
      coin: "BTC",
      displayName: "BTC-PERP",
      isBuy: true,
      directionLabel: "Open Long",
      orderType: "Limit",
      isChaseLeg: true,
      size: "1",
      originalSize: "1",
      limitPrice: "90000",
      triggerPrice: null,
      isTrigger: false,
      isTrailingStop: false,
      reduceOnly: false,
      closesEntirePosition: false,
      now,
    });
    expect(card.ref).toBe("42");
    expect(card.payload).toMatchObject({ kind: "order", orderType: "Chase", price: "90000" });
  });

  it("行情卡：ref 为 coin，字段原样搬运", () => {
    const card = marketDmCardOf({
      coin: "ETH",
      displayName: "ETH-PERP",
      markPrice: "3000",
      oraclePrice: "3001",
      change24hPct: "1.5",
      volume24hUsd: null,
      openInterestUsd: null,
      fundingRatePct: "0.01",
      now,
    });
    expect(card).toMatchObject({ kind: "market", ref: "ETH" });
    expect(card.payload).toMatchObject({ markPrice: "3000", volume24hUsd: null });
  });

  it("Bot run 卡：ref 为 runId", () => {
    const card = botRunDmCardOf({
      botId: "b",
      botName: "Bot",
      runId: "r1",
      title: "t",
      status: "done",
      model: null,
      startedAt: now,
      inputTokens: 1,
      outputTokens: 2,
      costUsd: null,
      now,
    });
    expect(card.ref).toBe("r1");
  });
});
