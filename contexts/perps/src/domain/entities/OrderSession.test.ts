import { describe, expect, it } from "vitest";

import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";

import { OrderSession } from "./OrderSession";

/** 顺序发 cloid 的 fake（可控碰撞）。 */
function fakeCloidGen(seq: ReadonlyArray<string>): CloidGenerator {
  let i = 0;
  return {
    next: () => seq[i++ % seq.length] as Cloid,
  };
}

function makeSession(cloids: ReadonlyArray<string>) {
  return new OrderSession({ cloidGen: fakeCloidGen(cloids) });
}

describe("OrderSession 聚合", () => {
  it("register 分配 cloid，置 pending（nonce 不归 OrderSession，见 D-005）", () => {
    const s = makeSession(["0xaa", "0xbb"]);
    const a = s.register("ETH");
    const b = s.register("BTC");
    expect(a).toEqual({ cloid: "0xaa" });
    expect(b).toEqual({ cloid: "0xbb" });
    expect(s.get("0xaa" as Cloid)?.status).toBe("pending");
    expect(s.inFlight()).toHaveLength(2);
  });

  it("不变量：cloid 碰撞抛错（绝不静默覆盖 in-flight 单）", () => {
    const s = makeSession(["0xaa", "0xaa"]);
    s.register("ETH");
    expect(() => s.register("BTC")).toThrowError(/cloid collision/);
  });

  it("生命周期：pending → open(带 oid) → filled", () => {
    const s = makeSession(["0xaa"]);
    s.register("ETH");
    s.confirmOpen("0xaa" as Cloid, 999);
    expect(s.get("0xaa" as Cloid)).toMatchObject({ status: "open", oid: 999 });
    s.markFilled("0xaa" as Cloid);
    expect(s.get("0xaa" as Cloid)?.status).toBe("filled");
    expect(s.inFlight()).toHaveLength(0);
  });

  it("reject 保留记录、不再 in-flight", () => {
    const s = makeSession(["0xaa"]);
    s.register("ETH");
    s.markRejected("0xaa" as Cloid);
    expect(s.get("0xaa" as Cloid)?.status).toBe("rejected");
    expect(s.inFlight()).toHaveLength(0);
  });

  it("结果未知保留原 cloid，并允许恢复到权威终态", () => {
    const s = makeSession(["0xaa"]);
    s.register("ETH");
    s.markUnknown("0xaa" as Cloid);
    expect(s.get("0xaa" as Cloid)?.status).toBe("unknown");
    expect(s.inFlight()).toHaveLength(1);

    s.confirmOpen("0xaa" as Cloid, 42);
    expect(s.get("0xaa" as Cloid)).toMatchObject({ status: "open", oid: 42 });
  });

  it("未知 cloid 的 transition 幂等忽略（不抛）", () => {
    const s = makeSession(["0xaa"]);
    expect(() => s.confirmOpen("0xdead" as Cloid, 1)).not.toThrow();
    expect(s.get("0xdead" as Cloid)).toBeUndefined();
  });

  it("reconcile：已 ack 的 open 不在服务端快照 → 移除；pending/unknown 与终态保留", () => {
    const s = makeSession(["0xaa", "0xbb", "0xcc", "0xdd"]);
    s.register("ETH"); // 0xaa pending（未 ack：register→响应窗口内，快照对其无权威）
    s.register("BTC"); // 0xbb
    s.register("SOL"); // 0xcc
    s.register("HYPE"); // 0xdd
    s.confirmOpen("0xbb" as Cloid, 1); // open，断线期间被撤/成交
    s.confirmOpen("0xdd" as Cloid, 2); // open，服务端仍认
    s.markFilled("0xcc" as Cloid); // 终态
    s.markUnknown("0xaa" as Cloid);

    // 服务端快照只含 0xdd
    s.reconcile(new Set<Cloid>(["0xdd" as Cloid]));

    expect(s.get("0xaa" as Cloid)?.status).toBe("unknown"); // unknown → 保留（禁止快照误判未提交）
    expect(s.get("0xbb" as Cloid)).toBeUndefined(); // open 且不在快照 → 移除
    expect(s.get("0xcc" as Cloid)?.status).toBe("filled"); // 终态 → 保留
    expect(s.get("0xdd" as Cloid)?.status).toBe("open"); // 在快照 → 保留
  });

  it("reconcile 幂等：连续喂同一快照结果不变", () => {
    const s = makeSession(["0xaa"]);
    s.register("ETH");
    s.confirmOpen("0xaa" as Cloid, 1);
    const snap = new Set<Cloid>(["0xaa" as Cloid]);
    s.reconcile(snap);
    s.reconcile(snap);
    expect(s.get("0xaa" as Cloid)?.status).toBe("open");
    expect(s.inFlight()).toHaveLength(1);
  });
});
