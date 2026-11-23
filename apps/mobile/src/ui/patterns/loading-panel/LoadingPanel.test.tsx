import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { LoadingPanel } from "./LoadingPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { message?: string; id: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#PRIMARY", mutedForeground: "#MUTED" }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function root(renderer: Root, testID: string): TestInstance {
  const match = renderer.container.queryAll((el) => el.props.testID === testID)[0];
  expect(match).toBeDefined();
  return match as TestInstance;
}

describe("LoadingPanel", () => {
  it("只有转圈：读屏为忙碌中的进度条，名为 Loading…", () => {
    const renderer = render(<LoadingPanel testID="sheet-loading" />);
    const panel = root(renderer, "sheet-loading");
    expect(panel.props.accessibilityRole).toBe("progressbar");
    expect(panel.props.accessibilityState).toEqual({ busy: true });
    expect(panel.props.accessibilityLabel).toBe("Loading…");
    expect(renderer.container.queryAll((el) => el.type === "ActivityIndicator")).toHaveLength(1);
    expect(renderer.container.queryAll((el) => el.type === "Text")).toHaveLength(0);
  });

  it("带说明：转圈下渲染说明句，并以它作读屏名", () => {
    const renderer = render(<LoadingPanel testID="sheet-loading" label="Preparing wallet…" />);
    const [label] = renderer.container.queryAll((el) => el.type === "Text");
    expect(label?.children).toEqual(["Preparing wallet…"]);
    expect(root(renderer, "sheet-loading").props.accessibilityLabel).toBe("Preparing wallet…");
  });
});
