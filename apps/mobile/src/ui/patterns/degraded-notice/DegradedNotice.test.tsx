import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { DegradedNotice } from "./DegradedNotice";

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

describe("DegradedNotice", () => {
  it("说明句 polite alert（不打断旧内容的阅读），带重试", () => {
    const onRetry = vi.fn();
    const renderer = render(
      <DegradedNotice
        testID="history-orders-degraded"
        message="Couldn’t refresh."
        onRetry={onRetry}
        retryLabel="Retry loading order history"
      />,
    );
    const message = renderer.container.queryAll((element) => element.type === "Text")[0];
    expect(message?.children).toEqual(["Couldn’t refresh."]);
    expect(message?.props.accessibilityRole).toBe("alert");
    expect(message?.props.accessibilityLiveRegion).toBe("polite");
    const retry = byTestId(renderer, "history-orders-degraded-retry");
    expect(retry?.props.accessibilityLabel).toBe("Retry loading order history");
    act(() => (retry?.props.onPress as () => void)());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("不传 onRetry 即无重试（非瞬时不可用）", () => {
    const renderer = render(<DegradedNotice testID="join-degraded" message="Unavailable" />);
    expect(byTestId(renderer, "join-degraded")).toBeDefined();
    expect(byTestId(renderer, "join-degraded-retry")).toBeUndefined();
  });

  it("重试在途：按钮按不动并播报", () => {
    const renderer = render(
      <DegradedNotice testID="summary" message="Stale" onRetry={vi.fn()} isRetrying />,
    );
    expect(byTestId(renderer, "summary-retry")?.props.disabled).toBe(true);
    expect(byTestId(renderer, "summary-retry-status")).toBeDefined();
  });
});
