import { describe, expect, it } from "vitest";

import type { HlModifyIntent } from "../protocol/hlModifyProtocol";
import {
  classifyModified,
  limitWouldCross,
  quoteModify,
  snapshotModify,
  type ModifyCandidate,
  type ModifyMarket,
} from "./hlModify";

// 形状与数值取自 testnet 实测（docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md）：ETH perp asset 4、szDecimals 4、mark 2237。

const CLOID = "0xabababababababab000001a191b1aa89";

const LIMIT: ModifyCandidate = {
  oid: 64163166401,
  cloid: CLOID,
  marketType: "perp",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  side: "buy",
  orderType: "Limit",
  isTrigger: false,
  reduceOnly: false,
  isPositionTpsl: false,
  limitPx: "1789.3",
  sz: "0.0112",
  triggerPx: "0.0",
};
const STOP: ModifyCandidate = {
  ...LIMIT,
  oid: 64163174331,
  cloid: null,
  side: "sell",
  orderType: "Stop Market",
  isTrigger: true,
  reduceOnly: true,
  limitPx: "1711.2",
  triggerPx: "1901.4",
};
const WHOLE_TP: ModifyCandidate = {
  ...STOP,
  oid: 64163269155,
  orderType: "Take Profit Market",
  isPositionTpsl: true,
  sz: "0.0",
  limitPx: "2214.5",
  triggerPx: "2460.6",
};
const TRAILING: ModifyCandidate = {
  ...STOP,
  oid: 64162982206,
  orderType: "Trailing Stop Market",
};

const MARKETS = new Map<string, ModifyMarket>([
  ["ETH", { szDecimals: 4, markPx: "2237", leverage: 20, bestBid: null, bestAsk: null }],
]);

function intentOf(targets: HlModifyIntent["targets"]): HlModifyIntent {
  return { venue: "hl", network: "testnet", account: "0xabc", action: "modify", targets };
}

describe("snapshotModify", () => {
  it("按 oid / cloid 点名 → 原单快照 + 要改的值，按 oid 升序", () => {
    const snapshot = snapshotModify(
      [LIMIT, STOP],
      [
        { oid: STOP.oid, triggerPx: "1878.7" },
        { cloid: CLOID.toUpperCase().replace("0X", "0x"), limitPx: "1744.5" },
      ],
    );
    expect(snapshot.ok && snapshot.targets.map((t) => [t.oid, t.kind, t.to])).toEqual([
      [LIMIT.oid, "limit", { limitPx: "1744.5", size: null, triggerPx: null }],
      [STOP.oid, "trigger", { limitPx: null, size: null, triggerPx: "1878.7" }],
    ]);
  });

  it("不在挂单里 → order_not_open 列出全部缺的", () => {
    expect(
      snapshotModify(
        [LIMIT],
        [
          { oid: 1, limitPx: "1" },
          { cloid: "0x" + "00".repeat(16), size: "1" },
        ],
      ),
    ).toEqual({
      ok: false,
      error: "order_not_open",
      missing: ["oid 1", `cloid 0x${"00".repeat(16)}`],
    });
  });

  it("trailing 不能改（实测 Attempted to modify to invalid new order）；整仓 TP/SL 不能改数量；市价 TP/SL 不能改限价", () => {
    for (const [candidate, pick] of [
      [TRAILING, { oid: TRAILING.oid, triggerPx: "2000" }],
      [WHOLE_TP, { oid: WHOLE_TP.oid, size: "0.01" }],
      [STOP, { oid: STOP.oid, limitPx: "1700" }],
      [LIMIT, { oid: LIMIT.oid, triggerPx: "1700" }],
    ] as const)
      expect(snapshotModify([candidate], [pick])).toMatchObject({
        ok: false,
        error: "order_not_modifiable",
      });
  });
});

