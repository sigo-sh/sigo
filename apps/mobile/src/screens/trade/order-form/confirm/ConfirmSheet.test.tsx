import { act, createElement, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import {
  type OrderConfirmation,
  type OrderSide,
  type PerpsOrderTicketController as PerpsControllerHandle,
  type PerpsOrderTicketFields,
  type PerpsOrderTicketSnapshot,
  type PerpsSideVerdict,
} from "@sigla/perps";
import {
  PerpMarket,
  PerpsOrderTicketRuntime,
  resolveOrderTicket,
  seedOrderDraft,
  type OrderDraft,
} from "@sigla/perps/testing";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { ConfirmSheet } from "./ConfirmSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  // macro 会把 <Trans>文案</Trans> 的子节点编译成 `message` prop（子节点不再存在），
  // 替身必须印 `message` 才能让 JSX 文案在渲染树里可断言。
  Trans: ({ message, children }: { message?: string; children?: ReactNode }) => message ?? children,
  useLingui: () => {
    const translate = (
      message: string | { message?: string; id?: string; values?: Record<string, unknown> },
    ) => {
      if (typeof message === "string") return message;
      const source = message.message ?? message.id ?? "";
      return Object.entries(message.values ?? {}).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, String(value)),
        source,
      );
    };
    return { _: translate, i18n: { _: translate }, t: translate };
  },
}));
vi.mock("../../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../orderTypeLabels", () => ({
  useOrderTypeLabels: () => ({
    stopMarket: "Shared Stop Market",
    trailingStop: "Trailing Stop",
  }),
}));

vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  Button: () => null,
  Checkbox: () => null,
  // 指标释义 sheet 不在此断言（body 只在呈现后挂载）：原生 sheet 退化为不渲染。
  Sheet: () => null,
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  Row: ({
    label,
    value,
    sub,
    testID,
    subTestID,
    infoHint,
    onLabelPress,
  }: {
    label: ReactNode;
    value: string;
    sub?: ReactNode;
    testID?: string;
    subTestID?: string;
    infoHint?: string;
    onLabelPress?: () => void;
  }) =>
    createElement(
      "Row",
      {
        // 费用行的 label 是「文案 + 小字费率」的复合节点，按文案反查的用例只认字符串 label。
        accessibilityLabel: typeof label === "string" ? label : undefined,
        value,
        testID,
        infoHint,
        onLabelPress,
      },
      // `sub` 自带独立语义（订单价值 / 计价币种），要能被 `subTestID` 单独取到。
      sub == null ? null : createElement("Text", { testID: subTestID }, sub),
    ),
  SheetHeader: ({
    title,
    titleTestID,
    cancel,
    close,
  }: {
    title: ReactNode;
    titleTestID?: string;
    cancel?: { label: string; onPress: () => void; testID?: string };
    close?: boolean;
  }) =>
    createElement(
      "View",
      { testID: "order-confirm-header" },
      createElement("Text", { accessibilityRole: "header", testID: titleTestID }, title),
      cancel === undefined
        ? null
        : createElement("Pressable", {
            accessibilityLabel: cancel.label,
            onPress: cancel.onPress,
            testID: cancel.testID,
          }),
      close === false || cancel !== undefined
        ? null
        : createElement("Pressable", { testID: "sheet-header-close" }),
    ),
  Tag: ({ children }: { children: ReactNode }) =>
    createElement(
      "Text",
      { accessibilityLabel: typeof children === "string" ? children : undefined },
      children,
    ),
  // Toggle 真身是纯样式 Pressable（DontShowAgainRow 用它）；替身把契约原样挂上。
  Toggle: (props: Record<string, unknown>) =>
    createElement("Toggle", {
      ...props,
      accessibilityRole: "switch",
      accessibilityState: { checked: props.on },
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

const draft: OrderDraft = {
  side: "sell",
  tab: "stopMarket",
  orderBasis: "size",
  sizeInput: "0.01",
  valueInput: "",
  marginInput: "",
  price: "",
  triggerPrice: "2200",
  tif: "Gtc",
  reduceOnly: false,
  tpsl: {
    enabled: false,
    tpTriggerPrice: "",
    slTriggerPrice: "",
    tpGain: "",
    slLoss: "",
    amountUnit: "%",
  },
  twapRunningDays: "",
  twapRunningHours: "",
  twapRunningMinutes: "",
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
};

function ticket(): PerpsOrderTicketController {
  const zero = new BigNumber(0);
  const orderEstimate = {
    notional: new BigNumber(22),
    initialMargin: zero,
    initialMarginDelta: zero,
    maintenanceMarginRate: zero,
    maintenanceMargin: zero,
    netSignedSize: new BigNumber("-0.01"),
    liveAccountValue: zero,
    liquidationPrice: null,
  };
  return {
    runtime: new PerpsOrderTicketRuntime({
      identity: "confirm-sheet",
      read: () => ({
        isTradingModeAuthoritative: true,
        market,
        leverage: 10,
        marginMode: "cross",
        maxSlippageBps: 800,
        accountReadState: { status: "unavailable" },
      }),
      execute: async () => ({
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "ticket.blocked",
        params: {},
      }),
    }),
    fields: {
      ...draft,
      twapTriggerRelation: null,
      leverage: 10,
      marginMode: "cross",
      size: "0.01",
      sizeRatio: 0,
      slippageSize: "0.01",
      referencePrice: "2200",
      chasePrice: null,
      mid: "2200",
      mark: "2200",
      bbo: undefined,
      sizePresetDisabled: false,
      bookPrefillDisabled: false,
      available: { buy: undefined, sell: undefined },
      position: undefined,
      positionReadState: { status: "unavailable", market },
      feeRates: undefined,
      capabilities: {
        needsLimitPrice: false,
        needsTriggerPrice: true,
        isScale: false,
        isTwap: false,
        isTrailingStop: false,
        trigger: { isMarket: true, tpsl: "sl" },
        showsTimeInForce: false,
      },
      scalePreview: null,
      twapPreview: null,
    },
    sell: {
      canSubmit: true,
      button: "ready",
      reason: null,
      feedback: new Map(),
      formFeedback: [],
      confirmation: {
        side: "sell",
        order: {
          kind: "trigger",
          tpsl: "sl",
          isMarket: true,
          triggerPrice: "2200",
          triggerAbove: false,
          executionPrice: "2024",
        },
        size: new BigNumber("0.01"),
        tif: null,
        reduceOnly: false,
        orderValue: undefined,
        fee: { tier: "taker", rate: undefined, estimated: undefined },
        aggressiveLimitPriceSide: null,
        attachedTpsl: [],
      },
      vars: {
        kind: "trigger",
        market,
        side: "sell",
        size: "0.01",
        triggerPrice: "2200",
        limitPrice: "2024",
        isMarket: true,
        tpsl: "sl",
        reduceOnly: false,
      },
      maxSize: zero,
      footer: {
        liquidationPrice: { kind: "notApplicable" },
        orderValue: { kind: "value", value: new BigNumber(22) },
        marginRequired: {
          kind: "value",
          value: { basis: "estimatedMarginRequired", amount: zero },
        },
        slippage: { kind: "notApplicable" },
        orderEstimate,
        netPosition: { timing: "trigger", result: { kind: "unknown" } },
      },
    },
    buy: {
      canSubmit: false,
      button: "attemptable",
      reason: {
        code: "invalidTriggerDirection",
        field: "triggerPrice",
        params: { requirement: "stopBuyAboveMark" },
      },
      feedback: new Map(),
      formFeedback: [],
      confirmation: null,
      maxSize: zero,
      footer: {
        liquidationPrice: { kind: "unknown" },
        orderValue: { kind: "unknown" },
        marginRequired: { kind: "unknown" },
        slippage: { kind: "notApplicable" },
        orderEstimate: null,
        netPosition: { timing: "trigger", result: { kind: "unknown" } },
      },
    },
    dispatch: vi.fn(() => ({ status: "accepted", changed: true, inputFields: [] }) as const),
    submit: vi.fn(),
    isSubmitting: false,
    submissionPhase: null,
  };
}

function confirmationOf(controller: PerpsOrderTicketController): OrderConfirmation {
  return must(controller.sell.confirmation);
}

/** 可提交裁决恒带确认 view model；夹具里缺席即夹具写错。 */
function must(confirmation: OrderConfirmation | null): OrderConfirmation {
  if (confirmation === null) throw new Error("Expected a confirmation view model");
  return confirmation;
}

it("连接后可提交Size单的mode未权威，Confirm不显示占位Margin或liq", async () => {
  const runtime = new PerpsOrderTicketRuntime({
    identity: "mobile-confirm-authority",
    read: () => ({
      market,
      leverage: 2,
      marginMode: "isolated",
      isTradingModeAuthoritative: false,
      maxSlippageBps: 800,
      accountReadState: { status: "loading" },
      mid: "2200",
      mark: "2200",
    }),
    execute: vi.fn(),
  });
  const stop = runtime.activate();
  try {
    seedOrderDraft({ tab: "market", sizeInput: "0.01" }, market.coin);
    const resolved = runtime.read();
    expect(resolved.buy.canSubmit).toBe(true);
    const rendered = await renderConfirmationMetadata({
      side: "buy",
      fields: resolved.fields,
      verdict: resolved.buy,
      confirmation: must(resolved.buy.confirmation),
    });
    expect(rendered.row("Margin Required")).toBe("—");
    expect(rendered.row("Est. Liquidation Price")).toBe("—");
    await act(async () => rendered.renderer.unmount());
  } finally {
    stop();
  }
});

it("trailingStop（% 档、无激活价）：Price=Market、Retracement 带 %、激活价 Immediate", async () => {
  const runtime = new PerpsOrderTicketRuntime({
    identity: "mobile-confirm-trailing-percent",
    read: () => ({
      market,
      leverage: 2,
      marginMode: "isolated",
      isTradingModeAuthoritative: true,
      maxSlippageBps: 800,
      accountReadState: { status: "loading" },
      mid: "2200",
      mark: "2200",
    }),
    execute: vi.fn(),
  });
  const stop = runtime.activate();
  try {
    seedOrderDraft(
      {
        tab: "trailingStop",
        sizeInput: "0.01",
        price: "",
        trailingRetracement: "20",
        trailingRetracementUnit: "percent",
        trailingActivationEnabled: false,
        trailingActivationPrice: "",
      },
      market.coin,
    );
    const resolved = runtime.read();
    expect(resolved.buy.canSubmit).toBe(true);
    const confirmation = must(resolved.buy.confirmation);
    expect(confirmation.order).toMatchObject({
      kind: "trailingStop",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
    });
    const rendered = await renderConfirmationMetadata({
      side: "buy",
      fields: resolved.fields,
      verdict: resolved.buy,
      confirmation,
    });
    expect(rendered.row("Price")).toBe("Market");
    expect(rendered.row("Retracement")).toBe("20%");
    expect(rendered.row("Activation Price")).toBe("Immediate");
    expect(rendered.hasRow("Estimated fill price")).toBe(false);
    await act(async () => rendered.renderer.unmount());
  } finally {
    stop();
  }
});

it("trailingStop（USDC 档 + 激活价）：Retracement 带 USDC，激活价单独成行", async () => {
  const runtime = new PerpsOrderTicketRuntime({
    identity: "mobile-confirm-trailing-absolute",
    read: () => ({
      market,
      leverage: 2,
      marginMode: "isolated",
      isTradingModeAuthoritative: true,
      maxSlippageBps: 800,
      accountReadState: { status: "loading" },
      mid: "2200",
      mark: "2200",
    }),
    execute: vi.fn(),
  });
  const stop = runtime.activate();
  try {
    seedOrderDraft(
      {
        tab: "trailingStop",
        sizeInput: "0.01",
        price: "",
        trailingRetracement: "300",
        trailingRetracementUnit: "absolute",
        trailingActivationEnabled: true,
        trailingActivationPrice: "2600",
      },
      market.coin,
    );
    const resolved = runtime.read();
    expect(resolved.buy.canSubmit).toBe(true);
    const confirmation = must(resolved.buy.confirmation);
    expect(confirmation.order).toMatchObject({
      kind: "trailingStop",
      retracement: { kind: "absolute", priceDelta: "300" },
    });
    expect(
      confirmation.order.kind === "trailingStop" ? confirmation.order.activationPrice : null,
    ).toBe(market.roundToValidTick("2600", "buy"));
    const rendered = await renderConfirmationMetadata({
      side: "buy",
      fields: resolved.fields,
      verdict: resolved.buy,
      confirmation,
    });
    expect(rendered.row("Retracement")).toBe("300 USDC");
    expect(rendered.row("Activation Price")).toBe(market.formatOfficialPriceFormatted("2600"));
    await act(async () => rendered.renderer.unmount());
  } finally {
    stop();
  }
});

async function renderConfirmationMetadata({
  side,
  fields,
  verdict,
  confirmation,
}: {
  readonly side: OrderSide;
  readonly fields: PerpsOrderTicketFields;
  readonly verdict: PerpsSideVerdict;
  readonly confirmation: OrderConfirmation;
}) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <ConfirmSheet
        market={market}
        side={side}
        fields={fields}
        verdict={verdict}
        confirmation={confirmation}
        maxSlippageBps={800}
        isDontShowAgain={false}
        onDontShowAgainChange={() => undefined}
        isSubmitting={false}
        onConfirm={() => undefined}
        onClose={() => undefined}
      />,
    );
  });

  const row = (label: string) => {
    const matches = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === label,
    );
    expect(matches).toHaveLength(1);
    return (matches[0] as TestInstance).props.value as string;
  };
  /** 该行是否存在（只减仓已改成「为真才出」，缺席本身就是断言目标）。 */
  const hasRow = (label: string) =>
    renderer.container.queryAll((element) => element.props.accessibilityLabel === label).length > 0;
  /** 头部 TIF Tag 的文案；不出这枚 Tag 时为 null。 */
  const tifTag = () => {
    const matches = renderer.container.queryAll(
      (element) => element.props.testID === "order-confirm-time-in-force",
    );
    return matches.length === 0 ? null : textOf(matches[0] as TestInstance);
  };

  return { renderer, row, hasRow, tifTag };
}

