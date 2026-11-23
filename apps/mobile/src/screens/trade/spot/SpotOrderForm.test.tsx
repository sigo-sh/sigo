import { act, createElement, useSyncExternalStore, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import type { SpotPlaceOrderConfirmPayload } from "@sigla/spot";
import { SpotMarket } from "@sigla/spot/testing";

import { notify } from "../../../platform/feedback/feedback";
import { nativeSheetFake } from "../../../ui/testing";
import { playWriteHaptic } from "../writeHaptics";
import { SpotOrderForm } from "./SpotOrderForm";

const CONFIRM_SHEET = "spot-order-confirm-native-sheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Mode = "signedOut" | "enableTrading" | "ready";
type MockActionInput = {
  readonly side: "buy" | "sell";
  readonly confirmBeforeOrder: boolean;
  readonly requestConfirmation: (pending: SpotPlaceOrderConfirmPayload) => Promise<boolean>;
};

const RECOVERY_IDLE = vi.hoisted(() => {
  const state = { isPending: false };
  return {
    getState: () => state,
    getInitialState: () => state,
    subscribe: () => () => undefined,
  };
});
/** verify 态桩（ADR-0204）：哪一侧的票据写目标锁着 + 显式重查入口。 */
const verify = vi.hoisted(() => ({
  lockedSide: null as "buy" | "sell" | null,
  recoverUnknownOrder: vi.fn(),
}));
/** 测试可驱动的外部值（React Compiler 下靠订阅推进，不靠父层重渲）。 */
const externalValue = vi.hoisted(() => <T,>(initial: T) => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
});
const mocks = vi.hoisted(() => {
  // 草稿 side 是真状态：切换器只 dispatch chooseSide，组件必须跟着重渲染换按钮 / 裁决。
  let side: "buy" | "sell" = "buy";
  const listeners = new Set<() => void>();
  return {
    mode: "ready" as Mode,
    confirmBeforeOrder: true,
    /** 确认放行后内核复核判作废（SIGLA-901）：run() 返回 superseded，不提交。 */
    supersededAfterConfirm: false,
    /** superseded 带 action cause 时该聚焦的字段（SIGLA-1177）；null = 无 cause。 */
    supersededCauseFocus: null as "size" | null,
    /** 下单入口模式（SIGLA-485 共享偏好）——现货自 SIGLA-594 起同吃它。 */
    entryMode: "single-submit" as "single-submit" | "dual-submit",
    /** 该侧动作被裁决拦下（非门层），用于验「阻断原因随所选 side 走」。 */
    blockedSide: null as "buy" | "sell" | null,
    /** 被拦那侧的裁决原因。 */
    blockedReason: "insufficientBalance" as
      "insufficientBalance" | "belowMinNotional" | "invalidTwapDuration",
    /** 当前订单类型（TIF 行可见性矩阵按它切）。 */
    orderType: "limit" as "limit" | "market" | "chase" | "scale" | "twap",
    /** 表单 focus 门（提交期引导把焦点拉回出错字段）。 */
    focus: vi.fn(),
    /** 提交在途（ticket 级）。 */
    pending: false,
    /** 数量框显示口径（SIGLA-818 共享件真身挂区块根）——本文件只验副标接线，替身给静态值即可。 */
    sizeFieldDisplay: { kind: "amount", value: "1" } as
      | { readonly kind: "amount"; readonly value: string }
      | { readonly kind: "ratio"; readonly percent: number },
    /** 票据身份（账户 × 市场）：变了 ⇒ 在场确认作废。 */
    identityStore: externalValue("0xA:HYPE"),
    gateRuns: { buy: vi.fn(), sell: vi.fn() },
    submit: vi.fn(),
    setConfirmBeforeOrder: vi.fn(),
    dispatch: vi.fn(),
    sideStore: {
      get: () => side,
      set: (next: "buy" | "sell") => {
        side = next;
        listeners.forEach((listener) => listener());
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
});

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0", mutedForeground: "gray", text3: "gray" }),
}));
function linguiMock() {
  return {
    Trans: ({
      children,
      id,
      message,
    }: {
      readonly children?: ReactNode;
      readonly id?: string;
      readonly message?: string;
    }) => children ?? message ?? id ?? null,
    useLingui: () => {
      const translate = (message: string | { readonly message?: string; readonly id?: string }) =>
        typeof message === "string" ? message : (message.message ?? message.id ?? "");
      return { _: translate, i18n: { _: translate }, t: translate };
    },
  };
}
vi.mock("@lingui/react", linguiMock);
vi.mock("../orderFormFocus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../orderFormFocus")>()),
  useOrderFormFocus: () => ({ register: () => () => undefined, focus: mocks.focus }),
}));
vi.mock("@lingui/react/macro", linguiMock);
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  InfoSheet: "InfoSheet",
  Icon: "Ionicons",
  toneClass: () => "",
  isSheetOpen: () => false,
  subscribeSheetIdle: () => () => undefined,
  Callout: ({ children, footer, ...props }: { children?: ReactNode; footer?: ReactNode }) =>
    createElement("Callout", props, createElement("Text", null, children), footer),
  SheetHeader: "SheetHeader",
  Button: ({
    children,
    sub,
    ...props
  }: {
    readonly children: ReactNode;
    readonly sub?: string | null;
    readonly testID?: string;
  }) =>
    createElement(
      "button",
      props,
      createElement("Text", null, children),
      sub == null || sub === "" ? null : createElement("Text", null, sub),
    ),
  // SideToggle 真身是纯样式 Pressable 组；替身把契约（side / onChange）原样挂上供测试驱动。
  SideToggle: (props: Record<string, unknown>) => createElement("SideToggle", props),
  // 行只透出 testID 与标签点击（确认页费用释义入口），不渲染内容。
  Row: ({ testID, onLabelPress }: Record<string, unknown>) =>
    createElement("Row", { testID, onLabelPress }),
  Tag: ({ children }: { readonly children: ReactNode }) => createElement("Text", null, children),
  // Checkbox 真身是纯视觉方块（可点与 a11y 归外层行）。
  Checkbox: () => null,
  // Toggle 真身是纯样式 Pressable（持仓侧确认行仍用它）。
  Toggle: (props: Record<string, unknown>) =>
    createElement("Toggle", {
      ...props,
      accessibilityRole: "switch",
      accessibilityState: { checked: props.on },
    }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirmBeforeOrder: () => mocks.confirmBeforeOrder,
  useOrderEntryMode: () => mocks.entryMode,
  setConfirmBeforeOrder: mocks.setConfirmBeforeOrder,
}));
vi.mock("./SpotOrderInputs", () => ({ SpotOrderInputs: () => null }));
// 选择类 body 各有自己的用例（`SpotOrderSheets.test`）；本文件只钉表单持有的 sheet 接线。
vi.mock("./SpotOrderTypeSheet", () => ({
  SpotOrderTypeSheet: () => createElement("SpotOrderTypeSheet"),
}));
vi.mock("./SpotTifSheet", () => ({ SpotTifSheet: () => createElement("SpotTifSheet") }));
vi.mock("../sizeFieldDisplay", () => ({
  useSizeFieldDisplay: () => ({
    display: mocks.sizeFieldDisplay,
    showRatio: vi.fn(),
    exitRatio: vi.fn(),
  }),
}));
// 输入段 / 专属字段 / 摘要各有自己的用例；本文件只管装配与提交语义。
vi.mock("./SpotOrderDetails", () => ({ SpotOrderDetails: () => null }));
vi.mock("./SpotOrderAccount", () => ({ SpotOrderAccount: () => null }));
vi.mock("./SpotOrderSummary", () => ({
  SpotOrderSummary: () => createElement("SpotOrderSummary"),
}));
vi.mock("../spotOrderTicketContext", () => ({
  useSpotOrderTicketInteractionIdentity: () =>
    useSyncExternalStore(mocks.identityStore.subscribe, mocks.identityStore.get),
  useSpotOrderTicketContext: () => {
    const side = useSyncExternalStore(mocks.sideStore.subscribe, mocks.sideStore.get);
    const snapshot = {
      fields: {
        side,
        orderType: mocks.orderType,
        orderBasis: "size",
        // 已解析的 base 数量（按钮副标读它判「填没填完」）。
        size: "52.44",
        sizeInput: "52.44",
        valueInput: "",
        price: "100",
        tif: "Gtc",
        scaleTif: "Gtc",
        scaleStartPrice: "",
        scaleEndPrice: "",
        scaleTotalOrders: "2",
        scaleSizeSkew: "1",
        twapRunningDays: "",
        twapRunningHours: "",
        twapRunningMinutes: "30",
        availableQuote: new BigNumber(100),
        availableBase: new BigNumber(5),
        hasAvailableQuote: true,
        hasAvailableBase: true,
      },
      buy: { footer: { orderValue: { kind: "value", value: new BigNumber("12.34") } } },
      sell: { footer: { orderValue: { kind: "value", value: new BigNumber("56.78") } } },
    };
    return {
      dispatch: mocks.dispatch,
      display: { getSnapshot: () => snapshot, subscribe: () => () => undefined },
      runtime: {
        // 显式重查（ADR-0204 修订）：本组用例不涉 verify 态，重查在途恒 false。
        recoveryStatus: RECOVERY_IDLE,
        recoverUnknownOrder: verify.recoverUnknownOrder,
        // 真 `useSpotPlaceOrderAction` 只取门 + 票据发布再交给 runtime 折动作；这里由票据替身
        // 按 `mocks` 交回脚本化的成品写动作（门 / 裁决 / 确认 / superseded 各态）。
        createAction: (input: MockActionInput) => ({
          ...mockSpotPlaceOrderAction(input),
          // 未决写尝试控制（ADR-0204）：默认不锁，verify 用例经 `verify.lockedSide` 锁一侧。
          unresolved: {
            isUnresolved: verify.lockedSide === input.side,
            register: () => undefined,
            resolve: () => undefined,
          },
        }),
      },
    };
  },
}));
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: vi.fn(),
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../writeHaptics", () => ({
  playWriteHaptic: vi.fn(),
}));

