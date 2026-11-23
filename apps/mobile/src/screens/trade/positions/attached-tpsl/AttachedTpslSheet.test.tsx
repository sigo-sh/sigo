// 随单 TP/SL 只读详情 sheet（SIGLA-497）：每条腿的类型 / 执行 / 触发条件 / 触发价 / 限价 / 数量
// 全取 `Order.attachedTpslLegs` 这条 published language；Market 腿不许把协议保护限价冒充用户限价。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type OrderFields } from "@sigla/perps";
import { Order, PerpMarket } from "@sigla/perps/testing";

import { AttachedTpslSheet } from "./AttachedTpslSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
function translate(descriptor: { message?: string; id?: string } | string): string {
  if (typeof descriptor === "string") return descriptor;
  return descriptor.message ?? descriptor.id ?? "";
}
vi.mock("@lingui/react", () => ({
  Trans: ({ message, children }: { message?: string; children?: ReactNode }) => message ?? children,
  useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
}));
vi.mock("../../../../ui", () => ({
  SheetHeader: "SheetHeader",
  Row: ({ label, value, testID }: { label: string; value: string; testID?: string }) =>
    createElement("Row", { accessibilityLabel: label, value, testID }),
}));

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 1,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function parentOrder(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 58948658568,
    coin: "BTC",
    side: "buy",
    limitPrice: "60000",
    size: "0.0002",
    originalSize: "0.0002",
    timestamp: 1_770_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

const TP_LEG = {
  kind: "takeProfit" as const,
  execution: "market" as const,
  triggerCondition: "Price above 90000",
  triggerPrice: "90000",
  // Market 腿的 limitPx 是 HL 的协议滑点保护价。
  limitPrice: "82800",
  size: "0.0002",
};
const SL_LEG = {
  kind: "stopLoss" as const,
  execution: "market" as const,
  triggerCondition: "Price below 50000",
  triggerPrice: "50000",
  limitPrice: "46000",
  size: "0.0002",
};

function render(order: Order) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<AttachedTpslSheet order={order} market={BTC} />));
  return renderer;
}

function rowValue(container: TestInstance, testID: string): string {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return String(matches[0]?.props.value);
}

function texts(container: TestInstance): string {
  return container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""))
    .join(" | ");
}

describe("AttachedTpslSheet", () => {
  it("双腿按 TP → SL 顺序各出一段：执行 / 触发条件 / 触发价 / 数量", async () => {
    // entity 就地排序（TP 在前），故这里刻意逆序传入。
    const renderer = render(parentOrder({ attachedTpslLegs: [SL_LEG, TP_LEG] }));

    const rendered = texts(renderer.container);
    expect(rendered.indexOf("Take Profit")).toBeLessThan(rendered.indexOf("Stop Loss"));
    expect(rowValue(renderer.container, "attached-leg-takeProfit-execution")).toBe("Market");
    expect(rowValue(renderer.container, "attached-leg-takeProfit-condition")).toBe(
      "Price above 90000",
    );
    expect(rowValue(renderer.container, "attached-leg-takeProfit-trigger")).toBe("90,000");
    expect(rowValue(renderer.container, "attached-leg-takeProfit-size")).toBe("0.00020 BTC");
    expect(rowValue(renderer.container, "attached-leg-stopLoss-trigger")).toBe("50,000");

    await act(async () => renderer.unmount());
  });

  it("Market 腿不出限价行（协议保护价不是用户限价）", async () => {
    const renderer = render(parentOrder({ attachedTpslLegs: [TP_LEG] }));

    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "attached-leg-takeProfit-limit",
      ),
    ).toHaveLength(0);
    expect(texts(renderer.container)).not.toContain("82,800");

    await act(async () => renderer.unmount());
  });

  it("Limit 腿出真实限价", async () => {
    const renderer = render(
      parentOrder({
        attachedTpslLegs: [{ ...TP_LEG, execution: "limit", limitPrice: "89500" }],
      }),
    );

    expect(rowValue(renderer.container, "attached-leg-takeProfit-execution")).toBe("Limit");
    expect(rowValue(renderer.container, "attached-leg-takeProfit-limit")).toBe("89,500");

    await act(async () => renderer.unmount());
  });

  it("单腿只出那一腿", async () => {
    const renderer = render(parentOrder({ attachedTpslLegs: [SL_LEG] }));

    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "attached-leg-takeProfit-trigger",
      ),
    ).toHaveLength(0);
    expect(rowValue(renderer.container, "attached-leg-stopLoss-condition")).toBe(
      "Price below 50000",
    );

    await act(async () => renderer.unmount());
  });

  it("父单摘要：类型 / 方向 / 原始数量 / 价格", async () => {
    const renderer = render(parentOrder({ attachedTpslLegs: [TP_LEG, SL_LEG] }));

    expect(rowValue(renderer.container, "attached-parent-type")).toBe("Limit");
    expect(rowValue(renderer.container, "attached-parent-direction")).toBe("Long");
    expect(rowValue(renderer.container, "attached-parent-size")).toBe("0.00020 BTC");
    expect(rowValue(renderer.container, "attached-parent-price")).toBe("60,000");

    await act(async () => renderer.unmount());
  });

  it("TP+SL：完全成交后挂出，一腿成交撤另一腿", async () => {
    const renderer = render(parentOrder({ attachedTpslLegs: [TP_LEG, SL_LEG] }));

    const rendered = texts(renderer.container);
    expect(rendered).toContain("completely filled");
    expect(rendered).toContain("the other is canceled");

    await act(async () => renderer.unmount());
  });

  it.each([
    { leg: TP_LEG, word: "Take Profit" },
    { leg: SL_LEG, word: "Stop Loss" },
  ])("仅 $word：只说挂出该腿，没有 OCO 句", async ({ leg, word }) => {
    const renderer = render(parentOrder({ attachedTpslLegs: [leg] }));

    const rendered = texts(renderer.container);
    expect(rendered).toContain(`the ${word} below will be placed`);
    expect(rendered).not.toContain("canceled");

    await act(async () => renderer.unmount());
  });
});
