import { describe, expect, it } from "vitest";

import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";

import { OutcomeOrderSession } from "./OutcomeOrderSession";

function fakeCloidGen(seq: ReadonlyArray<string>): CloidGenerator {
  let i = 0;
  return { next: () => seq[i++ % seq.length] as Cloid };
}

function makeSession(cloids: ReadonlyArray<string>) {
  return new OutcomeOrderSession({ cloidGen: fakeCloidGen(cloids) });
}

describe("OutcomeOrderSession 聚合", () => {
  it("register 分配 cloid，置 pending", () => {
    const s = makeSession(["0xaa", "0xbb"]);
    const a = s.register("#70030");
    const b = s.register("#70031");
    expect(a).toEqual({ cloid: "0xaa" });
    expect(b).toEqual({ cloid: "0xbb" });
    expect(s.get("0xaa" as Cloid)?.status).toBe("pending");
    expect(s.inFlight()).toHaveLength(2);
  });

  it("cloid 碰撞抛错（绝不静默覆盖 in-flight 单）", () => {
    const s = makeSession(["0xaa", "0xaa"]);
    s.register("#70030");
    expect(() => s.register("#70031")).toThrowError(/cloid collision/);
  });

  it("生命周期：pending → open(带 oid) → filled", () => {
    const s = makeSession(["0xaa"]);
    s.register("#70030");
    s.confirmOpen("0xaa" as Cloid, 999);
    expect(s.get("0xaa" as Cloid)).toMatchObject({ status: "open", oid: 999 });
    s.markFilled("0xaa" as Cloid);
    expect(s.get("0xaa" as Cloid)?.status).toBe("filled");
    expect(s.inFlight()).toHaveLength(0);
  });

  it("reject 保留记录、不再 in-flight", () => {
    const s = makeSession(["0xaa"]);
    s.register("#70030");
    s.markRejected("0xaa" as Cloid);
    expect(s.get("0xaa" as Cloid)?.status).toBe("rejected");
    expect(s.inFlight()).toHaveLength(0);
  });

  it("未知 cloid 的 transition 幂等忽略（不抛）", () => {
    const s = makeSession(["0xaa"]);
    expect(() => s.confirmOpen("0xdead" as Cloid, 1)).not.toThrow();
    expect(s.get("0xdead" as Cloid)).toBeUndefined();
  });

  it("reconcile：已 ack 的 open 不在服务端快照 → 移除；pending 与终态保留", () => {
    const s = makeSession(["0xaa", "0xbb", "0xcc", "0xdd"]);
    s.register("#70030"); // 0xaa pending
    s.register("#70031"); // 0xbb
    s.register("#70040"); // 0xcc
    s.register("#70041"); // 0xdd
    s.confirmOpen("0xbb" as Cloid, 1); // open，断线期间被撤
    s.confirmOpen("0xdd" as Cloid, 2); // open，服务端仍认
    s.markFilled("0xcc" as Cloid); // 终态

    s.reconcile(new Set<Cloid>(["0xdd" as Cloid]));

    expect(s.get("0xaa" as Cloid)?.status).toBe("pending");
    expect(s.get("0xbb" as Cloid)).toBeUndefined();
    expect(s.get("0xcc" as Cloid)?.status).toBe("filled");
    expect(s.get("0xdd" as Cloid)?.status).toBe("open");
  });
});
