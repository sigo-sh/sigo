// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import type { PerpsMarginAdjustReceipt } from "../../application/margin/marginAdjustReceipt";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { useUpdateIsolatedMargin } from "../hooks/position/useUpdateIsolatedMargin";
import { useAdjustMarginAction } from "./useAdjustMarginAction";

vi.mock("../hooks/position/useUpdateIsolatedMargin", () => ({ useUpdateIsolatedMargin: vi.fn() }));

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 5,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "1",
  entryPrice: "50000",
  leverage: 5,
  marginMode: "isolated",
  marginUsed: "10000",
});
const target = { market, position };
const added: PerpsMarginAdjustReceipt = {
  status: "accepted",
  finality: "filled",
  tone: "success",
  code: "marginAdjust.added",
  params: { coin: "BTC", deltaUsdc: "500" },
};
const unconfirmed: PerpsMarginAdjustReceipt = {
  status: "unknown",
  finality: "failed",
  tone: "warning",
  code: "submission.unknown",
  params: { coin: "BTC", deltaUsdc: "500" },
};
const updateMargin = vi.fn(async (_vars: unknown): Promise<PerpsMarginAdjustReceipt> => added);

function installMutation(isPending = false): void {
  vi.mocked(useUpdateIsolatedMargin).mockReturnValue({
    mutateAsync: updateMargin,
    isPending,
  } as unknown as ReturnType<typeof useUpdateIsolatedMargin>);
}

const explainerOpened = vi.fn();
function harness(state: SessionState) {
  const auth = {
    state,
    masterWallet: { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect: vi.fn(),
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
const ready: SessionState = {
  kind: "Ready",
  masterAddress,
  agentAddress,
  builderFeeApprovedTenthsOfBp: 5,
};
const needsApproval: SessionState = {
  kind: "NeedsApproval",
  masterAddress,
  missing: ["builderFee"],
  agentAddress,
};

function renderTicket(
  state: SessionState = ready,
  { markPrice }: { markPrice?: string } = { markPrice: "50000" },
) {
  return renderHook(
    () =>
      useAdjustMarginAction({
        target,
        markPrice,
        maxAddable: new BigNumber(2000),
      }),
    { wrapper: harness(state) },
  );
}

installMutation();
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  installMutation();
});

describe("useAdjustMarginAction", () => {
  it("金额未填时动作被裁决挡下且禁用，不写", async () => {
    const { result } = renderTicket();
    expect(result.current.action.disabled).toBe(true);
    expect(result.current.action.reason).toEqual({ kind: "action", reason: "invalidValue" });
    expect(await act(() => result.current.action.run())).toEqual({
      ran: false,
      reason: { kind: "action", reason: "invalidValue" },
    });
    expect(updateMargin).not.toHaveBeenCalled();
  });

  it("dispatch 编辑 → fields 回显，run 以同一提交串写入并落回执", async () => {
    const { result } = renderTicket();
    act(() => result.current.dispatch({ type: "setTab", tab: "reduce" }));
    act(() => result.current.dispatch({ type: "setAmount", amount: "1000" }));
    expect(result.current.fields).toMatchObject({ tab: "reduce", amount: "1000", percent: 20 });
    expect(result.current.fields.max.toFixed()).toBe("5000");
    expect(result.current.fields.preview).toBeDefined();
    expect(result.current.action.disabled).toBe(false);

    expect(await act(() => result.current.action.run())).toEqual({ ran: true, result: added });
    expect(updateMargin).toHaveBeenCalledWith({ market, deltaUsdc: "-1000", isLong: true });
  });

  it("无 mark 快照时有金额也不可提交", () => {
    const { result } = renderTicket(ready, {});
    act(() => result.current.dispatch({ type: "setAmount", amount: "500" }));
    expect(result.current.action.disabled).toBe(true);
  });

  it("差授权时按钮可点、点击开说明窗且不写", async () => {
    const { result } = renderTicket(needsApproval);
    act(() => result.current.dispatch({ type: "setAmount", amount: "500" }));
    expect(result.current.action.disabled).toBe(false);
    expect(await act(() => result.current.action.run())).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
    expect(explainerOpened).toHaveBeenCalled();
    expect(updateMargin).not.toHaveBeenCalled();
  });

  it("mutation pending 时禁用且不重复提交", async () => {
    installMutation(true);
    const { result } = renderTicket();
    act(() => result.current.dispatch({ type: "setAmount", amount: "500" }));
    expect(result.current.action.isPending).toBe(true);
    expect(result.current.action.disabled).toBe(true);
    expect(await act(() => result.current.action.run())).toEqual({ ran: false });
    expect(updateMargin).not.toHaveBeenCalled();
  });

  // ADR-0311：run() 落内核分类好的回执（分类本身见 marginAdjustReceipt.test）。
  describe("run() 的 PerpsMarginAdjustReceipt", () => {
    it.each([
      { tab: "add", deltaUsdc: "500" },
      { tab: "reduce", deltaUsdc: "-500" },
    ] as const)("$tab：有符号 delta 交给写 hook，回执原样透出", async ({ tab, deltaUsdc }) => {
      const { result } = renderTicket();
      act(() => result.current.dispatch({ type: "setTab", tab }));
      act(() => result.current.dispatch({ type: "setAmount", amount: "500" }));
      expect(await act(() => result.current.action.run())).toEqual({ ran: true, result: added });
      expect(updateMargin).toHaveBeenCalledWith({ market, deltaUsdc, isLong: true });
    });

    it("回执 unknown 后锁成 awaitingConfirmation：同一 delta 不得再发第二遍", async () => {
      updateMargin.mockResolvedValueOnce(unconfirmed);
      const { result } = renderTicket();
      act(() => result.current.dispatch({ type: "setAmount", amount: "500" }));
      expect(await act(() => result.current.action.run())).toEqual({
        ran: true,
        result: unconfirmed,
      });
      expect(result.current.action.disabled).toBe(true);
      expect(result.current.action.reason).toEqual({
        kind: "action",
        reason: "awaitingConfirmation",
      });
      expect(await act(() => result.current.action.run())).toEqual({
        ran: false,
        reason: { kind: "action", reason: "awaitingConfirmation" },
      });
      expect(updateMargin).toHaveBeenCalledTimes(1);
    });

    it("回执 rejected 不上锁：改了金额可重提", async () => {
      updateMargin.mockResolvedValueOnce({
        ...unconfirmed,
        status: "rejected",
        tone: "error",
        code: "marginAdjust.rejected",
      });
      const { result } = renderTicket();
      act(() => result.current.dispatch({ type: "setAmount", amount: "500" }));
      await act(() => result.current.action.run());
      expect(result.current.action.disabled).toBe(false);
    });
  });
});
