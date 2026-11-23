// @vitest-environment jsdom
/**
 * useQuickOrderAction —— Seam 1：打在 `TradingWriteAction` interface 上。
 *
 * 与 `usePlaceOrderAction.test` 同一形态：门由真实 `SessionState` 经既有 `deriveTradingIntentGate`
 * + 真实 `TradingWriteIntentProvider` 产出（**绝不 mock 门**），裁决走真实 `resolveQuickOrderVerdict`，
 * 只替换写出去那一步。
 *
 * 本文件额外守**一致性**这条不变量（本票的核心）：同一个市场、同一笔订单，快捷下单与下单面板
 * 必须给出同一个 `disabled` 与同一个 `reason`。
 */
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
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import type { PerpsOrderReceipt } from "../../application/order/submit/orderFeedback";
import { resolveQuickOrderVerdict } from "../../application/order/ticket/quickOrder";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import type { OrderSide } from "../../domain/value-objects/orderDraftTypes";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";
import { useQuickOrderActions } from "./useQuickOrderAction";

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

const accepted: PerpsOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "open.accepted",
  params: {},
};

function verdictFor(sizeInput: string, side: OrderSide = "buy", isTradingModeAuthoritative = true) {
  return resolveQuickOrderVerdict({
    isTradingModeAuthoritative,
    market,
    leverage: 10,
    marginMode: "cross",
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    mid: "50000",
    mark: "50000",
    side,
    tab: "market",
    sizeInput,
    price: "",
    triggerPrice: "",
  });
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

function setup(
  input: {
    readonly state?: SessionState;
    readonly sizeInput?: string;
    readonly marketAvailable?: boolean;
    readonly confirmBeforeOrder?: boolean;
    readonly confirmed?: boolean;
    readonly isPending?: boolean;
    readonly isTradingModeAuthoritative?: boolean;
  } = {},
) {
  const submit = vi.fn(async () => accepted);
  vi.mocked(useOrderSubmitOutcome).mockReturnValue({
    submit,
    isPending: input.isPending ?? false,
    submissionPhase: null,
    unresolved: { register: vi.fn(), resolve: vi.fn(), isUnresolved: () => false },
  } as unknown as ReturnType<typeof useOrderSubmitOutcome>);
  const requestConfirmation = vi.fn(async () => input.confirmed ?? true);
  const { result } = renderHook(
    () =>
      useQuickOrderActions({
        verdicts: {
          floatingBuy:
            input.marketAvailable === false
              ? null
              : verdictFor(input.sizeInput ?? "1", "buy", input.isTradingModeAuthoritative),
          floatingSell: null,
          ticket: null,
        },
        confirmBeforeOrder: input.confirmBeforeOrder ?? false,
        requestConfirmation,
      }).actions.floatingBuy,
    { wrapper: harness(input.state ?? sessionState("Ready")) },
  );
  return { action: result, submit, requestConfirmation };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useQuickOrderAction", () => {
  it("连接态未有权威 mode 的 Size 快捷单仍可确认，取消不写入", async () => {
    const { action, submit, requestConfirmation } = setup({
      isTradingModeAuthoritative: false,
      confirmBeforeOrder: true,
      confirmed: false,
    });
    expect(action.current.disabled).toBe(false);
    await act(() => action.current.run());
    expect(requestConfirmation).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it("Ready + 合法输入：可点、无原因、run 真提交并透传结果", async () => {
    const { action, submit } = setup();
    expect(action.current.disabled).toBe(false);
    expect(action.current.reason).toBeUndefined();

    const outcome = await act(() => action.current.run());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ ran: true, result: accepted });
  });

  it("差授权：不 disabled，点击开说明窗且不提交", async () => {
    const { action, submit } = setup({ state: sessionState("NeedsApproval") });
    expect(action.current.disabled).toBe(false);

    const outcome = await act(() => action.current.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("未连接：点击打开连接钱包入口", async () => {
    const { action, submit } = setup({ state: sessionState("SignedOut") });
    await act(() => action.current.run());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(["Resolving", "WrongRole"] as const)("%s：disabled 且带门层原因", (kind) => {
    const { action } = setup({ state: sessionState(kind) });
    expect(action.current.disabled).toBe(true);
    expect(action.current.reason).toEqual({ kind: "gate", gate: kind });
  });

  it("数量非法：disabled（快捷下单没有亮逐格错误的面）", () => {
    const { action } = setup({ sizeInput: "" });
    expect(action.current.disabled).toBe(true);
    expect(action.current.reason?.kind).toBe("action");
  });

  it("行情未到：disabled 且原因归动作侧", () => {
    const { action } = setup({ marketAvailable: false });
    expect(action.current.disabled).toBe(true);
    expect(action.current.reason).toEqual({ kind: "action", reason: "missingPrice" });
  });

  it("提交中：disabled，重复点击不二次提交", async () => {
    const { action, submit } = setup({ isPending: true });
    expect(action.current.disabled).toBe(true);
    const outcome = await act(() => action.current.run());
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false });
  });

  it("确认开启：先确认再提交；取消则零写请求", async () => {
    const confirmed = setup({ confirmBeforeOrder: true });
    await act(() => confirmed.action.current.run());
    expect(confirmed.requestConfirmation).toHaveBeenCalledTimes(1);
    expect(confirmed.submit).toHaveBeenCalledTimes(1);

    const cancelled = setup({ confirmBeforeOrder: true, confirmed: false });
    const outcome = await act(() => cancelled.action.current.run());
    expect(cancelled.submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false });
  });

  it("确认关闭：直接提交，不开确认", async () => {
    const { action, submit, requestConfirmation } = setup({ confirmBeforeOrder: false });
    await act(() => action.current.run());
    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
