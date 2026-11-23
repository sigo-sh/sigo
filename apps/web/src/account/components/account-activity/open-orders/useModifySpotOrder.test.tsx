// @vitest-environment jsdom
/**
 * useModifySpotOrder（apps/web 壳绑定）编排分支（SIGLA-1238），与 perps `useModifyOrder` 同口径：
 * - noop → 不发请求，回调 onDone（静默关编辑器）
 * - blocked → 不发请求、不回调 onDone，弹 error toast
 * - ready → 提交，三态落 toast；rejected 保留编辑态
 *
 * 纯计划器与提交编排（真 action / mutation / repository）保留真实：fake spot runtime + 写意图门 adapter，
 * 只替身签名者的 SDK `modify` 写口与 uikit toast。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { ApiRequestError } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket, SpotOpenOrder } from "@sigla/spot/testing";

import { useModifySpotOrder } from "./useModifySpotOrder";

const toastError = vi.fn();
const toastSuccess = vi.fn();
const toastWarning = vi.fn();
const toastLoading = vi.fn((_msg: string) => "toast-id");
let gateBlocked = false;

const mocks = vi.hoisted(() => ({
  /** signer 的 SDK `modify` 写口：resolve = 受理；ApiRequestError = HL 明确拒绝（rejected）；其余抛错 = 结果不明。 */
  modify: vi.fn<(params: unknown) => Promise<unknown>>(),
}));

// 唯一写口替身：真 `useModifySpotOrderActions` → 真 mutation → 真 SpotExchangeRepository，只把签名者的 SDK client 换掉。
const signer = createTestTradingSigner({
  exchange: { modify: (params: unknown) => mocks.modify(params) },
});

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: {
    loading: (msg: string) => toastLoading(msg),
    success: (msg: string) => toastSuccess(msg),
    warning: (msg: string) => toastWarning(msg),
    error: (msg: string) => toastError(msg),
    dismiss: vi.fn(),
  },
}));

const PURR = new SpotMarket({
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

const order = new SpotOpenOrder({
  oid: 42,
  coin: "PURR/USDC",
  side: "buy",
  limitPx: "3.682",
  sz: "4",
  origSz: "4",
  timestamp: 1,
  orderType: "Limit",
  tif: "Alo",
});

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
        ]}
      >
        <TestAccountProvider signer={signer}>
          <TradingWriteIntentAdapterProvider
            gateKind={gateBlocked ? "NeedsEnableTrading" : "Ready"}
            guard={() => !gateBlocked}
            requestEnableTrading={vi.fn()}
            connect={vi.fn()}
          >
            <I18nProvider i18n={i18n}>{children}</I18nProvider>
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  gateBlocked = false;
  mocks.modify.mockResolvedValue({ status: "ok", response: { type: "default" } });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("useModifySpotOrder", () => {
  it("noop（规整后同值）：不发请求，回调 onDone", () => {
    const onDone = vi.fn();
    const { result } = renderHook(() => useModifySpotOrder(), { wrapper });
    act(() => {
      result.current.submit({ market: PURR, order, field: "price", rawInput: "3.682" }, onDone);
    });
    expect(mocks.modify).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("blocked（非法输入）：error toast，不发请求，不回调 onDone", () => {
    const onDone = vi.fn();
    const { result } = renderHook(() => useModifySpotOrder(), { wrapper });
    act(() => {
      result.current.submit({ market: PURR, order, field: "size", rawInput: "0.4" }, onDone);
    });
    expect(toastError).toHaveBeenCalledWith("Please enter a valid number");
    expect(mocks.modify).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("ready + accepted：提交 a=10000 的 modify body（TIF 原样），落 `Modified order`，关编辑器", async () => {
    const onDone = vi.fn();
    const { result } = renderHook(() => useModifySpotOrder(), { wrapper });
    act(() => {
      result.current.submit({ market: PURR, order, field: "price", rawInput: "3.6" }, onDone);
    });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Modified order"));
    expect(mocks.modify).toHaveBeenCalledWith({
      oid: 42,
      a: true,
      order: {
        a: 10000,
        b: true,
        p: "3.6",
        s: "4",
        r: false,
        t: { limit: { tif: "Alo" } },
      },
    });
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("rejected：error toast，保留编辑态（不回调 onDone）", async () => {
    mocks.modify.mockRejectedValueOnce(
      new ApiRequestError({ status: "err", response: "Order has invalid price." }),
    );
    const onDone = vi.fn();
    const { result } = renderHook(() => useModifySpotOrder(), { wrapper });
    act(() => {
      result.current.submit({ market: PURR, order, field: "price", rawInput: "3.6" }, onDone);
    });
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(onDone).not.toHaveBeenCalled();
  });

  it("unknown：warning toast，收编辑器（最终答案在权威挂单里）", async () => {
    mocks.modify.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const onDone = vi.fn();
    const { result } = renderHook(() => useModifySpotOrder(), { wrapper });
    act(() => {
      result.current.submit({ market: PURR, order, field: "price", rawInput: "3.6" }, onDone);
    });
    await waitFor(() => expect(toastWarning).toHaveBeenCalled());
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("门挡下：不出 toast，收编辑器", async () => {
    gateBlocked = true;
    const onDone = vi.fn();
    const { result } = renderHook(() => useModifySpotOrder(), { wrapper });
    act(() => {
      result.current.submit({ market: PURR, order, field: "price", rawInput: "3.6" }, onDone);
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(mocks.modify).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});
