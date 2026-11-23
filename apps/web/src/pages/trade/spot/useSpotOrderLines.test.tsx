import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket, type TestSpotRuntime } from "@sigla/spot/testing";
import { toast } from "@sigla/uikit/ui/sonner";

import { useSpotOrderLines } from "./useSpotOrderLines";

const mocks = vi.hoisted(() => ({
  /** 签名者替身的 SDK 撤单口：真 `useCancelSpotOrderActions` → `SpotExchangeRepository.cancelOrder` 打到这里。 */
  cancel: vi.fn(),
  hasSigner: true,
  ready: true,
}));
const master = "0x1111111111111111111111111111111111111111" as const;
const market = new SpotMarket({
  name: "PURR",
  quote: "USDC",
  wsCoin: "PURR/USDC",
  assetIndex: 0,
  tokenIdx: 1,
  quoteTokenIdx: 0,
  szDecimals: 0,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  isCanonical: true,
  isStrict: false,
});
/** SDK cancel 成功回执。 */
const CANCEL_OK = { status: "ok", response: { type: "cancel", data: { statuses: ["success"] } } };
/** HL spot 下单 / 撤单 asset = 10000 + spot index。 */
const PURR_ASSET = 10_000 + market.assetIndex;

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: {
    loading: vi.fn(() => "cancel-toast"),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

i18n.load("en", {});
i18n.activate("en");

let runtime: TestSpotRuntime;

/** 挂单（openOrders WS）、撤单 mutation 全走真 spot hook + fake runtime。 */
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, runtime),
        ]}
      >
        <I18nProvider i18n={i18n}>
          {/* 写门与签名者是 account 的边界：会话经 `@sigla/account/testing` 摆（master 即真
              useMasterAddress 的读身份），门态经适配 Provider 按用例摆，签名者只给撤单口。 */}
          <TestAccountProvider
            account={master}
            {...(mocks.hasSigner
              ? {
                  signer: createTestTradingSigner({
                    accountAddress: master,
                    exchange: { cancel: mocks.cancel },
                  }),
                }
              : {})}
          >
            <TradingWriteIntentAdapterProvider
              gateKind={mocks.ready ? "Ready" : "Resolving"}
              guard={() => mocks.ready}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              {children}
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}
let queryClient: QueryClient;

/** HL openOrders wire 行。 */
function order(oid: number, coin = "PURR/USDC") {
  return {
    oid,
    coin,
    side: "B",
    limitPx: "2.5",
    sz: "5",
    origSz: "5",
    timestamp: 1,
    orderType: "Limit",
  };
}

function pushOrders(orders: readonly ReturnType<typeof order>[]) {
  act(() => {
    runtime.sdk.push("openOrders", { user: master }, { user: master, orders });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasSigner = true;
  mocks.ready = true;
  mocks.cancel.mockResolvedValue(CANCEL_OK);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  runtime = createTestSpotRuntime({
    markets: [market],
    frames: [
      {
        method: "openOrders",
        params: { user: master },
        data: { user: master, orders: [order(42), order(43, "@1")] },
      },
    ],
  });
});
/** 挂起中的撤单：pending 记录是 spot 内核的进程级登记，用例结束必须让它落地，不能串到下一例。 */
let settleHanging: (() => void) | undefined;
afterEach(async () => {
  settleHanging?.();
  settleHanging = undefined;
  await act(async () => undefined);
  cleanup();
});

async function renderLines() {
  const view = renderHook(() => useSpotOrderLines(market, "4.6024"), { wrapper });
  await waitFor(() => expect(view.result.current.orderLines).toHaveLength(1));
  return view;
}

describe("spot 挂单线撤单接线", () => {
  it("读 master+活跃需求，✕ 路由到 spot action，复用订单表 toast", async () => {
    const { result } = await renderLines();
    // 读身份取 master，且活跃需求下 openOrders 订阅在场。
    expect(runtime.sdk.activeKeys()).toContain(`openOrders:${master}`);
    act(() => result.current.onOrderLineCancel({ lineId: "42" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Canceled order", { id: "cancel-toast" }),
    );
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith({ cancels: [{ a: PURR_ASSET, o: 42 }] });
    expect(toast.loading).toHaveBeenCalledWith("Canceling");
  });

  it.each(["signer", "gate", "pending"])("%s 不就绪时保留只读线且不发撤单", async (blocker) => {
    mocks.hasSigner = blocker !== "signer";
    mocks.ready = blocker !== "gate";
    const { result, rerender } = await renderLines();
    if (blocker === "pending") {
      // 先发一笔永不返回的撤单让 42 进入 pending，再验这一帧的只读与防重。
      mocks.cancel.mockImplementation(
        () =>
          new Promise((resolve) => {
            settleHanging = () => resolve(CANCEL_OK);
          }),
      );
      act(() => result.current.onOrderLineCancel({ lineId: "42" }));
      await waitFor(() => expect(mocks.cancel).toHaveBeenCalledOnce());
      rerender();
      vi.mocked(toast.loading).mockClear();
      mocks.cancel.mockClear();
    }
    expect(result.current.orderLines[0]).toMatchObject({ editable: false, cancellable: false });
    act(() => result.current.onOrderLineCancel({ lineId: "42" }));
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(toast.loading).not.toHaveBeenCalled();
  });

  it("pending 当帧阻止重复撤，WS 移除后无线；旧/其他 coin 回调不能撤", async () => {
    let resolveCancel: (() => void) | undefined;
    mocks.cancel.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCancel = () => resolve(CANCEL_OK);
        }),
    );
    const { result, rerender } = await renderLines();
    act(() => {
      result.current.onOrderLineCancel({ lineId: "42" });
      result.current.onOrderLineCancel({ lineId: "42" });
      result.current.onOrderLineCancel({ lineId: "43" });
      result.current.onOrderLineCancel({ lineId: "not-an-oid" });
    });
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledOnce());
    rerender();
    expect(result.current.orderLines[0]?.cancellable).toBe(false);
    await act(async () => resolveCancel?.());
    pushOrders([]);
    await waitFor(() => expect(result.current.orderLines).toEqual([]));
    act(() => result.current.onOrderLineCancel({ lineId: "42" }));
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it("切到另一 spot 协议 coin 后不残留当前线，未解析市场不投影", async () => {
    const other = new SpotMarket({ ...market, wsCoin: "@1" });
    const { result, rerender } = renderHook(
      ({ active }: { active: SpotMarket | undefined }) => useSpotOrderLines(active, "4.6024"),
      { wrapper, initialProps: { active: market as SpotMarket | undefined } },
    );
    await waitFor(() => expect(result.current.orderLines).toHaveLength(1));
    rerender({ active: other });
    expect(result.current.orderLines.map((line) => line.id)).toEqual(["43"]);
    act(() => result.current.onOrderLineCancel({ lineId: "42" }));
    expect(mocks.cancel).not.toHaveBeenCalled();
    rerender({ active: undefined });
    expect(result.current.orderLines).toEqual([]);
  });
});
