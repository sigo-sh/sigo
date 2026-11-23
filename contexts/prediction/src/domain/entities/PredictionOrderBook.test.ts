import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  applyPriceChanges,
  EMPTY_LADDER,
  newerTrade,
  projectOrderBook,
  selectedSideLastTrade,
  type BookPriceChange,
  type PredictionBookLadder,
  type TradeObservation,
} from "./PredictionOrderBook";

/** 建 ladder：入参按「最优价优先」给（= ACL 边界归一后的序）。 */
function ladder(
  bids: ReadonlyArray<[string, string]>,
  asks: ReadonlyArray<[string, string]>,
  timestampMs = "1000",
): PredictionBookLadder {
  const lv = (p: readonly [string, string]) => ({
    price: new BigNumber(p[0]),
    shares: new BigNumber(p[1]),
  });
  return { bids: bids.map(lv), asks: asks.map(lv), timestampMs };
}

describe("projectOrderBook — 可视投影", () => {
  // 数字取自 2026-07-16 官方前端实测（World Cup / Spain，asks 侧）：
  //   58.2¢ 19,453.04 $11,321.67 / 58.3¢ 31,828.37 $29,877.61 / 58.4¢ 13,138.51 $37,550.50
  // 逐档差恰为该档 price×shares ⇒ TOTAL = 从最优价起累计 notional。本用例即钉死该语义。
  it("TOTAL = 从最优价起累计 notional（非本档金额）——照官方实测数字", () => {
    const view = projectOrderBook(
      ladder(
        [],
        [
          ["0.582", "19453.04"],
          ["0.583", "31828.37"],
          ["0.584", "13138.51"],
        ],
      ),
      10,
    );
    const totals = view.asks.map((r) => r.total.toFixed(2));
    expect(totals).toEqual(["11321.67", "29877.61", "37550.50"]);
    // 反证：若按「本档金额」算，首档之外全都对不上。
    expect(view.asks[1]!.price.times(view.asks[1]!.shares).toFixed(2)).toBe("18555.94");
  });

  it("深度条分母 = 该侧【全量】notional，不是显示切片之和", () => {
    // 全量 3 档、只显示 2 档：分母须含被切掉的第 3 档。
    // 官方实测坐实此判据：`--total-ask-value`=16,669,019.89 而显示行 TOTAL 最大仅 2,832,207.25。
    const view = projectOrderBook(
      ladder(
        [],
        [
          ["0.50", "100"], // notional 50
          ["0.60", "100"], // notional 60
          ["0.70", "100"], // notional 70  ← 被 depth=2 切掉，但仍须进分母
        ],
      ),
      2,
    );
    // 全量分母 = 50+60+70 = 180；首档累计 50 → 50/180
    expect(view.asks).toHaveLength(2);
    expect(view.asks[0]!.depthRatio.toFixed(4)).toBe(new BigNumber(50).div(180).toFixed(4));
    expect(view.asks[1]!.depthRatio.toFixed(4)).toBe(new BigNumber(110).div(180).toFixed(4));
    // 若分母误取显示切片之和(110)，首档会是 0.4545——钉死不得如此。
    expect(view.asks[0]!.depthRatio.toFixed(4)).not.toBe("0.4545");
  });

  it("两侧分母各自独立，不共享 max（与 perps 的共享 maxTotal 不同）", () => {
    const view = projectOrderBook(
      ladder(
        [["0.40", "100"]], // bid 侧全量 notional = 40
        [["0.60", "1000"]], // ask 侧全量 notional = 600
      ),
      10,
    );
    // 各自除以自己那侧的总量 ⇒ 单档侧的占比恒为 1（而非 40/600）。
    expect(view.bids[0]!.depthRatio.toFixed(4)).toBe("1.0000");
    expect(view.asks[0]!.depthRatio.toFixed(4)).toBe("1.0000");
  });

  it("最优价取首档（ladder 已归一为最优价优先）+ spread = bestAsk − bestBid", () => {
    const view = projectOrderBook(
      ladder(
        [
          ["0.581", "1"],
          ["0.580", "1"],
        ],
        [
          ["0.582", "1"],
          ["0.583", "1"],
        ],
      ),
      10,
    );
    expect(view.bestBid!.toFixed(3)).toBe("0.581");
    expect(view.bestAsk!.toFixed(3)).toBe("0.582");
    expect(view.spread!.toFixed(3)).toBe("0.001");
  });

  it("空盘口 / 单侧空 → spread null（不臆造 0）、占比不除零", () => {
    expect(projectOrderBook(EMPTY_LADDER, 10).spread).toBeNull();
    const oneSided = projectOrderBook(ladder([["0.4", "10"]], []), 10);
    expect(oneSided.spread).toBeNull();
    expect(oneSided.bestAsk).toBeNull();
    expect(oneSided.bids[0]!.depthRatio.toFixed(2)).toBe("1.00");
  });
});

