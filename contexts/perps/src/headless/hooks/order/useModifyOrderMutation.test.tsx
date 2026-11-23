// @vitest-environment jsdom
/**
 * useModifyOrderMutation —— 改单的唯一提交点（ADR-0108 决策 7 把它从壳搬回内核），
 * 且**终态分类也归它**（SIGLA-514）：`mutateAsync` 永不 reject，改吐 accepted / rejected / unknown。
 *
 * 三态必须成组测，只测其中两条就会漏掉最贵的那条：把 unknown 当 rejected 报出去，用户会去
 * 改第二遍——而第一笔可能已经生效。
 */
import type { JSX, PropsWithChildren } from "react";
import { ApiRequestError } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { ModifyOrder } from "../../../application/order/modify/modifyOrderBody";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useModifyOrderWrites } from "../../stores/useModifyOrderWrites";
import { useExchangeRepo } from "./useExchangeRepo";
import { useModifyOrderMutation } from "./useModifyOrderMutation";

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => ({}),
  useMasterAddress: () => "0xabc",
}));
vi.mock("./useExchangeRepo", () => ({ useExchangeRepo: vi.fn(), useExchangeBundle: vi.fn() }));

const useExchangeRepoMock = vi.mocked(useExchangeRepo);

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const order = {
  a: 4,
  b: true,
  p: "1620.0",
  s: "0.5",
  r: false,
  t: { limit: { tif: "Gtc" } },
} satisfies ModifyOrder;

