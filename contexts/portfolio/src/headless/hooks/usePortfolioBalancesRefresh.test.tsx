// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { usePortfolioBalancesRefresh } from "./usePortfolioBalancesRefresh";

const USER = "0xabc" as Address;

const refreshSpotAccount = vi.fn(async () => {});
const useRefreshSpotAccountSpy = vi.fn((_address: Address | undefined) => refreshSpotAccount);

vi.mock("@sigla/spot", () => ({
  useRefreshSpotAccount: (address: Address | undefined) => useRefreshSpotAccountSpy(address),
}));

beforeEach(() => {
  vi.clearAllMocks();
  refreshSpotAccount.mockImplementation(async () => {});
});

describe("usePortfolioBalancesRefresh（SIGLA-1060 Assets 子视图下拉刷新）", () => {
  it("一发手势只刷该地址的 spot 账户帧——余额列表的唯一可刷来源，不扇出到账户活动", async () => {
    const { result } = renderHook(() => usePortfolioBalancesRefresh(USER));

    await act(async () => {
      await result.current.refresh();
    });

    expect(useRefreshSpotAccountSpy).toHaveBeenCalledWith(USER);
    expect(refreshSpotAccount).toHaveBeenCalledTimes(1);
  });

  it("转圈跟手势生命周期走：落地才停", async () => {
    let release = () => {};
    refreshSpotAccount.mockImplementation(
      () => new Promise<void>((resolve) => (release = () => resolve())),
    );
    const { result } = renderHook(() => usePortfolioBalancesRefresh(USER));

    await act(async () => {
      void result.current.refresh();
    });
    expect(result.current.isRefreshing).toBe(true);

    await act(async () => {
      release();
    });
    expect(result.current.isRefreshing).toBe(false);
  });

  it("单飞：上一发未落地时再拉是 no-op", async () => {
    let release = () => {};
    refreshSpotAccount.mockImplementation(
      () => new Promise<void>((resolve) => (release = () => resolve())),
    );
    const { result } = renderHook(() => usePortfolioBalancesRefresh(USER));

    await act(async () => {
      void result.current.refresh();
      void result.current.refresh();
    });

    expect(refreshSpotAccount).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
    });
  });

  it("刷新失败也回到可再拉的状态（成败由余额读自己说）", async () => {
    refreshSpotAccount.mockImplementation(async () => {
      throw new Error("network");
    });
    const { result } = renderHook(() => usePortfolioBalancesRefresh(USER));

    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.isRefreshing).toBe(false);
  });
});
