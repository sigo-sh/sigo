// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  hlRejectError,
  hlTransportError,
  PerpMarket,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, type Address } from "@sigla/shared-kernel";

import { useLeverageForm } from "./useLeverageForm";

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => "toast-id"),
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

/** HL `updateLeverage` 写口（测试 signer 的 exchange 替身）：真 `useUpdateLeverageAction` 经它提交，回执由内核分类。 */
const updateLeverage = vi.fn<(params: unknown) => Promise<unknown>>();

vi.mock("sonner", () => ({ toast: toastMock }));

i18n.load("en-US", {});
i18n.activate("en-US");

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

/** testnet 实测的 HL 拒绝原文（SIGLA-100 复现记录，`{"status":"err","response":…}`）。 */
const HL_REJECT =
  "Isolated position does not have sufficient margin available to decrease leverage. To decrease leverage, add margin to the position.";

const AGENT = asAddress("0x0000000000000000000000000000000000000002");

// 门不再由 prop 传入（SIGLA-446 收成单一来源），改由真实 provider 产出——`TestAccountProvider`
// 摆 Ready 会话 + 预置 signer，真 SessionState 经既有 deriveTradingIntentGate，不是裸 stub。

/** 未确认写按 `(user, coin)` 记在模块级 store（SIGLA-498）：每个用例换一个账户地址，互不串扰。 */
let accountSeq = 0;
let master: Address;

function renderForm() {
  // `(user, coin)` 权威帧（`activeAssetData`）：没到之前提交会被内核判 rejected（SIGLA-510）。
  const runtime = createTestPerpsRuntime({
    markets: [market],
    frames: [
      {
        method: "activeAssetData",
        params: { user: master, coin: market.coin },
        data: {
          user: master,
          coin: market.coin,
          leverage: { type: "isolated", value: 25, rawUsd: "0" },
          availableToTrade: ["1000", "1000"],
          maxTradeSzs: ["1", "1"],
          markPx: "100",
        },
      },
    ],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(
    () =>
      useLeverageForm({
        market,
        resolved: { leverage: 25, marginMode: "isolated" },
        onClose: vi.fn(),
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <I18nProvider i18n={i18n}>
          <QueryClientProvider client={queryClient}>
            <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
              <TestAccountProvider
                account={master}
                agent={AGENT}
                signer={createTestTradingSigner({
                  accountAddress: master,
                  agentAddress: AGENT,
                  exchange: { updateLeverage },
                })}
              >
                <TradingWriteIntentProvider renderExplainer={() => null}>
                  {children}
                </TradingWriteIntentProvider>
              </TestAccountProvider>
            </RuntimeRegistryProvider>
          </QueryClientProvider>
        </I18nProvider>
      ),
    },
  );
}

beforeEach(() => {
  toastMock.loading.mockClear();
  toastMock.error.mockClear();
  toastMock.success.mockClear();
  toastMock.warning.mockClear();
  updateLeverage.mockReset();
  accountSeq += 1;
  master = asAddress(`0x${accountSeq.toString(16).padStart(40, "0")}`);
});

describe("useLeverageForm 杠杆草稿", () => {
  it.each([
    ["3", "30", 3],
    ["2", "26", 2],
  ])("候选值 %s → %s 超过市场上限时拒绝本次输入", (acceptedDraft, rejectedDraft, leverage) => {
    const { result } = renderForm();

    act(() => {
      result.current.actions.changeDraft(acceptedDraft);
    });
    act(() => {
      result.current.actions.changeDraft(rejectedDraft);
    });

    expect(result.current.state).toMatchObject({
      draft: acceptedDraft,
      sliderValue: leverage,
      isValid: true,
      canConfirm: true,
    });
  });

  it("前导零后再键入数字整拒，停在 0（对齐官方，SIGLA-1314）", () => {
    const { result } = renderForm();

    act(() => {
      result.current.actions.changeDraft("0");
    });
    act(() => {
      result.current.actions.changeDraft("05");
    });

    expect(result.current.state.draft).toBe("0");
  });

  it("粘贴夹杂字母整拒，值不变（不回归）", () => {
    const { result } = renderForm();

    act(() => {
      result.current.actions.changeDraft("1");
    });
    act(() => {
      result.current.actions.changeDraft("12abc");
    });

    expect(result.current.state.draft).toBe("1");
  });
});

/** 订阅在微任务里建立、权威帧随后推到（含 rAF 合帧）；真时钟下等一拍宏任务再提交。 */
async function renderSettledForm() {
  const rendered = renderForm();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return rendered;
}

describe("useLeverageForm 失败反馈", () => {
  // SIGLA-498 / ADR-0311：回执由内核给——只有 rejected 才是失败，unknown 落中性提醒，accepted 关窗。
  // 回执分类见 perps `tradingModeReceipt.test`；这里由 SDK 写口的回包 / 异常驱动，只钉 code → toast 的接线。
  it("HL 给出可操作原因时 toast 透出原文", async () => {
    updateLeverage.mockRejectedValueOnce(hlRejectError(HL_REJECT));

    const { result } = await renderSettledForm();
    act(() => {
      result.current.actions.changeDraft("1");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
    expect(toastMock.error.mock.calls[0]?.[0]).toContain("add margin to the position");
  });

  it("HL 无可读原因时兜底文案不承诺「再试一次」", async () => {
    updateLeverage.mockRejectedValueOnce(hlRejectError(""));

    const { result } = await renderSettledForm();
    act(() => {
      result.current.actions.changeDraft("1");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
    expect(toastMock.error.mock.calls[0]?.[0]).not.toContain("try again");
  });
  it("受理即成功：同一 toast 由 Leverage change pending 原位变 Changed leverage，且不进失败分支", async () => {
    // 写口先挂住：in-flight 期间起 loading toast，放行后同一 toast 原位落成功。
    let accept: (value: unknown) => void = () => undefined;
    updateLeverage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );

    const { result } = await renderSettledForm();
    act(() => {
      result.current.actions.changeDraft("1");
    });
    act(() => {
      result.current.actions.submit();
    });

    // 文案逐字对齐官方（SIGLA-1071）。
    await waitFor(() => expect(toastMock.loading).toHaveBeenCalledWith("Leverage change pending"));
    act(() => accept({ status: "ok", response: { type: "default" } }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledTimes(1));
    expect(toastMock.success.mock.calls[0]?.[0]).toBe("Changed leverage");
    expect(toastMock.success.mock.calls[0]?.[1]).toMatchObject({ id: "toast-id" });
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("未确认的写落 warning，不报拒绝", async () => {
    updateLeverage.mockRejectedValueOnce(hlTransportError("fetch failed"));

    const { result } = await renderSettledForm();
    act(() => {
      result.current.actions.changeDraft("1");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(toastMock.warning).toHaveBeenCalledTimes(1));
    expect(toastMock.warning.mock.calls[0]?.[0]).toContain("We couldn't confirm this update.");
    expect(toastMock.error).not.toHaveBeenCalled();
  });
});
