import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type PerpsOrderTicketFields } from "@sigla/perps";
import { PerpMarket, Position } from "@sigla/perps/testing";

import { CurrentPositionRow } from "./CurrentPositionRow";

type PerpsPositionReadState = PerpsOrderTicketFields["positionReadState"];

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View", Pressable: "Pressable" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/row/Row")),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  // 宏把 `t\`Long\`` 编译成 `_({ message })`：替身的 `_` 直接印源文本，让 `Long` / `Short` 在值里可断言。
  useLingui: () => ({
    _: (message: string | { message?: string; id?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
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

function position(signedSize: string): Position {
  return new Position({
    coin: market.coin,
    signedSize,
    entryPrice: "2500",
    leverage: 10,
    marginMode: "cross",
  });
}

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function textOf(instance: TestInstance): string {
  return instance.children.filter((child): child is string => typeof child === "string").join("");
}

function renderRow(state: PerpsPositionReadState) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<CurrentPositionRow state={state} />));
  return renderer;
}

describe("CurrentPositionRow", () => {
  it.each([
    ["0.0558", "0.0558 ETH Long", "text-long"],
    ["-0.0558", "0.0558 ETH Short", "text-short"],
  ] as const)(
    "signedSize=%s 印绝对量 + 方向词（不印 szi 符号）与方向 tone",
    (signedSize, value, tone) => {
      const renderer = renderRow({ status: "loaded", market, position: position(signedSize) });
      const row = findByTestId(renderer.container, "order-current-position");
      const valueNode = findByTestId(renderer.container, "order-current-position-value");

      expect(
        row.queryAll((element) => element.type === "Text").map((element) => textOf(element)),
      ).toContain("Current Position");
      expect(textOf(valueNode)).toBe(value);
      // 负号是 HL wire 约定，不进 UI（SIGLA-599）。
      expect(textOf(valueNode)).not.toContain("-");
      expect(valueNode.props.className).toContain(tone);
      expect(row.queryAll((element) => element.type === "Pressable")).toHaveLength(0);

      act(() => renderer.unmount());
    },
  );

  it("loaded-empty 显示精度化零值与中性色，不带方向词", () => {
    const renderer = renderRow({ status: "loaded", market, position: undefined });
    const valueNode = findByTestId(renderer.container, "order-current-position-value");

    expect(textOf(valueNode)).toBe("0.0000 ETH");
    expect(valueNode.props.className).toContain("text-foreground");

    act(() => renderer.unmount());
  });

  it.each(["loading", "error", "unavailable"] as const)("%s 显示稳定占位且不伪造零仓", (status) => {
    const renderer = renderRow({ status, market });
    const valueNode = findByTestId(renderer.container, "order-current-position-value");

    expect(textOf(valueNode)).toBe("--");
    expect(textOf(valueNode)).not.toContain("0.0000 ETH");
    expect(valueNode.props.className).toContain("text-text-3");

    act(() => renderer.unmount());
  });
});
