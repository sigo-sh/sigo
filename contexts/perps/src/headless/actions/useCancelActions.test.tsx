// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import type { ModifyOrderOutcome } from "../../application/order/modify/modifyOrderOutcome";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { useCancelAllOrders } from "../hooks/order/useCancelAllOrders";
import { useCancelOrder } from "../hooks/order/useCancelOrder";
import { useModifyOrderMutation } from "../hooks/order/useModifyOrderMutation";
import { useTerminateTwap } from "../hooks/order/useTerminateTwap";
import { useCloseAllPositions } from "../hooks/position/useCloseAllPositions";
import { useModifyOrderWrites } from "../stores/useModifyOrderWrites";
import {
  useCancelAllOrdersAction,
  useCancelOrderActions,
  useChartOrderLineWriteEnabled,
  useCloseAllPositionsAction,
  useModifyOrderActions,
  useTerminateTwapActions,
} from "./useCancelActions";

vi.mock("../hooks/order/useCancelAllOrders", () => ({ useCancelAllOrders: vi.fn() }));
vi.mock("../hooks/order/useCancelOrder", () => ({ useCancelOrder: vi.fn() }));
vi.mock("../hooks/position/useCloseAllPositions", () => ({ useCloseAllPositions: vi.fn() }));
vi.mock("../hooks/order/useModifyOrderMutation", () => ({ useModifyOrderMutation: vi.fn() }));
vi.mock("../hooks/order/useTerminateTwap", () => ({ useTerminateTwap: vi.fn() }));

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
const cancelOne = vi.fn(async () => undefined);
const cancelAll = vi.fn(async () => undefined);
const placedReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "closeAll.placed",
  params: { submitted: "1", failed: "0", unknown: "0", mode: "mid" },
} as const;
const closeAll = vi.fn(async () => placedReceipt);
const modify = vi.fn(async () => ({ kind: "accepted", oid: 9 }) as ModifyOrderOutcome);
const terminate = vi.fn(async () => undefined);

function installMutations(
  pending: Partial<
    Record<"cancel" | "cancelAll" | "closeAll" | "modify" | "terminate", number | boolean>
  > = {},
): void {
  vi.mocked(useCancelOrder).mockReturnValue({
    mutateAsync: cancelOne,
    isPending: pending.cancel !== undefined,
    variables: pending.cancel === undefined ? undefined : { market, oid: pending.cancel },
  } as unknown as ReturnType<typeof useCancelOrder>);
  vi.mocked(useCancelAllOrders).mockReturnValue({
    mutateAsync: cancelAll,
    isPending: pending.cancelAll === true,
  } as unknown as ReturnType<typeof useCancelAllOrders>);
  vi.mocked(useCloseAllPositions).mockReturnValue({
    closeAll,
    isPending: pending.closeAll === true,
  });
  vi.mocked(useModifyOrderMutation).mockReturnValue({
    mutateAsync: modify,
    isPending: pending.modify !== undefined,
    variables: pending.modify === undefined ? undefined : { oid: pending.modify },
  } as unknown as ReturnType<typeof useModifyOrderMutation>);
  vi.mocked(useTerminateTwap).mockReturnValue({
    mutateAsync: terminate,
    isPending: pending.terminate !== undefined,
    variables: pending.terminate === undefined ? undefined : { twapId: pending.terminate },
  } as unknown as ReturnType<typeof useTerminateTwap>);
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
  // 未确认改单登记是会话级共享 store，不清会把封锁带进下一条用例。
  useModifyOrderWrites.setState({ byOid: {} });
});

