import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Callout } from "./Callout";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    short: "#SHORT",
    warning: "#WARNING",
    info: "#INFO",
    text3: "#TEXT3",
    mutedForeground: "#MUTED",
    primary: "#PRIMARY",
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

function texts(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""));
}

describe("Callout", () => {
  it("标题 + 正文按序渲染，testID 落根", () => {
    const renderer = render(
      <Callout testID="risk" tone="warning" title="Chase runs inside this app">
        Chasing only continues while the app stays in the foreground.
      </Callout>,
    );
    expect(byTestId(renderer, "risk")).toBeDefined();
    expect(texts(renderer)).toEqual([
      "Chase runs inside this app",
      "Chasing only continues while the app stays in the foreground.",
    ]);
  });

  it("alert 时出现即播报（iOS alert 角色 + Android polite），默认不播报", () => {
    const loud = render(
      <Callout testID="blocked" tone="short" alert>
        Close this position first.
      </Callout>,
    );
    expect(byTestId(loud, "blocked")?.props.accessibilityRole).toBe("alert");
    expect(byTestId(loud, "blocked")?.props.accessibilityLiveRegion).toBe("polite");

    const quiet = render(
      <Callout testID="note" tone="neutral">
        Not available yet.
      </Callout>,
    );
    expect(byTestId(quiet, "note")?.props.accessibilityRole).toBeUndefined();
  });

  it("icon 默认按 tone 取主题色，icon={false} 才没有图标", () => {
    const withIcon = render(<Callout tone="short">Delisted.</Callout>);
    const icon = withIcon.container.queryAll((element) => element.type === "Ionicons")[0];
    expect(icon?.props.color).toBe("#SHORT");

    const plain = render(
      <Callout tone="info" icon={false}>
        Heads up.
      </Callout>,
    );
    expect(plain.container.queryAll((element) => element.type === "Ionicons")).toHaveLength(0);
  });

  it("onDismiss 渲染带读屏名的关闭钮，按下回调", () => {
    const onDismiss = vi.fn();
    const renderer = render(
      <Callout testID="hip3" tone="info" onDismiss={onDismiss} dismissLabel="Dismiss">
        Independent market.
      </Callout>,
    );
    const close = byTestId(renderer, "hip3-dismiss");
    expect(close?.props.accessibilityLabel).toBe("Dismiss");
    act(() => (close?.props.onPress as () => void)());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("footer 原样渲染在正文之后，可只有标题 + footer", () => {
    const renderer = render(
      <Callout
        tone="short"
        title="Couldn’t enable trading"
        footer={createElement("View", { testID: "detail" })}
      />,
    );
    expect(texts(renderer)[0]).toBe("Couldn’t enable trading");
    expect(byTestId(renderer, "detail")).toBeDefined();
  });

  it("action 渲染在底部一行右侧（footer 在左），按下回调", () => {
    const onPress = vi.fn();
    const renderer = render(
      <Callout
        tone="warning"
        title="Raid protection turned on automatically"
        footer={createElement("Text", null, "Ends at 15:10 · 29m left")}
        action={{ label: "Turn off", onPress, testID: "raid-off" }}
      />,
    );
    expect(texts(renderer)).toContain("Ends at 15:10 · 29m left");
    const button = byTestId(renderer, "raid-off");
    expect(button).toBeDefined();
    act(() => (button?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
