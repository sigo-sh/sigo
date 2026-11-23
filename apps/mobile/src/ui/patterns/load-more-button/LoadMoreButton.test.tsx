import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { LoadMoreButton } from "./LoadMoreButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message, values }: { message: string; values: Record<string, unknown> }): ReactNode =>
    message.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}));

function textContent(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

describe("LoadMoreButton", () => {
  it("文案带剩余条数，点按回调", async () => {
    const onPress = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LoadMoreButton remaining={25} onPress={onPress} testID="more" />),
    );

    const button = renderer.container.queryAll((element) => element.props.testID === "more");
    expect(button).toHaveLength(1);
    expect(textContent(button[0] as TestInstance)).toBe("Load more · 25 remaining");
    await act(async () => (button[0]?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("剩余 0 时不渲染", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LoadMoreButton remaining={0} onPress={vi.fn()} testID="more" />),
    );

    expect(renderer.container.queryAll((element) => element.props.testID === "more")).toHaveLength(
      0,
    );
    await act(async () => renderer.unmount());
  });
});
