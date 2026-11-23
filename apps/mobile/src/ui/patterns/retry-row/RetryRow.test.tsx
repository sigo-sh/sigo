import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { RetryRow } from "./RetryRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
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

describe("RetryRow", () => {
  it("点按触发 onRetry，testID 与具名读屏名落在按钮上", () => {
    const onRetry = vi.fn();
    const renderer = render(
      <RetryRow
        testID="orders-retry"
        accessibilityLabel="Retry loading orders"
        onRetry={onRetry}
      />,
    );
    const button = byTestId(renderer, "orders-retry");
    expect(button?.props.accessibilityRole).toBe("button");
    expect(button?.props.accessibilityLabel).toBe("Retry loading orders");
    act(() => (button?.props.onPress as () => void)());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(byTestId(renderer, "orders-retry-status")).toBeUndefined();
  });

  it("在途：按钮 disabled（单飞），另起一条 polite live region 播报", () => {
    const renderer = render(<RetryRow testID="orders-retry" isRetrying onRetry={vi.fn()} />);
    const button = byTestId(renderer, "orders-retry");
    expect(button?.props.disabled).toBe(true);
    expect(button?.props.accessibilityState).toMatchObject({ disabled: true });
    const status = byTestId(renderer, "orders-retry-status");
    expect(status?.props.accessibilityLiveRegion).toBe("polite");
    expect(status?.children).toEqual(["Retrying…"]);
  });
});
