// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountType } from "@sigla/account";
import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type PerpsRuntime } from "@sigla/perps";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { useAccountTypeForm } from "./useAccountTypeForm";

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => "toast-id"),
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

/** HL `userSetAbstraction` 写口替身：真 `useChangeAccountType` → 真 AccountModeRepository（含 L1 拒单 ACL）落到这里。 */
const userSetAbstraction = vi.fn<(args: unknown) => Promise<unknown>>();
// 真 `useRefreshSpotAccounts` 跑在 fake spot runtime 上：写后回读落到账户 feed 的 `refreshAll`。
const spotRuntime = createTestSpotRuntime();
const refreshSpotAccounts = vi.spyOn(spotRuntime.accountFeed, "refreshAll");

vi.mock("sonner", () => ({ toast: toastMock }));

/** 假 perps runtime：只给写后回读门要的两条账户 feed（SIG-64 起回读即 feed 的 refreshAll）。 */
function fakePerpsRuntime() {
  const feed = () => ({
    refresh: vi.fn(() => Promise.resolve()),
    refreshAll: vi.fn(() => Promise.resolve()),
  });
  return { account: { summary: feed(), openOrders: feed() } };
}

i18n.load("en-US", {});
i18n.activate("en-US");

function renderForm(onClose = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const perps = fakePerpsRuntime();
  return {
    ...renderHook(
      () =>
        useAccountTypeForm({
          currentMode: "unifiedAccount",
          onClose,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>
            <RuntimeRegistryProvider
              create={() => [
                bindRuntime(spotRuntimeSlot, spotRuntime),
                bindRuntime(perpsRuntimeSlot, perps as unknown as PerpsRuntime),
              ]}
            >
              <TestAccountProvider
                accountMode={{
                  info: { userAbstraction: () => Promise.resolve("unifiedAccount") },
                  exchange: { userSetAbstraction },
                }}
              >
                <I18nProvider i18n={i18n}>{children}</I18nProvider>
              </TestAccountProvider>
            </RuntimeRegistryProvider>
          </QueryClientProvider>
        ),
      },
    ),
    refreshPerpsAccount: perps.account.summary.refreshAll,
    onClose,
  };
}

beforeEach(() => {
  userSetAbstraction.mockReset();
  refreshSpotAccounts.mockClear();
  toastMock.loading.mockClear();
  toastMock.error.mockClear();
  toastMock.success.mockClear();
});

describe("useAccountTypeForm", () => {
  it("初始选择跟随权威读态，同态不可确认", () => {
    const { result } = renderForm();

    expect(result.current.state.selected).toBe("unified");
    expect(result.current.state.canConfirm).toBe(false);
  });

  it("选择新模式后提交并在成功回读触发后关闭", async () => {
    userSetAbstraction.mockResolvedValue({ status: "ok" });
    const { result, refreshPerpsAccount, onClose } = renderForm();

    act(() => result.current.actions.select("portfolioMargin"));
    expect(result.current.state.canConfirm).toBe(true);
    act(() => result.current.actions.submit());

    await waitFor(() =>
      expect(userSetAbstraction).toHaveBeenCalledWith({
        user: TEST_MASTER_ADDRESS,
        abstraction: "portfolioMargin",
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(refreshPerpsAccount).toHaveBeenCalled();
    expect(refreshSpotAccounts).toHaveBeenCalled();
    expect(toastMock.success).toHaveBeenCalledWith("Account type updated", { id: "toast-id" });
  });

  it("pending 时不能重复提交", async () => {
    // 首笔写永不落地 ⇒ 真 mutation 停在 pending。
    userSetAbstraction.mockReturnValue(new Promise(() => undefined));
    const { result } = renderForm();

    act(() => result.current.actions.select("manual"));
    act(() => result.current.actions.submit());
    await waitFor(() => expect(result.current.state.isPending).toBe(true));
    act(() => result.current.actions.submit());

    expect(result.current.state.canConfirm).toBe(false);
    expect(userSetAbstraction).toHaveBeenCalledOnce();
  });

  it("协议失败时保留弹窗与选择，并显示 HL 错误", async () => {
    userSetAbstraction.mockRejectedValue(new Error("Portfolio margin unavailable"));
    const { result, onClose } = renderForm();

    act(() => result.current.actions.select("portfolioMargin"));
    act(() => result.current.actions.submit());

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
    expect(toastMock.error.mock.calls[0]?.[0]).toContain("Portfolio margin unavailable");
    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.state.selected).toBe("portfolioMargin");
  });

  // HL 原文经真 ACL（AccountModeRepository → classifyAccountTypeSwitchReject）归类成结构化 kind。
  it.each<[string, AccountType, string, string]>([
    [
      "Unified → Manual",
      "manual",
      "Cannot disable unified account with open positions",
      "Close all positions, open orders and active TWAP orders before switching account type.",
    ],
    [
      "Unified → PM",
      "portfolioMargin",
      "Cannot disable unified account with open positions",
      "Before switching to Portfolio Margin, close all positions, open orders and active TWAP orders, repay borrows and withdraw assets supplied to Earn.",
    ],
    [
      "PM 门槛未满足",
      "portfolioMargin",
      "Portfolio margin requires account value of at least 10000 or volume of 5000000",
      "Portfolio Margin requires account value of $10K or trading volume of $5M.",
    ],
  ])(
    "L1 拒单（%s）按起点 → 目标给本地化提示，不出现 HL 原文",
    async (_label, target, hlText, text) => {
      userSetAbstraction.mockRejectedValue(new Error(hlText));
      const { result, onClose } = renderForm();

      act(() => result.current.actions.select(target));
      act(() => result.current.actions.submit());

      await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
      expect(toastMock.error.mock.calls[0]?.[0]).toBe(text);
      expect(onClose).not.toHaveBeenCalled();
    },
  );
});