/** 渲染树里所有字符串叶子拼回可读文案（`<Trans>` 经替身印成 `message` 字符串）。 */
function textOf(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

/** 普通限价单确认页 + 指定的 crossing 投影；返回激进价告警节点（0 或 1 个）。 */
async function renderLimitConfirmation({
  side,
  tif,
  aggressiveLimitPriceSide,
}: {
  readonly side: OrderSide;
  readonly tif: "Gtc" | "Ioc" | "Alo";
  readonly aggressiveLimitPriceSide: "bid" | "ask" | null;
}) {
  const controller = ticket();
  const confirmation = {
    ...confirmationOf(controller),
    tif,
    aggressiveLimitPriceSide,
    order: { kind: "limit", price: "2600" },
  } satisfies OrderConfirmation;
  const fields = {
    ...controller.fields,
    side,
    tab: "limit",
    tif,
    price: "2600",
    capabilities: {
      ...controller.fields.capabilities,
      needsLimitPrice: true,
      needsTriggerPrice: false,
      trigger: null,
      showsTimeInForce: true,
    },
  } satisfies PerpsOrderTicketFields;

  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <ConfirmSheet
        market={market}
        side={side}
        fields={fields}
        verdict={controller.sell}
        confirmation={confirmation}
        maxSlippageBps={800}
        isDontShowAgain={false}
        onDontShowAgainChange={() => undefined}
        isSubmitting={false}
        onConfirm={() => undefined}
        onClose={() => undefined}
      />,
    );
  });

  const alerts = renderer.container.queryAll(
    (element) => element.props.testID === "order-confirm-aggressive-limit-warning",
  );
  return { renderer, alerts };
}

/** SIGLA-495 对拍市场：BTC szDecimals=5（0.0004 在 ETH 的 4 位 lot 上会被 floor 掉）。 */
const scaleMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

/** 票面对拍输入跑真裁决：0.0004 BTC / 90k→91k / skew=1 / 10x，审计当时 mark = 78,525。 */
function resolveScaleTicket(totalOrders: string) {
  return resolveOrderTicket({
    isTradingModeAuthoritative: true,
    attempted: { buy: false, sell: false },
    draft: {
      ...draft,
      side: "sell",
      tab: "scale",
      sizeInput: "0.0004",
      triggerPrice: "",
      scaleStartPrice: "90000",
      scaleEndPrice: "91000",
      scaleTotalOrders: totalOrders,
      scaleSizeSkew: "1",
    },
    market: scaleMarket,
    leverage: 10,
    marginMode: "cross",
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    accountReadState: { status: "unavailable" },
    mid: "78525",
    mark: "78525",
    feeRates: { makerRate: "0.00015", takerRate: "0.00045" },
  });
}

async function renderScaleConfirmation(resolved: ReturnType<typeof resolveScaleTicket>) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <ConfirmSheet
        market={scaleMarket}
        side="sell"
        fields={resolved.fields}
        verdict={resolved.sell}
        confirmation={must(resolved.sell.confirmation)}
        maxSlippageBps={800}
        isDontShowAgain={false}
        onDontShowAgainChange={() => undefined}
        isSubmitting={false}
        onConfirm={() => undefined}
        onClose={() => undefined}
      />,
    );
  });

  const row = (label: string) => {
    const matches = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === label,
    );
    expect(matches).toHaveLength(1);
    return (matches[0] as TestInstance).props.value as string;
  };
  // 订单价值现在是 Size 行的 sub（稿 L2420）；无可展示的价值时整截 sub 不渲染 ⇒ null。
  const orderValue = () => {
    const matches = renderer.container.queryAll(
      (element) => element.props.testID === "order-confirm-order-value",
    );
    return matches.length === 0 ? null : textOf(matches[0] as TestInstance);
  };

  return { renderer, row, orderValue };
}

