import type { ReactNode } from "react";
import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { createSpotRuntime } from "../../providers/spotRuntime";
import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { createSpotOpenOrdersSource } from "./spotOpenOrdersSubscription";
import { useSpotOpenOrders } from "./useSpotOpenOrders";

const address = asAddress("0x1111111111111111111111111111111111111111");

afterEach(cleanup);

it("render 读路径只创建纯 source，不注册 refs=0 的外部订阅", async () => {
  const sdk = new FakeSubscriptionClient();
  const runtime = createSpotRuntime({
    infoClient: new InfoClient({ transport: new HttpTransport() }),
    ...sdk.realtime(),
    network: "testnet",
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  });

  const source = createSpotOpenOrdersSource(runtime, address);
  expect(source.getSnapshot()).toEqual([]);
  expect(sdk.activeKeys()).toEqual([]);

  const off = source.subscribe(() => undefined);
  expect(sdk.activeKeys()).toEqual([`openOrders:${address}`]);
  off();
  await waitFor(() => expect(sdk.activeKeys()).toEqual([]));
});

it("隐藏时继续归约账户挂单但冻结展示，恢复读最新快照，末个使用者卸载才退订", async () => {
  const sdk = new FakeSubscriptionClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <SpotRuntimeProvider
      deps={{
        infoClient: new InfoClient({ transport: new HttpTransport() }),
        ...sdk.realtime(),
        network: "testnet",
        orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
        isOnline: () => true,
      }}
    >
      {children}
    </SpotRuntimeProvider>
  );
  const { result, rerender, unmount } = renderHook(
    ({ demand }: { demand: MarketDataDemand }) => useSpotOpenOrders(address, demand),
    { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
  );
  const push = (size: string) =>
    sdk.push(
      "openOrders",
      { user: address },
      {
        user: address,
        orders: [
          {
            coin: "PURR/USDC",
            side: "B",
            limitPx: "0.1",
            sz: size,
            origSz: size,
            oid: 578,
            timestamp: 1,
            orderType: "Limit",
            isTrigger: false,
            reduceOnly: false,
            children: [],
          },
        ],
      },
    );

  await act(async () => push("1"));
  await waitFor(() => expect(result.current[0]?.size.toFixed()).toBe("1"));
  const visible = result.current;

  // 被盖住（`display:false`）：只停发布，**订阅照旧**——ADR-0115 明令 sheet 不改数据需求。
  rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
  await act(async () => push("2"));
  expect(result.current).toBe(visible);
  expect(sdk.activeKeys()).toContain(`openOrders:${address}`);

  rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
  await waitFor(() => expect(result.current[0]?.size.toFixed()).toBe("2"));

  // 失焦（`data:false`）：refcount 归零即退订（ADR-0130 决策 2）。
  rerender({ demand: IDLE_MARKET_DATA_DEMAND });
  await waitFor(() => expect(sdk.activeKeys()).toEqual([]));

  rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
  await waitFor(() => expect(sdk.activeKeys()).toContain(`openOrders:${address}`));
  unmount();
  await waitFor(() => expect(sdk.activeKeys()).toEqual([]));
});
