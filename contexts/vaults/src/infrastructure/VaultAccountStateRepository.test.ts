import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  asAddress,
  HyperliquidTransport,
  type Address,
  type OpenSubscription,
} from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { VaultAccountStateRepository } from "./VaultAccountStateRepository";

function address(n: number): Address {
  return asAddress(`0x${n.toString(16).padStart(40, "0")}`);
}

function clearinghouse(accountValue: string) {
  return { marginSummary: { accountValue }, assetPositions: [] };
}

/** 让 transport 的 open promise 链与配额拒绝的微任务跑完。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function setup(maxUsers: number) {
  const subscriptions = new FakeSubscriptionClient();
  const transport = new HyperliquidTransport({ quota: { maxUsers } });
  const info = {
    clearinghouseState: vi.fn(async ({ user }: { readonly user: Address }) =>
      clearinghouse(user === address(3) ? "33" : "1"),
    ),
    spotClearinghouseState: vi.fn(async () => ({
      balances: [{ coin: "USDC", token: 0, total: "7", hold: "0", entryNtl: "0" }],
    })),
  };
  const repo = new VaultAccountStateRepository({
    info,
    transport,
    subscriptionClient: subscriptions.client,
  });
  const listener = { onPerp: vi.fn(), onSpot: vi.fn() };
  return { subscriptions, transport, info, repo, listener };
}

describe("VaultAccountStateRepository 订阅配额降级（ADR-0324 决定 5）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("名额不足时多出的地址走 HTTP 轮询且有数据，其余地址照走 WS", async () => {
    // 后台订阅给自身账户留一个 user 名额：maxUsers 3 ⇒ vault 地址只拿到 2 个。
    const { subscriptions, info, repo, listener } = setup(3);
    const off = repo.subscribe([address(1), address(2), address(3)], listener);
    await flush();

    // 前两个地址拿到 WS 名额；第三个被拒，不留 WS 订阅。
    expect(subscriptions.opened).toEqual(
      expect.arrayContaining([`clearinghouseState:${address(1)}`, `spotState:${address(2)}`]),
    );
    expect(subscriptions.opened.some((key) => key.endsWith(address(3)))).toBe(false);

    // 被拒地址立即 HTTP 取一次，两路都有数据。
    await flush();
    expect(listener.onPerp).toHaveBeenCalledWith(
      address(3),
      expect.objectContaining({ accountValue: "33" }),
    );
    expect(listener.onSpot).toHaveBeenCalledWith(address(3), expect.any(Array));
    expect(info.clearinghouseState).toHaveBeenCalledWith({ user: address(3) });
    expect(info.spotClearinghouseState).toHaveBeenCalledWith({ user: address(3) });
    expect(info.clearinghouseState).not.toHaveBeenCalledWith({ user: address(1) });

    // 之后每 5s 再轮询一次。
    await vi.advanceTimersByTimeAsync(5_000);
    expect(info.clearinghouseState).toHaveBeenCalledTimes(2);

    off();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(info.clearinghouseState).toHaveBeenCalledTimes(2);
  });

  it("轮询地址照常标新鲜度：成功即 fresh，连续失败超 12s 转 stale", async () => {
    const { info, repo, listener } = setup(0);
    const freshness = repo.freshnessOf(address(1));
    const onChange = vi.fn();
    freshness.subscribe(onChange);
    repo.subscribe([address(1)], listener);
    await flush();
    await flush();
    expect(freshness.getSnapshot()).toBe("fresh");
    expect(onChange).toHaveBeenCalled();

    info.clearinghouseState.mockRejectedValue(new Error("down"));
    await vi.advanceTimersByTimeAsync(11_999);
    expect(freshness.getSnapshot()).toBe("fresh");
    await vi.advanceTimersByTimeAsync(1);
    expect(freshness.getSnapshot()).toBe("stale");
  });

  it("WS 地址的新鲜度即 transport 两路 key 的最差态", async () => {
    const { subscriptions, repo, listener } = setup(10);
    const freshness = repo.freshnessOf(address(1));
    repo.subscribe([address(1)], listener);
    await flush();
    expect(freshness.getSnapshot()).toBe("fresh");
    subscriptions.push("clearinghouseState", { user: address(1) }, { clearinghouseState: {} });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(freshness.getSnapshot()).toBe("stale");
  });
});

describe("VaultAccountStateRepository WS ⇄ HTTP 切换（SIG-50 R2/R3/R5）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const okOpen: OpenSubscription = () => Promise.resolve({ unsubscribe: () => Promise.resolve() });

  it("vault 地址不占自身账户的最后一个 user 名额", async () => {
    const { transport, repo, listener } = setup(2);
    repo.subscribe([address(1), address(2)], listener);
    await flush();
    const self = `clearinghouseState:${address(99)}`;
    const selfError = vi.fn();
    transport.shared(self, okOpen, vi.fn(), selfError);
    await flush();
    expect(selfError).not.toHaveBeenCalled();
    expect(transport.freshnessOf(self).getSnapshot()).toBe("fresh");
  });

  it("挂起被放行、两路 WS 首帧都到即停轮询，新鲜度交回 WS", async () => {
    const { subscriptions, transport, info, repo, listener } = setup(3);
    // 前台占一个 user ⇒ 后台只剩 1 个：address(1) 走 WS，address(2) 挂起走 HTTP。
    const holder = transport.shared(`clearinghouseState:${address(99)}`, okOpen, vi.fn());
    const off = repo.subscribe([address(1), address(2)], listener);
    await flush();
    await flush();
    expect(info.clearinghouseState).toHaveBeenCalledWith({ user: address(2) });
    expect(repo.freshnessOf(address(2)).getSnapshot()).toBe("fresh");

    holder();
    await flush();
    expect(subscriptions.opened).toContain(`clearinghouseState:${address(2)}`);
    expect(subscriptions.opened).toContain(`spotState:${address(2)}`);

    subscriptions.push(
      "clearinghouseState",
      { user: address(2) },
      { clearinghouseState: clearinghouse("2") },
    );
    // 只到一路：仍在轮询。
    const callsBefore = info.clearinghouseState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(info.clearinghouseState.mock.calls.length).toBe(callsBefore + 1);

    subscriptions.push("spotState", { user: address(2) }, { spotState: { balances: [] } });
    const callsAfter = info.clearinghouseState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(info.clearinghouseState.mock.calls.length).toBe(callsAfter);
    // 已不在轮询表：新鲜度看 WS（两路都已订阅成功，但 20s 无帧 ⇒ stale）。
    expect(repo.freshnessOf(address(2)).getSnapshot()).toBe("stale");
    off();
  });

  it("非配额类非瞬时失效（lost）同样改 HTTP 轮询", async () => {
    const { subscriptions, info, repo, listener } = setup(10);
    subscriptions.failOpen(
      "clearinghouseState",
      { user: address(1) },
      new Error("Invalid subscription"),
    );
    repo.subscribe([address(1)], listener);
    await flush();
    await flush();
    expect(info.clearinghouseState).toHaveBeenCalledWith({ user: address(1) });
    expect(listener.onPerp).toHaveBeenCalledWith(address(1), expect.anything());
    expect(repo.freshnessOf(address(1)).getSnapshot()).toBe("fresh");
  });
});

describe("VaultAccountStateRepository 轮询不叠请求", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("上一轮 HTTP 未回时跳过本轮", async () => {
    const { info, repo, listener } = setup(0);
    let resolveFirst: (value: ReturnType<typeof clearinghouse>) => void = () => undefined;
    info.clearinghouseState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const off = repo.subscribe([address(1)], listener);
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(info.clearinghouseState).toHaveBeenCalledTimes(1);

    resolveFirst(clearinghouse("1"));
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(info.clearinghouseState).toHaveBeenCalledTimes(2);
    off();
  });
});
