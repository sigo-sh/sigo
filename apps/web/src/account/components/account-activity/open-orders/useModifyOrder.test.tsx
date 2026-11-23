// @vitest-environment jsdom
/**
 * useModifyOrder（apps/web 壳绑定）编排分支：
 * - noop → 不调 repo，回调 onDone（静默关编辑器）
 * - blocked → 不调 repo、不回调 onDone，弹 error toast
 * - ready → 经 SDK `modify` 提交，ack 成功回调 onDone
 *
 * 纯计划器 prepareOpenOrderModify 与成品写动作 `useModifyOrderActions` 都走真实现（fake perps runtime +
 * 测试 signer），只替换 SDK 写口 `exchange.modify` + uikit toast；回执三态由内核按写口的回包 / 异常类型分类。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  hlRejectError,
  hlTransportError,
  Order,
  PerpMarket,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";

import { useModifyOrder } from "./useModifyOrder";

/** HL SDK 改单写口（测试 signer 的 exchange 替身）：缺省受理；reject 值决定内核回执（明确拒绝 / 结果不明）。 */
const modify = vi.fn<(params: unknown) => Promise<unknown>>();
const toastError = vi.fn();
const toastSuccess = vi.fn();
const toastWarning = vi.fn();
const toastLoading = vi.fn((_msg: string) => "toast-id");
let gateBlocked = false;

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: {
    loading: (msg: string) => toastLoading(msg),
    success: (msg: string) => toastSuccess(msg),
    warning: (msg: string) => toastWarning(msg),
    error: (msg: string) => toastError(msg),
    dismiss: vi.fn(),
  },
}));

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const makeOrder = (oid: number) =>
  new Order({
    oid,
    coin: "ETH",
    side: "sell",
    limitPrice: "1600",
    size: "0.5",
    originalSize: "0.5",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
  });
const order = makeOrder(42);

// hook 用 useLingui() → 需 I18nProvider；激活空 en-US catalog，msg 回退英文源。
i18n.load("en-US", {});
i18n.activate("en-US");

const MASTER = asAddress("0x0000000000000000000000000000000000000001");

/** 真写动作的装配：fake perps runtime + 测试 signer（SDK `modify` 替身）+ 写门（`gateBlocked` 时挡下）。 */
function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={qc}>
        <RuntimeRegistryProvider
          create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime())]}
        >
          <TestAccountProvider
            account={MASTER}
            signer={createTestTradingSigner({ accountAddress: MASTER, exchange: { modify } })}
          >
            <TradingWriteIntentAdapterProvider
              gateKind={gateBlocked ? "NeedsEnableTrading" : "Ready"}
              guard={() => !gateBlocked}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              {children}
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}

beforeEach(() => {
  modify.mockReset().mockResolvedValue({ status: "ok", response: { type: "default" } });
  gateBlocked = false;
  toastError.mockReset();
  toastSuccess.mockReset();
  toastWarning.mockReset();
});

afterEach(() => {
  vi.clearAllTimers();
});

describe("useModifyOrder", () => {
  it("noop（改回原价）→ 不提交、回调 onDone", async () => {
    const { result } = renderHook(() => useModifyOrder(), { wrapper });
    const onDone = vi.fn();

    act(() => {
      result.current.submit({ market: ETH, order, field: "price", rawInput: "1600" }, onDone);
    });

    expect(modify).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledOnce();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("blocked（非法输入）→ 不提交、不回调 onDone、弹 error toast", async () => {
    const { result } = renderHook(() => useModifyOrder(), { wrapper });
    const onDone = vi.fn();

    act(() => {
      result.current.submit({ market: ETH, order, field: "price", rawInput: "0" }, onDone);
    });

    expect(modify).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Please enter a valid number");
  });

  it("ready → 提交已准备好的 order body 到 repo，成功后回调 onDone", async () => {
    const { result } = renderHook(() => useModifyOrder(), { wrapper });
    const onDone = vi.fn();

    act(() => {
      result.current.submit({ market: ETH, order, field: "price", rawInput: "1620" }, onDone);
    });

    await waitFor(() => expect(modify).toHaveBeenCalledOnce());
    expect(modify).toHaveBeenCalledWith(
      expect.objectContaining({
        oid: 42,
        order: expect.objectContaining({
          a: ETH.assetIndex,
          p: ETH.toWirePrice("1620"),
          s: ETH.formatSize("0.5"),
        }),
      }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    // 两段式逐字对齐官方：`Modify request submitted` → `Modified order`（SIGLA-1071）。
    expect(toastLoading).toHaveBeenCalledWith("Modify request submitted");
    expect(toastSuccess).toHaveBeenCalledWith("Modified order");
  });

  it("rejected（HL 明确拒绝）→ 原样透出原因、不回调 onDone（编辑态保留可改正）", async () => {
    modify.mockRejectedValue(hlRejectError("rejected"));
    const { result } = renderHook(() => useModifyOrder(), { wrapper });
    const onDone = vi.fn();

    act(() => {
      result.current.submit({ market: ETH, order, field: "size", rawInput: "1.25" }, onDone);
    });

    await waitFor(() => expect(modify).toHaveBeenCalledOnce());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("rejected"));
    expect(onDone).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("门挡下 → 不提交、不报失败，关编辑器交给门 UI", async () => {
    gateBlocked = true;
    const { result } = renderHook(() => useModifyOrder(), { wrapper });
    const onDone = vi.fn();

    act(() => {
      result.current.submit({ market: ETH, order, field: "price", rawInput: "1620" }, onDone);
    });

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(modify).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("unknown（结果未确认）→ warning 文案指向权威表、收编辑器，且不宣称失败", async () => {
    // 关键分野：**不能**落 error toast。把 unknown 报成失败，用户会去改第二遍，
    // 而第一笔可能已经生效（SIGLA-514 / SIGLA-498 同一条口径）。
    modify.mockRejectedValue(hlTransportError("Network request failed"));
    const { result } = renderHook(() => useModifyOrder(), { wrapper });
    const onDone = vi.fn();

    act(() => {
      result.current.submit({ market: ETH, order, field: "size", rawInput: "1.25" }, onDone);
    });

    await waitFor(() => expect(modify).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(toastWarning).toHaveBeenCalledWith(
        "We couldn't confirm this modification. Check Open Orders or Order History for the final state.",
      ),
    );
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("rejected 且原因是已知 HTTP 429 → 使用共享 write-error 投影", async () => {
    modify.mockRejectedValue(hlRejectError("429 Too Many Requests - null"));
    const { result } = renderHook(() => useModifyOrder(), { wrapper });

    act(() => {
      // 上一例的 unknown 把 oid 42 记成「待确认」（模块级 store，挡同 oid 重发）：本例换一笔挂单。
      result.current.submit({
        market: ETH,
        order: makeOrder(43),
        field: "size",
        rawInput: "1.25",
      });
    });

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Rate limited"));
  });
});
