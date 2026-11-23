// @vitest-environment jsdom
/**
 * usePlaceOrderAction —— Seam 1：打在 `TradingWriteAction` 这个 interface 上（ADR-0108 测试决策）。
 *
 * **真的东西**：门由真实 `SessionState` 经既有 `deriveTradingIntentGate` + 真实
 * `TradingWriteIntentProvider` 产出（**绝不 mock 门**——把门换成裸 stub 只复刻形状不复刻规则，
 * 会造出整组全绿的假测试）；裁决走真实 `resolveOrderTicket`。
 * **被替换的**：只有写出去那一步（controller 的 `submit`，即 exchange repository / 签名者所在处）。
 *
 * 覆盖：门的每种状态分支、动作侧 blocker、确认开/关、取消确认、pending 期重复点击、
 * `ran:false` 与 `ran:true` 两种结果、买卖两侧各自独立。
 */
import { useState, type ReactNode } from "react";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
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
import { seedOrderTicketDraft } from "../../application/order/ticket/orderTicketState";
import { PerpsOrderTicketRuntime } from "../../application/order/ticket/PerpsOrderTicketRuntime";
import { resolveQuickOrderVerdict } from "../../application/order/ticket/quickOrder";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import type { OrderDraft, OrderSide } from "../../domain/value-objects/orderDraftTypes";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";
import type { PerpsOrderTicketController } from "../hooks/order/useOrderTicket";
import { usePlaceOrderAction, type UsePlaceOrderActionInput } from "./usePlaceOrderAction";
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

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "limit",
    orderBasis: "size",
    sizeInput: "1",
    valueInput: "",
    marginInput: "",
    price: "50000",
    triggerPrice: "",
    tif: "Gtc",
    reduceOnly: false,
    tpsl: {
      enabled: false,
      tpTriggerPrice: "",
      slTriggerPrice: "",
      tpGain: "",
      slLoss: "",
      amountUnit: "%",
      tpInputSource: "trigger",
      slInputSource: "trigger",
    },
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...overrides,
  };
}

const accepted: PerpsOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "open.accepted",
  params: {},
};

vi.mocked(useOrderSubmitOutcome).mockReturnValue({
  submit: vi.fn(async () => accepted),
  isPending: false,
  submissionPhase: null,
  unresolved: { register: vi.fn(), resolve: vi.fn(), isUnresolved: () => false },
} as unknown as ReturnType<typeof useOrderSubmitOutcome>);

/** 真裁决 + 被替换的写出去那一步；其余成员是 controller 的形状占位（本 seam 不经过它们）。 */
function makeTicket(
  overrides: Partial<OrderDraft>,
  write: {
    readonly submit: (side: OrderSide) => Promise<PerpsOrderReceipt>;
    readonly isSubmitting?: boolean;
  },
): PerpsOrderTicketController {
  const runtime = new PerpsOrderTicketRuntime({
    identity: "action-test:BTC",
    read: () => ({
      isTradingModeAuthoritative: true,
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: "50000",
      mark: "50000",
    }),
    execute: (vars) => write.submit(vars.side),
  });
  runtime.activate();
  seedOrderTicketDraft(draft(overrides), market.coin);
  runtime.status.setState({ pending: write.isSubmitting ?? false });
  return { ...runtime.controller, dispatch: vi.fn(runtime.dispatch) };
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

interface ActionInput {
  readonly state?: SessionState;
  readonly draft?: Partial<OrderDraft>;
  readonly side?: OrderSide;
  readonly confirmBeforeOrder?: boolean;
  readonly isSubmitting?: boolean;
  readonly confirmed?: boolean;
  readonly outcome?: PerpsOrderReceipt;
}

function setup(input: ActionInput = {}) {
  const submit = vi.fn(async () => input.outcome ?? accepted);
  const requestConfirmation = vi.fn<UsePlaceOrderActionInput["requestConfirmation"]>(
    async () => input.confirmed ?? true,
  );
  const ticket = makeTicket(input.draft ?? {}, {
    submit,
    ...(input.isSubmitting === undefined ? {} : { isSubmitting: input.isSubmitting }),
  });
  const { result } = renderHook(
    () =>
      usePlaceOrderAction({
        ticket,
        side: input.side ?? "buy",
        confirmBeforeOrder: input.confirmBeforeOrder ?? false,
        requestConfirmation,
      }),
    { wrapper: harness(input.state ?? sessionState("Ready")) },
  );
  return { action: result, submit, requestConfirmation, ticket };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("usePlaceOrderAction — 门", () => {
  it("Ready + 合法草稿：可点、无原因、run 真提交并透传结果", async () => {
    const { action, submit } = setup();
    expect(action.current.disabled).toBe(false);
    expect(action.current.reason).toBeUndefined();

    const outcome = await act(() => action.current.run());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ ran: true, result: accepted });
  });

  it("NeedsEnableTrading：**不** disabled；点击打开说明窗、不提交、带 gate 原因返回", async () => {
    const { action, submit } = setup({ state: sessionState("NeedsApproval") });
    expect(action.current.disabled).toBe(false);
    expect(action.current.reason).toEqual({ kind: "gate", gate: "NeedsEnableTrading" });

    const outcome = await act(() => action.current.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("未连接：**不** disabled；点击打开连接钱包入口、不提交", async () => {
    const { action, submit } = setup({ state: sessionState("SignedOut") });
    expect(action.current.disabled).toBe(false);

    const outcome = await act(() => action.current.run());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NotReady" } });
  });

  it.each(["Resolving", "WrongRole"] as const)("%s：连表达都不允许 ⇒ disabled", (kind) => {
    const { action } = setup({ state: sessionState(kind) });
    expect(action.current.disabled).toBe(true);
    expect(action.current.reason).toEqual({ kind: "gate", gate: kind });
  });
});

describe("usePlaceOrderAction — 动作侧裁决", () => {
  it("数量缺失：仍可点（亮错误那条路），run 带 action 原因返回且不提交", async () => {
    const { action, submit } = setup({ draft: { sizeInput: "" } });
    expect(action.current.disabled).toBe(false);
    expect(action.current.reason?.kind).toBe("action");

    const outcome = await act(() => action.current.run());
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: action.current.reason });
  });

  it("买卖两侧各自独立裁决：一侧被拦不连带另一侧", () => {
    // 条件市价单的触发方向按侧不同：买侧要求触发价高于 mark，卖侧相反。
    const blockedSide = setup({
      draft: { tab: "stopMarket", price: "", triggerPrice: "49000" },
      side: "buy",
    });
    const okSide = setup({
      draft: { tab: "stopMarket", price: "", triggerPrice: "49000" },
      side: "sell",
    });
    expect(blockedSide.action.current.reason?.kind).toBe("action");
    expect(okSide.action.current.reason).toBeUndefined();
  });

  it("提交中：disabled，且重复点击不二次提交", async () => {
    const { action, submit } = setup({ isSubmitting: true });
    expect(action.current.disabled).toBe(true);
    expect(action.current.isPending).toBe(true);

    const outcome = await act(() => action.current.run());
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false });
  });
});

