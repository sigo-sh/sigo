import { act, createElement, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  type OrderDraftBlocker,
  type OrderDraftIssue,
  type OrderDraftIssueField,
  type OrderSide,
  type PerpsPlaceOrderAction,
} from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";

import type { SizeFieldDisplay } from "../sizeFieldDisplay";
import { useWriteReceiptPresenter } from "../useWriteReceiptPresenter";
import { OrderActions } from "./OrderActions";
import type { PerpsPlaceOrderRunOutcome } from "./usePerpsPlaceOrderActions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 显示口径真身挂区块根（SIGLA-818），本文件只证「按口径判定」这条接线，不重测口径本身
// （口径的构造判据靠 OrderForm.test.tsx 的整表装配用例验，按票据 AC 不单开直测）——替身
// 按 render() 的 showsSizeRatio 开关直接切态。
const sizeFieldDisplayState = vi.hoisted(() => ({
  display: { kind: "amount", value: "" } as SizeFieldDisplay,
}));
const recoverUnknownOrder = vi.fn();
const interceptMocks = vi.hoisted(() => ({
  notify: vi.fn(),
  playWriteHaptic: vi.fn(),
  focus: vi.fn(),
}));
vi.mock("../sizeFieldDisplay", () => ({
  useSizeFieldDisplay: () => ({
    display: sizeFieldDisplayState.display,
    showRatio: () => undefined,
    exitRatio: () => undefined,
  }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: interceptMocks.notify,
}));
vi.mock("../writeHaptics", () => ({
  playWriteHaptic: interceptMocks.playWriteHaptic,
}));
vi.mock("../orderFormFocus", () => ({
  useOrderFormFocus: () => ({ register: () => () => undefined, focus: interceptMocks.focus }),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) => message ?? children,
  useLingui: () => ({
    _: (message: string | { message?: string }) =>
      typeof message === "string" ? message : (message.message ?? ""),
    i18n: { _: (descriptor: { message?: string }) => descriptor.message ?? "" },
    t: (descriptor: { message?: string }) => descriptor.message ?? "",
  }),
}));
vi.mock("../../../ui", () => ({
  isSheetOpen: () => false,
  subscribeSheetIdle: () => () => undefined,
  Callout: ({
    children,
    footer,
    testID,
  }: {
    children?: ReactNode;
    footer?: ReactNode;
    testID?: string;
  }) => createElement("View", { testID }, createElement("Text", null, children), footer),
  Button: ({
    accessibilityLabel,
    children,
    disabled,
    onPress,
    sub,
    testID,
    variant,
  }: {
    accessibilityLabel?: string;
    children: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    /** 真身把副标画成第二行；替身同样落成 Text，接线断言才能读到。 */
    sub?: string | null;
    testID?: string;
    variant?: string;
  }) =>
    createElement(
      "Pressable",
      { accessibilityLabel, accessibilityRole: "button", disabled, onPress, testID, variant },
      createElement("Text", null, children),
      sub == null || sub === "" ? null : createElement("Text", null, sub),
    ),
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

type Verdict = ReturnType<typeof makeVerdict>;

/** 本组件只读逐侧 verdict 的 footer 名义额（副标）；拦截原因与聚焦全走 run() 的尝试结果。 */
function makeVerdict({
  maxSize,
  orderValue,
}: {
  maxSize: string;
  margin?: string;
  /** 该侧的订单名义价值（按钮副标在 base 计价档要印的数）。 */
  orderValue?: string;
}) {
  return {
    maxSize: new BigNumber(maxSize),
    footer: {
      orderValue:
        orderValue === undefined
          ? { kind: "unknown" }
          : { kind: "value", value: new BigNumber(orderValue) },
    },
  };
}

/** run() 对不可提交草稿的结果：内核给出主原因与该聚焦的字段（ADR-0107 Addendum B2）。 */
function blockedOutcome(
  code: OrderDraftBlocker,
  focus: OrderDraftIssueField | "form",
  params?: Readonly<Record<string, string>>,
): PerpsPlaceOrderRunOutcome {
  const issue: OrderDraftIssue = {
    code,
    field: focus,
    ...(params === undefined ? {} : { params }),
  };
  return { ran: false, reason: { kind: "action", reason: { issue, focus } } };
}

const RAN: PerpsPlaceOrderRunOutcome = {
  ran: true,
  result: {
    status: "accepted",
    finality: "working",
    tone: "success",
    code: "open.accepted",
    params: {},
    attempt: {} as never,
  },
};

/** onSide 替身：按侧返回预设结果，缺省即「跑起来了」。 */
function sideRunner(outcomes: Partial<Record<OrderSide, PerpsPlaceOrderRunOutcome>> = {}) {
  return vi.fn(async (side: OrderSide) => outcomes[side] ?? RAN);
}

function makeTicket({
  side,
  buy,
  sell,
  size = "",
  orderBasis = "value",
  price = "100",
  sizeInput = "1",
  valueInput = "1",
  marginInput = "1",
}: {
  side: OrderSide;
  buy: Verdict;
  sell: Verdict;
  /** 已解析的 base 数量；默认空 ⇒ 无副标，存量用例的按钮文案不受影响。 */
  size?: string;
  orderBasis?: "size" | "value" | "margin";
  price?: string;
  sizeInput?: string;
  valueInput?: string;
  marginInput?: string;
}): Parameters<typeof OrderActions>[0]["ticket"] {
  const snapshot = {
    fields: {
      side,
      size,
      orderBasis,
      tab: "limit",
      capabilities: {
        needsLimitPrice: true,
        needsTriggerPrice: false,
        isScale: false,
        isTwap: false,
        isTrailingStop: false,
      },
      price,
      sizeInput,
      valueInput,
      marginInput,
      triggerPrice: "",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "2",
      scaleSizeSkew: "1",
      twapRunningDays: "",
      twapRunningHours: "",
      twapRunningMinutes: "30",
      twapAdvancedEnabled: false,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
      trailingRetracement: "",
      trailingActivationEnabled: false,
      trailingActivationPrice: "",
      tpsl: { enabled: false, tpTriggerPrice: "", slTriggerPrice: "" },
    },
    buy,
    sell,
  };
  return {
    display: { getSnapshot: () => snapshot, subscribe: () => () => undefined },
    runtime: {
      recoveryStatus: createStore(() => ({ isPending: false })),
      recoverUnknownOrder,
    },
  } as unknown as Parameters<typeof OrderActions>[0]["ticket"];
}

function makeActions(
  overrides: Partial<Record<OrderSide, Partial<PerpsPlaceOrderAction>>> = {},
): Readonly<Record<OrderSide, PerpsPlaceOrderAction>> {
  const base = (side: OrderSide) =>
    ({
      disabled: false,
      isPending: false,
      run: vi.fn(),
      unresolved: { isUnresolved: false, register: vi.fn(), resolve: vi.fn() },
      ...overrides[side],
    }) as PerpsPlaceOrderAction;
  return { buy: base("buy"), sell: base("sell") };
}

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function queryByTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function readText(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : readText(child)))
    .join("");
}

function readButtonText(container: TestInstance, testID: string): string {
  return readText(findByTestId(container, testID));
}

type OrderActionsProps = Omit<Parameters<typeof OrderActions>[0], "market" | "presenter">;

/**
 * 本面 presenter 用真身（ADR-0204：门挡下提示与 verify 提示同经它），只替身 sheet 宿主；
 * effect 执行器是真 `useTradingWriteEffectRunner`，跑在 `TestAccountProvider` 的 no-op 会话命令上。
 */
function OrderActionsHarness(props: OrderActionsProps) {
  const presenter = useWriteReceiptPresenter({ surface: "toast" });
  return <OrderActions market={market} presenter={presenter} {...props} />;
}

function render(
  props: OrderActionsProps & {
    /** % 态是 SIGLA-805 新增的一档；存量用例都在数量态，默认关。 */
    showsSizeRatio?: boolean;
  },
) {
  const { showsSizeRatio = false, ...rest } = props;
  sizeFieldDisplayState.display = showsSizeRatio
    ? { kind: "ratio", percent: 0 }
    : { kind: "amount", value: "" };
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <TestAccountProvider>
        <OrderActionsHarness {...rest} />
      </TestAccountProvider>,
    ),
  );
  return renderer;
}

