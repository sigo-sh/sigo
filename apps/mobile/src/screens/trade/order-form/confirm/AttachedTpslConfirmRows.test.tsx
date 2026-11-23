import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type OrderConfirmationAttachedLeg } from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";

import { AttachedTpslConfirmRows } from "./AttachedTpslConfirmRows";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => ({
  Trans: ({ message, children }: { message?: string; children?: ReactNode }) => message ?? children,
  useLingui: () => {
    const translate = (message: string | { message?: string; id?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? "");
    return { _: translate, i18n: { _: translate }, t: translate };
  },
}));
vi.mock("../../../../ui", () => ({
  Row: ({ label, value, testID }: { label: string; value: string; testID?: string }) =>
    createElement("Row", { accessibilityLabel: label, value, testID }),
}));

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

const TP_MARKET: OrderConfirmationAttachedLeg = {
  kind: "tp",
  execution: "market",
  triggerAbove: true,
  triggerPrice: "90000",
  limitPrice: null,
  size: "0.0002",
};
const SL_MARKET: OrderConfirmationAttachedLeg = {
  kind: "sl",
  execution: "market",
  triggerAbove: false,
  triggerPrice: "50000",
  limitPrice: null,
  size: "0.0002",
};

function render(legs: ReadonlyArray<OrderConfirmationAttachedLeg>) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<AttachedTpslConfirmRows market={market} legs={legs} />));
  return renderer;
}

function rowValue(container: TestInstance, testID: string): string {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return String(matches[0]?.props.value);
}

describe("AttachedTpslConfirmRows", () => {
  it("双腿：各印触发方向 / 触发价 / 执行方式 / 子单数量", async () => {
    const renderer = render([TP_MARKET, SL_MARKET]);

    expect(rowValue(renderer.container, "order-confirm-attached-tp")).toBe(
      "≥ 90,000 · Market · 0.00020 BTC",
    );
    expect(rowValue(renderer.container, "order-confirm-attached-sl")).toBe(
      "≤ 50,000 · Market · 0.00020 BTC",
    );

    await act(async () => renderer.unmount());
  });

  it("方向只认投影的 triggerAbove，不从 kind 反推", async () => {
    // 卖出父单的 TP 在下方：同一 kind="tp" 必须印 ≤。
    const renderer = render([{ ...TP_MARKET, triggerAbove: false, triggerPrice: "50000" }]);

    expect(rowValue(renderer.container, "order-confirm-attached-tp")).toBe(
      "≤ 50,000 · Market · 0.00020 BTC",
    );

    await act(async () => renderer.unmount());
  });

  it("限价腿印真实限价；市价腿不印协议保护价", async () => {
    const renderer = render([{ ...TP_MARKET, execution: "limit", limitPrice: "89500" }, SL_MARKET]);

    expect(rowValue(renderer.container, "order-confirm-attached-tp")).toBe(
      "≥ 90,000 · Limit 89,500 · 0.00020 BTC",
    );
    expect(rowValue(renderer.container, "order-confirm-attached-sl")).not.toContain("Limit");

    await act(async () => renderer.unmount());
  });

  it("无腿时整段不渲染", async () => {
    const renderer = render([]);

    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("order-confirm-attached-"),
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });
});
