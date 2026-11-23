// @vitest-environment jsdom
/**
 * useSpotModifyOrderMutation —— spot 改单的唯一提交点，终态分类归它（SIGLA-1238，镜像 perps SIGLA-514）：
 * `mutateAsync` 永不 reject，改吐 accepted / rejected / unknown。
 *
 * 三态必须成组测：把 unknown 当 rejected 报出去，用户会去改第二遍——而第一笔可能已经生效。
 */
import type { JSX, PropsWithChildren } from "react";
import { ApiRequestError } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingSigner } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";

import type { SpotModifyOrder } from "../../../application/order/modify/prepareSpotOpenOrderModify";
import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotOpenOrder } from "../../../domain/entities/SpotOpenOrder";
import type { SpotRuntime } from "../../providers/spotRuntime";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useSpotModifyOrderWrites } from "../../stores/useSpotModifyOrderWrites";
import { useSpotExchangeRepo } from "./useSpotExchangeRepo";
import { useSpotModifyOrderMutation } from "./useSpotModifyOrderMutation";

vi.mock("./useSpotExchangeRepo", () => ({ useSpotExchangeRepo: vi.fn() }));
vi.mock("../../providers/spotRuntimeSlot", () => ({ useSpotRuntime: vi.fn() }));

const useRepoMock = vi.mocked(useSpotExchangeRepo);
const useRuntimeMock = vi.mocked(useSpotRuntime);

const ADDR = "0x00000000000000000000000000000000000000aa" as Address;
const signer = { accountAddress: ADDR } as unknown as TradingSigner;

const market = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  isCanonical: true,
  isStrict: true,
});

const order: SpotModifyOrder = {
  a: 10000,
  b: true,
  p: "3.6",
  s: "4",
  r: false,
  t: { limit: { tif: "Gtc" } },
};

function openOrder(oid: number): SpotOpenOrder {
  return new SpotOpenOrder({
    oid,
    coin: "PURR/USDC",
    side: "buy",
    limitPx: "3.6",
    sz: "4",
    origSz: "4",
    timestamp: 1,
    orderType: "Limit",
    tif: "Gtc",
  });
}

/** 假 runtime：只实现 openOrders 订阅，`push` 模拟 WS 帧。 */
function fakeRuntime() {
  let listener: ((orders: ReadonlyArray<SpotOpenOrder>) => void) | undefined;
  const runtime = {
    sub: {
      subscribeOpenOrders: (_addr: Address, cb: (orders: ReadonlyArray<SpotOpenOrder>) => void) => {
        listener = cb;
        return () => {
          listener = undefined;
        };
      },
    },
  } as unknown as SpotRuntime;
  return { runtime, push: (orders: ReadonlyArray<SpotOpenOrder>) => listener?.(orders) };
}

function wrapper({ children }: PropsWithChildren): JSX.Element {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  useSpotModifyOrderWrites.setState({ byOid: {} });
});

describe("useSpotModifyOrderMutation", () => {
  it("accepted：把 oid + order body 提交给 repo，不登记未确认写", async () => {
    const repo = { modifyOrder: vi.fn().mockResolvedValue(undefined) };
    useRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useSpotExchangeRepo>);
    useRuntimeMock.mockReturnValue(fakeRuntime().runtime);

    const { result } = renderHook(() => useSpotModifyOrderMutation(signer), { wrapper });
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toEqual({ kind: "accepted", oid: 42 });
    expect(repo.modifyOrder).toHaveBeenCalledWith(market, { oid: 42, order });
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeUndefined();
  });

  it("rejected：HL 明确拒绝原样透出原因，不登记未确认写", async () => {
    const rejection = new ApiRequestError(
      { status: "err", response: "Order price cannot be more than 80% away" },
      "Order price cannot be more than 80% away",
    );
    const repo = { modifyOrder: vi.fn().mockRejectedValue(rejection) };
    useRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useSpotExchangeRepo>);
    useRuntimeMock.mockReturnValue(fakeRuntime().runtime);

    const { result } = renderHook(() => useSpotModifyOrderMutation(signer), { wrapper });
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toMatchObject({ kind: "rejected", oid: 42 });
    expect(outcome.kind === "rejected" && outcome.message).toContain("80% away");
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeUndefined();
  });

  it("未开启交易（无 repo）：算 rejected —— 请求根本没出去，重试安全", async () => {
    useRepoMock.mockReturnValue(undefined);
    useRuntimeMock.mockReturnValue(fakeRuntime().runtime);

    const { result } = renderHook(() => useSpotModifyOrderMutation(undefined), { wrapper });
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toMatchObject({ kind: "rejected", oid: 42 });
  });

  it("unknown：传输态不明 ⇒ 登记未确认写；权威挂单里原 oid 消失（新单出现）才解除", async () => {
    const repo = { modifyOrder: vi.fn().mockRejectedValue(new Error("Failed to fetch")) };
    useRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useSpotExchangeRepo>);
    const { runtime, push } = fakeRuntime();
    useRuntimeMock.mockReturnValue(runtime);

    const { result } = renderHook(() => useSpotModifyOrderMutation(signer), { wrapper });
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toMatchObject({ kind: "unknown", oid: 42 });
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeDefined();

    // 原单还在 ⇒ 没收敛。
    push([openOrder(42)]);
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeDefined();
    // 原 oid 消失、改后单（新 oid）出现 ⇒ 收敛。
    push([openOrder(43)]);
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeUndefined();
  });

  it("unknown：权威快照为空不算收敛，留给 30s 超时出口", async () => {
    vi.useFakeTimers();
    const repo = { modifyOrder: vi.fn().mockRejectedValue(new Error("Failed to fetch")) };
    useRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useSpotExchangeRepo>);
    const { runtime, push } = fakeRuntime();
    useRuntimeMock.mockReturnValue(runtime);

    const { result } = renderHook(() => useSpotModifyOrderMutation(signer), { wrapper });
    await result.current.mutateAsync({ market, oid: 42, order });

    push([]);
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeDefined();
    vi.advanceTimersByTime(30_000);
    expect(useSpotModifyOrderWrites.getState().byOid[42]).toBeUndefined();
  });
});
