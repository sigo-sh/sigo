import { describe, expect, it, vi } from "vitest";

import { asAddress, type Cloid } from "@sigla/shared-kernel";

import type { SessionState } from "../domain/onboarding";
import { unresolvedWriteAttemptsOf } from "./UnresolvedWriteAttempts";

const masterA = asAddress("0x1111111111111111111111111111111111111111");
const masterB = asAddress("0x2222222222222222222222222222222222222222");
const agent1 = asAddress("0x3333333333333333333333333333333333333333");
const agent2 = asAddress("0x4444444444444444444444444444444444444444");

function ready(masterAddress = masterA, agentAddress = agent1): SessionState {
  return { kind: "Ready", masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 10 };
}

function fakeSession(initial: SessionState) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => ({ state }) as never,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: SessionState) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

describe("未决写尝试（Unresolved Write Attempt，ADR-0204 决策 3）", () => {
  it("登记后该目标未决；回读得出结论（resolve）即解除", () => {
    const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
    attempts.register("BTC:buy");
    expect(attempts.isUnresolved("BTC:buy")).toBe(true);
    attempts.resolve("BTC:buy");
    expect(attempts.isUnresolved("BTC:buy")).toBe(false);
  });

  it("不同写目标互不影响", () => {
    const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
    attempts.register("BTC:buy");
    expect(attempts.isUnresolved("BTC:sell")).toBe(false);
    expect(attempts.isUnresolved("ETH:buy")).toBe(false);
    attempts.resolve("BTC:sell");
    expect(attempts.isUnresolved("BTC:buy")).toBe(true);
  });

  it("同一 session 取到的是同一份锁（表面卸载重开不失守）", () => {
    const session = fakeSession(ready());
    unresolvedWriteAttemptsOf(session).register("BTC:buy");
    expect(unresolvedWriteAttemptsOf(session).isUnresolved("BTC:buy")).toBe(true);
    expect(unresolvedWriteAttemptsOf(fakeSession(ready())).isUnresolved("BTC:buy")).toBe(false);
  });

  it("切到另一个账户即清空；切回原账户也不恢复", () => {
    const session = fakeSession(ready(masterA));
    const attempts = unresolvedWriteAttemptsOf(session);
    attempts.register("BTC:buy");
    session.set(ready(masterB));
    expect(attempts.isUnresolved("BTC:buy")).toBe(false);
    session.set(ready(masterA));
    expect(attempts.isUnresolved("BTC:buy")).toBe(false);
  });

  it("同账户换 agent、或途经非 Ready 态（refresh / 重新授权）不清空", () => {
    const session = fakeSession(ready(masterA, agent1));
    const attempts = unresolvedWriteAttemptsOf(session);
    attempts.register("BTC:buy");
    session.set({ kind: "Resolving", masterAddress: masterA });
    session.set({ kind: "Preparing" });
    session.set(ready(masterA, agent2));
    expect(attempts.isUnresolved("BTC:buy")).toBe(true);
  });

  it("变化时通知订阅者，快照引用随之更新；无变化不通知", () => {
    const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
    const listener = vi.fn();
    attempts.subscribe(listener);
    const before = attempts.getSnapshot();
    attempts.resolve("BTC:buy");
    expect(listener).not.toHaveBeenCalled();
    attempts.register("BTC:buy");
    attempts.register("BTC:buy");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(attempts.getSnapshot()).not.toBe(before);
  });

  describe("带身份的尝试（ADR-0215 决策 1）", () => {
    const cloid1 = "0x00000000000000000000000000000001" as Cloid;
    const cloid2 = "0x00000000000000000000000000000002" as Cloid;

    it("handle 结案只解自己：晚到的旧结论解不掉同一目标上更新的尝试", () => {
      const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
      const older = attempts.register("BTC:buy", { cloids: [cloid1] });
      const newer = attempts.register("BTC:buy", { cloids: [cloid2] });
      older.conclude();
      expect(attempts.isUnresolved("BTC:buy")).toBe(true);
      newer.conclude();
      expect(attempts.isUnresolved("BTC:buy")).toBe(false);
    });

    it("较新的结论解不掉仍不明的较早尝试", () => {
      const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
      attempts.register("BTC:buy", { cloids: [cloid1] });
      attempts.register("BTC:buy", { cloids: [cloid2] }).conclude();
      expect(attempts.isUnresolved("BTC:buy")).toBe(true);
      expect(attempts.latestCloid("BTC:buy")).toBe(cloid1);
    });

    it("用户确认「我已核实」清掉该目标全部尝试，之后旧 handle 结案空转", () => {
      const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
      const handle = attempts.register("BTC:buy", { cloids: [cloid1] });
      attempts.register("BTC:buy");
      attempts.resolve("BTC:buy");
      expect(attempts.isUnresolved("BTC:buy")).toBe(false);
      attempts.register("BTC:buy");
      handle.conclude();
      expect(attempts.isUnresolved("BTC:buy")).toBe(true);
    });

    it("concludeCloid 只结案带该 cloid 的尝试；被清掉后再到空转", () => {
      const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
      attempts.register("BTC:buy", { cloids: [cloid1] });
      attempts.register("ETH:sell", { cloids: [cloid2] });
      attempts.concludeCloid(cloid1);
      expect(attempts.isUnresolved("BTC:buy")).toBe(false);
      expect(attempts.isUnresolved("ETH:sell")).toBe(true);
      attempts.concludeCloid(cloid1);
      expect(attempts.isUnresolved("ETH:sell")).toBe(true);
    });

    it("latestCloid 读最新尝试；最新尝试无身份即遮住旧 cloid", () => {
      const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
      expect(attempts.latestCloid("BTC:buy")).toBeUndefined();
      attempts.register("BTC:buy", { cloids: [cloid1] });
      expect(attempts.latestCloid("BTC:buy")).toBe(cloid1);
      attempts.register("BTC:buy");
      expect(attempts.latestCloid("BTC:buy")).toBeUndefined();
    });

    it("latestAttempt 给出最新尝试的全部 cloid；经它结案只移除这一次", () => {
      const attempts = unresolvedWriteAttemptsOf(fakeSession(ready()));
      expect(attempts.latestAttempt("BTC:buy")).toBeUndefined();
      attempts.register("BTC:buy", { cloids: [cloid1] });
      const latest = attempts.register("BTC:buy", { cloids: [cloid2, cloid1] });
      expect(attempts.latestAttempt("BTC:buy")?.cloids).toEqual([cloid2, cloid1]);
      attempts.latestAttempt("BTC:buy")?.conclude();
      expect(attempts.latestAttempt("BTC:buy")).not.toBe(latest);
      expect(attempts.isUnresolved("BTC:buy")).toBe(true);
    });

    it("换账户连身份一起清：旧账户的 handle / cloid 结案不影响新账户的同名目标", () => {
      const session = fakeSession(ready(masterA));
      const attempts = unresolvedWriteAttemptsOf(session);
      const stale = attempts.register("BTC:buy", { cloids: [cloid1] });
      session.set(ready(masterB));
      expect(attempts.latestCloid("BTC:buy")).toBeUndefined();
      attempts.register("BTC:buy", { cloids: [cloid2] });
      stale.conclude();
      attempts.concludeCloid(cloid1);
      expect(attempts.isUnresolved("BTC:buy")).toBe(true);
    });
  });
});
