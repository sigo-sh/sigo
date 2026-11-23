// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { FundsActionWallet } from "../../../infrastructure/FundsExchangeClient";
import { useFundingCapabilitySelectionDouble } from "../../../testing";
import type { FundsAccountSources } from "../funds-session/fundsAccountSources";
import type { WithdrawalFlowView } from "./useWithdrawalFlow";
import { useWithdrawSession } from "./useWithdrawSession";

const MASTER = "0x1111111111111111111111111111111111111111";
const WALLET = { address: MASTER, custody: "phone" } as unknown as FundsActionWallet;

const mocks = vi.hoisted(() => ({
  mode: undefined as "unifiedAccount" | "default" | undefined,
  modeError: false,
  modeRefetch: vi.fn(),
  withdrawPending: false,
  withdrawReset: vi.fn(),
  withdrawError: null as Error | null,
  afterWrite: null as null | (() => void),
  hyperEvmPending: false,
  hyperEvmReset: vi.fn(),
  hyperEvmError: null as Error | null,
  flow: null as WithdrawalFlowView | null,
  notSent: false,
  finish: vi.fn(),
  endTracking: vi.fn(),
  dismissNotSent: vi.fn(),
}));

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => ({ masterWallet: { address: MASTER, custody: "phone" } }),
  useAccountMode: () => ({
    data: mocks.mode,
    isError: mocks.modeError,
    refetch: mocks.modeRefetch,
  }),
}));
// 真选择态 + 假读集（不发 /info 与 vendor 请求）。
vi.mock("../useFundingCapabilitySelection", async (importActual) => ({
  ...(await importActual<typeof import("../useFundingCapabilitySelection")>()),
  useFundingCapabilitySelection: (
    direction: import("../../../domain/funding-capability/FundingCapability").FundingDirection,
    options: import("../useFundingCapabilitySelection").UseFundingCapabilitySelectionOptions,
  ) => useFundingCapabilitySelectionDouble(direction, options, { isUsdcRoutingFetched: true }),
}));
vi.mock("../useCctpWithdrawFee", () => ({
  useCctpWithdrawFee: () => ({ data: new BigNumber("0.2"), isPending: false, error: null }),
}));
// 真 USDC 会话（上限 / 守卫 / reset 守卫）+ 假 mutation。
vi.mock("./useWithdraw", () => ({
  useWithdraw: (options: { afterWrite: () => void }) => {
    mocks.afterWrite = options.afterWrite;
    return {
      mutate: vi.fn(),
      reset: mocks.withdrawReset,
      isPending: mocks.withdrawPending,
      error: mocks.withdrawError,
      variables: undefined,
    };
  },
}));
vi.mock("./useHyperEvmWithdraw", () => ({
  useHyperEvmWithdraw: () => ({
    mutate: vi.fn(),
    reset: mocks.hyperEvmReset,
    isPending: mocks.hyperEvmPending,
    error: mocks.hyperEvmError,
    variables: undefined,
  }),
}));
vi.mock("./useWithdrawalFlow", () => ({
  useWithdrawalFlow: () => ({
    flow: mocks.flow,
    notSent: mocks.notSent,
    finish: mocks.finish,
    endTracking: mocks.endTracking,
    dismissNotSent: mocks.dismissNotSent,
  }),
}));

const refreshAccountBalances = vi.fn(() => Promise.resolve());
const maxWithdrawableForMode = vi.fn((isUnified: boolean) => (isUnified ? "80" : "130"));

function sources(
  overrides: Partial<FundsAccountSources["accountSummary"]> = {},
): FundsAccountSources {
  return {
    accountSummary: {
      data: { withdrawable: "50", maxWithdrawableForMode },
      isError: false,
      refetch: vi.fn(),
      ...overrides,
    },
    refreshAccountBalances,
    hyperEvm: {
      tokens: [],
      spotBalances: [],
      hypeBalance: null,
      refreshCoreBalances: async () => undefined,
    },
  };
}

const platform = createTestPlatformRuntime();

