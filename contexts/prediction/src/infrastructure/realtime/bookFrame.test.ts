import { describe, expect, it } from "vitest";

import { decodeBookMessage } from "./bookFrame";

const YES = "4394372887385518214471608448209527405727552777602031099972143344338178308080";
const NO = "112680630004798425069810935278212000865453267506345451433803052322987302357330";

describe("decodeBookMessage — 盘口深度帧解码", () => {
  it("book 帧 → 整本快照，档位序归一为最优价优先（复用 mapBook）", () => {
    // 线上真实序：bids 升 / asks 降（最优在末档）——见 ADR-0065 Addendum 4。
    const events = decodeBookMessage([
      {
        event_type: "book",
        asset_id: YES,
        timestamp: "1784217422077",
        hash: "ea5c37fd",
        bids: [
          { price: "0.001", size: "4336085.72" },
          { price: "0.581", size: "126756.38" },
        ],
        asks: [
          { price: "0.999", size: "8407258.52" },
          { price: "0.582", size: "20228.44" },
        ],
      },
    ]);
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.kind).toBe("snapshot");
    if (e.kind !== "snapshot") throw new Error("unreachable");
    expect(e.assetId).toBe(YES);
    expect(e.ladder.bids[0]!.price.toFixed(3)).toBe("0.581"); // 最优买，非线上首档 0.001
    expect(e.ladder.asks[0]!.price.toFixed(3)).toBe("0.582"); // 最优卖，非线上首档 0.999
    expect(e.ladder.timestampMs).toBe("1784217422077");
  });

  // 实测帧（2026-07-16）：只订阅 YES，却收到 asset_id = NO 的 change ⇒ price_change 是 market 级的。
  it("⚠️ price_change 是 market 级：一帧可携带两侧 token 的变更，须按 assetId 分组", () => {
    const events = decodeBookMessage([
      {
        event_type: "price_change",
        market: "0xcond",
        timestamp: "1784217426904",
        price_changes: [
          { asset_id: NO, price: "0.42", size: "1078738.09", side: "SELL", best_bid: "0.417" },
          { asset_id: YES, price: "0.58", size: "5", side: "BUY", best_bid: "0.581" },
          { asset_id: NO, price: "0.41", size: "0", side: "BUY", best_bid: "0.417" },
        ],
      },
    ]);
    expect(events).toHaveLength(2); // 两个 token 各一条，非三条
    const no = events.find((e) => e.assetId === NO)!;
    const yes = events.find((e) => e.assetId === YES)!;
    if (no.kind !== "delta" || yes.kind !== "delta") throw new Error("unreachable");
    expect(no.changes).toEqual([
      { price: "0.42", size: "1078738.09", side: "SELL" },
      { price: "0.41", size: "0", side: "BUY" }, // size 0 = 删档，原样透传给 domain reducer
    ]);
    expect(yes.changes).toEqual([{ price: "0.58", size: "5", side: "BUY" }]);
    expect(no.timestampMs).toBe("1784217426904"); // 竞态守卫用
  });

  it("last_trade_price 帧带 assetId ⇒ 计价方向自证（Last 的唯一可信源）", () => {
    // 实测帧（findings/04 §2.3 的 Spain #1）。timestamp 是取「两侧较新的那笔」的判据。
    const events = decodeBookMessage([
      {
        event_type: "last_trade_price",
        asset_id: YES,
        market: "0xcond",
        price: "0.583",
        size: "162.452829",
        side: "BUY",
        timestamp: "1784217430000",
      },
    ]);
    expect(events).toEqual([
      { kind: "trade", assetId: YES, price: "0.583", side: "BUY", timestampMs: "1784217430000" },
    ]);
  });

  it('成交帧缺 timestamp → 落 "0"（当最旧，不会冒充成较新的那笔顶掉真帧）', () => {
    const events = decodeBookMessage([
      { event_type: "last_trade_price", asset_id: YES, price: "0.583", side: "BUY" },
    ]);
    expect(events).toEqual([
      { kind: "trade", assetId: YES, price: "0.583", side: "BUY", timestampMs: "0" },
    ]);
  });

  it("本面不消费的 event_type → 忽略，不崩", () => {
    expect(decodeBookMessage([{ event_type: "tick_size_change", asset_id: YES }])).toEqual([]);
    expect(decodeBookMessage([{ event_type: "best_bid_ask", asset_id: YES }])).toEqual([]);
    expect(decodeBookMessage([{ event_type: "new_market" }])).toEqual([]);
  });

  it("malformed / 心跳 / 缺字段 → 空数组，不崩", () => {
    expect(decodeBookMessage("PONG")).toEqual([]);
    expect(decodeBookMessage(null)).toEqual([]);
    expect(decodeBookMessage(42)).toEqual([]);
    expect(decodeBookMessage([{ event_type: "book", bids: [], asks: [] }])).toEqual([]); // 缺 asset_id
    expect(decodeBookMessage([{ event_type: "price_change", price_changes: "nope" }])).toEqual([]);
    // 缺 side / price 的 change 被跳过，整帧不崩
    expect(
      decodeBookMessage([
        { event_type: "price_change", timestamp: "1", price_changes: [{ asset_id: YES }] },
      ]),
    ).toEqual([]);
  });

  it("单个对象（非数组）也归一化处理", () => {
    const events = decodeBookMessage({
      event_type: "last_trade_price",
      asset_id: YES,
      price: "0.5",
      side: "SELL",
    });
    expect(events).toHaveLength(1);
  });
});
