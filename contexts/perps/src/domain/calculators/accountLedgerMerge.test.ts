/**
 * accountLedgerMerge：userFills 追加流合并（mergeFills）——快照替换 / 增量去重前插 / 上限；
 * userFunding 并集合并（mergeFundings）——快照不替换 / time+coin 去重 / 时间倒序。
 */
import { describe, expect, it } from "vitest";

import type { UserFill, UserFunding } from "../entities/AccountDto";
import { mergeFills, mergeFundings } from "./accountLedgerMerge";

function fill(
  oid: number,
  time: number,
  px = "100",
  sz = "1",
  side: "buy" | "sell" = "buy",
  tid = oid,
): UserFill {
  return {
    oid,
    tid,
    coin: "ETH",
    side,
    px,
    sz,
    timestamp: time,
    fee: "0.1",
    closedPnl: "0",
    hash: "0xabc",
  };
}

describe("mergeFills", () => {
  it("isSnapshot=true 整体替换（丢弃旧 cache）", () => {
    const prev = [fill(1, 100), fill(2, 99)];
    const snap = [fill(3, 200)];
    expect(mergeFills(prev, snap, true)).toEqual(snap);
  });

  it("prev 为 undefined 时（首帧）按快照处理", () => {
    const snap = [fill(1, 100)];
    expect(mergeFills(undefined, snap, false)).toEqual(snap);
  });

  it("增量：新 fills 前插，保留旧 fills", () => {
    const prev = [fill(1, 100)];
    const inc = [fill(2, 200)];
    expect(mergeFills(prev, inc, false)).toEqual([fill(2, 200), fill(1, 100)]);
  });

  it("增量：按 tid 去重（重连/重放不产生重复）", () => {
    const prev = [fill(1, 100), fill(2, 99)];
    const inc = [fill(3, 200), fill(1, 100)]; // fill(1,100) 与 prev 重复
    const merged = mergeFills(prev, inc, false);
    expect(merged).toEqual([fill(3, 200), fill(1, 100), fill(2, 99)]);
    expect(merged.length).toBe(3); // 去重，不是 4
  });

  it("同 oid 同时刻同价格数量但 tid 不同的部分成交不被误去重", () => {
    const prev = [fill(1, 100, "100", "1", "buy", 9001)];
    const inc = [fill(1, 100, "100", "1", "buy", 9002)];
    expect(mergeFills(prev, inc, false).length).toBe(2);
  });
});

function funding(time: number, coin = "ETH", usdc = "-0.01"): UserFunding {
  return { time, coin, usdc, szi: "0.1", fundingRate: "0.0000125" };
}

describe("mergeFundings", () => {
  it("并集合并：WS 快照不覆盖 REST 已拉到的更深历史（funding 是不可变账本）", () => {
    const prev = [funding(300), funding(200), funding(100)]; // REST 7 天窗口
    const wsSnapshot = [funding(300)]; // WS 快照可能更浅
    expect(mergeFundings(prev, wsSnapshot)).toEqual([funding(300), funding(200), funding(100)]);
  });

  it("prev 为 undefined 时（WS 先于 REST 到达）直接采用 incoming", () => {
    expect(mergeFundings(undefined, [funding(100)])).toEqual([funding(100)]);
  });

  it("按 time+coin 去重：同小时不同 coin 各留一条，重放不产生重复", () => {
    const prev = [funding(100, "ETH"), funding(100, "SOL")];
    const inc = [funding(200, "ETH"), funding(100, "ETH")]; // (100,ETH) 与 prev 重复
    const merged = mergeFundings(prev, inc);
    expect(merged.length).toBe(3);
  });

  it("输出按结算时间倒序（与来源顺序无关）", () => {
    const merged = mergeFundings([funding(100)], [funding(300), funding(200)]);
    expect(merged.map((f) => f.time)).toEqual([300, 200, 100]);
  });

  it("默认上限 2000 截断最旧；全量 scope 传 Infinity 不截断（SIGLA-1248）", () => {
    const prev = Array.from({ length: 2_000 }, (_, i) => funding(i + 1));
    expect(mergeFundings(prev, [funding(5_000)])).toHaveLength(2_000);
    expect(mergeFundings(prev, [funding(5_000)], Infinity)).toHaveLength(2_001);
  });
});
