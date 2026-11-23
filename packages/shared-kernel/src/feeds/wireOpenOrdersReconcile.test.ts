/**
 * wireOpenOrdersReconcile：每次快照取全部 cloid 喂 session.reconcile；
 * 无 cloid 的单（非本前端所下）不进集合；退订转发底层 unsubscribe。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "../address";
import type { Cloid } from "../cloid";
import { wireOpenOrdersReconcile, type OpenOrderLike } from "./wireOpenOrdersReconcile";

const ADDR = "0x0000000000000000000000000000000000000001" as Address;

function makeSource() {
  let push: ((orders: ReadonlyArray<OpenOrderLike>) => void) | undefined;
  let unsubscribed = 0;
  return {
    subscribeOpenOrders(_addr: Address, cb: (orders: ReadonlyArray<OpenOrderLike>) => void) {
      push = cb;
      return () => {
        unsubscribed += 1;
      };
    },
    push: (orders: ReadonlyArray<OpenOrderLike>) => push?.(orders),
    get unsubscribed() {
      return unsubscribed;
    },
  };
}

describe("wireOpenOrdersReconcile", () => {
  it("把快照内全部 cloid 作为权威集合喂 reconcile", () => {
    const src = makeSource();
    const calls: ReadonlySet<Cloid>[] = [];
    const session = { reconcile: (s: ReadonlySet<Cloid>) => calls.push(s) };

    wireOpenOrdersReconcile(src, ADDR, session);
    src.push([{ cloid: "0xaa" as Cloid }, { cloid: "0xbb" as Cloid }]);

    expect(calls).toHaveLength(1);
    expect([...calls[0]!]).toEqual(["0xaa", "0xbb"]);
  });

  it("无 cloid 的单不进集合（非本前端所下）", () => {
    const src = makeSource();
    let last: ReadonlySet<Cloid> | undefined;
    const session = { reconcile: (s: ReadonlySet<Cloid>) => (last = s) };

    wireOpenOrdersReconcile(src, ADDR, session);
    src.push([{ cloid: "0xaa" as Cloid }, {}]);

    expect([...last!]).toEqual(["0xaa"]);
  });

  it("每帧快照都触发一次 reconcile（幂等安全）", () => {
    const src = makeSource();
    let n = 0;
    const session = { reconcile: () => (n += 1) };

    wireOpenOrdersReconcile(src, ADDR, session);
    src.push([{ cloid: "0xaa" as Cloid }]);
    src.push([{ cloid: "0xaa" as Cloid }]);
    expect(n).toBe(2);
  });

  it("返回的 unsubscribe 转发底层退订", () => {
    const src = makeSource();
    const off = wireOpenOrdersReconcile(src, ADDR, { reconcile: () => undefined });
    off();
    expect(src.unsubscribed).toBe(1);
  });
});
