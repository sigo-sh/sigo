import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { OrderTypeTab } from "@sigla/perps";

import { PERPS_BASIC_ORDER_TYPES, PERPS_PRO_ORDER_TYPES } from "./orderTypeLabels";
import { OrderTypeSheetView } from "./OrderTypeSheetView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
// 源码只从 ui 入口拿 Icon：替身入口，免得真身把全部原语（reanimated 等）拖进来（SIGLA-1692）。
vi.mock("../../ui", () => ({ Icon: () => null }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0" }),
}));
vi.mock("./orderTypeLabels", () => ({
  PERPS_BASIC_ORDER_TYPES: ["market", "limit"],
  PERPS_PRO_ORDER_TYPES: [
    "stopLimit",
    "stopMarket",
    "takeLimit",
    "takeMarket",
    "scale",
    "trailingStop",
    "twap",
    "chase",
  ],
  useOrderTypeLabels: () =>
    ({
      market: "Market",
      limit: "Limit",
      stopLimit: "Stop Limit",
      stopMarket: "Stop Market",
      takeLimit: "Take Limit",
      takeMarket: "Take Market",
      scale: "Scale",
      trailingStop: "Trailing Stop",
      twap: "TWAP",
      chase: "Chase",
    }) satisfies Record<OrderTypeTab, string>,
}));

function findOne(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function render(value: OrderTypeTab, onSelect: (tab: OrderTypeTab) => void) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <OrderTypeSheetView
        value={value}
        basic={PERPS_BASIC_ORDER_TYPES}
        pro={PERPS_PRO_ORDER_TYPES}
        onSelect={onSelect}
      />,
    ),
  );
  return renderer.container;
}

const ALL_TABS: readonly OrderTypeTab[] = [
  "market",
  "limit",
  "stopLimit",
  "stopMarket",
  "takeLimit",
  "takeMarket",
  "scale",
  "trailingStop",
  "twap",
  "chase",
];

describe("OrderTypeSheetView", () => {
  it("十种订单类型全可选，Chase 与 Trailing Stop 在列（SIGLA-494 / SIGLA-814）", () => {
    const container = render("market", () => undefined);
    for (const tab of ALL_TABS) {
      expect(findOne(container, `order-type-${tab}`)).toBeDefined();
    }
  });

  it("选择 Chase 派发 selectOrderType intent", () => {
    const onSelect = vi.fn();
    const container = render("market", onSelect);
    const row = findOne(container, "order-type-chase");
    act(() => {
      (row?.props as { onPress: () => void }).onPress();
    });
    expect(onSelect).toHaveBeenCalledWith("chase");
  });

  it("只有 Chase 标注「App 内运行」——其余九种提交后由 HL 托管", () => {
    const container = render("chase", () => undefined);
    expect(findOne(container, "order-type-chase-app-resident")).toBeDefined();
    for (const tab of ALL_TABS.filter((candidate) => candidate !== "chase")) {
      expect(findOne(container, `order-type-${tab}-app-resident`)).toBeUndefined();
    }
  });
});
