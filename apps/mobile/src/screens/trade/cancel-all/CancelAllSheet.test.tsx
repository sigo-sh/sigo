// 全部撤单确认列表的行内价格口径（SIGLA-493）：与挂单卡同吃 `Order.executionPrice`。
// 这一行无标签、紧贴数量，用户会当成「这单的价格」读——若退回 `displayPrice`（= triggerPx），
// 同一笔 Stop Limit 会在卡片显示 50,000、在本列表显示 90,000，两屏自相矛盾。
// 投影自 SIGLA-513 起移到 `cancelAllRowsFromOpenOrders`（列表要同时列现货 / Outcomes 的挂单），
// 故本用例经该纯函数驱动 body——被测判据不变。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type OrderFields } from "@sigla/perps";
import { Order, PerpMarket } from "@sigla/perps/testing";
import type { AccountOpenOrderRow } from "@sigla/portfolio";

import { cancelAllRowsFromOpenOrders } from "./cancelAllRows";
import { CancelAllSheet } from "./CancelAllSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ height: 800, width: 390 }),
}));
function translate(descriptor: { message?: string; id?: string } | string): string {
  if (typeof descriptor === "string") return descriptor;
  return descriptor.message ?? descriptor.id ?? "";
}
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../ui", () => ({ Button: "Button", Coin: "Coin", Tag: "Tag" }));

/** 把永续挂单包成账户级挂单行（投影的入参形状）。 */
function perpRow(value: Order): AccountOpenOrderRow {
  return {
    type: "perps",
    side: value.side,
    marketKey: `perp:${value.coin}`,
    marketLabel: BTC.displayName,
    market: BTC,
    order: value,
  };
}

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 1,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function order(overrides: Partial<OrderFields>): Order {
  return new Order({
    oid: 1,
    coin: "BTC",
    side: "buy",
    limitPrice: "60000",
    size: "0.001",
    originalSize: "0.001",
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

/** trigger ≠ limit 反例：真实 limit 50000、trigger 90000。 */
function triggerOrder(oid: number, orderType: string): Order {
  return order({
    oid,
    orderType,
    triggerCondition: "Price above 90000",
    triggerPrice: "90000",
    limitPrice: "50000",
    tif: null,
  });
}

function priceText(container: TestInstance, oid: number): string {
  const matches = container.queryAll(
    (element) => element.props.testID === `cancel-all-price-${String(oid)}`,
  );
  expect(matches).toHaveLength(1);
  const node = matches[0];
  if (node === undefined) throw new Error(`Missing price line: ${String(oid)}`);
  return String(node.props.children);
}

describe("CancelAllSheet 行内价格口径（SIGLA-493）", () => {
  it("Stop Limit 显示真实 limit、Stop Market 显示 Market、普通 Limit 不回归", () => {
    const rows = cancelAllRowsFromOpenOrders(
      [
        perpRow(triggerOrder(11, "Stop Limit")),
        perpRow(triggerOrder(12, "Stop Market")),
        perpRow(triggerOrder(13, "Take Profit Limit")),
        perpRow(triggerOrder(14, "Take Profit Market")),
        perpRow(order({ oid: 15 })),
      ],
      { market: "Market", closePosition: "Close Position" },
    );
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    act(() => {
      renderer.render(
        <CancelAllSheet rows={rows} isSubmitting={false} onConfirm={() => undefined} />,
      );
    });

    expect(priceText(renderer.container, 11)).toBe("50,000");
    expect(priceText(renderer.container, 12)).toBe("Market");
    expect(priceText(renderer.container, 13)).toBe("50,000");
    expect(priceText(renderer.container, 14)).toBe("Market");
    expect(priceText(renderer.container, 15)).toBe("60,000");
    act(() => renderer.unmount());
  });
});
