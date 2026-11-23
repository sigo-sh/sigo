import { describe, expect, it } from "vitest";

import {
  createComputerSessionWatch,
  type ComputerSessionWatchDeps,
  type SessionChannelListener,
} from "./computerSessionWatch";

function harness(verdicts: (boolean | Error)[] = []) {
  const opened: { token: string; listener: SessionChannelListener; closed: boolean }[] = [];
  const timers: { run: () => void; delayMs: number; cancelled: boolean }[] = [];
  let ended = 0;
  let token: string | null = "t1";
  const deps: ComputerSessionWatchDeps = {
    token: () => Promise.resolve(token),
    open: (value, listener) => {
      const entry = { token: value, listener, closed: false };
      opened.push(entry);
      return () => {
        entry.closed = true;
      };
    },
    verify: () => {
      const next = verdicts.shift() ?? true;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    onEnded: () => {
      ended += 1;
    },
    setTimer: (run, delayMs) => {
      const timer = { run, delayMs, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    deps,
    opened,
    timers,
    flush,
    ended: () => ended,
    signOut: () => {
      token = null;
    },
  };
}

describe("createComputerSessionWatch（手机踢下线 ⇒ 电脑会话立即失效）", () => {
  it("实时通道推「会话已结束」：关通道、通知壳清本机会话", async () => {
    const h = harness();
    const watch = createComputerSessionWatch(h.deps);
    watch.start();
    await h.flush();
    expect(h.opened.map((entry) => entry.token)).toEqual(["t1"]);
    h.opened[0]?.listener.onEnded();
    expect(h.ended()).toBe(1);
    expect(h.opened[0]?.closed).toBe(true);
  });

  it("通道意外断开：先现查会话，失效即结束；仍有效就退避重连", async () => {
    const h = harness([true, false]);
    const watch = createComputerSessionWatch(h.deps);
    watch.start();
    await h.flush();
    h.opened[0]?.listener.onClose();
    await h.flush();
    expect(h.ended()).toBe(0);
    expect(h.timers.at(-1)?.delayMs).toBe(2_000);
    h.timers.at(-1)?.run();
    await h.flush();
    expect(h.opened).toHaveLength(2);
    h.opened[1]?.listener.onClose();
    await h.flush();
    expect(h.ended()).toBe(1);
  });

  it("现查遇到网络错误不算登出：退避加倍重连（封顶 60 秒）", async () => {
    const h = harness([new Error("offline"), new Error("offline")]);
    const watch = createComputerSessionWatch(h.deps);
    watch.start();
    await h.flush();
    h.opened[0]?.listener.onClose();
    await h.flush();
    h.timers.at(-1)?.run();
    await h.flush();
    h.opened[1]?.listener.onClose();
    await h.flush();
    expect(h.timers.map((timer) => timer.delayMs)).toEqual([2_000, 4_000]);
    expect(h.ended()).toBe(0);
  });

  it("回到前台 / 重新联网时的 check：会话失效即结束", async () => {
    const h = harness([false]);
    const watch = createComputerSessionWatch(h.deps);
    watch.start();
    watch.check();
    await h.flush();
    expect(h.ended()).toBe(1);
  });

  it("stop 之后不再重连、也不再报告", async () => {
    const h = harness([false]);
    const watch = createComputerSessionWatch(h.deps);
    watch.start();
    await h.flush();
    const first = h.opened[0];
    watch.stop();
    expect(first?.closed).toBe(true);
    first?.listener.onClose();
    first?.listener.onEnded();
    await h.flush();
    expect(h.ended()).toBe(0);
    expect(h.timers).toHaveLength(0);
  });

  it("没有本机会话就不开通道", async () => {
    const h = harness();
    h.signOut();
    createComputerSessionWatch(h.deps).start();
    await h.flush();
    expect(h.opened).toHaveLength(0);
  });

  it("取 token 期间被停掉：不再开通道（重连时 access 可能要先刷新）", async () => {
    const h = harness();
    const watch = createComputerSessionWatch(h.deps);
    watch.start();
    watch.stop();
    await h.flush();
    expect(h.opened).toHaveLength(0);
  });
});