describe("quoteModify", () => {
  const cloids = new Map<number, `0x${string}`>([
    [LIMIT.oid, CLOID],
    [STOP.oid, "0x11111111111111111111111111111111"],
    [WHOLE_TP.oid, "0x22222222222222222222222222222222"],
  ]);

  it("限价改价：沿用此刻剩余量、带原 cloid、照发 Gtc；只改价 notional 增量为 0", () => {
    const snapshot = snapshotModify([LIMIT], [{ oid: LIMIT.oid, limitPx: "1744.5" }]);
    if (!snapshot.ok) throw new Error("snapshot");
    const result = quoteModify(
      intentOf(snapshot.targets),
      new Map([[LIMIT.oid, "0.0112"]]),
      MARKETS,
      cloids,
      "t",
    );
    expect(result.ok && result.wire).toEqual([
      {
        oid: LIMIT.oid,
        order: {
          a: 4,
          b: true,
          p: "1744.5",
          s: "0.0112",
          r: false,
          t: { limit: { tif: "Gtc" } },
          c: CLOID,
        },
      },
    ]);
    expect(result.ok && result.quote).toMatchObject({
      addedNotionalUsd: "0.00",
      maxOrderNotionalUsd: "19.54",
      leverage: 20,
    });
  });

  it("部分成交后没改数量：按现剩余量下，不把已成交部分挂回去；加量算增量", () => {
    const snapshot = snapshotModify([LIMIT], [{ oid: LIMIT.oid, limitPx: "1789.3" }]);
    if (!snapshot.ok) throw new Error("snapshot");
    const partial = quoteModify(
      intentOf(snapshot.targets),
      new Map([[LIMIT.oid, "0.005"]]),
      MARKETS,
      cloids,
      "t",
    );
    expect(partial.ok && partial.wire[0]!.order.s).toBe("0.005");
    const grown = snapshotModify([LIMIT], [{ oid: LIMIT.oid, size: "0.0224" }]);
    if (!grown.ok) throw new Error("snapshot");
    const result = quoteModify(
      intentOf(grown.targets),
      new Map([[LIMIT.oid, "0.0112"]]),
      MARKETS,
      cloids,
      "t",
    );
    // 0.0224 × 1789.3 − 0.0112 × 1789.3 = 20.04
    expect(result.ok && result.quote.addedNotionalUsd).toBe("20.04");
  });

  it("市价止损改触发价：保护价按原单比例跟着挪（1711.2 / 1901.4 ≈ 0.9），reduce-only 不吃额度", () => {
    const snapshot = snapshotModify([STOP], [{ oid: STOP.oid, triggerPx: "1878.7" }]);
    if (!snapshot.ok) throw new Error("snapshot");
    const result = quoteModify(
      intentOf(snapshot.targets),
      new Map([[STOP.oid, "0.0112"]]),
      MARKETS,
      cloids,
      "t",
    );
    expect(result.ok && result.wire[0]!.order).toMatchObject({
      // 1878.7 × 1711.2 / 1901.4 = 1690.77…，卖单向上取到 5 位有效数字
      p: "1690.8",
      t: { trigger: { isMarket: true, triggerPx: "1878.7", tpsl: "sl" } },
    });
    expect(result.ok && result.quote.addedNotionalUsd).toBe("0.00");
  });

  it('整仓 TP 改触发价：数量恒 "0"（实测仍是 isPositionTpsl）', () => {
    const snapshot = snapshotModify([WHOLE_TP], [{ oid: WHOLE_TP.oid, triggerPx: "2908" }]);
    if (!snapshot.ok) throw new Error("snapshot");
    const result = quoteModify(intentOf(snapshot.targets), new Map(), MARKETS, cloids, "t");
    expect(result.ok && result.wire[0]!.order).toMatchObject({
      s: "0",
      t: { trigger: { triggerPx: "2908" } },
    });
    expect(result.ok && result.quote.rows[0]!.notionalUsd).toBeNull();
  });

  it("新价会立即成交（实测：原单被撤、新单被 post-only 拒）/ 新触发价会立即触发 → price_would_cross", () => {
    const buy = snapshotModify([LIMIT], [{ oid: LIMIT.oid, limitPx: "2281.7" }]);
    const stop = snapshotModify([STOP], [{ oid: STOP.oid, triggerPx: "2240" }]);
    if (!buy.ok || !stop.ok) throw new Error("snapshot");
    expect(quoteModify(intentOf(buy.targets), new Map(), MARKETS, cloids, "t")).toMatchObject({
      ok: false,
      error: "price_would_cross",
    });
    expect(quoteModify(intentOf(stop.targets), new Map(), MARKETS, cloids, "t")).toMatchObject({
      ok: false,
      error: "price_would_cross",
    });
  });
});

describe("limitWouldCross", () => {
  it("有盘口按最优价判（买单低于 mark 但够到卖一也算成交）；没盘口按 mark", () => {
    const market = { markPx: "2237", bestBid: "2230", bestAsk: "2231" };
    expect(limitWouldCross("buy", "2231", market)).toBe("2231");
    expect(limitWouldCross("buy", "2230.9", market)).toBeNull();
    expect(limitWouldCross("sell", "2230", market)).toBe("2230");
    expect(limitWouldCross("sell", "2236", { markPx: "2237", bestBid: null, bestAsk: null })).toBe(
      "2237",
    );
  });
});

describe("classifyModified（实测逐笔回执）", () => {
  const AT = 1_793_445_709_000;

  it("resting 新 oid → modified", () => {
    expect(classifyModified(1, { kind: "placed", oid: 2 }, null, null, AT)).toMatchObject({
      status: "modified",
      newOid: 2,
    });
  });

  it("Cannot modify canceled or filled order → not_open（带原单状态）", () => {
    expect(
      classifyModified(
        1,
        { kind: "error", message: "Cannot modify canceled or filled order" },
        { status: "filled", statusTimestamp: AT - 5_000 },
        null,
        AT,
      ),
    ).toMatchObject({ status: "not_open", hlStatus: "filled" });
  });

  it("Error placing new order during modify → rejected_cancelled（原单已没了）", () => {
    expect(
      classifyModified(
        1,
        {
          kind: "error",
          message:
            "Error placing new order during modify: Post only order would have immediately matched, bbo was 2236.5@2236.6.",
        },
        { status: "canceled", statusTimestamp: AT + 200 },
        null,
        AT,
      ),
    ).toMatchObject({ status: "rejected_cancelled" });
  });

  it("新单被拒但原单还挂着 → rejected_kept", () => {
    expect(
      classifyModified(
        1,
        { kind: "error", message: "Insufficient margin" },
        { status: "open", statusTimestamp: 0 },
        null,
        AT,
      ),
    ).toMatchObject({ status: "rejected_kept" });
  });

  it("没有回执：原单提交后被撤 + 按 cloid 找到新单 → modified；什么都读不到 → unknown", () => {
    expect(
      classifyModified(1, null, { status: "canceled", statusTimestamp: AT + 10 }, 9, AT),
    ).toMatchObject({ status: "modified", newOid: 9 });
    expect(classifyModified(1, null, null, null, AT)).toMatchObject({ status: "unknown" });
  });
});
