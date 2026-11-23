// SIGLA-1678：EmptyState 的 ContentUnavailableView 形态——可选标题 + 一个胶囊操作；不给保持原「图标 + 一句话」。
import { act, createElement, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EmptyState } from "./EmptyState";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { platform } = vi.hoisted(() => ({
  platform: { OS: "android" as "ios" | "android", Version: 33 as number | string },
}));

vi.mock("react-native", () => ({
  Platform: platform,
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/ui/swift-ui", () => ({
  ContentUnavailableView: "ContentUnavailableView",
  Host: "Host",
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: (props: { name: string }) => createElement("Ionicons", props),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#999999" }),
}));
vi.mock("../../primitives/button/Button", () => ({
  Button: (props: Record<string, unknown>) => createElement("Button", props),
}));

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function textNode(container: TestInstance, text: string): TestInstance | undefined {
  return container.queryAll(
    (element) => element.type === "Text" && element.props.children === text,
  )[0];
}

function cuv(container: TestInstance): TestInstance[] {
  return container.queryAll((element) => element.type === "ContentUnavailableView");
}

describe("EmptyState · iOS 原生", () => {
  beforeEach(() => {
    platform.OS = "ios";
    platform.Version = "17.0";
  });

  it("iOS 17+：ContentUnavailableView 收标题 / SF Symbol / 说明，操作按钮接在下方", () => {
    const onPress = vi.fn();
    const container = render(
      <EmptyState
        icon="alarm-outline"
        title="No routines"
        text="Schedule a prompt to run on its own."
        action={{ label: "New routine", onPress, testID: "empty-new" }}
        testID="routines-empty"
      />,
    );

    expect(cuv(container).map((n) => n.props)).toEqual([
      {
        title: "No routines",
        systemImage: "alarm",
        description: "Schedule a prompt to run on its own.",
      },
    ]);
    expect(container.queryAll((n) => n.props.testID === "routines-empty")).toHaveLength(1);
    const button = container.queryAll((element) => element.type === "Button")[0];
    expect(button?.props).toMatchObject({ variant: "primary", testID: "empty-new" });
  });

  it("iOS 16：回 JS 件", () => {
    platform.Version = "16.4";
    expect(cuv(render(<EmptyState icon="alarm-outline" text="Nothing" />))).toHaveLength(0);
  });

  it("SF Symbol 取图标总映射表（SIGLA-1692）：过渡表之外的图标也走系统视图", () => {
    const container = render(<EmptyState icon="wallet-outline" text="Nothing" />);
    expect(cuv(container).map((n) => n.props.systemImage)).toEqual(["wallet.pass"]);
  });
});

describe("EmptyState · JS 件（Android）", () => {
  beforeEach(() => {
    platform.OS = "android";
    platform.Version = 33;
  });

  it("只给 icon + text：一句灰字，无标题、无按钮", () => {
    const container = render(<EmptyState icon="file-tray-outline" text="No open positions" />);

    expect(textNode(container, "No open positions")).toBeDefined();
    expect(
      container.queryAll((element) => element.props.accessibilityRole === "header"),
    ).toHaveLength(0);
    expect(container.queryAll((element) => element.type === "Button")).toHaveLength(0);
  });

  it("给 title：标题 title-lg 粗体居中、读屏 header，排在正文之前", () => {
    const container = render(
      <EmptyState
        icon="alarm-outline"
        title="No routines"
        text="Schedule a prompt to run on its own."
      />,
    );

    const title = textNode(container, "No routines");
    expect(title?.props.accessibilityRole).toBe("header");
    expect(title?.props.className).toContain("text-title-lg");
    expect(title?.props.className).toContain("text-center");
    const texts = container
      .queryAll((element) => element.type === "Text")
      .map((t) => t.props.children);
    expect(texts.indexOf("No routines")).toBeLessThan(
      texts.indexOf("Schedule a prompt to run on its own."),
    );
  });

  it("给 action：一个 accent · regular 胶囊按钮，点按回调", () => {
    const onPress = vi.fn();
    const container = render(
      <EmptyState
        icon="alarm-outline"
        title="No routines"
        text="Schedule a prompt to run on its own."
        action={{ label: "New routine", onPress, testID: "empty-new" }}
      />,
    );

    const button = container.queryAll((element) => element.type === "Button")[0];
    expect(button?.props).toMatchObject({
      variant: "primary",
      size: "regular",
      testID: "empty-new",
      children: "New routine",
    });
    act(() => (button?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledOnce();
  });
});
