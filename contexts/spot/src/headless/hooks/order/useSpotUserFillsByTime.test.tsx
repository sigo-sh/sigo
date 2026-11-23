// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { Address, Network } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotUserFillsByTime } from "./useSpotUserFillsByTime";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
const raw = {
  coin: "PURR/USDC",
  oid: 1,
  tid: 7,
  time: 1500,
  px: "2613.0772",
  sz: "0.2000",
  side: "B",
  dir: "Close Short",
  crossed: true,
  fee: "0",
  feeToken: "USDC",
  closedPnl: "0",
  hash: "0xabc",
};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function harness(network: Network = "testnet", sharedClient?: QueryClient) {
  const sdk = new FakeSubscriptionClient();
  const read = vi.fn().mockResolvedValue([raw, { ...raw, coin: "BTC" }]);
  const qc =
    sharedClient ?? new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const deps = {
    infoClient: { userFillsByTime: read } as unknown as InfoClient,
    ...sdk.realtime(),
    network,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
    </QueryClientProvider>
  );
  return { sdk, read, qc, wrapper };
}
it("相同账户/coin/窗口命中缓存；coin、钱包与窗口隔离，原串不丢", async () => {
  const { read, qc, wrapper } = harness();
  const { result, rerender } = renderHook(
    ({ coin, address }) => useSpotUserFillsByTime(address, coin, true),
    { wrapper, initialProps: { coin: "PURR/USDC", address: USER } },
  );
  const first = await qc.fetchQuery(result.current.query(1, 2));
  expect(result.current.project(first)[0]).toMatchObject({
    rawPrice: "2613.0772",
    rawSize: "0.2000",
  });
  expect(first).toHaveLength(1);
  await qc.fetchQuery(result.current.query(1, 2));
  expect(read).toHaveBeenCalledTimes(1);
  await qc.fetchQuery(result.current.query(2, 3));
  rerender({ coin: "BTC", address: USER });
  await qc.fetchQuery(result.current.query(1, 2));
  rerender({ coin: "PURR/USDC", address: "0x0000000000000000000000000000000000000001" as Address });
  await qc.fetchQuery(result.current.query(1, 2));
  expect(read).toHaveBeenCalledTimes(4);
});
it("当前coin WS burst debounce一次；无关coin不失效，断线snapshot与离开返回均重读", async () => {
  const { read, qc, sdk, wrapper } = harness();
  const { result, rerender } = renderHook(
    ({ enabled }) => useSpotUserFillsByTime(USER, "PURR/USDC", enabled),
    { wrapper, initialProps: { enabled: true } },
  );
  await waitFor(() => expect(sdk.activeKeys()).toContain(`userFills:${USER}`));
  await qc.fetchQuery(result.current.query(1, 2));
  vi.useFakeTimers();
  act(() =>
    sdk.push("userFills", { user: USER }, { fills: [{ ...raw, coin: "SOL" }], isSnapshot: false }),
  );
  await qc.fetchQuery(result.current.query(1, 2));
  expect(read).toHaveBeenCalledTimes(1);
  act(() => {
    sdk.push("userFills", { user: USER }, { fills: [raw], isSnapshot: false });
    sdk.push("userFills", { user: USER }, { fills: [raw], isSnapshot: false });
  });
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(result.current.version).toBe("testnet:1");
  await qc.fetchQuery(result.current.query(1, 2));
  expect(read).toHaveBeenCalledTimes(2);
  act(() => sdk.push("userFills", { user: USER }, { fills: [], isSnapshot: true }));
  await act(() => vi.advanceTimersByTimeAsync(300));
  await qc.fetchQuery(result.current.query(1, 2));
  expect(read).toHaveBeenCalledTimes(3);
  rerender({ enabled: false });
  read.mockResolvedValue([{ ...raw, tid: 8, px: "2602.553" }]);
  rerender({ enabled: true });
  const returned = await qc.fetchQuery(result.current.query(1, 2));
  expect(result.current.project(returned)[0]?.rawPrice).toBe("2602.553");
  expect(read).toHaveBeenCalledTimes(4);
});
it("WS增量取消正在等待的旧窗口，迟到结果不写回；新查询返回新成交", async () => {
  const { read, qc, sdk, wrapper } = harness();
  const { result } = renderHook(() => useSpotUserFillsByTime(USER, "PURR/USDC", true), { wrapper });
  await waitFor(() => expect(sdk.activeKeys()).toContain(`userFills:${USER}`));
  let finish: (value: unknown) => void = () => undefined;
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = qc.fetchQuery(result.current.query(1, 2));
  const rejection = expect(pending).rejects.toMatchObject({ name: "Error" });
  act(() => sdk.push("userFills", { user: USER }, { fills: [raw], isSnapshot: false }));
  await rejection;
  finish([raw]);
  await Promise.resolve();
  expect(qc.getQueryData(result.current.query(1, 2).queryKey)).toBeUndefined();
  const returned = await qc.fetchQuery(result.current.query(1, 2));
  expect(returned).toHaveLength(1);
});

it("同钱包coin切网络时缓存和刷新身份都隔离", async () => {
  const testnet = harness();
  const mainnet = harness("mainnet", testnet.qc);
  const first = renderHook(() => useSpotUserFillsByTime(USER, "PURR/USDC", true), {
    wrapper: testnet.wrapper,
  });
  const second = renderHook(() => useSpotUserFillsByTime(USER, "PURR/USDC", true), {
    wrapper: mainnet.wrapper,
  });
  expect(first.result.current.version).toBe("testnet:0");
  expect(second.result.current.version).toBe("mainnet:0");
  await testnet.qc.fetchQuery(first.result.current.query(1, 2));
  await testnet.qc.fetchQuery(second.result.current.query(1, 2));
  expect(testnet.read).toHaveBeenCalledOnce();
  expect(mainnet.read).toHaveBeenCalledOnce();
  expect(first.result.current.query(1, 2).queryKey).not.toEqual(
    second.result.current.query(1, 2).queryKey,
  );
});