describe("applyPriceChanges — WS 增量维护 ladder", () => {
  const base = ladder(
    [
      ["0.58", "100"],
      ["0.57", "200"],
    ],
    [
      ["0.59", "300"],
      ["0.60", "400"],
    ],
    "1000",
  );

  it("BUY→买档 / SELL→卖档（官方 side 语义实测）", () => {
    const next = applyPriceChanges(
      base,
      [
        { price: "0.575", size: "50", side: "BUY" },
        { price: "0.595", size: "60", side: "SELL" },
      ],
      "2000",
    );
    expect(next.bids.map((l) => l.price.toFixed(3))).toEqual(["0.580", "0.575", "0.570"]);
    expect(next.asks.map((l) => l.price.toFixed(3))).toEqual(["0.590", "0.595", "0.600"]);
  });

  it("同价档整档替换（是覆盖，不是累加）", () => {
    const next = applyPriceChanges(base, [{ price: "0.58", size: "7", side: "BUY" }], "2000");
    expect(next.bids[0]!.shares.toFixed()).toBe("7");
    expect(next.bids).toHaveLength(2);
  });

  it("size=0 → 删档；删掉最优档后 bestBid 顺位下移", () => {
    const next = applyPriceChanges(base, [{ price: "0.58", size: "0", side: "BUY" }], "2000");
    expect(next.bids.map((l) => l.price.toFixed(2))).toEqual(["0.57"]);
    expect(projectOrderBook(next, 10).bestBid!.toFixed(2)).toBe("0.57");
  });

  it("插入后仍保持最优价优先（新档不是简单 append）", () => {
    const next = applyPriceChanges(base, [{ price: "0.99", size: "1", side: "BUY" }], "2000");
    expect(next.bids[0]!.price.toFixed(2)).toBe("0.99");
  });

  it("⚠️ 竞态：早于当前 ladder timestamp 的帧原样丢弃", () => {
    const stale = applyPriceChanges(base, [{ price: "0.58", size: "0", side: "BUY" }], "999");
    expect(stale).toBe(base); // 同一引用 = 未改动
    const fresh = applyPriceChanges(base, [{ price: "0.58", size: "0", side: "BUY" }], "1000");
    expect(fresh).not.toBe(base); // 同刻(>=)放行
  });

  it("空批次 / 空 ladder 不崩", () => {
    expect(applyPriceChanges(base, [], "2000").bids).toHaveLength(2);
    const changes: BookPriceChange[] = [{ price: "0.5", size: "1", side: "BUY" }];
    expect(applyPriceChanges(EMPTY_LADDER, changes, "1").bids).toHaveLength(1);
  });

  it("负数 size 当删档（防腐：不信任线上值）", () => {
    const next = applyPriceChanges(base, [{ price: "0.58", size: "-5", side: "BUY" }], "2000");
    expect(next.bids.map((l) => l.price.toFixed(2))).toEqual(["0.57"]);
  });
});

describe("selectedSideLastTrade —— Last 以所选侧计价", () => {
  const trade = (price: string, timestampMs: string) => ({
    price: new BigNumber(price),
    timestampMs,
  });

  it("只有本侧成交 → 直接用（帧的 assetId 已自证方向，无需换算）", () => {
    expect(selectedSideLastTrade(trade("0.583", "1000"), null)?.toFixed(3)).toBe("0.583");
  });

  it("只有对侧成交 → 取补数 1−p（同一笔成交 YES@p ≡ NO@1−p，CTF 精确）", () => {
    // 实测形态：60s 内 Spain 的 Yes 侧 3 条成交帧、No 侧 0 条 ⇒ NO tab 的 Last 只能来自对侧补数。
    expect(selectedSideLastTrade(null, trade("0.583", "1000"))?.toFixed(3)).toBe("0.417");
  });

  it("两侧都有 → 取【较新】的那笔（对侧较新则补数后再用）", () => {
    expect(selectedSideLastTrade(trade("0.583", "1000"), trade("0.590", "2000"))?.toFixed(3)).toBe(
      "0.410",
    );
    expect(selectedSideLastTrade(trade("0.583", "3000"), trade("0.590", "2000"))?.toFixed(3)).toBe(
      "0.583",
    );
  });

  it("同刻两笔 → 认本侧（本侧无需换算，是更直接的证据）", () => {
    expect(selectedSideLastTrade(trade("0.583", "1000"), trade("0.590", "1000"))?.toFixed(3)).toBe(
      "0.583",
    );
  });

  it("冷启动两侧皆无成交帧 → null（显 `—`，绝不拿 REST 那个方向不可知的字段填）", () => {
    expect(selectedSideLastTrade(null, null)).toBeNull();
  });
});

describe("newerTrade — 冷启动种子的时刻守卫", () => {
  const ws = (ms: string, price: string): TradeObservation => ({
    price: new BigNumber(price),
    timestampMs: ms,
  });

  it("种子严格更新 → 用种子（冷启动 WS 还没来）", () => {
    expect(
      newerTrade({
        wsFrame: ws("1784563000000", "0.40"),
        seed: ws("1784563611000", "0.45"),
      })?.price.toFixed(2),
    ).toBe("0.45");
  });

  it("WS 帧更新 → 用 WS（种子不得覆盖更新的 WS 帧）", () => {
    expect(
      newerTrade({
        wsFrame: ws("1784563900000", "0.52"),
        seed: ws("1784563611000", "0.45"),
      })?.price.toFixed(2),
    ).toBe("0.52");
  });

  it("⚠️ 同刻让 WS 赢——种子只有秒级精度，同刻判种子胜会顶掉真正更新的那一帧", () => {
    expect(
      newerTrade({
        wsFrame: ws("1784563611000", "0.52"),
        seed: ws("1784563611000", "0.45"),
      })?.price.toFixed(2),
    ).toBe("0.52");
  });

  it("只有一侧有值 → 用那一侧；两侧皆无 → null", () => {
    expect(newerTrade({ wsFrame: null, seed: ws("1784563611000", "0.45") })?.price.toFixed(2)).toBe(
      "0.45",
    );
    expect(newerTrade({ wsFrame: ws("1784563611000", "0.52"), seed: null })?.price.toFixed(2)).toBe(
      "0.52",
    );
    expect(newerTrade({ wsFrame: null, seed: null })).toBeNull();
  });
});
