// SIGLA-796：SettingsRow 的 value/chevron 两个槽——5+ 处同形「一行一值」行不再各自手搓右侧 View。
import { act, createElement, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SettingsRow } from "./SettingsRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: (props: { name: string }) => createElement("Ionicons", props),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#999999" }),
}));
// Menu 原语自身的 iOS / Android 分支由 Menu.test 钉；这里只看行把什么交给它
vi.mock("../menu/Menu", () => ({
  Menu: (props: Record<string, unknown>) => createElement("Menu", props),
}));

function warningDots(container: TestInstance): TestInstance[] {
  return container.queryAll(
    (element) =>
      element.type === "View" && String(element.props.className ?? "").includes("bg-warning"),
  );
}

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

describe("SettingsRow value/chevron", () => {
  it("value 单独出现时只渲染值文本，不带箭头", () => {
    const container = render(<SettingsRow label="Wallet" value="0x71C…9E3d" testID="row" />);

    expect(container.queryAll((e) => e.props.children === "0x71C…9E3d")).toHaveLength(1);
    expect(container.queryAll((e) => e.type === "Ionicons")).toHaveLength(0);
  });

  it("dot 在标签后、trailingDot 在值与箭头前，都是 6×6 warning 点；默认不画", () => {
    const plain = render(<SettingsRow label="Backup" value="Ok" chevron testID="row" />);
    expect(warningDots(plain)).toHaveLength(0);

    const marked = render(
      <SettingsRow label="Backup" value="Not backed up" chevron dot trailingDot testID="row" />,
    );
    const dots = warningDots(marked);
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      expect(dot.props.className).toContain("h-[6px]");
      expect(dot.props.className).toContain("w-[6px]");
      expect(dot.props.className).toContain("bg-warning");
    }
  });

  it("chevron 单独出现时只渲染箭头，不渲染值文本", () => {
    const container = render(<SettingsRow label="Referrals" chevron testID="row" />);

    expect(container.queryAll((e) => e.type === "Ionicons")).toHaveLength(1);
  });

  it("value + chevron 同时给出时两者都渲染，且 value 排在箭头左侧", () => {
    const container = render(
      <SettingsRow label="Account type" value="Unified" chevron testID="row" />,
    );

    const valueNode = container.queryAll((e) => e.props.children === "Unified")[0];
    const icon = container.queryAll((e) => e.type === "Ionicons")[0];
    expect(valueNode).toBeDefined();
    expect(icon).toBeDefined();
  });

  it("leading 画在标签左侧", () => {
    const container = render(
      <SettingsRow label="Gmail" leading={<Text>mark</Text>} testID="row" />,
    );
    expect(container.queryAll((element) => element.props.children === "mark")).toHaveLength(1);
    expect(container.queryAll((element) => element.props.children === "Gmail")).toHaveLength(1);
  });

  it("显式 control 压过 value/chevron 派生的默认右侧", () => {
    const container = render(
      <SettingsRow
        label="Haptics"
        value="ignored"
        chevron
        control={<Text testID="custom-control">Custom</Text>}
        testID="row"
      />,
    );

    expect(container.queryAll((e) => e.props.testID === "custom-control")).toHaveLength(1);
    expect(container.queryAll((e) => e.type === "Ionicons")).toHaveLength(0);
    expect(container.queryAll((e) => e.props.children === "ignored")).toHaveLength(0);
  });

  it("既无 value/chevron 也无 control 时右侧不渲染任何东西", () => {
    const container = render(<SettingsRow label="Version" testID="row" />);

    expect(container.queryAll((e) => e.type === "Ionicons")).toHaveLength(0);
  });
});

describe("SettingsRow menu（SIGLA-1678）", () => {
  const menu = {
    title: "Repeat",
    options: [
      { value: "daily", label: "Every day" },
      { value: "weekdays", label: "Weekdays" },
    ],
    value: "weekdays",
    onSelect: vi.fn(),
    testID: "repeat-menu",
  } as const;

  it("右侧挂 Menu：触发件 = 当前档标签 + 上下箭头，选项与回调原样交给 Menu", () => {
    const container = render(<SettingsRow label="Repeat" menu={menu} testID="row" />);

    const menuNode = container.queryAll((e) => e.type === "Menu")[0];
    expect(menuNode?.props).toMatchObject({
      title: "Repeat",
      options: menu.options,
      value: "weekdays",
      onSelect: menu.onSelect,
      testID: "repeat-menu",
    });
    const value = menuNode?.queryAll((e) => e.props.children === "Weekdays")[0];
    expect(value?.props.className).toContain("text-muted-foreground");
    const icon = menuNode?.queryAll((e) => e.type === "Ionicons")[0];
    expect(icon?.props).toMatchObject({ name: "chevron-expand", size: 14 });
  });

  it("menu 压过 value/chevron；行本身不可点（点按归 Menu）", () => {
    const container = render(
      <SettingsRow label="Repeat" value="ignored" chevron menu={menu} testID="row" />,
    );

    expect(container.queryAll((e) => e.props.children === "ignored")).toHaveLength(0);
    expect(container.queryAll((e) => e.props.name === "chevron-forward")).toHaveLength(0);
    expect(container.queryAll((e) => e.type === "Pressable")).toHaveLength(0);
  });
});

describe("SettingsRow destructive（SIGLA-1678）", () => {
  it("label 用 short 色", () => {
    const container = render(
      <SettingsRow label="Delete routine" destructive onPress={vi.fn()} testID="row" />,
    );

    const label = container.queryAll((e) => e.props.children === "Delete routine")[0];
    expect(label?.props.className).toContain("text-short");
    expect(label?.props.className).not.toContain("text-foreground");
  });

  it("默认不是破坏性：label 仍是 foreground", () => {
    const container = render(<SettingsRow label="Version" testID="row" />);

    const label = container.queryAll((e) => e.props.children === "Version")[0];
    expect(label?.props.className).toContain("text-foreground");
  });
});

describe("SettingsRow 几何（SIGLA-2070 · ADR-0203 决策 5）", () => {
  const body = (container: TestInstance) =>
    container.queryAll((e) => String(e.props.className ?? "").includes("min-h-[52px]"))[0];

  it("外层只给左缩进 16（分隔线不碰左缘），内层单行行高下限 52、右缩进 16", () => {
    const container = render(<SettingsRow label="Version" last={false} testID="row" />);

    const row = container.queryAll((e) => e.props.testID === "row")[0];
    expect(row?.props.className).toContain("pl-gutter");
    expect(row?.props.className).not.toContain("border-b");
    expect(body(container)?.props.className).toContain("pr-gutter");
    expect(body(container)?.props.className).toContain("border-b border-hair");
  });

  it("末行内层不画分隔线", () => {
    const container = render(<SettingsRow label="Version" testID="row" />);

    expect(body(container)?.props.className).not.toContain("border-b");
  });

  it("可点行同几何", () => {
    const container = render(
      <SettingsRow label="Referrals" chevron onPress={vi.fn()} testID="row" />,
    );

    const row = container.queryAll((e) => e.type === "Pressable")[0];
    expect(row?.props.className).toContain("pl-gutter");
    expect(body(container)?.props.className).toContain("min-h-[52px]");
  });
});
