// @vitest-environment jsdom
// 持仓币集合：数据需求在就自己拉账户快照（不依赖交易屏在场），账户推送只改了数值时引用不变。
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type Address,
} from "@sigla/shared-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { Position } from "../../../domain/entities/Position";
import { createPerpsAccountFeeds } from "../../../infrastructure/account/perpsAccountFeeds";
import type { PerpsInfoRepository } from "../../../infrastructure/PerpsInfoRepository";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useAccountPositionCoins } from "./useAccountRead";

vi.mock("../../providers/perpsRuntimeSlot", () => ({ usePerpsRuntime: vi.fn() }));

const ADDR = "0x1111111111111111111111111111111111111111" as Address;

function summary(coins: readonly string[], accountValue = "1000") {
  return new AccountSummary({
    address: ADDR,
    accountValue,
    totalMarginUsed: "0",
    withdrawable: "1000",
    positions: coins.map(
      (coin) =>
        new Position({
          coin,
          signedSize: "1",
          entryPrice: "2000",
          leverage: 10,
          marginMode: "cross",
          liquidationPrice: "1500",
        }),
    ),
  });
}

/** 真摘要 feed；WS 桩只留推帧口，新鲜度恒 fresh（本测试只看取数 / 切片 / 需求门）。 */
function setup() {
  const getAccountState = vi.fn(async () => summary(["BTC", "ETH"]));
  let push: ((frame: AccountSummary) => void) | undefined;
  const sub = {
    subscribeAccountSummary: (_address: Address, cb: (frame: AccountSummary) => void) => {
      push = cb;
      return () => {
        push = undefined;
      };
    },
    accountSummaryFreshness: () => ({
      getSnapshot: () => "fresh" as const,
      subscribe: () => () => undefined,
    }),
  } as unknown as PerpsSubscriptionRepository;
  const account = createPerpsAccountFeeds({
    sub,
    info: { getAccountState } as unknown as PerpsInfoRepository,
  });
  vi.mocked(usePerpsRuntime).mockReturnValue({ account } as unknown as ReturnType<
    typeof usePerpsRuntime
  >);
  return { getAccountState, push: (frame: AccountSummary) => push?.(frame) };
}

describe("useAccountPositionCoins", () => {
  it("有数据需求就自己取快照；账户推送只改数值时引用不变，持仓变了才换", async () => {
    const env = setup();
    const { result } = renderHook(() =>
      useAccountPositionCoins(ADDR, DATA_ONLY_MARKET_DATA_DEMAND),
    );

    await waitFor(() => expect(result.current).toEqual(["BTC", "ETH"]));
    expect(env.getAccountState).toHaveBeenCalledOnce();
    const first = result.current;

    act(() => env.push(summary(["BTC", "ETH"], "1200")));
    expect(result.current).toBe(first);

    act(() => env.push(summary(["BTC"])));
    await waitFor(() => expect(result.current).toEqual(["BTC"]));
  });

  it("没有数据需求（App 后台）不取数", async () => {
    const env = setup();
    const { result } = renderHook(() => useAccountPositionCoins(ADDR, IDLE_MARKET_DATA_DEMAND));

    await act(async () => undefined);
    expect(result.current).toEqual([]);
    expect(env.getAccountState).not.toHaveBeenCalled();
  });
});
