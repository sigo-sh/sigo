import { describe, expect, it } from "vitest";

import type { OrderBookSummaryDto } from "./bookDto";
import { mapBook } from "./mapBook";

/**
 * fixture 照 2026-07-16 实测的**真实线上序**（World Cup / Spain，tick 0.001）：
 * bids 价升序 → 最优买在末档；asks 价降序 → 最优卖在末档。
 * ⚠️ 官方文档称的是相反顺序（ADR-0065 Addendum 4）——别照文档改这个 fixture。
 */
const spainBook: OrderBookSummaryDto = {
  asset_id: "4394372887385518214471608448209527405727552777602031099972143344338178308080",
  timestamp: "1784217422077",
  hash: "ea5c37fdbafe134aa4134ae8637d61dd7c376637",
  tick_size: "0.001",
  last_trade_price: "0.581",
  bids: [
    { price: "0.001", size: "4336085.72" }, // 灰尘档（首档 = 最差价）
    { price: "0.580", size: "1105377.81" },
    { price: "0.581", size: "126756.38" }, // 末档 = 最优买
  ],
  asks: [
    { price: "0.999", size: "8407258.52" }, // 天价档（首档 = 最差价）
    { price: "0.583", size: "31828.37" },
    { price: "0.582", size: "20228.44" }, // 末档 = 最优卖
  ],
};

describe("mapBook — 协议档位序的 ACL 归一", () => {
  it("把线上序归一为【最优价优先】：bids 降序 / asks 升序", () => {
    const { ladder } = mapBook(spainBook);
    expect(ladder.bids.map((l) => l.price.toFixed(3))).toEqual(["0.581", "0.580", "0.001"]);
    expect(ladder.asks.map((l) => l.price.toFixed(3))).toEqual(["0.582", "0.583", "0.999"]);
  });

  it("⚠️ 回归闸：最优价必须是真最优，不得取线上首档", () => {
    const { ladder } = mapBook(spainBook);
    // 取线上 bids[0] 会得到灰尘价 0.001 / asks[0] 会得到天价 0.999，
    // 二者价差 0.998 会触发 observedProbability 的 10¢ 守卫 → 静默退化（正是已修的那个 bug）。
    expect(ladder.bids[0]!.price.toFixed(3)).toBe("0.581");
    expect(ladder.asks[0]!.price.toFixed(3)).toBe("0.582");
    expect(ladder.bids[0]!.price.toFixed(3)).not.toBe("0.001");
    expect(ladder.asks[0]!.price.toFixed(3)).not.toBe("0.999");
  });

  it("服务端换序也免疫（按价重排，不信任线上序）", () => {
    const shuffled: OrderBookSummaryDto = {
      ...spainBook,
      bids: [...spainBook.bids].reverse(),
      asks: [...spainBook.asks].reverse(),
    };
    const { ladder } = mapBook(shuffled);
    expect(ladder.bids[0]!.price.toFixed(3)).toBe("0.581");
    expect(ladder.asks[0]!.price.toFixed(3)).toBe("0.582");
  });

  it("顺带带回 tick + timestamp（tick 免打一次 /tick-size；timestamp 供竞态守卫）", () => {
    const mapped = mapBook(spainBook);
    expect(mapped.tickSize).toBe("0.001");
    expect(mapped.ladder.timestampMs).toBe("1784217422077");
    expect(mapped.assetId).toBe(spainBook.asset_id);
  });

  it("tick 缺省 → null（壳据此判限价不合法，绝不回退硬编码 0.01）", () => {
    const { tick_size: _omit, ...noTick } = spainBook;
    expect(mapBook(noTick).tickSize).toBeNull();
  });

  it("剔除零量档；malformed 价/量不炸（safeBN 归 0 后被剔）", () => {
    const dirty: OrderBookSummaryDto = {
      ...spainBook,
      bids: [
        { price: "0.5", size: "0" },
        { price: "0.4", size: "abc" },
        { price: "abc", size: "10" },
        { price: "0.3", size: "10" },
      ],
      asks: [],
    };
    const { ladder } = mapBook(dirty);
    expect(ladder.bids.map((l) => l.price.toFixed(1))).toEqual(["0.3"]);
    expect(ladder.asks).toEqual([]);
  });

  it("空/缺字段 → 空 ladder，不崩", () => {
    const empty = mapBook({});
    expect(empty.ladder.bids).toEqual([]);
    expect(empty.ladder.asks).toEqual([]);
    expect(empty.ladder.timestampMs).toBe("0");
    expect(empty.tickSize).toBeNull();
  });

  it("非字符串标量按 ACL 既有策略回退，不把错误类型泄漏进 domain", () => {
    const mapped = mapBook({
      ...spainBook,
      asset_id: 123,
      timestamp: 1784217422077,
      tick_size: 0.001,
    });

    expect(mapped.assetId).toBe("");
    expect(mapped.ladder.timestampMs).toBe("0");
    expect(mapped.tickSize).toBeNull();
  });

  it("非对象档位与非字符串 price/size 继续被过滤", () => {
    const mapped = mapBook({
      ...spainBook,
      bids: [null, 42, { price: 0.5, size: "10" }, { price: "0.4", size: 10 }],
      asks: [{ price: "0.6", size: "12" }],
    });

    expect(mapped.ladder.bids).toEqual([]);
    expect(mapped.ladder.asks.map((level) => level.price.toFixed(1))).toEqual(["0.6"]);
  });
});
