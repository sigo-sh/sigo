import { expect, test } from "vitest";

import { RemoteMountPolicy } from "./remote-mounts.ts";

// 远程电脑的挂载策略（ADR-0028「挂载策略」，SIGO-293）：当前 Space 的终端全挂，另按最近访问留 8 个；
// 每台电脑总流量上限 2 MB/s，超出先断最久没看的（正在看的不断）。

const MB = 1024 * 1024;

function setup(options: { recent?: number; budget?: number } = {}) {
  let now = 0;
  const policy = new RemoteMountPolicy({ ...options, now: () => now });
  const changes: string[] = [];
  const leases = new Map<string, ReturnType<RemoteMountPolicy["lease"]>>();
  function lease(address: string) {
    const created = policy.lease(address, (mounted) =>
      changes.push(`${address}:${mounted ? "on" : "off"}`),
    );
    leases.set(address, created);
    return created;
  }
  return {
    policy,
    changes,
    lease,
    get: (address: string) => leases.get(address),
    advance(ms: number) {
      now += ms;
    },
  };
}

test("当前 Space 的终端全挂；不在当前 Space、也没看过的不挂", () => {
  const { policy, lease } = setup();
  const a = lease("a");
  const b = lease("b");
  const c = lease("c");
  expect([a.mounted, b.mounted, c.mounted]).toEqual([false, false, false]);
  policy.setSpace(new Set(["a", "b"]));
  expect([a.mounted, b.mounted, c.mounted]).toEqual([true, true, false]);
});

test("切到别的 Space 后，看过的终端按最近访问保留 8 个，更早看过的卸下", () => {
  const { policy, lease } = setup();
  const leases = Array.from({ length: 10 }, (_, index) => lease(`t${index}`));
  // 依次看过 t0…t9。
  for (const item of leases) item.viewed();
  policy.setSpace(new Set());
  expect(leases.map((item) => item.mounted)).toEqual([
    false,
    false,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
  // 再看一次 t0：它变成最近的，t2 掉出 8 个。
  leases[0]?.viewed();
  expect(leases[0]?.mounted).toBe(true);
  expect(leases[2]?.mounted).toBe(false);
});

test("正在看的终端一直挂着，不管在不在当前 Space", () => {
  const { lease } = setup();
  const shown = lease("shown");
  shown.setVisible(true);
  expect(shown.mounted).toBe(true);
});

test("挂载变化只在真正变化时通知", () => {
  const { policy, lease, changes } = setup();
  lease("a");
  policy.setSpace(new Set(["a"]));
  policy.setSpace(new Set(["a"]));
  policy.setSpace(new Set());
  expect(changes).toEqual(["a:on", "a:off"]);
});

test("1 秒内总流量超过 2 MB 时，在最近访问多挂的终端里先断最久没看的；正在看的、当前 Space 的不断", () => {
  const { policy, lease } = setup();
  const old = lease("old");
  const middle = lease("middle");
  const recent = lease("recent");
  const space = lease("space");
  const shown = lease("shown");
  const idle = lease("idle");
  idle.viewed();
  space.viewed();
  old.viewed();
  middle.viewed();
  recent.viewed();
  shown.setVisible(true);
  policy.setSpace(new Set(["space", "shown"]));
  expect([old, middle, recent, space, shown, idle].every((item) => item.mounted)).toBe(true);
  shown.traffic(1.2 * MB);
  space.traffic(0.4 * MB);
  recent.traffic(0.3 * MB);
  // 超出：最久没看的 idle 没有流量（断了不省带宽），不断；space 在当前 Space，不断；先断 old。
  old.traffic(0.3 * MB);
  expect(old.mounted).toBe(false);
  expect(idle.mounted && space.mounted && middle.mounted).toBe(true);
  // 再超出：middle 比 recent 更久没看。
  middle.traffic(0.2 * MB);
  expect(middle.mounted).toBe(false);
  expect(recent.mounted && shown.mounted && space.mounted).toBe(true);
  expect(policy.snapshot().throttled.toSorted()).toEqual(["middle", "old"]);
  // 断掉的终端不因仍在最近访问里自动挂回（否则来回挂卸）；再看它一次才挂回。
  policy.setSpace(new Set(["space", "shown"]));
  expect(old.mounted).toBe(false);
  old.viewed();
  expect(old.mounted).toBe(true);
});

test("正在看的与当前 Space 的终端自己超出上限时都不断", () => {
  const { policy, lease } = setup();
  const flood = lease("flood");
  const quiet = lease("quiet");
  flood.setVisible(true);
  policy.setSpace(new Set(["quiet"]));
  quiet.traffic(1000);
  flood.traffic(5 * MB);
  expect(flood.mounted && quiet.mounted).toBe(true);
  expect(policy.snapshot().throttled).toEqual([]);
});

test("流量按 1 秒窗口统计：分散在几秒里的同样字节数不超出", () => {
  const { policy, lease, advance } = setup();
  const a = lease("a");
  const b = lease("b");
  policy.setSpace(new Set(["a", "b"]));
  for (let second = 0; second < 5; second += 1) {
    a.traffic(1 * MB);
    b.traffic(0.9 * MB);
    advance(1000);
  }
  expect(a.mounted && b.mounted).toBe(true);
  expect(policy.snapshot().bytesPerSecond).toBe(0);
});

test("只有正在看的终端时超出也不断（没有可断的）", () => {
  const { lease } = setup();
  const shown = lease("shown");
  shown.setVisible(true);
  shown.traffic(10 * MB);
  expect(shown.mounted).toBe(true);
});

test("同一终端多个窗格共用一份挂载判断；全部释放后不再参与统计", () => {
  const { policy, lease } = setup();
  const first = lease("a");
  const second = policy.lease("a", () => undefined);
  first.setVisible(true);
  expect(second.mounted).toBe(true);
  first.release();
  expect(second.mounted).toBe(true);
  second.release();
  expect(policy.snapshot().mounted).toEqual([]);
});

test("切到未挂载的终端：先挂上它，第一屏全部收齐才兑现；中途点了别处兑现 false", async () => {
  const { policy, lease } = setup();
  const a = lease("a");
  const b = lease("b");
  expect(a.mounted || b.mounted).toBe(false);
  const waiting = policy.whenReady(["a", "b"], new AbortController().signal);
  // 算看了它们：随即挂上。
  expect(a.mounted && b.mounted).toBe(true);
  let settled: boolean | undefined;
  void waiting.then((ready) => {
    settled = ready;
  });
  policy.screenReady("a", true);
  await Promise.resolve();
  expect(settled).toBeUndefined();
  policy.screenReady("b", true);
  expect(await waiting).toBe(true);
  // 已就绪的直接兑现。
  expect(await policy.whenReady(["a"], new AbortController().signal)).toBe(true);

  policy.screenReady("a", false);
  const abort = new AbortController();
  const cancelled = policy.whenReady(["a"], abort.signal);
  abort.abort();
  expect(await cancelled).toBe(false);
});
