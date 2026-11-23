// @vitest-environment jsdom
// 常驻租约：「当前交易对 + 持仓币」的 activeAssetData 由壳按长生命周期（App 前台）一直订着，
// 调整杠杆 / 保证金模式的面弹出前永远不用等首帧。
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import { tradeCapacityKey } from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useTradeCapacityLease } from "./useTradeCapacityLease";

vi.mock("../../providers/perpsRuntimeSlot", () => ({ usePerpsRuntime: vi.fn() }));
const positions = vi.hoisted(() => ({ coins: [] as readonly string[] }));
vi.mock("../account/useAccountRead", () => ({ useAccountPositionCoins: () => positions.coins }));

const ADDR = "0x1111111111111111111111111111111111111111" as Address;

/** 假 feed：按 key 记引用计数，归零即视为 teardown。 */
function createFeed() {
  const refs = new Map<string, number>();
  const teardowns: string[] = [];
  const retain = vi.fn((key: string) => {
    refs.set(key, (refs.get(key) ?? 0) + 1);
    return () => {
      const next = (refs.get(key) ?? 0) - 1;
      if (next === 0) {
        refs.delete(key);
        teardowns.push(key);
      } else refs.set(key, next);
    };
  });
  return { retain, refs, teardowns };
}

function mount(
  feed: ReturnType<typeof createFeed>,
  initial: { addr: Address | undefined; active: string | null; demand: MarketDataDemand },
) {
  vi.mocked(usePerpsRuntime).mockReturnValue({
    tradeCapacity: feed,
  } as unknown as ReturnType<typeof usePerpsRuntime>);
  return renderHook(({ addr, active, demand }) => useTradeCapacityLease(addr, active, demand), {
    initialProps: initial,
  });
}

async function flushMicrotasks() {
  await Promise.resolve();
}

afterEach(() => {
  vi.clearAllMocks();
  positions.coins = [];
});

describe("useTradeCapacityLease", () => {
  it("持有当前交易对 + 全部持仓币的 (user, coin) 订阅，重复币只持有一份", () => {
    const feed = createFeed();
    positions.coins = ["BTC", "ETH"];
    mount(feed, { addr: ADDR, active: "ETH", demand: DATA_ONLY_MARKET_DATA_DEMAND });

    expect([...feed.refs.keys()].sort()).toEqual(
      [tradeCapacityKey(ADDR, "BTC"), tradeCapacityKey(ADDR, "ETH")].sort(),
    );
  });

  it("币集合变化时未变的币不经历退订：新集合先接管再释放旧的", async () => {
    const feed = createFeed();
    positions.coins = ["ETH"];
    const { rerender } = mount(feed, {
      addr: ADDR,
      active: null,
      demand: DATA_ONLY_MARKET_DATA_DEMAND,
    });

    rerender({ addr: ADDR, active: "BTC", demand: DATA_ONLY_MARKET_DATA_DEMAND });
    await flushMicrotasks();

    expect(feed.teardowns).toEqual([]);
    expect(feed.refs.get(tradeCapacityKey(ADDR, "ETH"))).toBe(1);
    expect(feed.refs.get(tradeCapacityKey(ADDR, "BTC"))).toBe(1);
  });

  it("App 进后台（无数据需求）才释放", async () => {
    const feed = createFeed();
    const { rerender } = mount(feed, {
      addr: ADDR,
      active: "ETH",
      demand: DATA_ONLY_MARKET_DATA_DEMAND,
    });

    rerender({ addr: ADDR, active: "ETH", demand: IDLE_MARKET_DATA_DEMAND });
    await flushMicrotasks();

    expect(feed.refs.size).toBe(0);
    expect(feed.teardowns).toEqual([tradeCapacityKey(ADDR, "ETH")]);
  });

  it("未登录不起订阅", () => {
    const feed = createFeed();
    mount(feed, { addr: undefined, active: "ETH", demand: DATA_ONLY_MARKET_DATA_DEMAND });

    expect(feed.retain).not.toHaveBeenCalled();
  });
});
