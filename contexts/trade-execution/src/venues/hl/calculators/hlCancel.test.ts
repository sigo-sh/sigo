import { describe, expect, it } from "vitest";

import type { HlCancelRow } from "../protocol/hlCancelProtocol";
import {
  classifyCancelledOrder,
  classifyCancelledTwap,
  describeCancelOutcomes,
  snapshotCancel,
  type Cancelable,
} from "./hlCancel";

const row = (id: number, label = "BTC"): HlCancelRow => ({
  kind: "order",
  id,
  marketType: "perp",
  label,
  side: "buy",
  orderType: "Limit",
  limitPx: "90000",
  triggerPx: null,
  size: "0.001",
  reduceOnly: false,
});

const order = (oid: number, coin = "BTC", cloid: string | null = null): Cancelable => ({
  target: { kind: "order", marketType: "perp", coin, asset: coin === "BTC" ? 0 : 1, oid },
  cloid,
  row: row(oid, coin),
});

const twap = (twapId: number): Cancelable => ({
  target: { kind: "twap", marketType: "perp", coin: "BTC", asset: 0, twapId },
  cloid: null,
  row: { ...row(twapId), kind: "twap", orderType: null, limitPx: null },
});

const BTC = new Set(["BTC"]);
const AS_OF = "2026-10-31T00:00:00.000Z";

describe("snapshotCancel", () => {
  it("all：展开成此刻挂单 + TWAP 的快照，挂单在前、各按 id 升序", () => {
    const snapshot = snapshotCancel(
      [order(30), twap(7), order(12, "ETH"), order(11)],
      { all: true, coins: null, marketType: null },
      AS_OF,
    );
    expect(snapshot).toMatchObject({ ok: true });
    if (!snapshot.ok) throw new Error("unreachable");
    expect(
      snapshot.targets.map((target) => [target.kind, "oid" in target ? target.oid : target.twapId]),
    ).toEqual([
      ["order", 11],
      ["order", 12],
      ["order", 30],
      ["twap", 7],
    ]);
    expect(snapshot.preview.rows.map((r) => r.id)).toEqual([11, 12, 30, 7]);
  });

  it("all 的快照语义：快照之后新挂的单不在 targets 里（批准时只撤快照里的）", () => {
    const before = [order(11), order(12)];
    const snapshot = snapshotCancel(before, { all: true, coins: null, marketType: null }, AS_OF);
    // 快照之后用户又挂了 oid 13：意图不变，执行只认 targets
    const after = [...before, order(13)];
    expect(after).toHaveLength(3);
    if (!snapshot.ok) throw new Error("unreachable");
    expect(snapshot.targets.map((target) => (target.kind === "order" ? target.oid : -1))).toEqual([
      11, 12,
    ]);
  });

  it("all + coin / marketType 过滤；过滤后为空 → no_open_orders", () => {
    const snapshot = snapshotCancel(
      [order(11), order(12, "ETH")],
      { all: true, coins: new Set(["ETH"]), marketType: "perp" },
      AS_OF,
    );
    expect(snapshot.ok && snapshot.targets.map((t) => t.coin)).toEqual(["ETH"]);
    expect(
      snapshotCancel([order(11)], { all: true, coins: null, marketType: "spot" }, AS_OF),
    ).toEqual({ ok: false, error: "no_open_orders" });
  });

  it("逐笔：按 oid / cloid / twapId 对上，重复点名只出一次、顺序与点名先后无关", () => {
    const cloid = "0x8000000000000000000000000000abcd";
    const open = [order(11), order(12, "BTC", cloid), twap(7)];
    const a = snapshotCancel(
      open,
      {
        all: false,
        picks: [
          { coins: BTC, twapId: 7 },
          { coins: BTC, cloid: cloid.toUpperCase().replace("0X", "0x") },
          { coins: BTC, oid: 11 },
          { coins: BTC, oid: 11 },
        ],
      },
      AS_OF,
    );
    const b = snapshotCancel(
      open,
      {
        all: false,
        picks: [
          { coins: BTC, oid: 11 },
          { coins: BTC, oid: 12 },
          { coins: BTC, twapId: 7 },
        ],
      },
      AS_OF,
    );
    expect(a.ok && a.targets).toEqual(b.ok && b.targets);
    expect(a.ok && a.targets).toHaveLength(3);
  });

  it("逐笔：任一项此刻不在挂单（或 coin 对不上）→ 整单不建，列出哪几项", () => {
    expect(
      snapshotCancel(
        [order(11)],
        {
          all: false,
          picks: [
            { coins: BTC, oid: 11 },
            { coins: BTC, oid: 99 },
            { coins: new Set(["ETH"]), oid: 11 },
          ],
        },
        AS_OF,
      ),
    ).toEqual({ ok: false, error: "order_not_open", missing: ["oid 99", "oid 11"] });
  });
});

