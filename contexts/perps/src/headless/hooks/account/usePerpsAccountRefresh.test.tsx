// @vitest-environment jsdom
/**
 * 账户读回读门：读名 → feed 的映射、单数/复数的**射程差异**（SIG-64 起回读即 feed 的写后回读）。
 *
 * 🔴 单数门在 address 未就绪时必须是 no-op。这条不是洁癖：迁移期把两道门合成一个
 * 「address 可选」的签名时，`masterAddress` 恰好未就绪的那一刻，「只刷这一个地址」会
 * 静默退化成「刷全部地址」——vault 详情页拿 `masterWallet?.address`，登录前后
 * 各走一遍，正好命中。
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { useRefreshPerpsAccount, useRefreshPerpsAccounts } from "./usePerpsAccountRefresh";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

function fakeFeed() {
  return {
    refresh: vi.fn((_address: Address) => Promise.resolve()),
    refreshAll: vi.fn(() => Promise.resolve()),
  };
}

const feeds = vi.hoisted(() => ({
  summary: undefined as unknown as ReturnType<typeof fakeFeed>,
  openOrders: undefined as unknown as ReturnType<typeof fakeFeed>,
}));
feeds.summary = fakeFeed();
feeds.openOrders = fakeFeed();

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ account: feeds }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useRefreshPerpsAccounts（复数：射程 = 在订的全部地址）", () => {
  it("读名映射成对应 feed 的 refreshAll", async () => {
    const { result } = renderHook(() => useRefreshPerpsAccounts());

    await result.current(["account", "openOrders"]);

    expect(feeds.summary.refreshAll).toHaveBeenCalledTimes(1);
    expect(feeds.openOrders.refreshAll).toHaveBeenCalledTimes(1);
    expect(feeds.summary.refresh).not.toHaveBeenCalled();
  });

  it("空读名列表不回读任何 feed（下单不回读，靠 WS 下一帧）", async () => {
    const { result } = renderHook(() => useRefreshPerpsAccounts());

    await result.current([]);

    expect(feeds.summary.refreshAll).not.toHaveBeenCalled();
    expect(feeds.openOrders.refreshAll).not.toHaveBeenCalled();
  });

  it("回读失败原样抛给调用方（usePerpsMutation 据此走 onRefreshError）", async () => {
    feeds.summary.refreshAll.mockRejectedValueOnce(new Error("network down"));
    const { result } = renderHook(() => useRefreshPerpsAccounts());

    await expect(result.current(["account"])).rejects.toThrow("network down");
  });
});

describe("useRefreshPerpsAccount（单数：射程 = 该地址）", () => {
  it("读名映射成该地址的 feed refresh", async () => {
    const { result } = renderHook(() => useRefreshPerpsAccount(USER));

    await result.current(["account"]);

    expect(feeds.summary.refresh).toHaveBeenCalledWith(USER);
    expect(feeds.openOrders.refresh).not.toHaveBeenCalled();
    expect(feeds.summary.refreshAll).not.toHaveBeenCalled();
  });

  it("🔴 address 未就绪 ⇒ no-op，绝不退化成刷全部地址", async () => {
    const { result } = renderHook(() => useRefreshPerpsAccount(undefined));

    await result.current(["account", "openOrders"]);

    expect(feeds.summary.refresh).not.toHaveBeenCalled();
    expect(feeds.summary.refreshAll).not.toHaveBeenCalled();
    expect(feeds.openOrders.refreshAll).not.toHaveBeenCalled();
  });
});
