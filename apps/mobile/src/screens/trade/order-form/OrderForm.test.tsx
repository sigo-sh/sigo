import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import {
  perpsRuntimeSlot,
  type OrderSide,
  type PerpsOrderTicketController,
  type PerpsOrderTicketFields,
} from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { nativeSheetFake } from "../../../ui/testing";
import { SizeFieldDisplayProvider, type SizeFieldSource } from "../sizeFieldDisplay";
import { OrderForm } from "./OrderForm";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 滑块替身按下时报的百分比——SIGLA-818 的 0% 用例要能报出 35 以外的值。 */
const sliderState = vi.hoisted(() => ({ percent: 35 }));

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  /** 各 sheet body 的挂载记录（body 只在原生 sheet 呈现后挂载）。 */
  sheetBody: vi.fn<(name: string) => void>(),
  /** 票据身份（账户 × 市场）；换值模拟切市场 / 切账户。 */
  identity: "0xauthed:ETH",
  entryMode: "dual-submit" as "single-submit" | "dual-submit",
  hideBalances: false,
  inputRejection: null as
    | null
    | { code: "invalidPricePrecision"; field: "price" }
    | { code: "invalidSizePrecision"; field: "size" },
  onSubmitSide: vi.fn(),
  placeOrderRun: vi.fn(),
  routerPush: vi.fn(),
  /** 写意图门的 guard（真 `useTradingWriteEntryAction` 经它裁决）：true = 放行。 */
  writeGuard: vi.fn<() => boolean>(),
  chaseBoundary: {
    enabled: false,
    unit: "absolute" as "absolute" | "percent",
    value: "",
    canChangeUnit: true,
    setEnabled: vi.fn(),
    setUnit: vi.fn(),
    setValue: vi.fn(),
  },
}));

// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.routerPush }) }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", text3: "#888" }),
}));
vi.mock("@lingui/react", () => ({
  // `<Plural>` 被 macro 展开成 `<Trans {...descriptor}/>`，复数值落在 `values` 里——替身把它原样
  // 印出来，精度提示的**位数**才断言得到（真 catalog 不进单测，断言译文没有意义）。
  Trans: ({
    children,
    message,
    values,
  }: {
    children?: ReactNode;
    message?: string;
    values?: { decimals?: number };
  }) => (values?.decimals === undefined ? (message ?? children ?? null) : String(values.decimals)),
  useLingui: () => {
    const translate = (descriptor: string | { id?: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
    return { _: translate, t: translate, i18n: { _: translate } };
  },
}));
// 预取键与 LeverageSheet / 下单票据同一身份（authed user）。
vi.mock("../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => "0xauthed" }));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => mocks.hideBalances,
  useMaxSlippageBps: () => 300,
  useOrderEntryMode: () => mocks.entryMode,
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  Button: ({
    children,
    onPress,
    testID,
    disabled,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) =>
    createElement(
      "Pressable",
      { onPress, testID, disabled, accessibilityLabel },
      createElement("Text", null, children),
    ),
  ...(await vi.importActual("../../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../ui/patterns/field/Field")),
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  // 勾选方框原语（纯视觉）：勾选态由外层 CheckRow 的 accessibilityState 断言，替身降成哑节点。
  Checkbox: "Checkbox",
  // 滑块替身只做「发一个百分比」——手势本体归 ui/primitives/percent-slider/PercentSlider.test.tsx，屏级用例不跑手势。
  PercentSlider: ({ onChange }: { onChange: (percent: number) => boolean | void }) =>
    createElement("Pressable", {
      testID: "order-size-percent-slider",
      onPress: () => onChange(sliderState.percent),
    }),
  // Chase 距离开关（SIGLA-494）：保留 testID 与开合态，门控断言够用。
  Toggle: ({ testID, on }: { testID: string; on: boolean }) =>
    createElement("View", { testID, accessibilityState: { checked: on } }),
  Input: "TextInput",
  SideToggle: ({
    side,
    onChange,
    testID,
    buyTestID,
    sellTestID,
  }: {
    side: OrderSide;
    onChange: (side: OrderSide) => void;
    testID: string;
    buyTestID: string;
    sellTestID: string;
  }) =>
    createElement(
      "View",
      { testID },
      createElement("Pressable", {
        testID: buyTestID,
        accessibilityState: { selected: side === "buy" },
        onPress: () => onChange("buy"),
      }),
      createElement("Pressable", {
        testID: sellTestID,
        accessibilityState: { selected: side === "sell" },
        onPress: () => onChange("sell"),
      }),
    ),
}));
vi.mock("../orderTypeLabels", () => ({
  useOrderTypeLabels: () => ({ market: "Market" }),
}));
vi.mock("../PerpsOrderTicketContext", () => ({
  usePerpsOrderInputRejection: () => mocks.inputRejection,
  usePerpsOrderFields: (keys: ReadonlyArray<keyof PerpsOrderTicketFields>) =>
    Object.fromEntries(keys.map((key) => [key, ticket.display.getSnapshot().fields[key]])),
  usePerpsOrderTicketContext: () => ticket,
  usePerpsOrderTicketInteractionIdentity: () => mocks.identity,
  usePerpsChaseBoundary: () => mocks.chaseBoundary,
}));
vi.mock("../TradeSettingsSheet", () => ({ TradeSettingsSheet: () => null }));
vi.mock("./inputs/AttachedTpslInputs", () => ({
  AttachedTpslInputs: () => createElement("View", { testID: "order-attached-tpsl-section" }),
}));
vi.mock("./inputs/ScaleRangeInput", () => ({
  ScaleRangeInput: () => createElement("View", { testID: "scale-range-input" }),
}));
vi.mock("./inputs/TrailingStopInputs", () => ({
  TrailingRetracementInput: () => createElement("View", { testID: "trailing-retracement-input" }),
  TrailingActivationField: () => createElement("View", { testID: "trailing-activation-checkbox" }),
}));
vi.mock("./inputs/TriggerPriceInput", () => ({ TriggerPriceInput: () => null }));
vi.mock("./inputs/TwapAdvancedSettings", () => ({ TwapAdvancedSettings: () => null }));
vi.mock("../TwapDurationInput", () => ({ TwapDurationInput: () => null }));
vi.mock("./PerpsOrderActions", () => ({ PerpsOrderActions: () => null }));
vi.mock("./settings/LeverageMarginPills", () => ({
  LeverageMarginPills: (props: Record<string, unknown>) => {
    pillProps.push(props);
    return null;
  },
}));
// sheet body 退化为带名字的 host 元素：本文件只钉「哪个入口呈现哪只自持 sheet、body 收到什么」，
// body 自身行为归各自的测试。
function sheetBodyFake(name: string) {
  function SheetBodyFake(props: Record<string, unknown>) {
    mocks.sheetBody(name);
    return createElement(name, props);
  }
  return SheetBodyFake;
}
vi.mock("./settings/MarginModeSheet", () => ({
  MarginModeSheet: sheetBodyFake("MarginModeSheet"),
}));
vi.mock("../LeverageSheet", () => ({ LeverageSheet: sheetBodyFake("LeverageSheet") }));
vi.mock("./settings/OrderTypeSheet", () => ({ OrderTypeSheet: sheetBodyFake("OrderTypeSheet") }));
vi.mock("./settings/OrderTifSheet", () => ({ OrderTifSheet: sheetBodyFake("OrderTifSheet") }));
vi.mock("./settings/OrderUnitSheet", () => ({ OrderUnitSheet: sheetBodyFake("OrderUnitSheet") }));
vi.mock("./usePerpsPlaceOrderActions", () => ({
  usePerpsPlaceOrderActions: () => ({
    placeOrder: { run: mocks.placeOrderRun },
    onSide: mocks.onSubmitSide,
  }),
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

/** 当前订单类型与能力位（各用例可改）——门控类断言按它们切换。 */
let tab = "market";
let capabilities: Record<string, boolean> = {
  needsLimitPrice: false,
  needsTriggerPrice: false,
  isTwap: false,
  isScale: false,
};

const fields: Record<string, unknown> = {
  side: "buy",
  orderBasis: "size",
  sizeInput: "",
  valueInput: "",
  marginInput: "",
  sizeRatio: 0,
  sizePresetDisabled: false,
  price: "",
  mid: "2400",
  leverage: 25,
  marginMode: "cross",
  tif: "Gtc",
  reduceOnly: false,
  twapRandomize: false,
  available: { buy: new BigNumber("100"), sell: new BigNumber("80") },
  positionReadState: { status: "loaded", market, position: undefined },
  twapPreview: null,
  scalePreview: null,
  feeRates: undefined,
  // 真实 BBO（order ticket 投影）——Chase 定价的唯一价源；盘口 hook 在本文件恒 unready，
  // 因此下面 chase 用例读到价，就证明它没走盘口 grouping。
  bbo: { bid: new BigNumber("2400"), ask: new BigNumber("2401") },
};

/**
 * 逐侧 footer 投影（摘要三行的唯一数据源，SIGLA-774）——各用例可改。
 * 默认沿用存量用例的「什么都没估出来」态：摘要印空态，不干扰门控类断言。
 */
const UNESTIMATED_FOOTER = {
  liquidationPrice: { kind: "unknown" },
  orderValue: { kind: "unknown" },
  marginRequired: { kind: "unknown" },
  slippage: { kind: "notApplicable" },
  orderEstimate: null,
  netPosition: { timing: "fill", result: { kind: "unknown" } },
} as const;
let footers: Record<"buy" | "sell", Record<string, unknown>> = {
  buy: UNESTIMATED_FOOTER,
  sell: UNESTIMATED_FOOTER,
};

/** 逐侧裁决的字段反馈（摘要行的告警色只认数量格的 `insufficientMargin`）——各用例可改。 */
let feedback = new Map<string, { readonly code: string; readonly field: string }>();

function sizeFeedback(code: string) {
  return new Map([["size", { code, field: "size" }]]);
}

/**
 * 逐侧 verdict 的**对象身份必须稳定**：`useOrderTicketSelection` 按 selector 结果的身份判变化，
 * 每次读都新建会让订阅每帧都认为「变了」。故 verdict 本体是常量，只有 footer 走 getter。
 */
function sideVerdict(side: "buy" | "sell") {
  return {
    // 内核不变量：有反馈就不可提交。
    get canSubmit() {
      return feedback.size === 0;
    },
    get feedback() {
      return feedback;
    },
    formFeedback: [],
    get footer() {
      return footers[side];
    },
  };
}
const buyVerdict = sideVerdict("buy");
const sellVerdict = sideVerdict("sell");

const snapshot = {
  get fields() {
    return { ...fields, tab, capabilities };
  },
  buy: buyVerdict,
  sell: sellVerdict,
  dispatch: mocks.dispatch,
};
/** 草稿订阅者——替身改了 `fields` 后要显式通知，订阅式读口（数量框显示口径）才会重读。 */
const ticketListeners = new Set<() => void>();
function notifyTicket() {
  ticketListeners.forEach((listener) => listener());
}
const ticket = {
  display: {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      ticketListeners.add(listener);
      return () => void ticketListeners.delete(listener);
    },
  },
  dispatch: mocks.dispatch,
} as unknown as PerpsOrderTicketController;
/** 数量框显示口径走真身（区块根共享件）；PerpsOrderTicketProvider 被替身，读口在这里照它绑。 */
const sizeFieldSource: SizeFieldSource = {
  subscribe: (listener) => ticket.display.subscribe(listener),
  readAmountValue: () =>
    String(
      fields.orderBasis === "size"
        ? fields.sizeInput
        : fields.orderBasis === "value"
          ? fields.valueInput
          : fields.marginInput,
    ),
  readPercent: () => Number(fields.sizeRatio),
};

function queryByTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

/** LeverageMarginPills 收到的 props（杠杆 / 保证金模式入口回调从这里取）。 */
const pillProps: Record<string, unknown>[] = [];

/**
 * 盘口 / 权威帧预取走真 hook：fake perps runtime 不摆 `l2Book` 帧 ⇒ 盘口恒 unready；
 * `activeAssetData(0xauthed, coin)` 默认不摆，预取要等用例推帧才放行（推帧前 sheet 不呈现）。
 */
let runtime: TestPerpsRuntime;
let queryClient: QueryClient;
beforeEach(() => {
  runtime = createTestPerpsRuntime({ markets: [market] });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

const CAPACITY_KEY = "activeAssetData:ETH:0xauthed";

/** 推 `(0xauthed, ETH)` 的权威帧：预取在等的就是它。 */
function pushCapacityFrame() {
  runtime.sdk.push(
    "activeAssetData",
    { user: "0xauthed", coin: market.coin },
    {
      user: "0xauthed",
      coin: market.coin,
      leverage: { type: "cross", value: 25 },
      availableToTrade: ["100", "80"],
      maxTradeSzs: ["1", "1"],
      markPx: "2400",
    },
  );
}

/** 票据树；`identity` = 市场 + 账户的运行时身份（换了即另一份草稿）。 */
function formTree(identity = "0xauthed:ETH") {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        {formBody(identity)}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

function formBody(identity: string) {
  return (
    <TradingWriteIntentAdapterProvider
      gateKind="Ready"
      guard={mocks.writeGuard}
      requestEnableTrading={() => undefined}
      connect={() => undefined}
    >
      <SizeFieldDisplayProvider identity={identity} source={sizeFieldSource}>
        <OrderForm market={market} />
      </SizeFieldDisplayProvider>
    </TradingWriteIntentAdapterProvider>
  );
}

function renderForm() {
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  act(() => renderer.render(formTree()));
  return renderer;
}

describe("OrderForm 草稿方向", () => {
  beforeEach(() => {
    mocks.dispatch.mockReset();
    mocks.inputRejection = null;
    mocks.onSubmitSide.mockReset();
    mocks.placeOrderRun.mockReset();
    mocks.writeGuard.mockReset();
    mocks.sheetBody.mockReset();
    mocks.identity = "0xauthed:ETH";
    nativeSheetFake.reset();
    sliderState.percent = 35;
    pillProps.length = 0;
    footers = { buy: UNESTIMATED_FOOTER, sell: UNESTIMATED_FOOTER };
    feedback = new Map();
    tab = "market";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    Object.assign(fields, {
      price: "",
      mid: "2400",
      side: "buy",
      // 计数单位同为共享可变态：精度提示按它分档，漏复位会让后面的 describe 拿到 USDC 档。
      orderBasis: "size",
      // BBO 是共享可变对象，逐用例复位——Best 键与 Chase 段都读它，漏复位会串味。
      bbo: { bid: new BigNumber("2400"), ask: new BigNumber("2401") },
    });
  });

  // 杠杆 / 保证金模式读同一个 (user, coin) 权威帧：等待挪到弹出之前，弹窗因此不再先转圈。
  it.each([
    ["onOpenLeverage", "LeverageSheet"],
    ["onOpenMarginMode", "MarginModeSheet"],
  ] as const)(
    "%s 先取到权威帧再呈现自持的 %s，目标市场取本表单的 market",
    async (callback, body) => {
      mocks.writeGuard.mockReturnValue(true);
      const renderer = renderForm();

      const props = pillProps.at(-1);
      expect(props).toBeDefined();
      await act(async () => (props as Record<string, () => void>)[callback]?.());

      // 预取按 (authed user, 本表单 coin) 订权威帧；帧没到之前 sheet 不呈现。
      expect(runtime.sdk.activeKeys()).toContain(CAPACITY_KEY);
      expect(mocks.sheetBody).not.toHaveBeenCalled();

      // 帧到即放行（预取读已收帧，不走 rAF 合帧）；冲一拍宏任务让 present 落定。
      await act(async () => {
        pushCapacityFrame();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(mocks.sheetBody).toHaveBeenCalled();
      expect(mocks.sheetBody.mock.calls.every(([name]) => name === body)).toBe(true);
      const [element] = renderer.container.queryAll((node) => node.type === body);
      expect(element?.props).toMatchObject(
        body === "LeverageSheet" ? { coin: market.coin } : { market },
      );
      await act(async () => renderer.unmount());
    },
  );

  it.each([
    ["order-type-trigger", "order-type-native-sheet", "OrderTypeSheet"],
    ["order-size-unit-trigger", "order-size-unit-native-sheet", "OrderUnitSheet"],
  ] as const)(
    "%s 呈现表单自持的 %s，body 拿到同一只 ticket；下拉取消不改任何字段",
    async (trigger, sheetID, body) => {
      const renderer = renderForm();
      await act(async () => findByTestId(renderer.container, trigger).props.onPress());

      expect(nativeSheetFake.sheet(sheetID).mounted).toBe(true);
      const [element] = renderer.container.queryAll((node) => node.type === body);
      expect(element?.props.ticket).toBe(ticket);

      mocks.dispatch.mockClear();
      await act(async () => nativeSheetFake.sheet(sheetID).userDismiss());
      expect(nativeSheetFake.sheet(sheetID).mounted).toBe(false);
      expect(mocks.dispatch).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    },
  );

  it("票据身份切换（换市场 / 账户）收起在场的表单 sheet，不把旧选择带到新上下文", async () => {
    mocks.writeGuard.mockReturnValue(true);
    const renderer = renderForm();
    const props = pillProps.at(-1) as Record<string, () => void>;
    await act(async () => props.onOpenLeverage?.());
    await act(async () => {
      pushCapacityFrame();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(nativeSheetFake.sheet("leverage-native-sheet").mounted).toBe(true);

    mocks.identity = "0xauthed:BTC";
    await act(async () => renderer.render(formTree("0xauthed:BTC")));
    expect(nativeSheetFake.sheet("leverage-native-sheet").mounted).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("统一写入口门不放行：既不预取也不挂 sheet", async () => {
    mocks.writeGuard.mockReturnValue(false);
    const renderer = renderForm();

    const props = pillProps.at(-1) as Record<string, () => void>;
    await act(async () => props.onOpenLeverage?.());

    expect(runtime.sdk.opened).not.toContain(CAPACITY_KEY);
    expect(nativeSheetFake.sheet("leverage-native-sheet").presentCalls).toBe(0);
    await act(async () => renderer.unmount());
  });

  // 🔴 两种模式都要有：dual 路径从不 dispatch chooseSide，撤掉 selector 就让 draft.side
  // 恒停在默认值，而 Best 键 / 失焦量化 / 触发价方向校验全按它走（SIGLA-813 复核）。
  it.each(["single-submit", "dual-submit"] as const)(
    "%s 始终提供独立 selector，选择 Sell 只 dispatch chooseSide",
    async (entryMode) => {
      mocks.entryMode = entryMode;
      const renderer = renderForm();

      findByTestId(renderer.container, "order-side-selector");
      await act(async () => findByTestId(renderer.container, "order-side-sell").props.onPress());
      expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "chooseSide", side: "sell" });
      expect(mocks.onSubmitSide).not.toHaveBeenCalled();
      expect(mocks.placeOrderRun).not.toHaveBeenCalled();
      expect(mocks.writeGuard).not.toHaveBeenCalled();

      await act(async () => renderer.unmount());
    },
  );

  it("Available 行常驻；Current Position 行暂时下线（大佬要求 mobile 不展示）", async () => {
    const renderer = renderForm();

    findByTestId(renderer.container, "order-available");
    expect(queryByTestId(renderer.container, "order-current-position")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  // 可用额是余额，属 Hide balances 辖域（ADR-0137 / SIGLA-1082，同 web OrderAccountLines）。
  it("Hide balances 开时 Available 只剩掩码，关闭恢复数值", async () => {
    mocks.hideBalances = true;
    const masked = renderForm();
    try {
      expect(textOf(findByTestId(masked.container, "order-available"))).toBe("••••••");
    } finally {
      mocks.hideBalances = false;
      await act(async () => masked.unmount());
    }

    const shown = renderForm();
    expect(textOf(findByTestId(shown.container, "order-available"))).toMatch(/^\$?100/);
    await act(async () => shown.unmount());
  });

  it("Hide balances 开但额度未到：仍是 `--`（没数据 ≠ 藏起来）", async () => {
    mocks.hideBalances = true;
    const available = fields.available;
    fields.available = { buy: undefined, sell: undefined };
    const renderer = renderForm();
    try {
      expect(textOf(findByTestId(renderer.container, "order-available"))).toBe("--");
    } finally {
      mocks.hideBalances = false;
      fields.available = available;
      await act(async () => renderer.unmount());
    }
  });

  it("Available 右侧的充值入口落到 /deposit 并预选当前 perp coin（SIGLA-598 / SIGLA-887）", async () => {
    const renderer = renderForm();

    await act(async () =>
      findByTestId(renderer.container, "order-available-deposit").props.onPress(),
    );

    expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({
      pathname: "/deposit",
      params: { asset: "ETH" },
    });

    await act(async () => renderer.unmount());
  });

  it("将 controller 输入拒绝呈现为即时可访问反馈", async () => {
    mocks.inputRejection = { code: "invalidPricePrecision", field: "price" };
    const renderer = renderForm();

    const feedback = findByTestId(renderer.container, "order-input-feedback");
    expect(feedback.children.join("")).toBe("Price precision exceeds this market's tick size");
    expect(feedback.props.accessibilityRole).toBe("alert");

    await act(async () => renderer.unmount());
  });

  it.each(["limit", "market"] as const)("%s 出随单 TP/SL 段", async (orderTab) => {
    tab = orderTab;
    capabilities = {
      needsLimitPrice: orderTab === "limit",
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    const renderer = renderForm();

    findByTestId(renderer.container, "order-attached-tpsl-section");
    // 「只减仓」与随单 TP/SL 两个入口恒并存（互斥由 reducer 施加，不靠互相隐藏）。
    findByTestId(renderer.container, "order-reduce-only");

    await act(async () => renderer.unmount());
  });

  // 稿的块序是 Available → 只减仓(+TIF) → TP/SL → 摘要：短的固定行在上，展开后高度大变的
  // TP/SL 在下，勾选时不把下面的行整体顶走。
  it.each(["limit", "market"] as const)(
    "%s：只减仓行排在随单 TP/SL 段之前（稿 L1519 → L1608）",
    async (orderTab) => {
      tab = orderTab;
      capabilities = {
        needsLimitPrice: orderTab === "limit",
        needsTriggerPrice: false,
        isTwap: false,
        isScale: false,
      };
      const renderer = renderForm();

      const order = renderer.container.queryAll(
        (element) =>
          element.props.testID === "order-reduce-only" ||
          element.props.testID === "order-attached-tpsl-section",
      );
      expect(order.map((element) => element.props.testID)).toEqual([
        "order-reduce-only",
        "order-attached-tpsl-section",
      ]);

      await act(async () => renderer.unmount());
    },
  );

  // 大佬裁定 mobile 票据不展示最大滑点；它仍是真实提交参数，披露点收敛到下单确认页那一处。
  it("市价档不再展示最大滑点行（披露点只剩确认页）", async () => {
    const renderer = renderForm();

    expect(queryByTestId(renderer.container, "order-max-slippage")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("市价档不出价格输入（订单类型已表明是市价）", async () => {
    const renderer = renderForm();

    expect(queryByTestId(renderer.container, "order-price-input")).toBeUndefined();
    findByTestId(renderer.container, "order-size-input");

    await act(async () => renderer.unmount());
  });

  it.each([
    [
      "stopMarket",
      { needsLimitPrice: false, needsTriggerPrice: true, isTwap: false, isScale: false },
    ],
    [
      "takeLimit",
      { needsLimitPrice: true, needsTriggerPrice: true, isTwap: false, isScale: false },
    ],
    ["twap", { needsLimitPrice: false, needsTriggerPrice: false, isTwap: true, isScale: false }],
    ["scale", { needsLimitPrice: true, needsTriggerPrice: false, isTwap: false, isScale: true }],
  ] as const)("%s 不出随单 TP/SL 段（HL 不给这些类型挂 attached OCO）", async (orderTab, caps) => {
    tab = orderTab;
    capabilities = { ...caps };
    const renderer = renderForm();

    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "order-attached-tpsl-section",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it.each(["limit", "stopLimit", "takeLimit"] as const)(
    "%s 的快捷按钮显示 Best，并写入点击当刻的同侧最优价（SIGLA-594）",
    async (orderTab) => {
      tab = orderTab;
      Object.assign(fields, { price: "2300" });
      capabilities = {
        needsLimitPrice: true,
        needsTriggerPrice: orderTab !== "limit",
        isTwap: false,
        isScale: false,
      };
      const renderer = renderForm();

      const shortcut = findByTestId(renderer.container, "order-best-price");
      const labels = shortcut.queryAll((element) => element.type === "Text");
      expect(labels).toHaveLength(1);
      expect(labels[0]?.children.join("")).toBe("Best");
      await act(async () => shortcut.props.onPress());
      // buy 侧 = best bid（2400），不是 mid、更不是对手价。
      expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
        type: "enterPrice",
        value: market.roundToValidTick("2400", "buy"),
      });

      await act(async () => renderer.unmount());
    },
  );

  it.each([
    ["buy", "2400"],
    ["sell", "2401"],
  ] as const)("Best 随 side 改绑：%s 取 %s（SIGLA-594）", async (side, expected) => {
    tab = "limit";
    Object.assign(fields, { price: "2300", side });
    capabilities = {
      needsLimitPrice: true,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    const renderer = renderForm();

    await act(async () => findByTestId(renderer.container, "order-best-price").props.onPress());
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "enterPrice",
      value: market.roundToValidTick(expected, side),
    });

    await act(async () => renderer.unmount());
  });

  it("BBO 未就绪时 Best 键置灰，不臆造价格（SIGLA-594）", async () => {
    tab = "limit";
    Object.assign(fields, { price: "2300", bbo: undefined });
    capabilities = {
      needsLimitPrice: true,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    const renderer = renderForm();

    const shortcut = findByTestId(renderer.container, "order-best-price");
    expect(shortcut.props.disabled).toBe(true);
    await act(async () => shortcut.props.onPress());
    expect(mocks.dispatch).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  /** 限价档草稿的三行样板（本节新增用例共用；存量用例保持原写法不动）。 */
  function limitDraft(patch: Record<string, unknown>) {
    tab = "limit";
    Object.assign(fields, patch);
    capabilities = {
      needsLimitPrice: true,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
  }

  // SIGLA-765 / ADR-0136 决策 5：± 下岗 + 失焦规整补位是绑定裁决，两条一起钉。
  // ETH szDecimals=4 ⇒ maxDp=2；`2450.15` 恰落在 5 sig figs 的半位上，两侧方向才分得开。
  it.each([
    ["buy", "2450.1"],
    ["sell", "2450.2"],
  ] as const)("限价框失焦规整到合法 tick：%s → %s（SIGLA-765）", async (side, expected) => {
    limitDraft({ price: "2450.15", side });
    const renderer = renderForm();

    await act(async () => findByTestId(renderer.container, "order-price-input").props.onBlur());

    // 逐位等于提交侧那道门的输出（`OrderSubmitter` 调的是同一个 `roundToValidTick(price, side)`）：
    // 用户看到的和签掉的必须是同一个数（ADR-0134 决策 1）。
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "enterPrice",
      value: market.roundToValidTick("2450.15", side),
    });
    expect(market.roundToValidTick("2450.15", side)).toBe(expected);

    await act(async () => renderer.unmount());
  });

  it("价格为空时失焦不回填（没有可规整的价，别造一个出来）（SIGLA-765）", async () => {
    limitDraft({ price: "" });
    const renderer = renderForm();

    await act(async () => findByTestId(renderer.container, "order-price-input").props.onBlur());
    expect(mocks.dispatch).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("± 两颗步进键已不存在（照稿，新稿零步进控件）（SIGLA-765）", async () => {
    limitDraft({ price: "2300" });
    const renderer = renderForm();

    expect(queryByTestId(renderer.container, "order-price-input-increment")).toBeUndefined();
    expect(queryByTestId(renderer.container, "order-price-input-decrement")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  // ——— 百分比 ↔ 数量两态（SIGLA-805；稿撤掉了滑块右侧那个 `0%` 小框） ———

  /**
   * 滑块提交被受理，草稿的派生比例与当前档输入跟着走到给定值——`sizeInput` 单独给
   * 是因为 0% 这一档精度规整后是空串，不能从 `ratio` 反推（SIGLA-818）。
   */
  function acceptSizeRatioAt(ratio: number, sizeInput: string) {
    sliderState.percent = ratio;
    mocks.dispatch.mockImplementation((intent: { type: string }) => {
      if (intent.type === "applySizeRatio") {
        Object.assign(fields, { sizeRatio: ratio, sizeInput });
        notifyTicket();
      }
      return { status: "accepted", changed: true };
    });
  }

  /** 滑块提交被受理，且草稿的派生比例跟着走到 35%。 */
  function acceptSizeRatio() {
    acceptSizeRatioAt(35, "1");
  }

  it("拖滑块后 Qty 框改印百分比，读屏名同步切换", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "" });
    acceptSizeRatio();
    const renderer = renderForm();

    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );

    const input = findByTestId(renderer.container, "order-size-input");
    expect(input.props.value).toBe("35%");
    expect(input.props.accessibilityLabel).toBe("Size percent");

    await act(async () => renderer.unmount());
  });

  it("账户摘要非 fresh 时拖 / 点滑块不改值：不发意图、Qty 框不进百分比态", async () => {
    limitDraft({
      price: "",
      orderBasis: "size",
      sizeInput: "",
      sizeRatio: 0,
      sizePresetDisabled: true,
    });
    acceptSizeRatio();
    const renderer = renderForm();
    try {
      await act(async () =>
        findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
      );

      expect(mocks.dispatch).not.toHaveBeenCalled();
      expect(fields.sizeRatio).toBe(0);
      expect(findByTestId(renderer.container, "order-size-input").props.value).not.toContain("%");
    } finally {
      await act(async () => renderer.unmount());
      Object.assign(fields, { sizePresetDisabled: false });
    }
  });

  it("聚焦正印着百分比的框：清空当前档输入，滑块随派生归零", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "" });
    acceptSizeRatio();
    const renderer = renderForm();

    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );
    mocks.dispatch.mockClear();
    await act(async () => findByTestId(renderer.container, "order-size-input").props.onFocus());

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "enterSize", value: "" });
    // 回到数量态：印的是草稿数量而不是百分比（此处 fields 未被替身改回，断言口径取「不再带 %」）。
    expect(findByTestId(renderer.container, "order-size-input").props.value).not.toContain("%");
    expect(findByTestId(renderer.container, "order-size-input").props.accessibilityLabel).toBe(
      "Size",
    );

    await act(async () => renderer.unmount());
  });

  it("数量态聚焦不清空——那是在改已有数量", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "0.5" });
    const renderer = renderForm();

    await act(async () => findByTestId(renderer.container, "order-size-input").props.onFocus());

    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(findByTestId(renderer.container, "order-size-input").props.value).toBe("0.5");

    await act(async () => renderer.unmount());
  });

  // SIGLA-818：拖到 0% 是「当前档输入被清空」的路径之一（精度规整成空），不是 `ratio === 0`
  // 这个派生数字本身——判据取前者，框才会真的印空而不是 `0%` / `0`。
  it("拖滑块到 0%：数量框回到空态，既不印 0% 也不印 0", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "1" });
    acceptSizeRatioAt(35, "1");
    const renderer = renderForm();
    // 先拖到非 0，让 ratio 显示态先成立——再拖到 0% 才有「经过 0」这条路径可验。
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );
    expect(findByTestId(renderer.container, "order-size-input").props.value).toBe("35%");

    acceptSizeRatioAt(0, "");
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );

    const input = findByTestId(renderer.container, "order-size-input");
    expect(input.props.value).toBe("");
    expect(input.props.accessibilityLabel).toBe("Size");

    await act(async () => renderer.unmount());
  });

  it("从 0% 拖回非 0：框重新印百分比，路过 0 不会让滑块失灵", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "" });
    acceptSizeRatioAt(0, "");
    const renderer = renderForm();
    // 0% 且当前档输入为空 ⇒ ratio 显示态本就不成立，框印数量态（空）。
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );
    expect(findByTestId(renderer.container, "order-size-input").props.value).toBe("");

    acceptSizeRatioAt(20, "0.4");
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );

    const input = findByTestId(renderer.container, "order-size-input");
    expect(input.props.value).toBe("20%");
    expect(input.props.accessibilityLabel).toBe("Size percent");

    await act(async () => renderer.unmount());
  });

  it.each([
    ["size", "sizeInput"],
    ["value", "valueInput"],
    ["margin", "marginInput"],
  ] as const)(
    "%s 已知 Max 零的清空被受理后，Qty 不留 0%% 残影（SIGLA-1162）",
    async (orderBasis, field) => {
      limitDraft({ orderBasis, [field]: "1", sizeRatio: 100 });
      sliderState.percent = 100;
      mocks.dispatch.mockImplementation((intent: { type: string }) => {
        if (intent.type === "applySizeRatio") Object.assign(fields, { sizeRatio: 0, [field]: "" });
        return { status: "accepted", changed: true };
      });
      const renderer = renderForm();

      await act(async () =>
        findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
      );

      const input = findByTestId(renderer.container, "order-size-input");
      expect(input.props.value).toBe("");
      expect(input.props.accessibilityLabel).toBe("Size");
      expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
        type: "applySizeRatio",
        ratio: 100,
      });
      await act(async () => renderer.unmount());
    },
  );

  // 提交成功后内核清空当前档输入——同一条「输入为空」判据自动退态，不靠 effect 复位。
  it("提交后输入被清空：框自动退回空态，不残留上一笔的百分比", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "" });
    acceptSizeRatio();
    const renderer = renderForm();
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );
    expect(findByTestId(renderer.container, "order-size-input").props.value).toBe("35%");

    await act(async () => {
      Object.assign(fields, { sizeInput: "", sizeRatio: 0 });
      notifyTicket();
    });

    const input = findByTestId(renderer.container, "order-size-input");
    expect(input.props.value).toBe("");
    expect(input.props.accessibilityLabel).toBe("Size");

    await act(async () => renderer.unmount());
  });

  it("换市场 / 账户后百分比显示态不跟过去", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "" });
    acceptSizeRatio();
    const renderer = renderForm();
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );
    expect(findByTestId(renderer.container, "order-size-input").props.value).toBe("35%");

    await act(async () => renderer.render(formTree("0xauthed:BTC")));

    const input = findByTestId(renderer.container, "order-size-input");
    expect(input.props.value).toBe("1");
    expect(input.props.accessibilityLabel).toBe("Size");

    await act(async () => renderer.unmount());
  });

  // 键入期精度闸只在数量态罩着——百分比态框里印的不是数量；退回数量态后闸必须重新生效。
  it("退回数量态后键入期精度闸照常拦超精度位数", async () => {
    limitDraft({ price: "", orderBasis: "size", sizeInput: "" });
    acceptSizeRatio();
    const renderer = renderForm();
    await act(async () =>
      findByTestId(renderer.container, "order-size-percent-slider").props.onPress(),
    );
    await act(async () => findByTestId(renderer.container, "order-size-input").props.onFocus());
    mocks.dispatch.mockClear();

    // ETH szDecimals = 4：第五位小数被闸拦下，不进草稿。
    await act(async () =>
      findByTestId(renderer.container, "order-size-input").props.onChangeText("1.23456"),
    );

    expect(mocks.dispatch).not.toHaveBeenCalledWith({ type: "enterSize", value: "1.23456" });

    await act(async () => renderer.unmount());
  });
});

