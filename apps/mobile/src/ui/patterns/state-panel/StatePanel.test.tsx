import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { StatePanel } from "./StatePanel";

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

function texts(renderer: Root): TestInstance[] {
  return renderer.container.queryAll((element) => element.type === "Text");
}

describe("StatePanel", () => {
  it("纯空态：只有说明句，不播报、无重试", () => {
    const renderer = render(<StatePanel testID="vaults-empty" message="No vaults found" />);
    expect(byTestId(renderer, "vaults-empty")).toBeDefined();
    const [message] = texts(renderer);
    expect(message?.children).toEqual(["No vaults found"]);
    expect(message?.props.accessibilityRole).toBeUndefined();
    expect(message?.props.accessibilityLiveRegion).toBeUndefined();
    expect(byTestId(renderer, "vaults-empty-retry")).toBeUndefined();
  });

  it("带重试：说明句按 alert 播报，重试按钮派生 `${testID}-retry` 并回调", () => {
    const onRetry = vi.fn();
    const renderer = render(
      <StatePanel testID="vaults-error" message="Vault data unavailable" onRetry={onRetry} />,
    );
    expect(texts(renderer)[0]?.props.accessibilityRole).toBe("alert");
    expect(texts(renderer)[0]?.props.accessibilityLiveRegion).toBe("assertive");
    const retry = byTestId(renderer, "vaults-error-retry");
    act(() => (retry?.props.onPress as () => void)());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("红字失败句即使不可重试也播报", () => {
    const renderer = render(<StatePanel testID="trades" tone="short" message="Unavailable" />);
    expect(texts(renderer)[0]?.props.accessibilityRole).toBe("alert");
  });

  it("有标题时由标题承担 alert，说明句不重复播报", () => {
    const renderer = render(
      <StatePanel
        testID="vault-detail-error"
        fill
        title="Vault data unavailable"
        message="Check your connection and try again."
        onRetry={vi.fn()}
      />,
    );
    const [title, message] = texts(renderer);
    expect(title?.children).toEqual(["Vault data unavailable"]);
    expect(title?.props.accessibilityRole).toBe("alert");
    expect(message?.props.accessibilityRole).toBeUndefined();
  });

  it("重试在途：按钮按不动、具名读屏名透传", () => {
    const renderer = render(
      <StatePanel
        testID="funding"
        message="Unavailable"
        onRetry={vi.fn()}
        isRetrying
        retryLabel="Retry funding history"
      />,
    );
    const retry = byTestId(renderer, "funding-retry");
    expect(retry?.props.disabled).toBe(true);
    expect(retry?.props.accessibilityLabel).toBe("Retry funding history");
    expect(byTestId(renderer, "funding-retry-status")).toBeDefined();
  });
});