function mockSpotPlaceOrderAction(input: MockActionInput) {
  const gate =
    mocks.mode === "signedOut"
      ? "NotReady"
      : mocks.mode === "enableTrading"
        ? "NeedsEnableTrading"
        : null;
  if (gate === null && mocks.blockedSide === input.side) {
    // 可尝试的不可提交草稿：按钮可点，run() 带回本次提交尝试（主原因 + 该聚焦字段）。
    const field = mocks.blockedReason === "invalidTwapDuration" ? "twapDuration" : "size";
    const reason = {
      kind: "action" as const,
      reason: { issue: { code: mocks.blockedReason, field }, focus: field },
    };
    return {
      disabled: false,
      reason,
      isPending: false,
      run: async () => ({ ran: false, reason }),
    };
  }
  if (gate !== null) {
    return {
      disabled: false,
      reason: { kind: "gate", gate },
      isPending: false,
      run: async () => {
        mocks.gateRuns[input.side]();
        return { ran: false, reason: { kind: "gate", gate } };
      },
    };
  }
  return {
    disabled: false,
    isPending: mocks.pending,
    run: async () => {
      // 成品写动作的确认语义：`confirmBeforeOrder=false` 时压根不问，直接提交。
      if (input.confirmBeforeOrder) {
        const confirmed = await input.requestConfirmation({
          side: input.side,
          market,
          confirmation: {
            side: input.side,
            market,
            order: { kind: "limit", price: "10" },
            size: "1",
            tif: "Gtc",
            orderValue: new BigNumber(10),
            fee: {
              tier: "taker",
              rate: "0.0007",
              rates: { takerRate: "0.0007", makerRate: "0.0004" },
              estimated: new BigNumber("0.007"),
            },
          },
        });
        if (!confirmed) return { ran: false };
        if (mocks.supersededAfterConfirm) {
          const field = mocks.supersededCauseFocus;
          return {
            ran: false,
            reason: {
              kind: "superseded",
              ...(field === null
                ? {}
                : {
                    cause: {
                      kind: "action",
                      reason: { issue: { code: "insufficientBalance", field }, focus: field },
                    },
                  }),
            },
          };
        }
      }
      mocks.submit(input.side);
      return {
        ran: true,
        result: {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "spot.resting",
          params: {},
        },
      };
    },
  };
}

