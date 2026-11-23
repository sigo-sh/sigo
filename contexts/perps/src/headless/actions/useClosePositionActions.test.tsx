// @vitest-environment jsdom
import { useSyncExternalStore, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  useUnresolvedWriteAttemptStore,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import { positionWriteTarget } from "../../application/order/submit/unresolvedAttempt";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";
import { useMarketCloseActions, useReverseActions } from "./useClosePositionActions";

vi.mock("../hooks/order/useOrderSubmitOutcome", () => ({ useOrderSubmitOutcome: vi.fn() }));

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "1",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "cross",
});
const accepted = {
  status: "accepted",
  tone: "success",
  code: "close.filled",
  params: {},
} as const;
const submitOrder = vi.fn(async () => accepted);

function installMutations(isPending = false): void {
  vi.mocked(useOrderSubmitOutcome).mockReturnValue({
    submit: submitOrder,
    isPending,
    submissionPhase: null,
    unresolved: { register: vi.fn(), resolve: vi.fn(), isUnresolved: () => false },
  } as unknown as ReturnType<typeof useOrderSubmitOutcome>);
}

function sessionState(kind: SessionState["kind"]): SessionState {
  if (kind === "Ready")
    return { kind, masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 };
  if (kind === "NeedsApproval") {
    return { kind, masterAddress, missing: ["builderFee"], agentAddress };
  }
  if (kind === "WrongRole") return { kind, address: masterAddress, role: "agent" };
  if (kind === "Resolving") return { kind, masterAddress };
  return { kind: "SignedOut" };
}

const connect = vi.fn();
const explainerOpened = vi.fn();
function harness(state: SessionState, session?: AccountContextValue["session"]) {
  const auth = {
    state,
    session,
    masterWallet: state.kind === "SignedOut" ? null : { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect,
  } as unknown as AccountContextValue;
  const renderExplainer = (props: EnableTradingExplainerProps): ReactNode => {
    if (props.open) explainerOpened();
    return null;
  };
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AccountSessionProvider value={auth}>
        <TradingWriteIntentProvider renderExplainer={renderExplainer}>
          {children}
        </TradingWriteIntentProvider>
      </AccountSessionProvider>
    );
  };
}

installMutations();
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  installMutations();
});

describe("平仓与反手语义动作", () => {
  it("市价平仓由 action 构造命令并调用内部 mutation", async () => {
    const action = renderHook(
      () => useMarketCloseActions()({ command: { position, market, pct: 100, mid: "50000" } }),
      { wrapper: harness(sessionState("Ready")) },
    ).result.current;
    expect(action.disabled).toBe(false);
    expect(await act(() => action.run())).toEqual({ ran: true, result: accepted });
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "market", reduceOnly: true }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("反手构造非 reduce-only 双倍仓位命令", async () => {
    const action = renderHook(
      () => useReverseActions()({ command: { position, market, mid: "50000" } }),
      { wrapper: harness(sessionState("Ready")) },
    ).result.current;
    await act(() => action.run());
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "market", size: "2", reduceOnly: false }),
      "reverse",
      positionWriteTarget(position.coin),
    );
  });

  it("命令派生出 sub-lot 平仓量时返回动作侧 blocker", () => {
    const action = renderHook(
      () =>
        useMarketCloseActions()({ command: { position, market, size: "0.0001", mid: "50000" } }),
      { wrapper: harness(sessionState("Ready")) },
    ).result.current;
    expect(action.disabled).toBe(true);
    expect(action.reason).toEqual({ kind: "action", reason: "noPosition" });
  });

  it("差授权开说明窗且不提交", async () => {
    const action = renderHook(
      () => useMarketCloseActions()({ command: { position, market, pct: 100, mid: "50000" } }),
      { wrapper: harness(sessionState("NeedsApproval")) },
    ).result.current;
    expect(await act(() => action.run())).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
    expect(explainerOpened).toHaveBeenCalled();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it.each(["Resolving", "WrongRole"] as const)("%s 时禁用", (kind) => {
    const action = renderHook(
      () => useReverseActions()({ command: { position, market, mid: "50000" } }),
      { wrapper: harness(sessionState(kind)) },
    ).result.current;
    expect(action.disabled).toBe(true);
    expect(action.reason).toEqual({ kind: "gate", gate: kind });
  });
});

describe("未决写尝试的解除控制（ADR-0204 决策 3）", () => {
  // 账本走真 store：同一 session 恒同一份，卸载重挂不失守。
  function installLedgerBackedMutation(): void {
    vi.mocked(useOrderSubmitOutcome).mockImplementation(() => {
      const attempts = useUnresolvedWriteAttemptStore();
      useSyncExternalStore(attempts.subscribe, attempts.getSnapshot, attempts.getSnapshot);
      return {
        submit: submitOrder,
        isPending: false,
        submissionPhase: null,
        unresolved: attempts,
      } as unknown as ReturnType<typeof useOrderSubmitOutcome>;
    });
  }

  it.each([
    [
      "市价平仓",
      () => useMarketCloseActions()({ command: { position, market, pct: 100, mid: "50000" } }),
    ],
    ["反手", () => useReverseActions()({ command: { position, market, mid: "50000" } })],
  ])("%s：登记 → 锁 → 卸载重挂仍锁 → 我已核实 → 解锁", (_name, useAction) => {
    installLedgerBackedMutation();
    const state = sessionState("Ready");
    const wrapper = harness(state, {
      getSnapshot: () => ({ state }),
      subscribe: () => () => undefined,
    } as unknown as AccountContextValue["session"]);

    const first = renderHook(useAction, { wrapper });
    expect(first.result.current.unresolved.isUnresolved).toBe(false);
    act(() => first.result.current.unresolved.register());
    expect(first.result.current.unresolved.isUnresolved).toBe(true);
    expect(first.result.current.reason).toEqual({ kind: "action", reason: "unresolvedAttempt" });
    first.unmount();

    const reopened = renderHook(useAction, { wrapper });
    expect(reopened.result.current.reason).toEqual({
      kind: "action",
      reason: "unresolvedAttempt",
    });
    act(() => reopened.result.current.unresolved.resolve());
    expect(reopened.result.current.unresolved.isUnresolved).toBe(false);
    expect(reopened.result.current.disabled).toBe(false);
    expect(reopened.result.current.reason).toBeUndefined();
  });
});