/** 带随单 TP/SL 的限价父单跑真裁决（票面实测口径：Buy 0.0002 BTC @60000，TP 90000 / SL 50000）。 */
function resolveAttachedTpslTicket(tpsl: { tp: string; sl: string }) {
  return resolveOrderTicket({
    isTradingModeAuthoritative: true,
    attempted: { buy: false, sell: false },
    draft: {
      ...draft,
      side: "buy",
      tab: "limit",
      sizeInput: "0.0002",
      price: "60000",
      triggerPrice: "",
      tpsl: {
        // 两腿都空 = 未开随单 TP/SL（开了却不填会被裁决拦下，到不了确认页）。
        enabled: tpsl.tp !== "" || tpsl.sl !== "",
        tpTriggerPrice: tpsl.tp,
        slTriggerPrice: tpsl.sl,
        tpGain: "",
        slLoss: "",
        amountUnit: "%",
      },
    },
    market: scaleMarket,
    leverage: 10,
    marginMode: "cross",
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    accountReadState: { status: "unavailable" },
    mid: "78525",
    mark: "78525",
    feeRates: { makerRate: "0.00015", takerRate: "0.00045" },
  });
}

async function renderAttachedTpslConfirmation(
  resolved: ReturnType<typeof resolveAttachedTpslTicket>,
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <ConfirmSheet
        market={scaleMarket}
        side="buy"
        fields={resolved.fields}
        verdict={resolved.buy}
        confirmation={must(resolved.buy.confirmation)}
        maxSlippageBps={800}
        isDontShowAgain={false}
        onDontShowAgainChange={() => undefined}
        isSubmitting={false}
        onConfirm={() => undefined}
        onClose={() => undefined}
      />,
    );
  });
  const legValue = (kind: "tp" | "sl") =>
    renderer.container.queryAll(
      (element) => element.props.testID === `order-confirm-attached-${kind}`,
    );
  return { renderer, legValue };
}