const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  tokenIdx: 150,
  quoteTokenIdx: 0,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: true,
});

function button(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join(" ");
}

/** 切方向 = 只改未提交草稿；组件必须靠 dispatch 回来的新 side 重渲染。 */
async function chooseSide(container: TestInstance, side: "buy" | "sell") {
  await act(async () => button(container, "spot-order-side-selector").props.onChange(side));
}

function presentCalls(testID: string): number {
  return nativeSheetFake.sheets().find((sheet) => sheet.testID === testID)?.presentCalls ?? 0;
}

function confirmSheetMounted(): boolean {
  return nativeSheetFake.sheet(CONFIRM_SHEET).mounted;
}

/** 点下单：确认 sheet 呈现（body 在表单子树里渲染）。 */
async function pressSubmit(renderer: ReturnType<typeof createRoot>, testID = "spot-order-submit") {
  await act(async () => button(renderer.container, testID).props.onPress());
}

async function tapConfirm(renderer: ReturnType<typeof createRoot>) {
  await act(async () => button(renderer.container, "spot-order-confirm-submit").props.onPress());
}

const roots: ReturnType<typeof createRoot>[] = [];

async function renderForm() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  roots.push(renderer);
  // 真 `useSpotPlaceOrderAction` 要读写意图门；门态由票据替身的脚本动作自带，这里只挂上下文。
  // 回执 effect 执行器是真 `useTradingWriteEffectRunner`，跑在 `TestAccountProvider` 的 no-op 会话命令上。
  await act(async () =>
    renderer.render(
      <TestAccountProvider>
        <TradingWriteIntentAdapterProvider
          gateKind="Ready"
          guard={() => true}
          requestEnableTrading={() => undefined}
          connect={() => undefined}
        >
          <SpotOrderForm market={market} />
        </TradingWriteIntentAdapterProvider>
      </TestAccountProvider>,
    ),
  );
  return renderer;
}