describe("撤单语义动作", () => {
  it("逐行 pending 只落到对应 oid，Ready 时调用内部 mutation", async () => {
    installMutations({ cancel: 7 });
    const { result } = renderHook(useCancelOrderActions, {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current({ market, oid: 7 }).isPending).toBe(true);
    const other = result.current({ market, oid: 8 });
    expect(other.disabled).toBe(false);
    expect(await act(() => other.run())).toEqual({ ran: true, result: undefined });
    expect(cancelOne).toHaveBeenCalledWith({ market, oid: 8 });
  });

  it("差授权开说明窗且不写；不可表达门态禁用", async () => {
    const blocked = renderHook(useCancelOrderActions, {
      wrapper: harness(sessionState("NeedsApproval")),
    }).result.current({ market, oid: 7 });
    expect(blocked.disabled).toBe(false);
    expect(await act(() => blocked.run())).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
    expect(explainerOpened).toHaveBeenCalled();
    expect(cancelOne).not.toHaveBeenCalled();

    cleanup();
    for (const kind of ["Resolving", "WrongRole"] as const) {
      const row = renderHook(useCancelOrderActions, {
        wrapper: harness(sessionState(kind)),
      }).result.current({ market, oid: 7 });
      expect(row.disabled).toBe(true);
      cleanup();
    }
  });
});

describe("批量与其他行级动作", () => {
  it("空目标恒禁用；有目标的批量撤单调用内部 mutation", async () => {
    const empty = renderHook(() => useCancelAllOrdersAction({ specs: [] }), {
      wrapper: harness(sessionState("Ready")),
    }).result.current;
    expect(empty.reason).toEqual({ kind: "action", reason: "noOrders" });
    cleanup();

    const spec = { market, oid: 1 } as never;
    const action = renderHook(() => useCancelAllOrdersAction({ specs: [spec] }), {
      wrapper: harness(sessionState("Ready")),
    }).result.current;
    expect(await act(() => action.run())).toEqual({ ran: true, result: undefined });
    expect(cancelAll).toHaveBeenCalledWith({ specs: [spec] });
  });

  it("Close All 的 run() 直接落内核回执，按所选模式提交", async () => {
    const items = [{} as never];
    const action = renderHook(() => useCloseAllPositionsAction({ items, mode: "limitAtMid" }), {
      wrapper: harness(sessionState("Ready")),
    }).result.current;
    expect(await act(() => action.run())).toEqual({ ran: true, result: placedReceipt });
    expect(closeAll).toHaveBeenCalledWith(items, "limitAtMid");
  });

  it("Close All 结果不明后同一确认面锁提交，换确认面即解", async () => {
    const unconfirmed = {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "closeAll.unconfirmed",
      params: { submitted: "0", failed: "0", unknown: "1", mode: "market" },
    } as const;
    closeAll.mockResolvedValueOnce(unconfirmed as never);
    const items = [{} as never];
    const { result, rerender } = renderHook(
      ({ surface }: { surface: number }) => useCloseAllPositionsAction({ items, surface }),
      { wrapper: harness(sessionState("Ready")), initialProps: { surface: 1 } },
    );
    expect(await act(() => result.current.run())).toEqual({ ran: true, result: unconfirmed });

    // 同一确认面：再点不会发第二次整批 reduce-only。
    expect(result.current.reason).toEqual({ kind: "action", reason: "awaitingConfirmation" });
    expect(await act(() => result.current.run())).toMatchObject({ ran: false });
    expect(closeAll).toHaveBeenCalledTimes(1);

    // 重开确认面（新 surface）：锁解除。
    rerender({ surface: 2 });
    expect(result.current.reason).toBeUndefined();
    expect(await act(() => result.current.run())).toEqual({ ran: true, result: placedReceipt });
    expect(closeAll).toHaveBeenCalledTimes(2);
  });

  it("改单与终止 TWAP 的 pending 按领域 id 隔离", () => {
    installMutations({ modify: 4, terminate: 6 });
    const { result } = renderHook(
      () => ({ modify: useModifyOrderActions(), terminate: useTerminateTwapActions() }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(result.current.modify({ market, oid: 4, order: {} as never }).isPending).toBe(true);
    expect(result.current.modify({ market, oid: 5, order: {} as never }).isPending).toBe(false);
    expect(result.current.terminate({ market, twapId: 6 }).isPending).toBe(true);
    expect(result.current.terminate({ market: undefined, twapId: 7 }).disabled).toBe(true);
  });

  it("改单未确认（unknown 未收敛）时只回放同一个 unknown，绝不发第二个 modify", async () => {
    // 权威投影收敛前重发，很可能把一笔**已经生效**的改动再改一次 —— 这条封锁是 SIGLA-514 的
    // unknown 一态之所以必须独立于 rejected 的全部理由。
    installMutations();
    useModifyOrderWrites.setState({ byOid: { 4: { message: "Network request failed" } } });
    const { result } = renderHook(() => useModifyOrderActions(), {
      wrapper: harness(sessionState("Ready")),
    });

    expect(result.current.isAwaitingConfirmation(4)).toBe(true);
    expect(result.current.isAwaitingConfirmation(5)).toBe(false);
    expect(await act(() => result.current({ market, oid: 4, order: {} as never }).run())).toEqual({
      ran: true,
      result: { kind: "unknown", oid: 4, message: "Network request failed" },
    });
    expect(modify).not.toHaveBeenCalled();

    // 别的 oid 不受牵连（没有全局锁）。
    await act(() => result.current({ market, oid: 5, order: {} as never }).run());
    expect(modify).toHaveBeenCalledTimes(1);
  });

  it("同一 oid + 同一份 body 的并发点击复用同一条在飞 promise（isPending 挡不住同一帧）", async () => {
    installMutations();
    const { result } = renderHook(() => useModifyOrderActions(), {
      wrapper: harness(sessionState("Ready")),
    });
    const body = { p: "1000" } as never;

    await act(async () => {
      await Promise.all([
        result.current({ market, oid: 7, order: body }).run(),
        result.current({ market, oid: 7, order: body }).run(),
      ]);
    });

    expect(modify).toHaveBeenCalledTimes(1);
  });

  it("同一 oid 但 body 不同（表内改价 vs 图表拖线）各发各的，不许拿别人的结果冒充自己的", async () => {
    // 去重键若只有 oid：拖线那一路会拿到表格那一路的 promise，accepted 时报「已改到拖动价」，
    // 而拖动价的 body 根本没发出去 —— 挂着的是表格填的价。
    installMutations();
    const { result } = renderHook(() => useModifyOrderActions(), {
      wrapper: harness(sessionState("Ready")),
    });

    await act(async () => {
      await Promise.all([
        result.current({ market, oid: 7, order: { p: "1000" } as never }).run(),
        result.current({ market, oid: 7, order: { p: "1100" } as never }).run(),
      ]);
    });

    expect(modify).toHaveBeenCalledTimes(2);
  });

  it("图表订单线与逐行 action 使用同一个门裁决", () => {
    for (const kind of ["Ready", "NeedsApproval", "SignedOut", "Resolving", "WrongRole"] as const) {
      const { result } = renderHook(
        () => ({ lines: useChartOrderLineWriteEnabled(), rows: useCancelOrderActions() }),
        { wrapper: harness(sessionState(kind)) },
      );
      expect(result.current.lines).toBe(!result.current.rows({ market, oid: 1 }).disabled);
      cleanup();
    }
  });
});