describe("ConfirmSheet", () => {
  it("顶栏居中币对，关闭在左侧，方向标签留在正文", async () => {
    const controller = ticket();
    const onClose = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={market}
          side="buy"
          fields={controller.fields}
          verdict={controller.sell}
          confirmation={must(controller.sell.confirmation)}
          maxSlippageBps={800}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={onClose}
        />,
      );
    });

    const title = renderer.container.queryAll(
      (element) => element.props.testID === "order-confirm-title",
    );
    expect(title).toHaveLength(1);
    expect(textOf(title[0] as TestInstance)).toBe("ETH-USDC");
    expect(title[0]?.props.accessibilityRole).toBe("header");

    const close = renderer.container.queryAll(
      (element) => element.props.testID === "order-confirm-close",
    );
    expect(close).toHaveLength(1);
    expect(close[0]?.props.accessibilityLabel).toBe("Close");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "sheet-header-close"),
    ).toHaveLength(0);

    act(() => {
      (close[0] as TestInstance).props.onPress();
    });
    expect(onClose).toHaveBeenCalledOnce();

    const longTag = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "Long",
    );
    expect(longTag).toHaveLength(1);
    const header = renderer.container.queryAll(
      (element) => element.props.testID === "order-confirm-header",
    );
    expect(
      header[0]?.queryAll((element) => element.props.accessibilityLabel === "Long"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it.each([
    { name: "普通 Market Buy", side: "buy", reduceOnly: false, expectedReduceOnly: "No" },
    { name: "普通 Market Sell", side: "sell", reduceOnly: false, expectedReduceOnly: "No" },
    { name: "Long → Sell cleanup", side: "sell", reduceOnly: true, expectedReduceOnly: "Yes" },
    { name: "Short → Buy cleanup", side: "buy", reduceOnly: true, expectedReduceOnly: "Yes" },
  ] as const)(
    "$name 不出 TIF Tag（wire 为 FrontendMarket），Reduce only 为 $expectedReduceOnly",
    async ({ side, reduceOnly, expectedReduceOnly }) => {
      const controller = ticket();
      const confirmation = {
        ...confirmationOf(controller),
        tif: null,
        reduceOnly,
      } satisfies OrderConfirmation;
      const fields = {
        ...controller.fields,
        side,
        tab: "market",
        reduceOnly,
        capabilities: {
          ...controller.fields.capabilities,
          needsTriggerPrice: false,
          trigger: null,
        },
      } satisfies PerpsOrderTicketFields;

      const { renderer, hasRow, row, tifTag } = await renderConfirmationMetadata({
        side,
        fields,
        verdict: controller.sell,
        confirmation,
      });

      // TIF 从独立行改成头部 Tag（稿 L2401-2411 的抬头三档）；市价单 wire 恒 FrontendMarket，
      // 已由类型 Tag「Market」表达，不再印 TIF Tag（SIGLA-1029）。
      expect(tifTag()).toBeNull();
      // 只减仓只在为真时出现：「否」是默认值，不占确认页的行。
      expect(hasRow("Reduce only")).toBe(expectedReduceOnly === "Yes");
      if (expectedReduceOnly === "Yes") expect(row("Reduce only")).toBe("Yes");
      await act(async () => renderer.unmount());
    },
  );

  it.each([
    {
      name: "Limit GTC",
      tab: "limit",
      tif: "Gtc",
      reduceOnly: false,
      expectedTif: "GTC",
      expectedReduceOnly: "No",
    },
    {
      name: "Limit IOC",
      tab: "limit",
      tif: "Ioc",
      reduceOnly: true,
      expectedTif: "IOC",
      expectedReduceOnly: "Yes",
    },
    {
      name: "Limit ALO",
      tab: "limit",
      tif: "Alo",
      reduceOnly: false,
      expectedTif: "ALO",
      expectedReduceOnly: "No",
    },
    {
      name: "Scale GTC",
      tab: "scale",
      tif: "Gtc",
      reduceOnly: false,
      expectedTif: "GTC",
      expectedReduceOnly: "No",
    },
    {
      name: "Scale ALO",
      tab: "scale",
      tif: "Alo",
      reduceOnly: true,
      expectedTif: "ALO",
      expectedReduceOnly: "Yes",
    },
    {
      name: "Trigger",
      tab: "stopMarket",
      tif: null,
      reduceOnly: false,
      expectedTif: null,
      expectedReduceOnly: "No",
    },
    {
      name: "TWAP",
      tab: "twap",
      tif: null,
      reduceOnly: true,
      expectedTif: null,
      expectedReduceOnly: "Yes",
    },
  ] as const)(
    "$name 显示最终 intent 的 TIF 与 Reduce Only",
    async ({ tab, tif, reduceOnly, expectedTif, expectedReduceOnly }) => {
      const controller = ticket();
      const confirmation = {
        ...confirmationOf(controller),
        tif,
        reduceOnly,
      } satisfies OrderConfirmation;
      const fields = {
        ...controller.fields,
        tab,
        reduceOnly,
        capabilities: {
          ...controller.fields.capabilities,
          needsLimitPrice: tab === "limit",
          needsTriggerPrice: tab === "stopMarket",
          isScale: tab === "scale",
          isTwap: tab === "twap",
          trigger: tab === "stopMarket" ? controller.fields.capabilities.trigger : null,
        },
      } satisfies PerpsOrderTicketFields;

      const { renderer, hasRow, row, tifTag } = await renderConfirmationMetadata({
        side: "sell",
        fields,
        verdict: controller.sell,
        confirmation,
      });

      // 无母单 TIF 的两档（trigger / TWAP）不出 Tag——比印一句「Not applicable」更干净，也与稿一致。
      expect(tifTag()).toBe(expectedTif);
      expect(hasRow("Reduce only")).toBe(expectedReduceOnly === "Yes");
      if (expectedReduceOnly === "Yes") expect(row("Reduce only")).toBe("Yes");
      await act(async () => renderer.unmount());
    },
  );

  // `initialMarginDelta` 是「下单后净保证金 − 现有保证金」：减仓 / 平仓为负＝释放保证金。
  // 标签必须跟着符号走，否则会印出「所需保证金 -3.68」这种既说不通又语义相反的行。
  it.each([
    { name: "加仓：占用保证金", delta: "3.68", label: "Margin Required", value: "3.68" },
    { name: "减仓：释放保证金", delta: "-3.68", label: "Margin Released", value: "3.68" },
  ] as const)("$name", async ({ delta, label, value }) => {
    const controller = ticket();
    const estimate = controller.sell.footer.orderEstimate;
    if (!estimate) throw new Error("fixture must carry an estimate");
    const verdict = {
      ...controller.sell,
      footer: {
        ...controller.sell.footer,
        orderEstimate: { ...estimate, initialMarginDelta: new BigNumber(delta) },
      },
    } satisfies PerpsSideVerdict;

    const { renderer, row } = await renderConfirmationMetadata({
      side: "sell",
      fields: controller.fields,
      verdict,
      confirmation: confirmationOf(controller),
    });

    expect(row(label)).toBe(value);
    await act(async () => renderer.unmount());
  });

  it("独立 Stop Market 展示 assessment intent 的 protection price", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const controller = ticket();
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={market}
          side="sell"
          fields={controller.fields}
          verdict={controller.sell}
          confirmation={must(controller.sell.confirmation)}
          maxSlippageBps={800}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />,
      );
    });

    const executionRow = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "Market after trigger",
    );
    expect(executionRow).toHaveLength(1);
    expect((executionRow[0] as TestInstance).props.value).toContain("2,024");
    expect((executionRow[0] as TestInstance).props.value).not.toContain("2,134");
    expect(
      renderer.container.queryAll(
        (element) => element.props.accessibilityLabel === "Shared Stop Market",
      ),
    ).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  it("普通市价单同时展示盘口估算与用户上限，两行标签与取数各自独立", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const controller = ticket();
    const marketFields = {
      ...controller.fields,
      tab: "market" as const,
      capabilities: {
        ...controller.fields.capabilities,
        needsTriggerPrice: false,
        trigger: null,
      },
    };
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={market}
          side="sell"
          fields={marketFields}
          verdict={{
            ...controller.sell,
            footer: {
              ...controller.sell.footer,
              slippage: { kind: "value", value: new BigNumber("0.0012") },
            },
          }}
          confirmation={must(controller.sell.confirmation)}
          maxSlippageBps={350}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />,
      );
    });

    const row = (label: string) => {
      const matches = renderer.container.queryAll(
        (element) => element.props.accessibilityLabel === label,
      );
      expect(matches).toHaveLength(1);
      return (matches[0] as TestInstance).props.value as string;
    };
    // 盘口估算：四位小数；用户上限：两位小数、直取设置值（不是 sell 的 70% 内部有效 cap）。
    expect(row("Est. slippage")).toBe("0.1200%");
    expect(row("Max slippage")).toBe("3.50%");
    const estSlippage = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "Est. slippage",
    )[0];
    expect(estSlippage?.props.infoHint).toBe(
      "Average execution price compared to mid price based on current order book",
    );
    const fees = renderer.container.queryAll(
      // Fees 的 label 现在是「文案 + 小字费率档」复合节点，只能按 testID 取。
      (element) => element.props.testID === "order-confirm-fee",
    )[0];
    expect(String(fees?.props.infoHint)).toContain("Taker orders pay a");
    expect(String(fees?.props.infoHint)).toContain("Maker orders pay a");

    await act(async () => renderer.unmount());
  });

  it("非市价单不渲染任何滑点行（限价 / 条件单不吃当前盘口，也不受用户上限影响）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const controller = ticket();
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={market}
          side="sell"
          fields={controller.fields}
          verdict={controller.sell}
          confirmation={must(controller.sell.confirmation)}
          maxSlippageBps={350}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />,
      );
    });

    for (const label of ["Est. slippage", "Max slippage"]) {
      expect(
        renderer.container.queryAll((element) => element.props.accessibilityLabel === label),
      ).toHaveLength(0);
    }

    await act(async () => renderer.unmount());
  });
  it("「不再提示」行与注入值同步，勾上即刻派发正向的 true（取反归容器做）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const controller = ticket();
    const onDontShowAgainChange = vi.fn();
    const renderRow = async (isDontShowAgain: boolean) => {
      await act(async () => {
        renderer.render(
          <ConfirmSheet
            market={market}
            side="sell"
            fields={controller.fields}
            verdict={controller.sell}
            confirmation={must(controller.sell.confirmation)}
            maxSlippageBps={800}
            isDontShowAgain={isDontShowAgain}
            onDontShowAgainChange={onDontShowAgainChange}
            isSubmitting={false}
            onConfirm={() => undefined}
            onClose={() => undefined}
          />,
        );
      });
      const matches = renderer.container.queryAll(
        (element) => element.props.testID === "dont-show-again-checkbox",
      );
      expect(matches).toHaveLength(1);
      return matches[0] as TestInstance;
    };

    const off = await renderRow(false);
    expect(off.props.accessibilityState).toEqual({ checked: false });
    expect(off.props.accessibilityLabel).toBe("Don't show this again");
    await act(async () => off.props.onPress());
    expect(onDontShowAgainChange).toHaveBeenCalledExactlyOnceWith(true);

    // 关掉确认后重开确认页（人为把设置改回来那条路）：行显示为已勾，取消勾选派发 false。
    onDontShowAgainChange.mockReset();
    const on = await renderRow(true);
    expect(on.props.accessibilityState).toEqual({ checked: true });
    await act(async () => on.props.onPress());
    expect(onDontShowAgainChange).toHaveBeenCalledExactlyOnceWith(false);

    await act(async () => renderer.unmount());
  });
  // crossing 激进限价的强制风险披露（SIGLA-492）——壳只消费 domain 投影 `aggressiveLimitPriceSide`，
  // 3% 阈值 / ALO 豁免 / 无 BBO 降级的判据由 contexts/perps 的 orderConfirmationSummary 契约测试守。
  it.each([
    { name: "GTC Buy 穿 ask", side: "buy", tif: "Gtc", projected: "ask", quoted: "best ask price" },
    { name: "IOC Buy 穿 ask", side: "buy", tif: "Ioc", projected: "ask", quoted: "best ask price" },
    {
      name: "GTC Sell 穿 bid",
      side: "sell",
      tif: "Gtc",
      projected: "bid",
      quoted: "best bid price",
    },
    {
      name: "IOC Sell 穿 bid",
      side: "sell",
      tif: "Ioc",
      projected: "bid",
      quoted: "best bid price",
    },
  ] as const)(
    "$name 显示方向正确的激进价与 taker 风险提示",
    async ({ side, tif, projected, quoted }) => {
      const { renderer, alerts } = await renderLimitConfirmation({
        side,
        tif,
        aggressiveLimitPriceSide: projected,
      });

      expect(alerts).toHaveLength(1);
      const alert = alerts[0] as TestInstance;
      expect(alert.props.accessibilityRole).toBe("alert");
      const text = textOf(alert);
      expect(text).toContain(
        `Warning: You are using a limit price that is 3% more aggressive than the ${quoted}.`,
      );
      expect(text).toContain("This order may fill immediately as a taker.");
      // 方向必须互斥：买单只引 ask、卖单只引 bid。
      expect(text).not.toContain(projected === "ask" ? "best bid price" : "best ask price");

      await act(async () => renderer.unmount());
    },
  );

  it.each([
    { name: "未穿阈值的 resting GTC", side: "buy", tif: "Gtc" },
    { name: "resting IOC", side: "sell", tif: "Ioc" },
    // ALO 由确认前的 hard blocker 拦截，投影恒 null——warning 分支永远进不去。
    { name: "ALO", side: "buy", tif: "Alo" },
  ] as const)("$name 不显示激进价提示", async ({ side, tif }) => {
    const { renderer, alerts } = await renderLimitConfirmation({
      side,
      tif,
      aggressiveLimitPriceSide: null,
    });

    expect(alerts).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  // Scale 确认页的金融来源（SIGLA-495）——用真 `resolveOrderTicket` 造 pending 载荷：同一次裁决
  // 同时给出阶梯真值（36.20 / 3.62）与 mark 估值（31.41 / 3.14），断言钉前者、排除后者，
  // 就是能抓住「壳读回通用 estimate」这一 mark 回退的反例。
  // 随单 TP/SL（SIGLA-497）：从草稿一路跑真裁决到确认投影，证明确认页印的方向 / 执行 / 数量
  // 与最终 `normalTpsl` 提交同源，而不是壳按 side × kind 现推。
  it("双腿父单：确认页把两条 child 各印一行（方向 / Market / 与父单同量）", async () => {
    const resolved = resolveAttachedTpslTicket({ tp: "90000", sl: "50000" });
    expect(resolved.buy.confirmation?.attachedTpsl).toHaveLength(2);

    const { renderer, legValue } = await renderAttachedTpslConfirmation(resolved);

    expect(legValue("tp")).toHaveLength(1);
    expect(legValue("sl")).toHaveLength(1);
    expect(legValue("tp")[0]?.props.value).toBe("≥ 90,000 · Market · 0.00020 BTC");
    expect(legValue("sl")[0]?.props.value).toBe("≤ 50,000 · Market · 0.00020 BTC");

    await act(async () => renderer.unmount());
  });

  it("单腿父单：只印被填的那一条", async () => {
    const { renderer, legValue } = await renderAttachedTpslConfirmation(
      resolveAttachedTpslTicket({ tp: "90000", sl: "" }),
    );

    expect(legValue("tp")).toHaveLength(1);
    expect(legValue("sl")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("无随单 TP/SL 的普通单不出任何 child 行", async () => {
    const { renderer, legValue } = await renderAttachedTpslConfirmation(
      resolveAttachedTpslTicket({ tp: "", sl: "" }),
    );

    expect(legValue("tp")).toHaveLength(0);
    expect(legValue("sl")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("Scale 确认页按逐腿阶梯给出首末腿 / Order value / Margin，不落回 mark 估值", async () => {
    const resolved = resolveScaleTicket("2");
    // 前置：mark 口径下同一笔订单是票面记录的 31.41 / 3.14，裁决必须给的是阶梯真值。
    expect(new BigNumber("0.0004").times("78525").toFixed(2)).toBe("31.41");
    expect(resolved.sell.footer.orderEstimate?.notional.toFixed(2)).toBe("36.20");

    const { renderer, row, orderValue } = await renderScaleConfirmation(resolved);

    expect(orderValue()).toBe("36.20 USDC");
    expect(orderValue()).not.toBe("31.41");
    // 数量按逐腿舍回后的实际总量，与 Order value 同一个分母。Scale / TWAP 是母单 ⇒ 标签说「总量」。
    expect(row("Total size")).toBe("0.00040 BTC");
    expect(row("Number of sub-orders")).toBe("2");
    expect(row("Start")).toBe("0.00020 BTC @ 90,000");
    expect(row("End")).toBe("0.00020 BTC @ 91,000");
    expect(row("Margin Required")).toBe("3.62");
    expect(row("Margin Required")).not.toBe("3.14");

    await act(async () => renderer.unmount());
  });

  it("确认 view model 的阶梯缺席时阶梯行塌成 —、Size 行不带订单价值", async () => {
    const resolved = resolveScaleTicket("2");
    const confirmation = must(resolved.sell.confirmation);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={scaleMarket}
          side="sell"
          fields={resolved.fields}
          verdict={resolved.sell}
          confirmation={{
            ...confirmation,
            order: { kind: "scale", ladder: null, sizeSkew: "1" },
            orderValue: undefined,
          }}
          maxSlippageBps={800}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />,
      );
    });
    const row = (label: string) =>
      renderer.container.queryAll((element) => element.props.accessibilityLabel === label)[0]?.props
        .value as string | undefined;

    expect(row("Number of sub-orders")).toBe("—");
    expect(row("Start")).toBe("—");
    expect(row("End")).toBe("—");
    // 没有可印的订单价值：Size 行干脆不带那截 sub，不印一枚孤零零的 —。
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "order-confirm-order-value",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("条件单等非限价确认页不渲染激进价提示（投影为 null）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const controller = ticket();
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={market}
          side="sell"
          fields={controller.fields}
          verdict={controller.sell}
          confirmation={must(controller.sell.confirmation)}
          maxSlippageBps={800}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />,
      );
    });

    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "order-confirm-aggressive-limit-warning",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });
  // SIGLA-496：TWAP 母单的确认页必须报出**本单预计费用金额**，通用 taker/maker 费率只是档位、
  // 回答不了「这次总量花多少」。金额取冻结的 confirmation 投影，与主表 twapPreview 同锚点同费率档。
  describe("TWAP 预估费用金额", () => {
    /** 票面对拍输入：0.002 BTC / 5m / Trigger 90000 / Max 95000 / Randomize，审计当时 mark = 90,000。 */
    function resolveTwapTicket(overrides: Partial<OrderDraft> = {}) {
      return resolveOrderTicket({
        isTradingModeAuthoritative: true,
        attempted: { buy: false, sell: false },
        draft: {
          ...draft,
          side: "buy",
          tab: "twap",
          sizeInput: "0.002",
          triggerPrice: "",
          twapRunningMinutes: "5",
          twapRandomize: true,
          twapAdvancedEnabled: true,
          twapTriggerPrice: "90000",
          twapMaxPrice: "95000",
          ...overrides,
        },
        market: scaleMarket,
        leverage: 10,
        marginMode: "cross",
        maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
        accountReadState: { status: "unavailable" },
        mid: "90000",
        mark: "90000",
        feeRates: { makerRate: "0.00015", takerRate: "0.00045" },
      });
    }

    async function renderTwapConfirmation(resolved: ReturnType<typeof resolveTwapTicket>) {
      const renderer = createRoot({ textComponentTypes: ["Text"] });
      await act(async () => {
        renderer.render(
          <ConfirmSheet
            market={scaleMarket}
            side="buy"
            fields={resolved.fields}
            verdict={resolved.buy}
            confirmation={must(resolved.buy.confirmation)}
            maxSlippageBps={800}
            isDontShowAgain={false}
            onDontShowAgainChange={() => undefined}
            isSubmitting={false}
            onConfirm={() => undefined}
            onClose={() => undefined}
          />,
        );
      });
      const value = (testID: string) => {
        const matches = renderer.container.queryAll((element) => element.props.testID === testID);
        expect(matches).toHaveLength(1);
        return (matches[0] as TestInstance).props.value as string;
      };
      const row = (label: string) => {
        const matches = renderer.container.queryAll(
          (element) => element.props.accessibilityLabel === label,
        );
        expect(matches).toHaveLength(1);
        return (matches[0] as TestInstance).props.value as string;
      };
      return { renderer, value, row };
    }

    it("印本单金额，费率档行并存不互相顶替", async () => {
      const resolved = resolveTwapTicket();
      const { renderer, value } = await renderTwapConfirmation(resolved);

      // 0.002 × 90,000 × 0.00045 = 0.081 USDC。确认页是唯一还印金额的面——主表摘要已随官方
      // 口径改印费率档（`twapPreview` 不再带 `estimatedFee`），两处不再有可对拍的同一个数。
      // TWAP 不再单开一行：金额落在稿的费用分区那一行，费率档降级成同一行标签里的小字。
      expect(value("order-confirm-fee")).toBe("0.08 USDC");

      await act(async () => renderer.unmount());
    });

    it("费率档未到时印 —，不把缺数据伪造成 0.00", async () => {
      const resolved = resolveOrderTicket({
        isTradingModeAuthoritative: true,
        attempted: { buy: false, sell: false },
        draft: {
          ...draft,
          side: "buy",
          tab: "twap",
          sizeInput: "0.002",
          triggerPrice: "",
          twapRunningMinutes: "5",
        },
        market: scaleMarket,
        leverage: 10,
        marginMode: "cross",
        maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
        accountReadState: { status: "unavailable" },
        mid: "90000",
        mark: "90000",
      });
      const { renderer, value } = await renderTwapConfirmation(resolved);

      expect(value("order-confirm-fee")).toBe("—");

      await act(async () => renderer.unmount());
    });

    it("费用行不是 TWAP 专属：任何类型都印本单金额", async () => {
      const controller = ticket();
      const { renderer } = await renderConfirmationMetadata({
        side: "sell",
        fields: controller.fields,
        verdict: controller.sell,
        confirmation: confirmationOf(controller),
      });

      expect(
        renderer.container.queryAll((element) => element.props.testID === "order-confirm-fee"),
      ).toHaveLength(1);

      await act(async () => renderer.unmount());
    });
  });
});

describe("ConfirmSheet Chase（SIGLA-494）", () => {
  async function renderChaseConfirmation(chase: {
    readonly boundaryPrice: string | null;
    readonly reduceOnly: boolean;
  }) {
    const controller = ticket();
    const renderer = createRoot({ textComponentTypes: ["Text", "Trans"] });
    await act(async () => {
      renderer.render(
        <ConfirmSheet
          market={market}
          side="buy"
          fields={{ ...controller.fields, tab: "chase" } satisfies PerpsOrderTicketFields}
          verdict={controller.buy}
          confirmation={{
            ...confirmationOf(controller),
            side: "buy",
            order: { kind: "chase", boundaryPrice: chase.boundaryPrice },
            reduceOnly: chase.reduceOnly,
            fee: { tier: "maker", rate: undefined, estimated: undefined },
          }}
          maxSlippageBps={DEFAULT_MAX_SLIPPAGE_BPS}
          isDontShowAgain={false}
          onDontShowAgainChange={() => undefined}
          isSubmitting={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />,
      );
    });
    const value = (testID: string) => {
      const matches = renderer.container.queryAll((element) => element.props.testID === testID);
      expect(matches).toHaveLength(1);
      return (matches[0] as TestInstance).props.value as string;
    };
    const has = (testID: string) =>
      renderer.container.queryAll((element) => element.props.testID === testID).length > 0;
    // 「只减仓」行的 testID 挂在外层 View 上（既有 flow 锚点），值在内层 Row，故按标签取。
    const labelled = (label: string) => {
      const matches = renderer.container.queryAll(
        (element) => element.props.accessibilityLabel === label,
      );
      expect(matches).toHaveLength(1);
      return (matches[0] as TestInstance).props.value as string;
    };
    return { renderer, value, has, labelled };
  }

  it("摊开 Chase 价格语义、冻结的最大追价距离与只减仓", async () => {
    const { value, labelled } = await renderChaseConfirmation({
      boundaryPrice: "2410.5",
      reduceOnly: true,
    });
    expect(value("chase-confirm-price")).toBe("Chase");
    // 计价币种降成 sub（稿 L2450），值本身只剩价。
    expect(value("chase-confirm-max-distance")).toBe("2,410.5");
    expect(labelled("Reduce only")).toBe("Yes");
  });

  it("未设边界时说「无上限」，不印 0 也不印 `--`", async () => {
    const { value, has } = await renderChaseConfirmation({
      boundaryPrice: null,
      reduceOnly: false,
    });
    expect(value("chase-confirm-max-distance")).toBe("No limit");
    // 只减仓为假 ⇒ 这一行整行不出（稿只在为真时给这一行）。
    expect(has("order-confirm-reduce-only")).toBe(false);
  });

  it("不出 Time in force（每条追价腿各是一张新 ALO，没有母单 TIF）", async () => {
    const { has } = await renderChaseConfirmation({ boundaryPrice: null, reduceOnly: false });
    expect(has("order-confirm-time-in-force")).toBe(false);
  });

  it("签名前出生命周期风险披露（含活跃席位计数）", async () => {
    const { has } = await renderChaseConfirmation({ boundaryPrice: null, reduceOnly: false });
    expect(has("chase-confirm-lifecycle-note")).toBe(true);
    expect(has("chase-active-count")).toBe(true);
  });
});

type PerpsOrderTicketController = Omit<PerpsOrderTicketSnapshot, "isPending"> &
  Pick<PerpsControllerHandle, "dispatch" | "submit" | "runtime">;

describe("ConfirmSheet price 门方向（SIGLA-746 / ADR-0134 决策 1）", () => {
  // 限价 / 触发价会被原样签掉：内核在 vars 里按 side 量化（`orderDraftVars` 的 `roundToValidTick`），
  // 确认 view model 携带的就是那个数，壳只做千分位，不再自己走「协议量化」门。
  it("限价行只印确认 view model 的签署价", async () => {
    const controller = ticket();
    const { renderer, row } = await renderConfirmationMetadata({
      side: "buy",
      fields: controller.fields,
      verdict: controller.sell,
      confirmation: {
        ...confirmationOf(controller),
        tif: "Gtc",
        order: { kind: "limit", price: "2450.1" },
      },
    });
    expect(row("Limit price")).toBe("2,450.1");
    await act(async () => renderer.unmount());
  });

  it("触发价行只印确认 view model 的签署价", async () => {
    const controller = ticket();
    const { renderer, row } = await renderConfirmationMetadata({
      side: "sell",
      fields: controller.fields,
      verdict: controller.sell,
      confirmation: {
        ...confirmationOf(controller),
        order: {
          kind: "trigger",
          tpsl: "sl",
          isMarket: true,
          triggerPrice: "2450.2",
          triggerAbove: false,
          executionPrice: "2024",
        },
      },
    });
    expect(row("Trigger price")).toBe("2,450.2");
    await act(async () => renderer.unmount());
  });

  // 预估强平价是协议算给我们的只读镜像（ADR-0134 决策 1 已判），方向恒 HALF_UP、不随 side 变。
  it("预估强平价走镜像门：半位样本向上、买卖两侧同值", async () => {
    const controller = ticket();
    const withLiq: PerpsSideVerdict = {
      ...controller.sell,
      footer: {
        ...controller.sell.footer,
        liquidationPrice: { kind: "value", value: new BigNumber("2450.15") },
      },
    };
    for (const side of ["buy", "sell"] as const) {
      const { renderer, row } = await renderConfirmationMetadata({
        side,
        fields: { ...controller.fields, side },
        verdict: withLiq,
        confirmation: confirmationOf(controller),
      });
      expect(row("Est. Liquidation Price")).toBe("2,450.2");
      await act(async () => renderer.unmount());
    }
  });
});