function wrapperFor(qc: QueryClient): (props: PropsWithChildren) => JSX.Element {
  return function Wrapper({ children }: PropsWithChildren): JSX.Element {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

/**
 * 假挂单 feed：按地址分 entry 的接收层（reconcile 只读 `data[].oid`），外加写后回读的观察点。
 * 每个用例新建一份，地址间互不串。
 */
function createOpenOrdersFeed() {
  const stores = new Map<string, StoreApi<{ data: ReadonlyArray<{ oid: number }> | undefined }>>();
  const receivedFor = (address: string) => {
    let store = stores.get(address);
    if (store === undefined) {
      store = createStore(() => ({
        data: undefined as ReadonlyArray<{ oid: number }> | undefined,
      }));
      stores.set(address, store);
    }
    return store;
  };
  return {
    receivedFor,
    refresh: vi.fn(() => Promise.resolve()),
    refreshAll: vi.fn(() => Promise.resolve()),
  };
}

const runtime = vi.hoisted(() => ({
  account: {} as { openOrders?: ReturnType<typeof createOpenOrdersFeed> },
}));
vi.mock("../../providers/perpsRuntimeSlot", () => ({ usePerpsRuntime: () => runtime }));

let openOrdersFeed = createOpenOrdersFeed();
beforeEach(() => {
  openOrdersFeed = createOpenOrdersFeed();
  runtime.account.openOrders = openOrdersFeed;
});

/** 权威挂单（reconcile 只读 `oid`）。 */
function seedOpenOrders(oids: ReadonlyArray<number>, addr = "0xabc"): void {
  openOrdersFeed.receivedFor(addr).setState({ data: oids.map((oid) => ({ oid })) });
}

function renderMutation(qc: QueryClient) {
  return renderHook(() => useModifyOrderMutation(), { wrapper: wrapperFor(qc) });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useModifyOrderWrites.setState({ byOid: {} });
});

describe("useModifyOrderMutation", () => {
  it("accepted：把 oid + order body 提交给 repo，并回读权威挂单", async () => {
    const repo = { modifyOrder: vi.fn().mockResolvedValue(undefined) };
    const qc = createQueryClient();
    useExchangeRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useExchangeRepo>);

    const { result } = renderMutation(qc);
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toEqual({ kind: "accepted", oid: 42 });
    expect(repo.modifyOrder).toHaveBeenCalledWith(market, { oid: 42, order });
    await waitFor(() => expect(openOrdersFeed.refreshAll).toHaveBeenCalled());
  });

  it("rejected：HL 明确拒绝原样透出原因，不登记未确认写、不回读投影", async () => {
    const rejection = new ApiRequestError(
      { status: "err", response: "Order price cannot be more than 80% away" },
      "Order price cannot be more than 80% away",
    );
    const repo = { modifyOrder: vi.fn().mockRejectedValue(rejection) };
    const qc = createQueryClient();
    useExchangeRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useExchangeRepo>);

    const { result } = renderMutation(qc);
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toMatchObject({ kind: "rejected", oid: 42 });
    expect(outcome.kind === "rejected" && outcome.message).toContain("80% away");
    expect(useModifyOrderWrites.getState().byOid[42]).toBeUndefined();
    expect(openOrdersFeed.refreshAll).not.toHaveBeenCalled();
  });

  it("未开启交易（无 repo）：算 rejected —— 请求根本没出去，重试安全，不是「结果未知」", async () => {
    const qc = createQueryClient();
    useExchangeRepoMock.mockReturnValue(undefined);

    const { result } = renderMutation(qc);
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toMatchObject({ kind: "rejected", oid: 42 });
    expect(outcome.kind === "rejected" && outcome.message).toContain("trading is not enabled");
    expect(useModifyOrderWrites.getState().byOid[42]).toBeUndefined();
  });

  it("unknown：传输层失败不当成拒绝，登记未确认写并照样回读投影（好让收敛更快发生）", async () => {
    const repo = { modifyOrder: vi.fn().mockRejectedValue(new Error("Network request failed")) };
    const qc = createQueryClient();
    seedOpenOrders([42]);
    useExchangeRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useExchangeRepo>);

    const { result } = renderMutation(qc);
    const outcome = await result.current.mutateAsync({ market, oid: 42, order });

    expect(outcome).toEqual({
      kind: "unknown",
      oid: 42,
      message: "Network request failed",
    });
    expect(useModifyOrderWrites.getState().byOid[42]).toEqual({
      message: "Network request failed",
    });
    await waitFor(() => expect(openOrdersFeed.refreshAll).toHaveBeenCalled());
  });

  it("unknown 的封锁只认**本账户**挂单：别人的挂单列表不许把它当场解锁", async () => {
    // 挂单 feed 按地址分 entry：vault 详情页 / Portfolio 跨账户各占一个。那些列表里当然没有本单的
    // oid —— 若读错了地址，锁会在登记的同一 tick 就被清掉，等于从来不存在。
    const repo = { modifyOrder: vi.fn().mockRejectedValue(new Error("Network request failed")) };
    const qc = createQueryClient();
    seedOpenOrders([42]);
    seedOpenOrders([999], "0xvault");
    useExchangeRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useExchangeRepo>);

    const { result } = renderMutation(qc);
    await result.current.mutateAsync({ market, oid: 42, order });

    expect(useModifyOrderWrites.getState().byOid[42]).toBeDefined();
  });

  it("unknown 的收敛：权威挂单里原 oid 消失即解除封锁（HL modify 以新 oid 建 replacement 单）", async () => {
    const repo = { modifyOrder: vi.fn().mockRejectedValue(new Error("Network request failed")) };
    const qc = createQueryClient();
    seedOpenOrders([42]);
    useExchangeRepoMock.mockReturnValue(repo as unknown as ReturnType<typeof useExchangeRepo>);

    const { result } = renderMutation(qc);
    await result.current.mutateAsync({ market, oid: 42, order });
    expect(useModifyOrderWrites.getState().byOid[42]).toBeDefined();

    // 原 oid 还在 ⇒ 仍然封锁（权威投影还没给出答案）。
    seedOpenOrders([42, 43]);
    expect(useModifyOrderWrites.getState().byOid[42]).toBeDefined();

    seedOpenOrders([43]);
    await waitFor(() => expect(useModifyOrderWrites.getState().byOid[42]).toBeUndefined());
  });
});
