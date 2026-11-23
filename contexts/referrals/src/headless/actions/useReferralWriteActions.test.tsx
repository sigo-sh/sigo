// @vitest-environment jsdom
/**
 * referral 写动作 —— Seam 1：打在 `TradingWriteAction` interface 上。
 * 门由真实 `SessionState` 经真实 `TradingWriteIntentProvider` 产出（**不 mock 门**）；
 * 被替换的只有 signer（其 `exchange` 即 HL 边界）。
 */
import type { ReactNode } from "react";
import type { ExchangeClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  useTradingSigner,
  type AccountContextValue,
  type SessionState,
} from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import {
  useClaimRewardsAction,
  useCreateCodeAction,
  useEnterCodeAction,
} from "./useReferralWriteActions";

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: vi.fn(),
}));

const setReferrer = vi.fn(async () => ({}));
const registerReferrer = vi.fn(async () => ({}));
const claimRewards = vi.fn(async () => ({}));
vi.mocked(useTradingSigner).mockReturnValue({
  accountAddress: asAddress("0x1111111111111111111111111111111111111111"),
  agentAddress: asAddress("0x2222222222222222222222222222222222222222"),
  exchange: { setReferrer, registerReferrer, claimRewards } as unknown as ExchangeClient,
  dispatchL1: { dispatch: vi.fn() },
  isCurrent: () => true,
});

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

function sessionState(kind: "Ready" | "SignedOut"): SessionState {
  return kind === "Ready"
    ? { kind: "Ready", masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 }
    : { kind: "SignedOut" };
}

const connect = vi.fn();

function harness(state: SessionState) {
  const auth = {
    state,
    masterWallet: state.kind === "SignedOut" ? null : { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect,
  } as unknown as AccountContextValue;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AccountSessionProvider value={auth}>
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </AccountSessionProvider>
      </QueryClientProvider>
    );
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Enter Code 动作", () => {
  it("enterable + 合法 code + Ready：可点，run 调 setReferrer", async () => {
    const { result } = renderHook(
      () => useEnterCodeAction({ code: "ABC", availability: { kind: "enterable" } }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(result.current.disabled).toBe(false);

    expect(await act(() => result.current.run())).toEqual({
      ran: true,
      result: { status: "success" },
    });
    expect(setReferrer).toHaveBeenCalledWith({ code: "ABC" });
  });

  it("空 code：Ready 下禁用（无事可发生）", () => {
    const { result } = renderHook(
      () => useEnterCodeAction({ code: "", availability: { kind: "enterable" } }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(result.current.disabled).toBe(true);
  });

  it.each([[{ kind: "bound", code: "X" }], [{ kind: "volumeLocked" }]] as const)(
    "%j 三态：恒禁用，永不提交",
    async (availability) => {
      const { result } = renderHook(() => useEnterCodeAction({ code: "ABC", availability }), {
        wrapper: harness(sessionState("Ready")),
      });
      expect(result.current.disabled).toBe(true);
      expect(await act(() => result.current.run())).toMatchObject({ ran: false });
      expect(setReferrer).not.toHaveBeenCalled();
    },
  );

  it("未连接：不 disabled，点击拉起连接入口且不提交", async () => {
    const { result } = renderHook(
      () => useEnterCodeAction({ code: "", availability: { kind: "enterable" } }),
      { wrapper: harness(sessionState("SignedOut")) },
    );
    expect(result.current.disabled).toBe(false);
    await act(() => result.current.run());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(setReferrer).not.toHaveBeenCalled();
  });

  it("HL 拒绝：结果带原文，不抛", async () => {
    const { ApiRequestError } = await import("@nktkas/hyperliquid");
    setReferrer.mockRejectedValueOnce(
      new ApiRequestError({ status: "err", response: "Referral code does not exist" }),
    );
    const { result } = renderHook(
      () => useEnterCodeAction({ code: "NOPE", availability: { kind: "enterable" } }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(await act(() => result.current.run())).toEqual({
      ran: true,
      result: { status: "error", error: "Referral code does not exist" },
    });
  });
});

describe("Create Code 动作", () => {
  it("仅 needToCreateCode 可提交，调 registerReferrer", async () => {
    const { result } = renderHook(
      () => useCreateCodeAction({ code: "MYCODE", state: { stage: "needToCreateCode" } }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(result.current.disabled).toBe(false);
    await act(() => result.current.run());
    expect(registerReferrer).toHaveBeenCalledWith({ code: "MYCODE" });
  });

  it("needToTrade / 无状态：禁用", () => {
    const needToTrade = renderHook(
      () =>
        useCreateCodeAction({
          code: "MYCODE",
          state: { stage: "needToTrade", requiredVlm: undefined as never },
        }),
      { wrapper: harness(sessionState("Ready")) },
    ).result;
    expect(needToTrade.current.disabled).toBe(true);
  });
});

describe("Claim Rewards 动作", () => {
  it("Ready：无客户端预拦，run 调 claimRewards 并刷新 spot 余额", async () => {
    const refreshSpotBalances = vi.fn(async () => undefined);
    const { result } = renderHook(() => useClaimRewardsAction({ refreshSpotBalances }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current.disabled).toBe(false);

    expect(await act(() => result.current.run())).toEqual({
      ran: true,
      result: { status: "success" },
    });
    expect(claimRewards).toHaveBeenCalledTimes(1);
    expect(refreshSpotBalances).toHaveBeenCalledTimes(1);
  });

  it("HL 拒绝：不刷新 spot 余额", async () => {
    const { ApiRequestError } = await import("@nktkas/hyperliquid");
    claimRewards.mockRejectedValueOnce(
      new ApiRequestError({ status: "err", response: "No rewards" }),
    );
    const refreshSpotBalances = vi.fn(async () => undefined);
    const { result } = renderHook(() => useClaimRewardsAction({ refreshSpotBalances }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(await act(() => result.current.run())).toEqual({
      ran: true,
      result: { status: "error", error: "No rewards" },
    });
    expect(refreshSpotBalances).not.toHaveBeenCalled();
  });
});
