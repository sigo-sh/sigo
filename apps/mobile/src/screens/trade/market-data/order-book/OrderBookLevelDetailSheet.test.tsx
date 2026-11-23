import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { OrderBookLevelDetailSheet } from "./OrderBookLevelDetailSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { message?: string }) => message ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    ...(await vi.importActual("../../../../ui/primitives/row/Row")),
    SheetHeader: "SheetHeader",
    Button: ({
      children,
      onPress,
      testID,
    }: {
      children: ReactNode;
      onPress: () => void;
      testID: string;
    }) =>
      React.createElement(
        "Pressable",
        { onPress, testID },
        typeof children === "string" ? React.createElement("Text", {}, children) : children,
      ),
  };
});

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("OrderBookLevelDetailSheet", () => {
  it("发布 Distance、VWAP、累计 base、累计 quote 四项并可关闭", async () => {
    const onClose = vi.fn();
    const onFillTotal = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <OrderBookLevelDetailSheet
          baseCoin="ETH"
          quoteCoin="USDC"
          averagePrice="98.5"
          cumulativeBase="4.0000"
          cumulativeQuote="394"
          distanceFromMid="1.5000%"
          onClose={onClose}
          onFillTotal={onFillTotal}
        />,
      ),
    );

    expect(getByTestId(renderer.container, "order-book-detail-distance").children).toEqual([
      "1.5000%",
    ]);
    expect(getByTestId(renderer.container, "order-book-detail-average-price").children).toEqual([
      "98.5",
    ]);
    expect(getByTestId(renderer.container, "order-book-detail-cumulative-base").children).toEqual([
      "4.0000",
    ]);
    expect(getByTestId(renderer.container, "order-book-detail-cumulative-quote").children).toEqual([
      "394",
    ]);

    act(() => getByTestId(renderer.container, "order-book-detail-fill-total").props.onPress());
    expect(onFillTotal).toHaveBeenCalledOnce();
    act(() => getByTestId(renderer.container, "order-book-detail-close").props.onPress());
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