// 稿把 Reduce only 与 TIF 画在同一行。这是有意与 web 分叉的一处——web 是全宽面板不缺这一行，
// mobile 的票据只有半屏宽，省下的一行直接换成左侧盘口多一档。
describe("OrderForm 只减仓与 TIF 同行（SIGLA-774）", () => {
  /** 两者是否落在同一个 flex 行里（同一个直接父节点）。 */
  function sharesRow(container: TestInstance, a: string, b: string): number {
    return container.queryAll(
      (element) =>
        element.queryAll((child) => child.props.testID === a).length === 1 &&
        element.queryAll((child) => child.props.testID === b).length === 1 &&
        String(element.props.className ?? "").includes("flex-row"),
    ).length;
  }

  beforeEach(() => {
    tab = "market";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    Object.assign(fields, { reduceOnly: false, price: "" });
  });

  it("限价档：只减仓在左、TIF 在右，同一行", async () => {
    tab = "limit";
    capabilities = {
      needsLimitPrice: true,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    const renderer = renderForm();

    expect(sharesRow(renderer.container, "order-reduce-only", "order-time-in-force")).toBeTruthy();

    await act(async () => renderer.unmount());
  });

  it("限价档：TIF 入口拉起 sheet，不再原地循环档位（稿 L1558）", async () => {
    tab = "limit";
    capabilities = {
      needsLimitPrice: true,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    const renderer = renderForm();

    await act(async () => findByTestId(renderer.container, "order-time-in-force").props.onPress());

    expect(nativeSheetFake.sheet("order-time-in-force-native-sheet").mounted).toBe(true);
    expect(renderer.container.queryAll((node) => node.type === "OrderTifSheet")).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  // TIF 在 mobile 本就是条件显示，故「并行」不引入新分支：没有 TIF 的档位下这一行就是
  // 原来的只减仓单控件。
  it("市价档：TIF 不适用，只减仓仍独自成行", async () => {
    const renderer = renderForm();

    findByTestId(renderer.container, "order-reduce-only");
    expect(queryByTestId(renderer.container, "order-time-in-force")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

// TIF 行可见性逐档矩阵（SIGLA-812，稿 L577-578）。唯一偏离稿的是 Stop/Take Limit：HL trigger 单
// 没有 tif 字段，协议不允许的档位缺席即能力事实（ADR-0117）。
describe("OrderForm TIF 行逐档可见性（SIGLA-812）", () => {
  const MATRIX = [
    ["limit", "dropdown"],
    ["scale", "dropdown"],
    ["chase", "static"],
    ["market", "absent"],
    ["twap", "absent"],
    ["stopMarket", "absent"],
    ["takeMarket", "absent"],
    ["trailingStop", "absent"],
    ["stopLimit", "absent"],
    ["takeLimit", "absent"],
  ] as const;

  it.each(MATRIX)("%s 档 TIF 行 = %s，只减仓恒在", async (orderTab, expected) => {
    tab = orderTab;
    capabilities = {
      needsLimitPrice: ["limit", "stopLimit", "takeLimit"].includes(orderTab),
      needsTriggerPrice: ["stopLimit", "stopMarket", "takeLimit", "takeMarket"].includes(orderTab),
      isTwap: orderTab === "twap",
      isScale: orderTab === "scale",
      isTrailingStop: orderTab === "trailingStop",
    };
    const renderer = renderForm();

    findByTestId(renderer.container, "order-reduce-only");
    expect(queryByTestId(renderer.container, "order-time-in-force") !== undefined).toBe(
      expected === "dropdown",
    );
    expect(queryByTestId(renderer.container, "order-chase-execution") !== undefined).toBe(
      expected === "static",
    );

    await act(async () => renderer.unmount());
  });
});

// 摘要行集的判据是 perps glossary「下单 footer 估算」那张**封闭词汇表**：
// 强平价 / 保证金估算 / Max / 手续费率 / Order Value / Margin Required。
// 表外的价格格（`Entry Price`）与「印金额的手续费格」都不属于 footer——前者与三行同锚
// `referencePrice` 属冗余，后者的领域语义是费率、金额归下单确认页。
describe("OrderForm 摘要行集（SIGLA-774）", () => {
  /** 三行都有值的常态 footer。 */
  function estimatedFooter(patch: Record<string, unknown> = {}) {
    const sideFooter = (margin: string) => ({
      liquidationPrice: { kind: "value", value: new BigNumber("2556.5") },
      orderValue: { kind: "value", value: new BigNumber("4511.96") },
      marginRequired: { kind: "value", value: { basis: "cost", amount: new BigNumber(margin) } },
      slippage: { kind: "notApplicable" },
      orderEstimate: null,
      netPosition: { timing: "fill", result: { kind: "unknown" } },
      ...patch,
    });
    footers = { buy: sideFooter("180.47"), sell: sideFooter("225.31") };
  }

  beforeEach(() => {
    mocks.dispatch.mockReset();
    mocks.inputRejection = null;
    tab = "limit";
    capabilities = {
      needsLimitPrice: true,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    Object.assign(fields, { side: "buy", price: "2450.1", reduceOnly: false });
    estimatedFooter();
  });

  it("只渲染 Margin Required / Liq. Price 两行（Order Value 暂时下线）", async () => {
    const renderer = renderForm();

    findByTestId(renderer.container, "order-summary-margin-required");
    findByTestId(renderer.container, "order-summary-liquidation-price");

    await act(async () => renderer.unmount());
  });

  // 稿 L1187 把 Scale 的区间与子单数四格画在价格槽（Qty 之上），且 Scale 档只印
  // Margin Req.——阶梯摘要照稿撤下、强平价照稿不印（SIGLA-813 复核）。
  it("Scale 档：四格在价格槽、无阶梯摘要、不印强平价", async () => {
    tab = "scale";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: true,
    };
    const renderer = renderForm();

    findByTestId(renderer.container, "scale-range-input");
    findByTestId(renderer.container, "order-summary-margin-required");
    expect(queryByTestId(renderer.container, "scale-ladder-summary")).toBeUndefined();
    expect(queryByTestId(renderer.container, "order-summary-liquidation-price")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  // 稿的 `summary()` 对 TWAP 直接返回 null：母单分批成交，提交时不存在可确认的
  // 单次保证金占用与强平价（SIGLA-813）。
  it("TWAP 档整块不印摘要", async () => {
    tab = "twap";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: true,
      isScale: false,
    };
    const renderer = renderForm();

    expect(queryByTestId(renderer.container, "order-summary")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it.each([
    "order-summary-order-value",
    "order-summary-entry-price",
    "order-summary-fees",
  ] as const)(
    "%s 已撤下（Order Value 暂时下线；Entry Price 与三行同锚 referencePrice、Fees 的金额归确认页）",
    async (testID) => {
      const renderer = renderForm();

      expect(queryByTestId(renderer.container, testID)).toBeUndefined();

      await act(async () => renderer.unmount());
    },
  );

  it.each([
    ["buy", "180.47"],
    ["sell", "225.31"],
  ] as const)("Margin Required 取草稿当前 side：%s → %s", async (side, expected) => {
    Object.assign(fields, { side });
    const renderer = renderForm();

    expect(textOf(findByTestId(renderer.container, "order-summary-margin-required"))).toContain(
      expected,
    );

    await act(async () => renderer.unmount());
  });

  // px×sz 派生的只读预估 ⇒ 镜像门 HALF_UP，与官方逐位一致（SIGLA-1093）。
  it("Margin Required 四舍五入到 2dp", async () => {
    estimatedFooter({
      marginRequired: {
        kind: "value",
        value: { basis: "cost", amount: new BigNumber("180.475") },
      },
    });
    const renderer = renderForm();

    expect(textOf(findByTestId(renderer.container, "order-summary-margin-required"))).toContain(
      "180.48",
    );

    await act(async () => renderer.unmount());
  });

  // glossary：reduce-only 时该保证金字段**不适用**（这笔单在平仓，不新占保证金）——判据归内核，
  // 壳只认值状态。
  it("Margin Required 不适用（reduce-only）时印 N/A，不是 0 也不是 —", async () => {
    estimatedFooter({ marginRequired: { kind: "notApplicable" } });
    const renderer = renderForm();

    expect(textOf(findByTestId(renderer.container, "order-summary-margin-required"))).toContain(
      "N/A",
    );

    await act(async () => renderer.unmount());
  });

  // 稿只给「余额不足」一处告警色（L720 的 insufficient → T.down）；强平价是中性读数，恒红会把
  // 「这笔单有强平价」误报成告警。判据取内核裁决的字段反馈，壳不自己比大小。
  it("强平价是中性读数，不上告警色", async () => {
    const renderer = renderForm();

    expect(
      String(findByTestId(renderer.container, "order-summary-liquidation-price").props.className),
    ).not.toContain("text-short");

    await act(async () => renderer.unmount());
  });

  it("保证金不足时 Margin Required 上告警色", async () => {
    feedback = sizeFeedback("insufficientMargin");
    const renderer = renderForm();

    expect(
      String(findByTestId(renderer.container, "order-summary-margin-required").props.className),
    ).toContain("text-short");

    await act(async () => renderer.unmount());
  });

  it.each([
    ["不适用的 N/A", { marginRequired: { kind: "notApplicable" } }],
    ["未知的 —", { marginRequired: { kind: "unknown" } }],
  ] as const)("%s 不上告警色（空态不是告警）", async (_name, footerPatch) => {
    feedback = sizeFeedback("insufficientMargin");
    estimatedFooter(footerPatch);
    const renderer = renderForm();

    expect(
      String(findByTestId(renderer.container, "order-summary-margin-required").props.className),
    ).not.toContain("text-short");

    await act(async () => renderer.unmount());
  });

  it("未知时 Margin Required 印 —（与 N/A 是两种空态，别混）", async () => {
    estimatedFooter({ marginRequired: { kind: "unknown" } });
    const renderer = renderForm();

    const text = textOf(findByTestId(renderer.container, "order-summary-margin-required"));
    expect(text).toContain("—");
    expect(text).not.toContain("N/A");

    await act(async () => renderer.unmount());
  });
});

describe("OrderForm Chase 段（SIGLA-494）", () => {
  beforeEach(() => {
    tab = "chase";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
    };
    // 与上一个 describe 同理：BBO / side 是共享可变对象，本段读它，须逐用例复位。
    Object.assign(fields, {
      side: "buy",
      bbo: { bid: new BigNumber("2400"), ask: new BigNumber("2401") },
      chasePrice: "2400.1",
    });
    mocks.chaseBoundary.enabled = false;
    mocks.chaseBoundary.unit = "absolute";
    mocks.chaseBoundary.value = "";
    mocks.chaseBoundary.setEnabled.mockReset();
    mocks.chaseBoundary.setValue.mockReset();
    mocks.chaseBoundary.setUnit.mockReset();
  });

  it("摊开实时追价价与最大追价距离开关，表单不再摊生命周期披露", () => {
    const { container } = renderForm();
    expect(queryByTestId(container, "chase-lifecycle-note")).toBeUndefined();
    expect(queryByTestId(container, "chase-price-display")).toBeDefined();
    expect(queryByTestId(container, "chase-distance-toggle")).toBeDefined();
  });

  // 稿 L1258：追价价占的就是限价框的位置，没有第二个价格输入（SIGLA-813）。
  it("追价价占价格槽，不再出限价输入框", () => {
    const { container } = renderForm();
    expect(queryByTestId(container, "order-price-input")).toBeUndefined();
  });

  // Chase 每条腿恒 Post-Only，TIF 不可选 ⇒ 右槽是事实陈述不是下拉（稿 L1549）。
  it("选项行右槽印 ALO · Post only，且不出 TIF 下拉", () => {
    const { container } = renderForm();
    expect(textOf(findByTestId(container, "order-chase-execution"))).toContain("ALO");
    expect(queryByTestId(container, "order-time-in-force")).toBeUndefined();
  });

  // 追价价由 perps 内核按真实 BBO 裁决并发布（`fields.chasePrice`，SIGLA-1123），壳只格式化。
  it("追价价取 order ticket 发布的 chasePrice，壳只补千分位", () => {
    const { container } = renderForm();
    expect(findByTestId(container, "chase-price-display").children.join("")).toBe("2,400.1");
  });

  it("ticket 发布 chasePrice = null（BBO 未就绪）时诚实留空，不臆造价格", () => {
    fields.chasePrice = null;
    const { container } = renderForm();
    expect(findByTestId(container, "chase-price-display").children.join("")).toBe("—");
  });

  it("距离关闭时不出输入框；打开后出输入框与边界预览", () => {
    expect(queryByTestId(renderForm().container, "chase-distance-input")).toBeUndefined();
    mocks.chaseBoundary.enabled = true;
    mocks.chaseBoundary.value = "10";
    const { container } = renderForm();
    expect(queryByTestId(container, "chase-distance-input")).toBeDefined();
    // buy ⇒ 上界是 Max Bid：2400 + 10 = 2,410
    expect(findByTestId(container, "chase-distance-preview").children.join("")).toContain("2,410");
  });

  it("不出限价框 / 市价提示 / TIF / 随单 TP-SL（chase 都不适用），只减仓仍在", () => {
    const { container } = renderForm();
    expect(queryByTestId(container, "order-price-input")).toBeUndefined();
    expect(queryByTestId(container, "order-time-in-force")).toBeUndefined();
    expect(queryByTestId(container, "order-attached-tpsl-section")).toBeUndefined();
    expect(queryByTestId(container, "order-reduce-only")).toBeDefined();
  });
});

describe("OrderForm Trailing Stop（SIGLA-814）", () => {
  beforeEach(() => {
    tab = "trailingStop";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
      isTrailingStop: true,
    };
  });

  function testIdOrder(container: TestInstance): readonly string[] {
    return container
      .queryAll((element) => typeof element.props.testID === "string")
      .map((element) => element.props.testID as string);
  }

  it("回撤占价格槽（数量之上），激活价在只减仓之后，不出限价 / TIF / 随单 TP-SL", async () => {
    const renderer = renderForm();
    const ids = testIdOrder(renderer.container);

    expect(ids.indexOf("trailing-retracement-input")).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf("trailing-retracement-input")).toBeLessThan(ids.indexOf("order-size-input"));
    expect(ids.indexOf("order-reduce-only")).toBeLessThan(
      ids.indexOf("trailing-activation-checkbox"),
    );
    expect(queryByTestId(renderer.container, "order-price-input")).toBeUndefined();
    expect(queryByTestId(renderer.container, "order-time-in-force")).toBeUndefined();
    expect(queryByTestId(renderer.container, "order-attached-tpsl-section")).toBeUndefined();
    expect(queryByTestId(renderer.container, "scale-range-input")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("其它档不挂 Trailing Stop 输入", async () => {
    tab = "market";
    capabilities = {
      needsLimitPrice: false,
      needsTriggerPrice: false,
      isTwap: false,
      isScale: false,
      isTrailingStop: false,
    };
    const renderer = renderForm();

    expect(queryByTestId(renderer.container, "trailing-retracement-input")).toBeUndefined();
    expect(queryByTestId(renderer.container, "trailing-activation-checkbox")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});
