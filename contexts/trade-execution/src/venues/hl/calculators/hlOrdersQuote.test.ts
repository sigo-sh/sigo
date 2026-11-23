import { describe, expect, it } from "vitest";

import { canonicalIntent } from "@sigla/approval-protocol";

import type { HlOrdersIntent, HlOrdersLeg } from "../protocol/hlOrdersProtocol";
import { legIntentOf, totalNotionalOf } from "./hlOrdersQuote";

const BTC: HlOrdersLeg = {
  coin: "BTC",
  label: "BTC",
  side: "buy",
  size: "0.001",
  notionalUsd: null,
  orderType: "limit",
  limitPx: "60000",
  tif: "Gtc",
  reduceOnly: false,
};
const ETH: HlOrdersLeg = { ...BTC, coin: "ETH", label: "ETH", size: "0.01", limitPx: "3000" };

const INTENT: HlOrdersIntent = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "order",
  marketType: "perp",
  orders: [BTC, ETH],
};

describe("legIntentOf", () => {
  it("第 i 笔 → 单笔意图：同网络 / 账户 / 市场类型，无 TP/SL、非平仓", () => {
    expect(legIntentOf(INTENT, 1)).toEqual({
      venue: "hl",
      network: "testnet",
      account: "0xabc",
      action: "order",
      marketType: "perp",
      ...ETH,
      tpTriggerPx: null,
      slTriggerPx: null,
      closeFraction: null,
    });
    expect(() => legIntentOf(INTENT, 2)).toThrow(RangeError);
  });
});

describe("totalNotionalOf", () => {
  it("逐笔 notional 精确相加（不经浮点）", () => {
    expect(totalNotionalOf([{ notionalUsd: "0.10" }, { notionalUsd: "0.20" }])).toBe("0.30");
    expect(totalNotionalOf([{ notionalUsd: "962.50" }, { notionalUsd: "1264.00" }])).toBe(
      "2226.50",
    );
  });
});

describe("批量意图的 intentHash（ADR-0260 §3）", () => {
  const canonical = (intent: HlOrdersIntent) =>
    canonicalIntent({ scope: "b1", kind: "venue_write", action: "hl__place_orders", intent });

  it("按入参顺序：换了笔序即新意图，同序同参即同一意图", () => {
    expect(canonical(INTENT)).toBe(canonical({ ...INTENT, orders: [{ ...BTC }, { ...ETH }] }));
    expect(canonical(INTENT)).not.toBe(canonical({ ...INTENT, orders: [ETH, BTC] }));
  });

  it("任一笔经济参数变了即新意图", () => {
    expect(canonical(INTENT)).not.toBe(
      canonical({ ...INTENT, orders: [BTC, { ...ETH, limitPx: "3001" }] }),
    );
  });
});