describe("classifyCancelledOrder", () => {
  const SUBMITTED = 1_000_000;
  const read = (status: string, origSz: string, sz: string, statusTimestamp = SUBMITTED + 5) => ({
    status,
    origSz,
    sz,
    statusTimestamp,
  });

  it("这次撤掉的：区分有无部分成交", () => {
    expect(
      classifyCancelledOrder(1, { kind: "success" }, read("canceled", "1", "1"), SUBMITTED),
    ).toEqual({ kind: "order", id: 1, status: "cancelled", filledSize: "0", hlStatus: "canceled" });
    expect(
      classifyCancelledOrder(1, { kind: "success" }, read("canceled", "1", "0.4"), SUBMITTED),
    ).toMatchObject({ status: "cancelled", filledSize: "0.6" });
  });

  it("撤之前已全部成交 / 已被撤 / 已触发 / HL 自己撤的：各自区分", () => {
    const error = {
      kind: "error",
      message: "Order was never placed, already canceled, or filled.",
    } as const;
    expect(classifyCancelledOrder(1, error, read("filled", "1", "0"), SUBMITTED)).toMatchObject({
      status: "filled",
      filledSize: "1",
    });
    expect(
      classifyCancelledOrder(1, error, read("canceled", "1", "1", SUBMITTED - 50), SUBMITTED),
    ).toMatchObject({ status: "already_cancelled", hlStatus: "canceled" });
    expect(classifyCancelledOrder(1, error, read("triggered", "1", "1"), SUBMITTED)).toMatchObject({
      status: "triggered",
    });
    expect(
      classifyCancelledOrder(1, error, read("siblingFilledCanceled", "1", "1"), SUBMITTED),
    ).toMatchObject({ status: "already_cancelled", hlStatus: "siblingFilledCanceled" });
  });

  it("没有回执（结果未知 / 驱逐后回读）：按状态时刻是否在提交之后判是不是这次撤的", () => {
    expect(classifyCancelledOrder(1, null, read("canceled", "1", "1"), SUBMITTED)).toMatchObject({
      status: "cancelled",
    });
    expect(
      classifyCancelledOrder(1, null, read("canceled", "1", "1", SUBMITTED - 1), SUBMITTED),
    ).toMatchObject({ status: "already_cancelled" });
    expect(classifyCancelledOrder(1, null, read("open", "1", "1"), SUBMITTED)).toMatchObject({
      status: "still_open",
    });
    expect(classifyCancelledOrder(1, null, null, SUBMITTED)).toMatchObject({ status: "unknown" });
  });

  it("回读失败：回执 success 仍算撤掉（成交量未知），error 不猜", () => {
    expect(classifyCancelledOrder(1, { kind: "success" }, null, SUBMITTED)).toMatchObject({
      status: "cancelled",
      filledSize: null,
    });
    expect(
      classifyCancelledOrder(1, { kind: "error", message: "x" }, null, SUBMITTED),
    ).toMatchObject({ status: "unknown" });
  });
});

describe("classifyCancelledTwap", () => {
  const SUBMITTED = 2_000_000;
  it("terminated：回执定是不是这次撤的；finished = 已跑完；带累计成交量", () => {
    const terminated = { status: "terminated", timeMs: SUBMITTED, executedSize: "0.3" };
    expect(classifyCancelledTwap(7, { kind: "success" }, terminated, SUBMITTED)).toEqual({
      kind: "twap",
      id: 7,
      status: "cancelled",
      filledSize: "0.3",
      hlStatus: "terminated",
    });
    expect(
      classifyCancelledTwap(
        7,
        { kind: "error", message: "TWAP was never placed" },
        terminated,
        SUBMITTED,
      ),
    ).toMatchObject({ status: "already_cancelled" });
    expect(
      classifyCancelledTwap(
        7,
        { kind: "error", message: "x" },
        { ...terminated, status: "finished" },
        SUBMITTED,
      ),
    ).toMatchObject({ status: "filled" });
    expect(
      classifyCancelledTwap(7, null, { ...terminated, status: "activated" }, SUBMITTED),
    ).toMatchObject({ status: "still_open" });
  });
});

describe("describeCancelOutcomes", () => {
  it("计数各结论、单列部分成交", () => {
    expect(
      describeCancelOutcomes([
        { kind: "order", id: 1, status: "cancelled", filledSize: "0.5", hlStatus: "canceled" },
        { kind: "order", id: 2, status: "cancelled", filledSize: "0", hlStatus: "canceled" },
        { kind: "order", id: 3, status: "filled", filledSize: "1", hlStatus: "filled" },
      ]),
    ).toBe(
      "2 cancelled (1 after a partial fill), 1 had already filled. Per-order results are in targets.",
    );
  });
});
