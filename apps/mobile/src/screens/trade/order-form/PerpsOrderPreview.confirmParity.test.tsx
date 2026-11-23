// 下单摘要 × 确认 sheet 的预估金额同口径（SIGLA-1093）。
//
// Margin Required / Order Value 是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门 HALF_UP（ADR-0132 Addendum），
// 与官方逐位一致（官方实测 SOL 1 @ 118.95 / 10x → 11.90）。摘要（`summary/`）与确认 sheet（`confirm/`）
// 是兄弟面，同一笔草稿两处同名值必须逐位相同——断言住两者的最近共同祖先。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type OrderConfirmation } from "@sigla/perps";
import { PerpMarket, resolveOrderTicket, type OrderDraft } from "@sigla/perps/testing";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { ConfirmSheet } from "./confirm/ConfirmSheet";
import { PerpsOrderSummary } from "./summary/PerpsOrderSummary";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 摘要经真 `useOrderTicketSelection` 读 ticket controller：替身 controller 的快照就是一份真裁决，
// 让两面吃同一份投影。
const summaryTicket = vi.hoisted(() => ({ view: undefined as unknown }));
vi.mock("../PerpsOrderTicketContext", () => ({
  usePerpsOrderTicketContext: () => ({
    display: { getSnapshot: () => summaryTicket.view, subscribe: () => () => undefined },
  }),
  usePerpsOrderFields: () => (summaryTicket.view as { fields: unknown }).fields,
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  // macro 把 <Trans>文案</Trans> 编译成 `message` prop，替身印 `message` 才能断言文案。
  Trans: ({ message, children }: { message?: string; children?: ReactNode }) => message ?? children,
  useLingui: () => {
    const translate = (message: string | { message?: string; id?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? "");
    return { _: translate, i18n: { _: translate }, t: translate };
  },
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../orderTypeLabels", () => ({ useOrderTypeLabels: () => ({}) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/row/Row")),
  Button: () => null,
  Checkbox: () => null,
  // 指标释义 sheet 不在此断言（body 只在呈现后挂载）：原生 sheet 退化为不渲染。
  Sheet: () => null,
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  SheetHeader: () => null,
  Tag: ({ children }: { children: ReactNode }) => createElement("Text", null, children),
  Toggle: () => null,
}));

const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

const draft: OrderDraft = {
  side: "buy",
  tab: "limit",
  orderBasis: "size",
  sizeInput: "",
  valueInput: "",
  marginInput: "",
  price: "",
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

function must(confirmation: OrderConfirmation | null): OrderConfirmation {
  if (confirmation === null) throw new Error("Expected a confirmation view model");
  return confirmation;
}

function textOf(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

describe("下单摘要 × 确认 sheet 的预估金额同口径（四舍五入）", () => {
  it.each([
    // [price, size, Order Value, Margin Required]
    ["118.95", "1", "118.95 USDC", "11.90"], // 11.895：末位恰为 5 进位（FLOOR 会印 11.89）
    ["106.18", "0.1", "10.62 USDC", "1.06"], // OV 10.618 进位；margin 1.0618 <5 舍
  ])("%s × %s @ 10x", async (price, size, orderValue, margin) => {
    const resolved = resolveOrderTicket({
      attempted: { buy: false, sell: false },
      draft: { ...draft, price, sizeInput: size },
      market: sol,
      leverage: 10,
      marginMode: "cross",
      isTradingModeAuthoritative: true,
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: price,
      mark: price,
      feeRates: { makerRate: "0.00015", takerRate: "0.00045" },
    });
    summaryTicket.view = resolved;

    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <>
          <PerpsOrderSummary market={sol} />
          <ConfirmSheet
            market={sol}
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
          />
        </>,
      );
    });
    const byTestId = (testID: string) => {
      const [match] = renderer.container.queryAll((element) => element.props.testID === testID);
      if (match === undefined) throw new Error(`missing ${testID}`);
      return match as TestInstance;
    };

    expect(textOf(byTestId("order-summary-margin-required"))).toBe(`${margin} USDC`);
    expect(textOf(byTestId("order-confirm-margin"))).toBe(`${margin} USDC`);
    expect(textOf(byTestId("order-confirm-order-value")).trim()).toBe(orderValue);

    await act(async () => renderer.unmount());
  });
});