describe("OrderActions 下单入口模式（SIGLA-485）", () => {
  const buy = makeVerdict({ maxSize: "1.5", margin: "10.5" });
  const sell = makeVerdict({ maxSize: "2.25", margin: "20" });

  beforeEach(() => {
    interceptMocks.notify.mockReset();
    interceptMocks.playWriteHaptic.mockReset();
    interceptMocks.focus.mockReset();
  });

  it("dual-submit：两颗逐侧按钮", async () => {
    const onSide = sideRunner();
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "dual-submit",
      placeOrder: makeActions(),
      onSide,
    });

    expect(queryByTestId(renderer.container, "order-submit")).toBeUndefined();

    await act(async () => findByTestId(renderer.container, "order-submit-sell").props.onPress());
    // 草稿 side 是 buy，但 Sell 按钮仍跑自己那侧——不读残留草稿方向。
    expect(onSide).toHaveBeenCalledExactlyOnceWith("sell");
    expect(interceptMocks.notify).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("single-submit：单颗提交按钮跑当前草稿 side", async () => {
    const onSide = sideRunner();
    const renderer = render({
      ticket: makeTicket({ side: "sell", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide,
    });

    expect(queryByTestId(renderer.container, "order-submit-buy")).toBeUndefined();
    expect(queryByTestId(renderer.container, "order-submit-sell")).toBeUndefined();

    const submit = findByTestId(renderer.container, "order-submit");
    expect(submit.props.variant).toBe("sell");
    await act(async () => submit.props.onPress());
    expect(onSide).toHaveBeenCalledExactlyOnceWith("sell");

    await act(async () => renderer.unmount());
  });

  // SIGLA-901：确认放行后内核复核作废 ⇒ 必须报错 + 触觉；用户取消（裸 ran:false）保持无声。
  it("确认后复核作废：error toast + 失败触觉，不聚焦", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner({ buy: { ran: false, reason: { kind: "superseded" } } }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit").props.onPress());

    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(
      "Order not submitted: market or account changed. Please review and confirm again.",
      "error",
    );
    expect(interceptMocks.playWriteHaptic).toHaveBeenCalledExactlyOnceWith("failed");
    expect(interceptMocks.focus).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  // ADR-0204：上一笔结果不明 ⇒ 内核按写目标锁住；点提交只提示去核实，面上给「我已核实」解除。
  it("被未决写尝试挡下：warning 提示 + 失败触觉 + verify 提示，「我已核实」解除该侧锁", async () => {
    const resolve = vi.fn();
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions({
        buy: { unresolved: { isUnresolved: true, register: vi.fn(), resolve } },
      }),
      onSide: sideRunner({ buy: blockedOutcome("unresolvedAttempt", "form") }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit").props.onPress());

    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(
      "Your previous order result is unknown. Check your open orders and history before trying again.",
      "warning",
    );
    expect(interceptMocks.playWriteHaptic).toHaveBeenCalledExactlyOnceWith("failed");
    await act(async () =>
      findByTestId(renderer.container, "order-verify-verified").props.onPress(),
    );
    expect(resolve).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  // ADR-0204 修订：票据未决尝试只经显式重查解除——「核实」只回读该侧原 cloid，回执照常呈现。
  it("verify 提示的「核实」：按锁住那侧重查，回执经 presenter 呈现（不重发、不点提交）", async () => {
    recoverUnknownOrder.mockResolvedValue({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "open.accepted",
      params: { side: "sell", coin: "BTC" },
    });
    const placeOrder = makeActions({
      sell: { unresolved: { isUnresolved: true, register: vi.fn(), resolve: vi.fn() } },
    });
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder,
      onSide: sideRunner({}),
    });

    await act(async () => findByTestId(renderer.container, "order-verify-recover").props.onPress());

    expect(recoverUnknownOrder).toHaveBeenCalledExactlyOnceWith("sell");
    expect(placeOrder.buy.run).not.toHaveBeenCalled();
    expect(placeOrder.sell.run).not.toHaveBeenCalled();
    expect(interceptMocks.notify).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  // SIGLA-1177：确认后被裁决拦下（superseded.cause=action）⇒ 同样报错，并聚焦内核给的字段。
  it("确认后裁决翻转（superseded.cause=action）：error toast + 失败触觉 + 聚焦出错字段", async () => {
    const blocked = blockedOutcome("missingSize", "size");
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner({
        buy:
          !blocked.ran && blocked.reason?.kind === "action"
            ? { ran: false, reason: { kind: "superseded", cause: blocked.reason } }
            : blocked,
      }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit").props.onPress());

    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(
      "Order not submitted: market or account changed. Please review and confirm again.",
      "error",
    );
    expect(interceptMocks.playWriteHaptic).toHaveBeenCalledExactlyOnceWith("failed");
    expect(interceptMocks.focus).toHaveBeenCalledExactlyOnceWith("size");
    await act(async () => renderer.unmount());
  });

  it("用户在确认页取消（裸 ran:false）：无 toast、无触觉", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner({ buy: { ran: false } }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit").props.onPress());

    expect(interceptMocks.notify).not.toHaveBeenCalled();
    expect(interceptMocks.playWriteHaptic).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("single-submit：按钮 disabled 与配色只读当前 side 的成品动作", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions({ buy: { disabled: true }, sell: { disabled: false } }),
      onSide: sideRunner(),
    });

    const submit = findByTestId(renderer.container, "order-submit");
    expect(submit.props.variant).toBe("buy");
    expect(submit.props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it.each([
    ["insufficientMargin", "size", "Not Enough Margin"],
    ["exceedsMaxPosition", "size", "Exceeds Max Position"],
    ["reduceOnlyTooLarge", "size", "Reduce-only size exceeds your position"],
    [
      "postOnlyCrossesAsk",
      "price",
      "Post-only order price must be lower than the best ask price to avoid immediately matching",
    ],
    ["invalidScaleOrders", "scaleOrders", "Order count must be at least 2"],
    ["invalidScaleRange", "scaleEndPrice", "Enter positive prices with valid tick precision"],
    ["invalidScaleSizeSkew", "scaleSizeSkew", "Size Skew must be greater than 0"],
  ] as const)(
    "非法 %s：按钮可点、文案不改，点了 toast 主原因 + 聚焦内核给的字段",
    async (blocker, focus, expected) => {
      const onSide = sideRunner({ buy: blockedOutcome(blocker, focus) });
      const renderer = render({
        ticket: makeTicket({ side: "buy", buy, sell }),
        entryMode: "dual-submit",
        placeOrder: makeActions(),
        onSide,
      });

      const buyButton = findByTestId(renderer.container, "order-submit-buy");
      expect(buyButton.props.disabled).toBe(false);
      expect(readButtonText(renderer.container, "order-submit-buy")).toContain("Buy / Long");
      expect(buyButton.props.accessibilityLabel).toBe("Buy / Long");

      await act(async () => buyButton.props.onPress());
      expect(onSide).toHaveBeenCalledExactlyOnceWith("buy");
      expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(expected, "error");
      expect(interceptMocks.playWriteHaptic).toHaveBeenCalledExactlyOnceWith("failed");
      expect(interceptMocks.focus).toHaveBeenCalledExactlyOnceWith(focus);

      await act(async () => renderer.unmount());
    },
  );

  // SIGLA-908：非法时长保留提交期引导——toast 给区间文案、焦点回到时长组。
  it("非法 TWAP 时长：点了 toast 区间文案并 focus 时长组", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "dual-submit",
      placeOrder: makeActions(),
      onSide: sideRunner({ buy: blockedOutcome("invalidTwapDuration", "twapDuration") }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit-buy").props.onPress());
    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^Running Time must be between /),
      "error",
    );
    expect(interceptMocks.focus).toHaveBeenCalledExactlyOnceWith("twapDuration");

    await act(async () => renderer.unmount());
  });

  it("Reduce Only 超量只拦非法侧，合法侧照常提交", async () => {
    const onSide = sideRunner({ buy: blockedOutcome("reduceOnlyTooLarge", "size") });
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "dual-submit",
      placeOrder: makeActions(),
      onSide,
    });

    await act(async () => findByTestId(renderer.container, "order-submit-sell").props.onPress());
    expect(onSide).toHaveBeenCalledExactlyOnceWith("sell");
    expect(interceptMocks.notify).not.toHaveBeenCalled();

    await act(async () => findByTestId(renderer.container, "order-submit-buy").props.onPress());
    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(
      "Reduce-only size exceeds your position",
      "error",
    );
    await act(async () => renderer.unmount());
  });

  it.each([
    ["buy", "stopBuyAboveMark", "Stop Buy trigger price must be above the mark price"],
    ["sell", "stopSellBelowMark", "Stop Sell trigger price must be below the mark price"],
    ["buy", "takeBuyBelowMark", "Take Buy trigger price must be below the mark price"],
    ["sell", "takeSellAboveMark", "Take Sell trigger price must be above the mark price"],
  ] as const)(
    "条件单非法侧消费 controller 发布的 requirement：%s %s",
    async (side, requirement, expected) => {
      const renderer = render({
        ticket: makeTicket({ side, buy, sell }),
        entryMode: "dual-submit",
        placeOrder: makeActions(),
        onSide: sideRunner({
          [side]: blockedOutcome("invalidTriggerDirection", "triggerPrice", { requirement }),
        }),
      });

      await act(async () =>
        findByTestId(renderer.container, `order-submit-${side}`).props.onPress(),
      );
      expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(expected, "error");
      expect(interceptMocks.focus).toHaveBeenCalledExactlyOnceWith("triggerPrice");
      await act(async () => renderer.unmount());
    },
  );

  it("空必填：聚焦内核给的第一空框并 toast 该框的原因，不留按钮下红字", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner({ buy: blockedOutcome("missingPrice", "price") }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit").props.onPress());
    expect(queryByTestId(renderer.container, "order-attempt-feedback")).toBeUndefined();
    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith("Enter a limit price", "error");
    expect(interceptMocks.focus).toHaveBeenCalledExactlyOnceWith("price");
    await act(async () => renderer.unmount());
  });

  it("表单级原因（focus = form）只 toast 不聚焦", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner({ buy: blockedOutcome("chaseDuplicateSide", "form") }),
    });

    await act(async () => findByTestId(renderer.container, "order-submit").props.onPress());
    expect(interceptMocks.notify).toHaveBeenCalledExactlyOnceWith(
      "A chase order is already active for this market and direction.",
      "error",
    );
    expect(interceptMocks.focus).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("门挡下 / 重复点击被吞时不报原因", async () => {
    const renderer = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "dual-submit",
      placeOrder: makeActions(),
      onSide: vi.fn(async (side: OrderSide) =>
        side === "buy"
          ? ({ ran: false, reason: { kind: "gate", gate: "NotReady" } } as const)
          : undefined,
      ),
    });

    await act(async () => findByTestId(renderer.container, "order-submit-buy").props.onPress());
    await act(async () => findByTestId(renderer.container, "order-submit-sell").props.onPress());
    expect(interceptMocks.notify).not.toHaveBeenCalled();
    expect(interceptMocks.focus).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("差授权时两种模式都 morph 成单颗「开启交易」，不留提交按钮", async () => {
    const gated = makeActions({
      buy: {
        reason: { kind: "gate", gate: "NeedsEnableTrading" } as PerpsPlaceOrderAction["reason"],
      },
    });
    for (const entryMode of ["single-submit", "dual-submit"] as const) {
      const onSide = sideRunner();
      const renderer = render({
        ticket: makeTicket({ side: "sell", buy, sell }),
        entryMode,
        placeOrder: gated,
        onSide,
      });

      expect(queryByTestId(renderer.container, "order-submit")).toBeUndefined();
      expect(queryByTestId(renderer.container, "order-submit-buy")).toBeUndefined();
      const buttons = renderer.container.queryAll(
        (element) => element.props.accessibilityRole === "button",
      );
      expect(buttons).toHaveLength(1);

      await act(async () => buttons[0]?.props.onPress());
      expect(onSide).toHaveBeenCalledExactlyOnceWith("sell");
      await act(async () => renderer.unmount());
    }
  });
});

// 副标的判定归区块根的 `orderSubmitSubtitle`（两个面共用，已单测）；此处只证**接线**：
// 每颗按钮取的是自己那一侧的名义额、被拦时让位给原因文案。
describe("OrderActions 按钮副标（SIGLA-774）", () => {
  const buy = makeVerdict({ maxSize: "1.5", margin: "10.5", orderValue: "2000" });
  const sell = makeVerdict({ maxSize: "2.25", margin: "20", orderValue: "3000.019" });

  it("dual-submit：两颗按钮各印自己那侧的名义额", () => {
    const { container } = render({
      ticket: makeTicket({ side: "buy", buy, sell, size: "0.8", orderBasis: "size" }),
      entryMode: "dual-submit",
      placeOrder: makeActions(),
      onSide: sideRunner(),
    });

    expect(readButtonText(container, "order-submit-buy")).toContain("≈ 2,000.00 USDC");
    // 镜像门（HALF_UP，SIGLA-1093）：3000.019 与官方同口径进位成 3,000.02。
    expect(readButtonText(container, "order-submit-sell")).toContain("≈ 3,000.02 USDC");
  });

  it("single-submit：单颗按钮只印当前草稿 side 的名义额", () => {
    const { container } = render({
      ticket: makeTicket({ side: "sell", buy, sell, size: "0.8", orderBasis: "size" }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner(),
    });

    const text = readButtonText(container, "order-submit");
    expect(text).toContain("Place Order");
    expect(text).toContain("≈ 3,000.02 USDC");
  });

  // SIGLA-805：Qty 框被百分比占住时，base 数量在屏上只剩这一个落点（名义额还有摘要的
  // Order Value 行兜底），故 size 档也翻面印数量。
  it("Qty 印着百分比时，size 档也印 base 数量而不是名义额", () => {
    const { container } = render({
      ticket: makeTicket({ side: "buy", buy, sell, size: "0.8", orderBasis: "size" }),
      entryMode: "single-submit",
      showsSizeRatio: true,
      placeOrder: makeActions(),
      onSide: sideRunner(),
    });

    expect(readButtonText(container, "order-submit")).toContain("≈ 0.8000 ETH");
  });

  it("Qty 以 quote 计价时翻面印 base 数量（ETH szDecimals=4）", () => {
    const { container } = render({
      ticket: makeTicket({ side: "buy", buy, sell, size: "0.8", orderBasis: "value" }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner(),
    });

    expect(readButtonText(container, "order-submit")).toContain("≈ 0.8000 ETH");
  });

  it("数量为空时按钮退回单行", () => {
    const { container } = render({
      ticket: makeTicket({ side: "buy", buy, sell }),
      entryMode: "single-submit",
      placeOrder: makeActions(),
      onSide: sideRunner(),
    });

    expect(readButtonText(container, "order-submit")).toBe("Place Order");
  });

  // 按钮被拦时文案整个换成原因；再挂个「你下了多少」是噪音——这一单根本下不出去。
  it("按钮被拦时不印副标，位置让给原因文案", () => {
    const blocked = makeVerdict({ maxSize: "0", margin: "0", orderValue: "2000" });
    const { container } = render({
      ticket: makeTicket({ side: "buy", buy: blocked, sell, size: "0.8", orderBasis: "size" }),
      entryMode: "single-submit",
      placeOrder: makeActions({ buy: { disabled: true } }),
      onSide: sideRunner(),
    });

    expect(readButtonText(container, "order-submit")).not.toContain("≈");
  });
});
