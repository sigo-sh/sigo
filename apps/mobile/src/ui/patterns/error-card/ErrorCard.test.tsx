import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ErrorCard } from "./ErrorCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#TEXT3", foreground: "#FOREGROUND" }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { message?: string; id: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestId(renderer: Root, testID: string): TestInstance | undefined {
  return renderer.container.queryAll((element) => element.props.testID === testID)[0];
}

function texts(renderer: Root): TestInstance[] {
  return renderer.container.queryAll((element) => element.type === "Text");
}

describe("ErrorCard", () => {
  it("说明句按 assertive alert 播报，提示语在下，重试派生 `${testID}-retry`", () => {
    const onRetry = vi.fn();
    const renderer = render(
      <ErrorCard
        testID="history-orders-error"
        message="We couldn’t load your order history."
        hint="Check your connection and try again."
        retryLabel="Retry loading order history"
        onRetry={onRetry}
      />,
    );
    expect(byTestId(renderer, "history-orders-error")).toBeDefined();
    const [message, hint] = texts(renderer);
    expect(message?.children).toEqual(["We couldn’t load your order history."]);
    expect(message?.props.accessibilityRole).toBe("alert");
    expect(message?.props.accessibilityLiveRegion).toBe("assertive");
    expect(hint?.children).toEqual(["Check your connection and try again."]);
    const retry = byTestId(renderer, "history-orders-error-retry");
    expect(retry?.props.accessibilityLabel).toBe("Retry loading order history");
    act(() => (retry?.props.onPress as () => void)());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("不给提示语就只有说明句；在途时重试按不动", () => {
    const renderer = render(
      <ErrorCard testID="summary-error" message="Failed" onRetry={vi.fn()} isRetrying />,
    );
    expect(texts(renderer).map((text) => text.children)).toEqual([
      ["Failed"],
      ["Retrying…"],
      ["Retry"],
    ]);
    expect(byTestId(renderer, "summary-error-retry")?.props.disabled).toBe(true);
  });

  it("card 变体同样把 testID 挂在根节点", () => {
    const renderer = render(
      <ErrorCard testID="referrals-error" variant="card" message="Failed" onRetry={vi.fn()} />,
    );
    expect(byTestId(renderer, "referrals-error")).toBeDefined();
    expect(byTestId(renderer, "referrals-error-retry")).toBeDefined();
  });
});