describe("usePlaceOrderAction — 确认", () => {
  it("确认开启：先走确认再提交", async () => {
    const { action, submit, requestConfirmation } = setup({ confirmBeforeOrder: true });
    const outcome = await act(() => action.current.run());

    expect(requestConfirmation).toHaveBeenCalledTimes(1);
    expect(requestConfirmation.mock.calls[0]?.[0]).toMatchObject({ side: "buy" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ ran: true, result: accepted });
  });

  it("确认关闭：直接提交，不开确认", async () => {
    const { action, submit, requestConfirmation } = setup({ confirmBeforeOrder: false });
    await act(() => action.current.run());

    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("取消确认：不产生任何写请求，也不报「被拦」", async () => {
    const { action, submit } = setup({ confirmBeforeOrder: true, confirmed: false });
    const outcome = await act(() => action.current.run());

    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false });
  });
});

describe("usePlaceOrderAction — 结果透传", () => {
  it("拒单原样透传，module 不改写三态", async () => {
    const rejected: PerpsOrderReceipt = {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "error",
      params: { error: "Insufficient margin" },
    };
    const { action } = setup({ outcome: rejected });
    const outcome = await act(() => action.current.run());
    expect(outcome).toMatchObject({ ran: true, result: rejected });
  });
});

describe("确认宿主与门 UI 共存", () => {
  it("说明窗宿主只挂一处，门未开时由 run() 拉起", async () => {
    function Surface() {
      const [ran, setRan] = useState<string>("");
      const ticket = makeTicket({}, { submit: async () => accepted });
      const action = usePlaceOrderAction({
        ticket,
        side: "buy",
        confirmBeforeOrder: false,
        requestConfirmation: async () => true,
      });
      return (
        <button
          type="button"
          disabled={action.disabled}
          onClick={() => {
            void action.run().then((outcome) => {
              setRan(String(outcome.ran));
            });
          }}
        >
          {ran === "" ? "place" : ran}
        </button>
      );
    }
    const Wrapper = harness(sessionState("NeedsApproval"));
    render(
      <Wrapper>
        <Surface />
      </Wrapper>,
    );

    const button = screen.getByRole("button");
    expect(button.hasAttribute("disabled")).toBe(false);
    await act(async () => {
      button.click();
    });
    expect(explainerOpened).toHaveBeenCalled();
    expect(screen.getByRole("button").textContent).toBe("false");
  });
});

describe("快捷下单与下单面板对同一笔订单判断一致（SIGLA-442）", () => {
  const gateKinds = ["Ready", "NeedsApproval", "SignedOut", "Resolving", "WrongRole"] as const;

  it.each(gateKinds)("%s：两个面的 disabled 与 reason 逐字相同", (kind) => {
    const ticket = makeTicket({ tab: "market", price: "" }, { submit: async () => accepted });
    const quickVerdict = resolveQuickOrderVerdict({
      isTradingModeAuthoritative: true,
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      mid: "50000",
      mark: "50000",
      side: "buy",
      tab: "market",
      sizeInput: "1",
      price: "",
      triggerPrice: "",
    });

    const { result } = renderHook(
      () => ({
        panel: usePlaceOrderAction({
          ticket,
          side: "buy",
          confirmBeforeOrder: false,
          requestConfirmation: async () => true,
        }),
        quick: useQuickOrderActions({
          verdicts: {
            floatingBuy: quickVerdict,
            floatingSell: quickVerdict,
            ticket: quickVerdict,
          },
          confirmBeforeOrder: false,
          requestConfirmation: async () => true,
        }).actions.floatingBuy,
      }),
      { wrapper: harness(sessionState(kind)) },
    );

    expect(result.current.quick.disabled).toBe(result.current.panel.disabled);
    expect(result.current.quick.reason).toEqual(result.current.panel.reason);
  });
});
