// @vitest-environment jsdom
/**
 * outcome 写动作 —— Seam 1：打在 `TradingWriteAction` interface 上。
 *
 * 门由真实 `SessionState` 经既有 `deriveTradingIntentGate` + 真实 `TradingWriteIntentProvider`
 * 产出（**绝不 mock 门**）；**唯一被替换的是 exchange repository**。
 *
 * 本票要证的：outcome 与永续 / 现货吃同一个门，且撤单终于有 pending 与结果反馈。
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  useUnresolvedWriteAttemptStore,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  buildOutcomeClosePlans,
  projectOutcomePositions,
} from "../../application/account/projectOutcomePositions";
import { outcomePositionWriteTarget } from "../../application/order/outcomeUnresolvedAttempt";
import { OutcomeBalance } from "../../domain/entities/OutcomeBalance";
import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeBrowseMarket } from "../../domain/entities/OutcomeQuestion";
import { useCloseOutcomePositionAtLimit } from "../hooks/order/useCloseOutcomePositionAtLimit";
import { useCloseOutcomePositions } from "../hooks/order/useCloseOutcomePositions";
import { useOutcomeExchangeRepo } from "../hooks/order/useOutcomeExchangeRepo";
import {
  useCancelOutcomeOrderActions,
  useOutcomeCloseAllAction,
  useOutcomeCloseRowActions,
  useOutcomeCloseRowLimitAction,
} from "./useOutcomeWriteActions";

// 唯一被替换的东西：exchange repository（Seam 1 规则）。
vi.mock("../hooks/order/useOutcomeExchangeRepo", () => ({ useOutcomeExchangeRepo: vi.fn() }));
vi.mock("../hooks/order/useCloseOutcomePositions", () => ({ useCloseOutcomePositions: vi.fn() }));
vi.mock("../hooks/order/useCloseOutcomePositionAtLimit", () => ({
  useCloseOutcomePositionAtLimit: vi.fn(),
}));
const cancelOrder = vi.fn(async () => undefined);
const CLOSE_RECEIPT = {
  status: "accepted",
  tone: "success",
  code: "closeAll.submitted",
  params: { entry: "all", submitted: "2", failed: "0" },
} as const;
const LIMIT_RECEIPT = {
  status: "accepted",
  tone: "success",
  code: "closeLimit.placed",
  params: { entry: "limit", submitted: "1", failed: "0" },
} as const;
const closePositions = vi.fn(async (_plans: ReadonlyArray<unknown>) => CLOSE_RECEIPT);
const closePositionAtLimit = vi.fn(async () => LIMIT_RECEIPT);
vi.mocked(useOutcomeExchangeRepo).mockReturnValue({
  cancelOrder,
} as unknown as ReturnType<typeof useOutcomeExchangeRepo>);
vi.mocked(useCloseOutcomePositions).mockReturnValue({
  mutateAsync: closePositions,
  isPending: false,
} as unknown as ReturnType<typeof useCloseOutcomePositions>);
vi.mocked(useCloseOutcomePositionAtLimit).mockReturnValue({
  mutateAsync: closePositionAtLimit,
  isPending: false,
} as unknown as ReturnType<typeof useCloseOutcomePositionAtLimit>);

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

const market = new OutcomeMarket({
  outcomeId: 3,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 1,
});

// 行内 Market 平仓需要一个真实 `OutcomePosition`（`buildOutcomeClosePlans` 现折 size/mid，
// 不是调用方拍一个假 plan 就行），镜像 `projectOutcomePositions.test.ts` 的 standalone 夹具。
const standaloneMarket: OutcomeBrowseMarket = {
  identity: { kind: "standalone", outcomeId: 7177 },
  outcomeId: 7177,
  name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  category: "crypto",
  subCategory: undefined,
  icon: undefined,
  settlementDetails: { kind: "unavailable", title: "BTC touches 77,500 by Nov 1 at 8:00 AM" },
  searchKeywords: [],
  openInterest: new BigNumber(0),
  firstYesCoin: "#71770",
  slots: [
    {
      outcomeId: 7177,
      name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
      yesCoin: "#71770",
      yesChance: undefined,
      noChance: undefined,
      volume24h: new BigNumber(0),
      noVolume24h: new BigNumber(0),
      yesMarkPx: "0.12",
      noMarkPx: "0.88",
      yesOrderMidPx: "0.12",
      noOrderMidPx: "0.88",
      quoteToken: "USDC",
      sides: [
        { binarySide: 0, side: "yes", token: 71770, label: "Yes" },
        { binarySide: 1, side: "no", token: 71771, label: "No" },
      ],
    },
  ],
};

function closableRow() {
  const rows = projectOutcomePositions(
    [
      new OutcomeBalance({
        coin: "+71770",
        token: 71770,
        total: "20",
        hold: "2",
        entryNotional: "8",
      }),
    ],
    [standaloneMarket],
  );
  return rows[0]!;
}

function closePlans() {
  return buildOutcomeClosePlans([closableRow()]);
}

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
    // 会话只为让未决写尝试账本按 session 取同一份（ADR-0204）；门仍由 `state` 推导。
    session: { getSnapshot: () => ({ state }), subscribe: () => () => undefined },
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
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
        >
          <AccountSessionProvider value={auth}>
            <TradingWriteIntentProvider renderExplainer={renderExplainer}>
              {children}
            </TradingWriteIntentProvider>
          </AccountSessionProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("outcome 逐行撤单", () => {
  it("Ready：可点，run 真撤单（此前是 fire-and-forget，无 pending 无反馈）", async () => {
    const { result } = renderHook(() => useCancelOutcomeOrderActions(), {
      wrapper: harness(sessionState("Ready")),
    });
    const row = result.current({ oid: 11, market, outcomeSide: "yes" });
    expect(row.disabled).toBe(false);

    expect(await act(() => row.run())).toEqual({ ran: true, result: undefined });
    expect(cancelOrder).toHaveBeenCalledWith(market, "yes", 11);
  });

  it("差授权：不 disabled，点击开说明窗且不撤单", async () => {
    const { result } = renderHook(() => useCancelOutcomeOrderActions(), {
      wrapper: harness(sessionState("NeedsApproval")),
    });
    const row = result.current({ oid: 11, market, outcomeSide: "no" });
    expect(row.disabled).toBe(false);

    const outcome = await act(() => row.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(cancelOrder).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("未连接：点击打开连接钱包入口", async () => {
    const { result } = renderHook(() => useCancelOutcomeOrderActions(), {
      wrapper: harness(sessionState("SignedOut")),
    });
    await act(() => result.current({ oid: 11, market, outcomeSide: "yes" }).run());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(cancelOrder).not.toHaveBeenCalled();
  });

  it("市场未解析出来的行恒禁用；Resolving / WrongRole 禁用", () => {
    const ready = renderHook(() => useCancelOutcomeOrderActions(), {
      wrapper: harness(sessionState("Ready")),
    }).result;
    expect(ready.current({ oid: 11, market: undefined, outcomeSide: "yes" }).disabled).toBe(true);
    cleanup();

    for (const kind of ["Resolving", "WrongRole"] as const) {
      const { result } = renderHook(() => useCancelOutcomeOrderActions(), {
        wrapper: harness(sessionState(kind)),
      });
      expect(result.current({ oid: 11, market, outcomeSide: "yes" }).disabled).toBe(true);
      cleanup();
    }
  });
});

describe("outcome 全部平仓", () => {
  it("零可平腿 ⇒ 恒禁用；有腿 + Ready ⇒ 可点并提交", async () => {
    const empty = renderHook(() => useOutcomeCloseAllAction({ plans: [] }), {
      wrapper: harness(sessionState("Ready")),
    }).result;
    expect(empty.current.disabled).toBe(true);
    expect(empty.current.reason).toEqual({ kind: "action", reason: "nothingToClose" });
    cleanup();

    const ok = renderHook(() => useOutcomeCloseAllAction({ plans: closePlans() }), {
      wrapper: harness(sessionState("Ready")),
    }).result;
    expect(ok.current.disabled).toBe(false);
    expect(ok.current.submissionPhase).toBeNull();
    expect(await act(() => ok.current.run())).toEqual({
      ran: true,
      result: CLOSE_RECEIPT,
    });
    expect(closePositions).toHaveBeenCalledTimes(1);
  });

  it("差授权：不 disabled，点击开说明窗且不提交", async () => {
    const { result } = renderHook(() => useOutcomeCloseAllAction({ plans: closePlans() }), {
      wrapper: harness(sessionState("NeedsApproval")),
    });
    expect(result.current.disabled).toBe(false);
    const outcome = await act(() => result.current.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(closePositions).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("提交中：disabled，重复点击不二次提交", async () => {
    vi.mocked(useCloseOutcomePositions).mockReturnValueOnce({
      mutateAsync: closePositions,
      isPending: true,
    } as unknown as ReturnType<typeof useCloseOutcomePositions>);
    const { result } = renderHook(() => useOutcomeCloseAllAction({ plans: closePlans() }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current.disabled).toBe(true);
    expect(await act(() => result.current.run())).toEqual({ ran: false });
    expect(closePositions).not.toHaveBeenCalled();
  });
});

describe("outcome 行内 Market 平仓（SIGLA-1453）", () => {
  it("无一等市场（fallback 行）⇒ 恒禁用", () => {
    const fallbackRow = { ...closableRow(), market: null, side: null, canClose: false };
    const { result } = renderHook(() => useOutcomeCloseRowActions(), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current(fallbackRow).disabled).toBe(true);
    expect(result.current(fallbackRow).reason).toEqual({
      kind: "action",
      reason: "nothingToClose",
    });
    expect(closePositions).not.toHaveBeenCalled();
  });

  it("可平行 + Ready ⇒ 可点，提交只含该行单元素计划", async () => {
    const row = closableRow();
    const { result } = renderHook(() => useOutcomeCloseRowActions(), {
      wrapper: harness(sessionState("Ready")),
    });
    const action = result.current(row);
    expect(action.disabled).toBe(false);
    expect(await act(() => action.run())).toEqual({
      ran: true,
      result: CLOSE_RECEIPT,
    });
    expect(closePositions).toHaveBeenCalledTimes(1);
    const [submittedPlans] = closePositions.mock.calls[0]!;
    expect(submittedPlans).toHaveLength(1);
    expect(submittedPlans[0]).toMatchObject({ outcomeSide: "yes", size: "18" });
  });

  it("差授权：不 disabled，点击开说明窗且不提交", async () => {
    const row = closableRow();
    const { result } = renderHook(() => useOutcomeCloseRowActions(), {
      wrapper: harness(sessionState("NeedsApproval")),
    });
    const outcome = await act(() => result.current(row).run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(closePositions).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("单 mutation 服务多行：仅正在提交的那一行按 market+outcomeSide 现折 isPending", () => {
    const row = closableRow();
    const otherMarket = new OutcomeMarket({
      outcomeId: 999,
      name: "Other",
      questionName: "Other",
      quoteToken: "USDC",
      szDecimals: 0,
      minNotional: 1,
    });
    const unrelatedRow = { ...row, market: otherMarket, token: 99999 };
    vi.mocked(useCloseOutcomePositions).mockReturnValueOnce({
      mutateAsync: closePositions,
      isPending: true,
      variables: [{ market: row.market, outcomeSide: row.side, size: "18", mid: "0.12" }],
    } as unknown as ReturnType<typeof useCloseOutcomePositions>);
    const { result } = renderHook(() => useOutcomeCloseRowActions(), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current(row).isPending).toBe(true);
    expect(result.current(unrelatedRow).isPending).toBe(false);
  });
});

describe("outcome 行内 Limit 平仓（SIGLA-1454）", () => {
  const limitVars = {
    kind: "limit" as const,
    market,
    side: "sell" as const,
    outcomeSide: "yes" as const,
    size: "18",
    price: "0.54",
    tif: "Gtc" as const,
  };

  it("vars 为 null（价格未通过裁决）⇒ 恒禁用，不提交", async () => {
    const { result } = renderHook(() => useOutcomeCloseRowLimitAction({ vars: null }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current.disabled).toBe(true);
    expect(result.current.reason).toEqual({ kind: "action", reason: "invalidPrice" });
    expect(await act(() => result.current.run())).toEqual({
      ran: false,
      reason: { kind: "action", reason: "invalidPrice" },
    });
    expect(closePositionAtLimit).not.toHaveBeenCalled();
  });

  it("vars 齐备 + Ready ⇒ 可点并提交", async () => {
    const { result } = renderHook(() => useOutcomeCloseRowLimitAction({ vars: limitVars }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current.disabled).toBe(false);
    expect(await act(() => result.current.run())).toEqual({
      ran: true,
      result: LIMIT_RECEIPT,
    });
    expect(closePositionAtLimit).toHaveBeenCalledWith(limitVars);
  });

  it("差授权：不 disabled，点击开说明窗且不提交", async () => {
    const { result } = renderHook(() => useOutcomeCloseRowLimitAction({ vars: limitVars }), {
      wrapper: harness(sessionState("NeedsApproval")),
    });
    const outcome = await act(() => result.current.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(closePositionAtLimit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("提交中：disabled，重复点击不二次提交", async () => {
    vi.mocked(useCloseOutcomePositionAtLimit).mockReturnValueOnce({
      mutateAsync: closePositionAtLimit,
      isPending: true,
    } as unknown as ReturnType<typeof useCloseOutcomePositionAtLimit>);
    const { result } = renderHook(() => useOutcomeCloseRowLimitAction({ vars: limitVars }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current.disabled).toBe(true);
    expect(await act(() => result.current.run())).toEqual({ ran: false });
    expect(closePositionAtLimit).not.toHaveBeenCalled();
  });
});

describe("平仓 × 未决写尝试（ADR-0204）：按持仓锁", () => {
  const row = closableRow();
  const target = outcomePositionWriteTarget(row.market!, "yes");
  const otherTarget = outcomePositionWriteTarget(row.market!, "no");
  const locked = { kind: "action", reason: "unresolvedAttempt" };

  it("全部平仓：任一持仓未决 ⇒ 可点但不提交，reason unresolvedAttempt；无关持仓不锁", async () => {
    const { result } = renderHook(
      () => ({
        attempts: useUnresolvedWriteAttemptStore(),
        action: useOutcomeCloseAllAction({ plans: closePlans() }),
      }),
      { wrapper: harness(sessionState("Ready")) },
    );
    act(() => result.current.attempts.register(otherTarget));
    expect(result.current.action.reason).toBeUndefined();

    act(() => result.current.attempts.register(target));
    expect(result.current.action.disabled).toBe(false);
    expect(result.current.action.reason).toEqual(locked);
    expect(await act(() => result.current.action.run())).toEqual({ ran: false, reason: locked });
    expect(closePositions).not.toHaveBeenCalled();

    act(() => result.current.attempts.resolve(target));
    expect(result.current.action.reason).toBeUndefined();
  });

  it("行内 Market 平仓：只锁未决那一行", () => {
    const otherRow = { ...row, side: "no" as const };
    const { result } = renderHook(
      () => ({
        attempts: useUnresolvedWriteAttemptStore(),
        actionFor: useOutcomeCloseRowActions(),
      }),
      { wrapper: harness(sessionState("Ready")) },
    );
    act(() => result.current.attempts.register(target));
    expect(result.current.actionFor(row).reason).toEqual(locked);
    expect(result.current.actionFor(otherRow).reason).not.toEqual(locked);
  });

  it("行内 Limit 平仓：该持仓未决 ⇒ 锁", async () => {
    const vars = {
      kind: "limit" as const,
      market: row.market!,
      side: "sell" as const,
      outcomeSide: "yes" as const,
      size: "18",
      price: "0.54",
      tif: "Gtc" as const,
    };
    const { result } = renderHook(
      () => ({
        attempts: useUnresolvedWriteAttemptStore(),
        action: useOutcomeCloseRowLimitAction({ vars }),
      }),
      { wrapper: harness(sessionState("Ready")) },
    );
    act(() => result.current.attempts.register(target));
    expect(result.current.action.reason).toEqual(locked);
    expect(await act(() => result.current.action.run())).toEqual({ ran: false, reason: locked });
    expect(closePositionAtLimit).not.toHaveBeenCalled();
  });

  describe("动作附该持仓的解除控制（SIGLA-1668）：登记 → 锁 → 卸载重挂仍锁 → 我已核实 → 解锁", () => {
    const vars = {
      kind: "limit" as const,
      market: row.market!,
      side: "sell" as const,
      outcomeSide: "yes" as const,
      size: "18",
      price: "0.54",
      tif: "Gtc" as const,
    };
    it.each([
      ["全部平仓", () => useOutcomeCloseAllAction({ plans: closePlans() })],
      ["行内 Market 平仓", () => useOutcomeCloseRowActions()(row)],
      ["行内 Limit 平仓", () => useOutcomeCloseRowLimitAction({ vars })],
    ])("%s", (_name, useAction) => {
      const wrapper = harness(sessionState("Ready"));
      const useProbe = () => ({ attempts: useUnresolvedWriteAttemptStore(), action: useAction() });

      const first = renderHook(useProbe, { wrapper });
      expect(first.result.current.action.unresolved.isUnresolved).toBe(false);
      act(() => first.result.current.attempts.register(target));
      expect(first.result.current.action.unresolved.isUnresolved).toBe(true);
      expect(first.result.current.action.reason).toEqual(locked);
      first.unmount();

      const reopened = renderHook(useProbe, { wrapper });
      expect(reopened.result.current.action.reason).toEqual(locked);
      act(() => reopened.result.current.action.unresolved.resolve());
      expect(reopened.result.current.action.unresolved.isUnresolved).toBe(false);
      expect(reopened.result.current.action.reason).toBeUndefined();
    });
  });
});
