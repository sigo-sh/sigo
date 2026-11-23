// @vitest-environment jsdom
/**
 * 现货写动作 —— Seam 1：打在 `TradingWriteAction` interface 上。
 *
 * 门由真实 `SessionState` 经既有 `deriveTradingIntentGate` + 真实 `TradingWriteIntentProvider`
 * 产出（**绝不 mock 门**）；只替换写出去那一步。
 *
 * 本票要证的：现货与永续吃**同一个门**——同一个会话状态在两个市场给出同一个答案。
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  useTradingSigner,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { useSpotExchangeRepo } from "../hooks/order/useSpotExchangeRepo";
import {
  useCancelSpotOrderActions,
  useSpotChartOrderLineWriteEnabled,
} from "./useSpotWriteActions";

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useTradingSigner: vi.fn(),
}));

// 唯一被替换的东西：exchange repository（Seam 1 规则）。门与裁决都是真的。
vi.mock("../hooks/order/useSpotExchangeRepo", () => ({ useSpotExchangeRepo: vi.fn() }));
const cancelOrder = vi.fn(async () => undefined);
vi.mocked(useSpotExchangeRepo).mockReturnValue({
  cancelOrder,
} as unknown as ReturnType<typeof useSpotExchangeRepo>);

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

function sessionState(kind: SessionState["kind"]): SessionState {
  switch (kind) {
    case "Ready":
      return { kind: "Ready", masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 };
    case "NeedsApproval":
      return { kind: "NeedsApproval", masterAddress, missing: ["builderFee"], agentAddress };
    case "WrongRole":
      return { kind: "WrongRole", address: masterAddress, role: "agent" };
    case "Resolving":
      return { kind: "Resolving", masterAddress };
    default:
      return { kind: "SignedOut" };
  }
}

const connect = vi.fn();
const explainerOpened = vi.fn();

function harness(state: SessionState) {
  const auth = {
    state,
    masterWallet: state.kind === "SignedOut" ? null : { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect,
  } as unknown as AccountContextValue;

  const renderExplainer = (props: EnableTradingExplainerProps): ReactNode => {
    if (props.open) explainerOpened();
    return null;
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <QueryClientProvider client={queryClient}>
          <AccountSessionProvider value={auth}>
            <TradingWriteIntentProvider renderExplainer={renderExplainer}>
              {children}
            </TradingWriteIntentProvider>
          </AccountSessionProvider>
        </QueryClientProvider>
      </RuntimeRegistryProvider>
    );
  };
}

const market = new SpotMarket({
  name: "PURR",
  quote: "USDC",
  wsCoin: "PURR/USDC",
  assetIndex: 0,
  tokenIdx: 1,
  quoteTokenIdx: 0,
  szDecimals: 2,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  isCanonical: true,
  isStrict: false,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("现货逐行撤单", () => {
  it.each(["Ready", "NeedsApproval", "Resolving", "WrongRole", "SignedOut"] as const)(
    "%s：图表开关必须同时有 signer 且交易门就绪",
    (kind) => {
      vi.mocked(useTradingSigner).mockReturnValue({} as ReturnType<typeof useTradingSigner>);
      const { result, rerender } = renderHook(() => useSpotChartOrderLineWriteEnabled(), {
        wrapper: harness(sessionState(kind)),
      });
      expect(result.current).toBe(kind === "Ready");
      vi.mocked(useTradingSigner).mockReturnValue(undefined);
      rerender();
      expect(result.current).toBe(false);
    },
  );
  it("市场未解析出来的行恒禁用（门开没开都一样）", () => {
    for (const kind of ["Ready", "NeedsApproval"] as const) {
      const { result } = renderHook(() => useCancelSpotOrderActions(), {
        wrapper: harness(sessionState(kind)),
      });
      const row = result.current({ oid: 1, market: undefined });
      expect(row.disabled).toBe(true);
      cleanup();
    }
  });

  it("差授权：不 disabled，点击开说明窗且不撤单（此前现货是 fire-and-forget）", async () => {
    const { result } = renderHook(() => useCancelSpotOrderActions(), {
      wrapper: harness(sessionState("NeedsApproval")),
    });
    const row = result.current({ oid: 1, market });
    expect(row.disabled).toBe(false);

    const outcome = await act(() => row.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("未连接：点击打开连接钱包入口", async () => {
    const { result } = renderHook(() => useCancelSpotOrderActions(), {
      wrapper: harness(sessionState("SignedOut")),
    });
    await act(() => result.current({ oid: 1, market }).run());
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it.each(["Resolving", "WrongRole"] as const)("%s：disabled", (kind) => {
    const { result } = renderHook(() => useCancelSpotOrderActions(), {
      wrapper: harness(sessionState(kind)),
    });
    expect(result.current({ oid: 1, market }).disabled).toBe(true);
  });
});
