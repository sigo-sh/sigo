// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletCustody } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { useFundingCapabilitySelectionDouble } from "../../../testing";
import type { FundsAccountSources } from "../funds-session/fundsAccountSources";
import type { WithdrawalFlowView } from "../withdrawal-flow/useWithdrawalFlow";
import type { DepositFlowView } from "./useDepositFlow";
import { useDepositSession } from "./useDepositSession";

const MASTER = "0x1111111111111111111111111111111111111111";

const mocks = vi.hoisted(() => ({
  usdcRoutingFetched: true,
  depositPending: false,
  depositReset: vi.fn(),
  hyperEvmPending: false,
  hyperEvmReset: vi.fn(),
  flow: null as DepositFlowView | null,
  finish: vi.fn(),
  withdrawalFlow: null as WithdrawalFlowView | null,
  walletBalanceAddress: undefined as string | null | undefined,
}));

vi.mock("../useFundingCapabilitySelection", async (importActual) => ({
  ...(await importActual<typeof import("../useFundingCapabilitySelection")>()),
  useFundingCapabilitySelection: (
    direction: import("../../../domain/funding-capability/FundingCapability").FundingDirection,
    options: import("../useFundingCapabilitySelection").UseFundingCapabilitySelectionOptions,
  ) =>
    useFundingCapabilitySelectionDouble(direction, options, {
      isUsdcRoutingFetched: mocks.usdcRoutingFetched,
    }),
}));
vi.mock("../useCctpDepositFee", () => ({
  useCctpDepositFee: () => ({ data: null, isPending: false, error: null }),
}));
vi.mock("../useWalletUsdcBalance", () => ({
  useWalletUsdcBalance: (options: { address: string | null }) => {
    mocks.walletBalanceAddress = options.address;
    return { data: undefined };
  },
}));
vi.mock("./useDeposit", () => ({
  useDeposit: () => ({
    mutate: vi.fn(),
    reset: mocks.depositReset,
    isPending: mocks.depositPending,
    error: null,
    variables: undefined,
  }),
}));
vi.mock("./useHyperEvmDeposit", () => ({
  useHyperEvmDeposit: () => ({
    mutate: vi.fn(),
    reset: mocks.hyperEvmReset,
    isPending: mocks.hyperEvmPending,
    error: null,
    variables: undefined,
  }),
}));
vi.mock("./useDepositFlow", () => ({
  useDepositFlow: () => ({ flow: mocks.flow, finish: mocks.finish }),
}));
vi.mock("../withdrawal-flow/useWithdrawalFlow", () => ({
  useWithdrawalFlowView: () => mocks.withdrawalFlow,
}));

const SOURCES: Pick<FundsAccountSources, "hyperEvm"> = {
  hyperEvm: {
    tokens: [],
    spotBalances: [],
    hypeBalance: null,
    refreshCoreBalances: async () => undefined,
  },
};

// 未锁网的 NetworkConfig：沿用原单例的缺省网络（mainnet），断言依赖它。
const platform = createTestPlatformRuntime({ network: new NetworkConfig(null) });

function wrapper({ children }: PropsWithChildren) {
  return createElement(
    RuntimeRegistryProvider,
    { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
    children,
  );
}

function renderSession(custody: WalletCustody = "local") {
  return renderHook(
    () =>
      useDepositSession({
        address: MASTER,
        wallet: { address: MASTER, custody } as never,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        sources: SOURCES,
      }),
    { wrapper },
  );
}

function depositFlowAt(phase: DepositFlowView["phase"]): DepositFlowView {
  return { phase, signingStep: phase === "signing" ? "approve" : null } as DepositFlowView;
}

beforeEach(() => {
  mocks.usdcRoutingFetched = true;
  mocks.depositPending = false;
  mocks.depositReset.mockReset();
  mocks.hyperEvmPending = false;
  mocks.hyperEvmReset.mockReset();
  mocks.flow = null;
  mocks.finish.mockReset();
  mocks.withdrawalFlow = null;
  mocks.walletBalanceAddress = undefined;
});

describe("useDepositSession 自动桥阻断门", () => {
  it("静默签名钱包、route 已定、无在途 Flow ⇒ 放行", () => {
    const { result } = renderSession("local");
    expect(result.current.canAutoBridge).toBe(true);
    expect(result.current.autoBridgeAllowed).toBe(true);
    expect(result.current.view.kind).toBe("auto-bridge");
  });

  it("逐笔签名钱包不自动桥，走手动表单并读钱包余额", () => {
    const { result } = renderSession("phone");
    expect(result.current.autoBridgeAllowed).toBe(false);
    expect(result.current.view.kind).toBe("manual");
    expect(mocks.walletBalanceAddress).toBe(MASTER);
  });

  it("上一笔充值未到账 ⇒ 挡（同一账户至多一条 Flow）；已到账放行", () => {
    mocks.flow = depositFlowAt("crediting");
    expect(renderSession().result.current.autoBridgeAllowed).toBe(false);

    mocks.flow = depositFlowAt("credited");
    expect(renderSession().result.current.autoBridgeAllowed).toBe(true);
  });

  it("有提现在途 ⇒ 挡（到账 USDC 会被整额桥回，ADR-0160 决策 5）", () => {
    mocks.withdrawalFlow = { phase: "processing" } as WithdrawalFlowView;
    expect(renderSession().result.current.autoBridgeAllowed).toBe(false);
  });

  it("route 仍是 Legacy 占位 ⇒ 挡且铺骨架（不按占位 route 走错桥）", () => {
    mocks.usdcRoutingFetched = false;
    const { result } = renderSession();
    expect(result.current.autoBridgeAllowed).toBe(false);
    expect(result.current.view.kind).toBe("resolving");
  });
});

describe("useDepositSession 渲染分支与重置", () => {
  it("签名中留在表单（子步骤给 CTA），tx 上链后才切阶段页", () => {
    mocks.flow = depositFlowAt("signing");
    const { result, rerender } = renderSession("phone");
    expect(result.current.view.kind).toBe("manual");
    expect(result.current.signingStep).toBe("approve");

    mocks.flow = depositFlowAt("crediting");
    rerender();
    expect(result.current.view.kind).toBe("flow");
    expect(result.current.signingStep).toBeNull();
  });

  it("进行中的 mutation 一律不 reset", () => {
    mocks.depositPending = true;
    mocks.hyperEvmPending = true;
    const { result } = renderSession("phone");

    act(() => result.current.actions.dismiss());
    act(() => result.current.actions.changeRoute("cctp"));
    act(() => result.current.actions.finish());

    expect(mocks.depositReset).not.toHaveBeenCalled();
    expect(mocks.hyperEvmReset).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledTimes(1);
  });

  it("换 route / 换资产清掉上一轮写状态", () => {
    const { result } = renderSession("phone");

    act(() => result.current.actions.changeRoute("cctp"));
    act(() => result.current.actions.changeAsset("USDC"));

    expect(mocks.depositReset).toHaveBeenCalledTimes(2);
    expect(mocks.hyperEvmReset).toHaveBeenCalledTimes(2);
  });
});