function wrapper({ children }: PropsWithChildren) {
  return createElement(
    RuntimeRegistryProvider,
    { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
    children,
  );
}

function renderSession(source: FundsAccountSources = sources()) {
  return renderHook(
    () =>
      useWithdrawSession({
        address: MASTER,
        wallet: WALLET,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        sources: source,
      }),
    { wrapper },
  );
}

function flowAt(phase: WithdrawalFlowView["phase"]): WithdrawalFlowView {
  return { phase, signingStep: null } as unknown as WithdrawalFlowView;
}

beforeEach(() => {
  mocks.mode = "default";
  mocks.modeError = false;
  mocks.modeRefetch.mockReset();
  mocks.withdrawPending = false;
  mocks.withdrawReset.mockReset();
  mocks.withdrawError = null;
  mocks.afterWrite = null;
  mocks.hyperEvmPending = false;
  mocks.hyperEvmReset.mockReset();
  mocks.hyperEvmError = null;
  mocks.flow = null;
  mocks.notSent = false;
  mocks.finish.mockReset();
  mocks.endTracking.mockReset();
  mocks.dismissNotSent.mockReset();
  refreshAccountBalances.mockClear();
  maxWithdrawableForMode.mockClear();
});

describe("useWithdrawSession 重置规则", () => {
  it("进行中的 mutation 一律不 reset（reset 摘掉观察者，之后的拒签就收不到）", () => {
    mocks.withdrawPending = true;
    mocks.hyperEvmPending = true;
    const { result } = renderSession();

    act(() => result.current.actions.dismiss());
    act(() => result.current.actions.withdrawMore());
    act(() => result.current.actions.endTracking());
    act(() => result.current.actions.changeRoute("cctp"));

    expect(mocks.withdrawReset).not.toHaveBeenCalled();
    expect(mocks.hyperEvmReset).not.toHaveBeenCalled();
  });

  it("换 route / 换资产清掉上一轮的错误与「没发出」结论", () => {
    const { result } = renderSession();

    act(() => result.current.actions.changeRoute("cctp"));
    act(() => result.current.actions.changeAsset("USDC"));

    expect(mocks.withdrawReset).toHaveBeenCalledTimes(2);
    expect(mocks.hyperEvmReset).toHaveBeenCalledTimes(2);
    expect(mocks.dismissNotSent).toHaveBeenCalledTimes(2);
  });

  it("Withdraw more / Done 结束 Flow 并清进行态；放弃跟踪走 endTracking", () => {
    const { result } = renderSession();

    act(() => result.current.actions.withdrawMore());
    act(() => result.current.actions.done());
    act(() => result.current.actions.endTracking());

    expect(mocks.finish).toHaveBeenCalledTimes(2);
    expect(mocks.endTracking).toHaveBeenCalledTimes(1);
    expect(mocks.withdrawReset).toHaveBeenCalledTimes(3);
  });

  it("核实确认没发出时，写错误让位 notSent", () => {
    mocks.withdrawError = new Error("ambiguous");
    mocks.hyperEvmError = new Error("ambiguous");
    mocks.notSent = true;
    const { result } = renderSession();

    expect(result.current.withdrawError).toBeNull();
    expect(result.current.hyperEvmWithdrawError).toBeNull();
    expect(result.current.notSent).toBe(true);
  });
});

describe("useWithdrawSession 渲染分支", () => {
  it("签名中留在表单（CTA 承载签名态），签名之后才切阶段页", () => {
    mocks.flow = flowAt("signing");
    const { result, rerender } = renderSession();
    expect(result.current.view.kind).toBe("usdc");

    mocks.flow = flowAt("processing");
    rerender();
    expect(result.current.view.kind).toBe("flow");
  });

  it("unified 与分离账户给出不同的 mode-aware 上限", () => {
    mocks.mode = "unifiedAccount";
    const unified = renderSession();
    expect(unified.result.current.view).toMatchObject({ kind: "usdc" });
    expect(
      unified.result.current.view.kind === "usdc" && unified.result.current.view.maxUsdc.toFixed(),
    ).toBe("80");

    mocks.mode = "default";
    const separate = renderSession();
    expect(
      separate.result.current.view.kind === "usdc" &&
        separate.result.current.view.maxUsdc.toFixed(),
    ).toBe("130");
    expect(maxWithdrawableForMode).toHaveBeenCalledWith(true);
    expect(maxWithdrawableForMode).toHaveBeenCalledWith(false);
  });

  it("账户模式未解析 ⇒ balance-resolving，不铺 max=0 的死表单", () => {
    mocks.mode = undefined;
    const { result } = renderSession();
    expect(result.current.view.kind).toBe("balance-resolving");
  });

  it("模式 / 余额读失败 ⇒ account-error，retry 重读对应读源", () => {
    mocks.modeError = true;
    const mode = renderSession();
    expect(mode.result.current.view).toMatchObject({ kind: "account-error", reason: "mode" });
    const modeView = mode.result.current.view;
    if (modeView.kind === "account-error") modeView.retry();
    expect(mocks.modeRefetch).toHaveBeenCalled();

    mocks.modeError = false;
    const refetch = vi.fn();
    const balance = renderSession(sources({ data: undefined, isError: true, refetch }));
    expect(balance.result.current.view).toMatchObject({ kind: "account-error", reason: "balance" });
    const balanceView = balance.result.current.view;
    if (balanceView.kind === "account-error") balanceView.retry();
    expect(refetch).toHaveBeenCalled();
  });

  it("写后回读接端口的 refreshAccountBalances", () => {
    renderSession();
    mocks.afterWrite?.();
    expect(refreshAccountBalances).toHaveBeenCalledTimes(1);
  });
});
