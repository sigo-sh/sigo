// @vitest-environment jsdom
/**
 * Spot Dusting 开关（SIGLA-1023）—— 读：webData3 帧经真实 transport + channel 解码；写：只替换
 * exchange repository 那一步，门由真实 `SessionState` 经 `TradingWriteIntentProvider` 产出。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, type Address } from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { useSpotExchangeRepo } from "../hooks/order/useSpotExchangeRepo";
import { SpotRuntimeProvider } from "../providers/SpotRuntimeProvider";
import { useSpotDusting } from "./useSpotDusting";

vi.mock("../hooks/order/useSpotExchangeRepo", () => ({ useSpotExchangeRepo: vi.fn() }));
const setSpotDustingOptOut = vi.fn<(optOut: boolean) => Promise<void>>();
vi.mocked(useSpotExchangeRepo).mockReturnValue({
  setSpotDustingOptOut,
} as unknown as ReturnType<typeof useSpotExchangeRepo>);

const USER = asAddress("0x7fea6971eb1663623690edbb779a05dd9440d824");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");

const explainerOpened = vi.fn();

function harness(
  state: SessionState = {
    kind: "Ready",
    masterAddress: USER,
    agentAddress: AGENT,
    builderFeeApprovedTenthsOfBp: 5,
  },
) {
  const subscriptionClient = new FakeSubscriptionClient();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const deps = {
    infoClient: {} as InfoClient,
    ...subscriptionClient.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const auth = {
    state,
    masterWallet: { address: USER, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect: vi.fn(),
  } as unknown as AccountContextValue;
  const renderExplainer = (props: EnableTradingExplainerProps): ReactNode => {
    if (props.open) explainerOpened();
    return null;
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <AccountSessionProvider value={auth}>
          <TradingWriteIntentProvider renderExplainer={renderExplainer}>
            <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
          </TradingWriteIntentProvider>
        </AccountSessionProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const pushFrame = (userState: Record<string, unknown>) =>
    act(() =>
      subscriptionClient.push("webData3", { user: USER }, { userState, perpDexStates: [] }),
    );
  return { subscriptionClient, wrapper, pushFrame };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useSpotDusting 读", () => {
  it("首帧前值未知且开关不可点；帧里缺 optOutOfSpotDusting ⇒ 开启", async () => {
    const { subscriptionClient, wrapper, pushFrame } = harness();
    const { result } = renderHook(() => useSpotDusting(USER), { wrapper });

    expect(result.current.enabled).toBeUndefined();
    expect(result.current.disabled).toBe(true);
    await waitFor(() => expect(subscriptionClient.activeKeys()).toEqual([`webData3:${USER}`]));

    pushFrame({ user: USER });
    expect(result.current.enabled).toBe(true);
    expect(result.current.disabled).toBe(false);
  });

  it("optOutOfSpotDusting: true ⇒ 关闭", async () => {
    const { subscriptionClient, wrapper, pushFrame } = harness();
    const { result } = renderHook(() => useSpotDusting(USER), { wrapper });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));

    pushFrame({ user: USER, optOutOfSpotDusting: true });
    expect(result.current.enabled).toBe(false);
  });

  it("无地址不订阅；地址置空即退订", async () => {
    const { subscriptionClient, wrapper } = harness();
    const { rerender } = renderHook(
      ({ addr }: { readonly addr: Address | undefined }) => useSpotDusting(addr),
      { wrapper, initialProps: { addr: USER as Address | undefined } },
    );
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));

    rerender({ addr: undefined });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toEqual([]));
  });
});

describe("useSpotDusting 写", () => {
  it("切到关：发 optOut: true；in-flight 期间乐观显示目标值，成功后不等下一帧即保持", async () => {
    let resolveWrite!: () => void;
    setSpotDustingOptOut.mockImplementation(
      () => new Promise<void>((resolve) => (resolveWrite = resolve)),
    );
    const { subscriptionClient, wrapper, pushFrame } = harness();
    const { result } = renderHook(() => useSpotDusting(USER), { wrapper });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));
    pushFrame({ user: USER });

    let run!: Promise<unknown>;
    act(() => {
      run = result.current.actionFor(false).run();
    });
    await waitFor(() => expect(result.current.enabled).toBe(false));
    expect(setSpotDustingOptOut).toHaveBeenCalledWith(true);

    await act(async () => {
      resolveWrite();
      await run;
    });
    expect(await run).toEqual({ ran: true, result: undefined });
    expect(result.current.enabled).toBe(false);

    // 服务端回读帧接管。
    pushFrame({ user: USER, optOutOfSpotDusting: true });
    expect(result.current.enabled).toBe(false);
  });

  it("切到开：发 optOut: false", async () => {
    setSpotDustingOptOut.mockResolvedValue(undefined);
    const { subscriptionClient, wrapper, pushFrame } = harness();
    const { result } = renderHook(() => useSpotDusting(USER), { wrapper });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));
    pushFrame({ user: USER, optOutOfSpotDusting: true });

    await act(() => result.current.actionFor(true).run());
    expect(setSpotDustingOptOut).toHaveBeenCalledWith(false);
    expect(result.current.enabled).toBe(true);
  });

  it("HL 拒绝：run 抛出协议原因，开关回滚到服务端值", async () => {
    setSpotDustingOptOut.mockRejectedValue(new Error("Insufficient permissions"));
    const { subscriptionClient, wrapper, pushFrame } = harness();
    const { result } = renderHook(() => useSpotDusting(USER), { wrapper });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));
    pushFrame({ user: USER });

    await act(async () => {
      await expect(result.current.actionFor(false).run()).rejects.toThrow(
        "Insufficient permissions",
      );
    });
    expect(result.current.enabled).toBe(true);
  });

  it("差授权：开关可点，点击开 Enable Trading 说明窗且不发写", async () => {
    const { subscriptionClient, wrapper, pushFrame } = harness({
      kind: "NeedsApproval",
      masterAddress: USER,
      missing: ["agent"],
      agentAddress: null,
    } as SessionState);
    const { result } = renderHook(() => useSpotDusting(USER), { wrapper });
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));
    pushFrame({ user: USER });

    const action = result.current.actionFor(false);
    expect(action.disabled).toBe(false);
    const outcome = await act(() => action.run());
    expect(outcome).toMatchObject({ ran: false, reason: { kind: "gate" } });
    expect(explainerOpened).toHaveBeenCalled();
    expect(setSpotDustingOptOut).not.toHaveBeenCalled();
  });
});