describe("SpotOrderForm", () => {
  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
  });

  beforeEach(() => {
    nativeSheetFake.reset();
    mocks.identityStore.set("0xA:HYPE");
    mocks.mode = "ready";
    mocks.orderType = "limit";
    mocks.confirmBeforeOrder = true;
    mocks.supersededAfterConfirm = false;
    mocks.supersededCauseFocus = null;
    mocks.entryMode = "single-submit";
    mocks.blockedSide = null;
    mocks.blockedReason = "insufficientBalance";
    mocks.focus.mockReset();
    mocks.pending = false;
    mocks.sizeFieldDisplay = { kind: "amount", value: "1" };
    mocks.sideStore.set("buy");
    mocks.dispatch.mockReset();
    mocks.dispatch.mockImplementation((action: { type: string; side?: "buy" | "sell" }) => {
      if (action.type === "chooseSide" && action.side) mocks.sideStore.set(action.side);
    });
    mocks.setConfirmBeforeOrder.mockReset();
    mocks.gateRuns.buy.mockReset();
    mocks.gateRuns.sell.mockReset();
    mocks.submit.mockReset();
    vi.mocked(notify).mockClear();
    vi.mocked(playWriteHaptic).mockClear();
    verify.lockedSide = null;
    verify.recoverUnknownOrder.mockReset();
  });

  // ADR-0204 修订：票据未决尝试只经显式重查解除——「核实」只回读锁住那侧的原 cloid，不重发。
  it("verify 提示的「核实」：按锁住那侧重查，不开确认 sheet、不提交", async () => {
    verify.lockedSide = "sell";
    verify.recoverUnknownOrder.mockResolvedValue({ status: "withheld" });
    const renderer = await renderForm();

    await act(async () => button(renderer.container, "spot-order-verify-recover").props.onPress());

    expect(verify.recoverUnknownOrder).toHaveBeenCalledExactlyOnceWith("sell");
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(presentCalls(CONFIRM_SHEET)).toBe(0);
  });

  // SIGLA-594 / ADR-0117：现货 = perps 骨架**减去**内核不支持的块，且缺席不是留空。
  it("摊开订单类型入口与摘要件，不出现 perps-only 控件，也不再印「Spot limit order」标题", async () => {
    const renderer = await renderForm();

    button(renderer.container, "spot-order-type-trigger");
    expect(
      renderer.container.queryAll((element) => element.type === "SpotOrderSummary"),
    ).toHaveLength(1);
    expect(textContent(renderer.container)).not.toContain("Spot limit order");
    expect(textContent(renderer.container)).not.toMatch(
      /Leverage|Liquidation|Margin mode|Cross|Isolated|Reduce only/,
    );
  });

  it("订单类型入口印当前类型并拉起五档 sheet（SIGLA-594）", async () => {
    const renderer = await renderForm();

    expect(textContent(button(renderer.container, "spot-order-type-trigger"))).toContain("Limit");
    await act(async () => button(renderer.container, "spot-order-type-trigger").props.onPress());
    expect(nativeSheetFake.sheet("spot-order-type-native-sheet").mounted).toBe(true);
    expect(renderer.container.queryAll((node) => node.type === "SpotOrderTypeSheet")).toHaveLength(
      1,
    );
  });

  it("限价档的 TIF 入口拉起 sheet，不再原地循环档位（稿 L1558）", async () => {
    const renderer = await renderForm();

    await act(async () => button(renderer.container, "spot-order-time-in-force").props.onPress());

    expect(nativeSheetFake.sheet("spot-order-time-in-force-native-sheet").mounted).toBe(true);
    expect(renderer.container.queryAll((node) => node.type === "SpotTifSheet")).toHaveLength(1);
    expect(mocks.dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "setTimeInForce" }),
    );
  });

  // TIF 行可见性逐档对齐稿 L577-578（SIGLA-812）：市价 / TWAP 不出；Chase 换成不可点的
  // 静态执行陈述；限价 / Scale 是可点的 TIF 下拉。
  it.each([
    ["limit", "dropdown"],
    ["scale", "dropdown"],
    ["chase", "static"],
    ["market", "absent"],
    ["twap", "absent"],
  ] as const)("%s 档 TIF 行 = %s", async (orderType, expected) => {
    mocks.orderType = orderType;
    const renderer = await renderForm();
    const query = (testID: string) =>
      renderer.container.queryAll((element) => element.props.testID === testID);

    expect(query("spot-order-time-in-force")).toHaveLength(expected === "dropdown" ? 1 : 0);
    const execution = query("spot-order-chase-execution");
    expect(execution).toHaveLength(expected === "static" ? 1 : 0);
    // 静态陈述：是一段纯文本，没有任何可按的祖先。
    if (expected === "static") {
      expect(textContent(execution[0] as TestInstance)).toBe("ALO · Post only");
      const pressableAncestors = renderer.container.queryAll(
        (element) =>
          element.type === "Pressable" &&
          element.queryAll((child) => child.props.testID === "spot-order-chase-execution").length >
            0,
      );
      expect(pressableAncestors).toHaveLength(0);
    }
  });

  it.each([
    ["signedOut", "NotReady"],
    ["enableTrading", "NeedsEnableTrading"],
  ] as const)("%s gate CTA 只派发 Published action (%s)", async (mode, _gate) => {
    mocks.mode = mode;
    const renderer = await renderForm();

    await act(async () => button(renderer.container, "spot-order-gate-action").props.onPress());

    expect(mocks.gateRuns.buy).toHaveBeenCalledOnce();
    expect(mocks.gateRuns.sell).not.toHaveBeenCalled();
    expect(presentCalls(CONFIRM_SHEET)).toBe(0);
  });

  it("确认后提交一次，run() 落地后收起确认 sheet", async () => {
    const renderer = await renderForm();
    await pressSubmit(renderer);
    expect(confirmSheetMounted()).toBe(true);
    expect(mocks.submit).not.toHaveBeenCalled();

    await tapConfirm(renderer);

    expect(mocks.submit).toHaveBeenCalledExactlyOnceWith("buy");
    expect(nativeSheetFake.sheet(CONFIRM_SHEET).dismissCalls).toBe(1);
    expect(confirmSheetMounted()).toBe(false);
  });

  it("划走确认 sheet = 取消：不提交、无 toast 无触觉，之后可再次确认", async () => {
    const renderer = await renderForm();
    await chooseSide(renderer.container, "sell");
    await pressSubmit(renderer);

    await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).userDismiss());

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(playWriteHaptic).not.toHaveBeenCalled();
    await pressSubmit(renderer);
    await tapConfirm(renderer);
    expect(mocks.submit).toHaveBeenCalledExactlyOnceWith("sell");
  });

  // SIGLA-901：用户点了确认，内核复核作废 ⇒ 必须报错 + 触觉，不能与「取消」一样无声。
  it("确认后复核作废：error toast + 失败触觉，不提交、不清草稿", async () => {
    mocks.supersededAfterConfirm = true;
    const renderer = await renderForm();
    await pressSubmit(renderer);

    await tapConfirm(renderer);

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(confirmSheetMounted()).toBe(false);
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      "Order not submitted: market or account changed. Please review and confirm again.",
      "error",
    );
    expect(playWriteHaptic).toHaveBeenCalledExactlyOnceWith("failed");
    expect(mocks.dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "clearAfterSubmit" }),
    );
  });

  // SIGLA-1177：确认后被裁决拦下（superseded.cause=action）⇒ 同样报错，并把焦点拉回出错字段。
  it("确认后裁决翻转（superseded.cause=action）：error toast + 失败触觉 + 聚焦出错字段", async () => {
    mocks.supersededAfterConfirm = true;
    mocks.supersededCauseFocus = "size";
    const renderer = await renderForm();
    await pressSubmit(renderer);

    await tapConfirm(renderer);

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      "Order not submitted: market or account changed. Please review and confirm again.",
      "error",
    );
    expect(playWriteHaptic).toHaveBeenCalledExactlyOnceWith("failed");
    expect(mocks.focus).toHaveBeenCalledExactlyOnceWith("size");
  });

  it("连点确认键与连点下单都只呈现一次确认、只提交一次", async () => {
    mocks.entryMode = "dual-submit";
    const renderer = await renderForm();
    await act(async () => {
      button(renderer.container, "spot-order-submit-buy").props.onPress();
      button(renderer.container, "spot-order-submit-sell").props.onPress();
    });
    const confirm = button(renderer.container, "spot-order-confirm-submit");
    await act(async () => {
      confirm.props.onPress();
      confirm.props.onPress();
    });

    expect(nativeSheetFake.sheet(CONFIRM_SHEET).presentCalls).toBe(1);
    expect(mocks.submit).toHaveBeenCalledExactlyOnceWith("buy");
  });

  it("关闭中再点下单被吞，离场完成后的新一次才重新呈现", async () => {
    nativeSheetFake.autoSettle = false;
    const renderer = await renderForm();
    await pressSubmit(renderer);
    await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).completePresent());
    await tapConfirm(renderer);

    await pressSubmit(renderer);
    expect(nativeSheetFake.sheet(CONFIRM_SHEET).presentCalls).toBe(1);
    await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).completeDismiss());
    expect(mocks.submit).toHaveBeenCalledOnce();

    await pressSubmit(renderer);
    expect(nativeSheetFake.sheet(CONFIRM_SHEET).presentCalls).toBe(2);
  });

  it("票据身份切换（换市场 / 账户）作废在场确认；离场动画期间再点确认也不提交", async () => {
    nativeSheetFake.autoSettle = false;
    const renderer = await renderForm();
    await pressSubmit(renderer);
    await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).completePresent());

    await act(async () => mocks.identityStore.set("0xB:HYPE"));
    // 旧 body 仍在离场动画里：点确认必须无效。
    await tapConfirm(renderer);
    await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).completeDismiss());

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(confirmSheetMounted()).toBe(false);
  });

  it("票据身份切换收起在场的订单类型 sheet", async () => {
    const renderer = await renderForm();
    await act(async () => button(renderer.container, "spot-order-type-trigger").props.onPress());

    await act(async () => mocks.identityStore.set("0xA:PURR"));

    expect(nativeSheetFake.sheet("spot-order-type-native-sheet").mounted).toBe(false);
  });

  it("原生呈现失败按未确认结算：不提交，按钮可再次下单", async () => {
    nativeSheetFake.autoSettle = false;
    const renderer = await renderForm();
    await pressSubmit(renderer);
    await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).failPresent(new Error("boom")));

    expect(mocks.submit).not.toHaveBeenCalled();
    nativeSheetFake.autoSettle = true;
    await pressSubmit(renderer);
    expect(nativeSheetFake.sheet(CONFIRM_SHEET).presentCalls).toBe(2);
  });

  it("表单卸载时在场确认按取消结算，不提交", async () => {
    const renderer = await renderForm();
    await pressSubmit(renderer);

    await act(async () => renderer.unmount());
    roots.splice(roots.indexOf(renderer), 1);

    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it.each(["buy", "sell"] as const)(
    "关掉「下单前确认」后 %s 不开确认 sheet，直接提交一次（SIGLA-500）",
    async (side) => {
      mocks.confirmBeforeOrder = false;
      const renderer = await renderForm();

      await chooseSide(renderer.container, side);
      await act(async () => button(renderer.container, "spot-order-submit").props.onPress());

      expect(presentCalls(CONFIRM_SHEET)).toBe(0);
      // 没开过 sheet 就不该收（收了会误关别人的 sheet）。
      expect(nativeSheetFake.sheet(CONFIRM_SHEET).dismissCalls).toBe(0);
      expect(mocks.submit).toHaveBeenCalledExactlyOnceWith(side);
    },
  );

  // SIGLA-594 推翻 SIGLA-523：现货提交形态同吃 `orderEntryMode`，不再恒为单颗。
  it("single-submit：方向切换器 + 单颗提交按钮", async () => {
    const renderer = await renderForm();

    button(renderer.container, "spot-order-side-selector");
    button(renderer.container, "spot-order-submit");
    expect(
      renderer.container.queryAll(
        (element) =>
          typeof element.props.testID === "string" &&
          /^spot-order-submit-(buy|sell)$/.test(element.props.testID),
      ),
    ).toHaveLength(0);
  });

  it("dual-submit：底部双按钮 Buy / Sell，各跑自己那侧的成品写动作", async () => {
    mocks.entryMode = "dual-submit";
    mocks.confirmBeforeOrder = false;
    const renderer = await renderForm();

    // 方向切换器仍在：`Best` 键按 side 改绑，没有切 side 的入口那颗键就废了。
    button(renderer.container, "spot-order-side-selector");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "spot-order-submit"),
    ).toHaveLength(0);
    expect(textContent(button(renderer.container, "spot-order-submit-buy"))).toContain("Buy");
    expect(textContent(button(renderer.container, "spot-order-submit-sell"))).toContain("Sell");

    // 草稿 side 是 buy，Sell 按钮仍跑自己那侧——不读残留草稿方向。
    await act(async () => button(renderer.container, "spot-order-submit-sell").props.onPress());
    expect(mocks.submit).toHaveBeenCalledExactlyOnceWith("sell");
  });

  // 副标的判定归区块根的 `orderSubmitSubtitle`（与永续同一份，已单测）；此处只证接线：
  // 每颗按钮取自己那侧的名义额，且现货的计价币读 market（现货 quote 不恒是 USDC）。
  it("single-submit：按钮副标印当前 side 的名义额", async () => {
    const renderer = await renderForm();

    // 草稿 side 是 buy ⇒ 取 buy 侧的 12.34；orderBasis 是 base 计价 ⇒ 翻面印 quote。
    expect(textContent(button(renderer.container, "spot-order-submit"))).toContain("≈ 12.34 USDC");
  });

  // Size 框正印着百分比时（SIGLA-819 照 SIGLA-818 对齐），base 数量在屏上再无第二个落点，
  // 副标恒印它而不是名义额——判定归共用的 `orderSubmitSubtitle`，此处只证接线。
  it("Size 框印百分比时：副标改印 base 数量，不再翻面印 quote 名义额", async () => {
    mocks.sizeFieldDisplay = { kind: "ratio", percent: 35 };
    const renderer = await renderForm();

    expect(textContent(button(renderer.container, "spot-order-submit"))).toContain("≈ 52.44 HYPE");
  });

  it("dual-submit：两颗按钮各印自己那侧的名义额", async () => {
    mocks.entryMode = "dual-submit";
    mocks.confirmBeforeOrder = false;
    const renderer = await renderForm();

    expect(textContent(button(renderer.container, "spot-order-submit-buy"))).toContain(
      "≈ 12.34 USDC",
    );
    expect(textContent(button(renderer.container, "spot-order-submit-sell"))).toContain(
      "≈ 56.78 USDC",
    );
  });

  it("切方向只改草稿：不开确认 sheet、不提交", async () => {
    const renderer = await renderForm();

    await chooseSide(renderer.container, "sell");

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "chooseSide", side: "sell" });
    expect(presentCalls(CONFIRM_SHEET)).toBe(0);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(button(renderer.container, "spot-order-side-selector").props.side).toBe("sell");
  });

  it("提交在途时锁住方向切换器（免得按钮用新方向配色写着上一笔的「提交中…」）", async () => {
    mocks.pending = true;
    const renderer = await renderForm();

    expect(button(renderer.container, "spot-order-side-selector").props.disabled).toBe(true);
  });

  it("提交按钮的非法阻断随所选 side 走：可点，点了 toast 不提交", async () => {
    const { notify } = await import("../../../platform/feedback/feedback");
    mocks.blockedSide = "sell";
    const renderer = await renderForm();
    expect(button(renderer.container, "spot-order-submit").props.disabled).toBe(false);

    await chooseSide(renderer.container, "sell");

    expect(button(renderer.container, "spot-order-submit").props.disabled).toBe(false);
    expect(
      renderer.container.queryAll((element) => element.props.testID === "spot-order-gate-status"),
    ).toHaveLength(0);
    await act(async () => button(renderer.container, "spot-order-submit").props.onPress());
    expect(notify).toHaveBeenCalledExactlyOnceWith("Insufficient balance", "error");
    expect(mocks.focus).toHaveBeenCalledExactlyOnceWith("size");
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  // SIGLA-1092：余额不足写在该侧按钮上、不置灰（对齐官方 `Insufficient Balance`）。
  it("余额不足：single-submit 按钮文案换成 Insufficient Balance，仍可点", async () => {
    mocks.blockedSide = "buy";
    const renderer = await renderForm();

    const submit = button(renderer.container, "spot-order-submit");
    expect(textContent(submit)).toContain("Insufficient Balance");
    expect(textContent(submit)).not.toContain("Place Order");
    expect(submit.props.disabled).toBe(false);
  });

  it("余额不足：dual-submit 只换被拦那侧的按钮文案", async () => {
    mocks.entryMode = "dual-submit";
    mocks.blockedSide = "sell";
    const renderer = await renderForm();

    expect(textContent(button(renderer.container, "spot-order-submit-buy"))).toContain("Buy");
    expect(textContent(button(renderer.container, "spot-order-submit-sell"))).toContain(
      "Insufficient Balance",
    );
  });

  it("低于 10 USDC：点了 toast HL 拒单原文（与 web 同文案），按钮文案不变，不提交", async () => {
    mocks.blockedSide = "buy";
    mocks.blockedReason = "belowMinNotional";
    const renderer = await renderForm();

    expect(textContent(button(renderer.container, "spot-order-submit"))).toContain("Place Order");
    await act(async () => button(renderer.container, "spot-order-submit").props.onPress());
    // 本文件的 lingui 替身不插值；插值后的原文由 spotOrderStatusText.test 锁。
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^Order must have minimum value of /),
      "error",
    );
    expect(mocks.focus).toHaveBeenCalledExactlyOnceWith("size");
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  // SIGLA-908：非法时长保留提交期引导——toast 给与 perps 同一条区间文案、焦点回到时长组，
  // 不再落「移动端不支持」的误导分支。
  it("非法 TWAP 时长：点了 toast 区间文案并 focus 时长组，不提交", async () => {
    const { notify } = await import("../../../platform/feedback/feedback");
    vi.mocked(notify).mockClear();
    mocks.blockedSide = "buy";
    mocks.blockedReason = "invalidTwapDuration";
    const renderer = await renderForm();

    await act(async () => button(renderer.container, "spot-order-submit").props.onPress());
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^Running Time must be between /),
      "error",
    );
    expect(mocks.focus).toHaveBeenCalledExactlyOnceWith("twapDuration");
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("确认页「不再提示」勾上即刻关掉共享设置", async () => {
    const renderer = await renderForm();
    await pressSubmit(renderer);

    const checkbox = renderer.container.queryAll(
      (element) => element.props.testID === "spot-dont-show-again-checkbox",
    )[0] as TestInstance;
    expect(checkbox.props.accessibilityState).toEqual({ checked: false });
    await act(async () => checkbox.props.onPress());

    expect(mocks.setConfirmBeforeOrder).toHaveBeenCalledExactlyOnceWith(false);
    // 勾选只改偏好，不提交也不取消当前这笔。
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(confirmSheetMounted()).toBe(true);
  });

  it("确认页的费用释义叠放在确认页上，关掉后回到确认页", async () => {
    const renderer = await renderForm();
    await pressSubmit(renderer);
    const fee = button(renderer.container, "spot-order-confirm-fee");

    await act(async () => fee.props.onLabelPress());
    expect(nativeSheetFake.sheet("ticket-metric-info-native-sheet").mounted).toBe(true);
    await act(async () => nativeSheetFake.sheet("ticket-metric-info-native-sheet").userDismiss());

    expect(confirmSheetMounted()).toBe(true);
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});
