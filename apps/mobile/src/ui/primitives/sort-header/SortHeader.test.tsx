import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SortHeader } from "./SortHeader";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { message?: string; id: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#TEXT", text3: "#TEXT3" }),
}));

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function only(container: TestInstance, type: string): TestInstance {
  const matches = container.queryAll((el) => el.type === type);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("SortHeader", () => {
  it("当前排序列：选中态、读屏念出方向、升降箭头满对比", () => {
    const container = render(
      <SortHeader testID="head-apy" label="APY" direction="asc" onPress={() => undefined} />,
    );
    const head = only(container, "Pressable");
    expect(head.props.testID).toBe("head-apy");
    expect(head.props.accessibilityRole).toBe("button");
    expect(head.props.accessibilityLabel).toBe("APY");
    expect(head.props.accessibilityState).toEqual({ selected: true });
    expect(head.props.accessibilityValue).toEqual({ text: "Ascending" });
    const icon = only(container, "Ionicons");
    expect(icon.props.name).toBe("arrow-up");
    expect(icon.props.color).toBe("#TEXT");
  });

  it("降序：读屏念 Descending、向下箭头", () => {
    const container = render(
      <SortHeader testID="head-apy" label="APY" direction="desc" onPress={() => undefined} />,
    );
    expect(only(container, "Pressable").props.accessibilityValue).toEqual({ text: "Descending" });
    expect(only(container, "Ionicons").props.name).toBe("arrow-down");
  });

  it("非当前排序列：未选中、无方向值、弱化的双向箭头提示可排序", () => {
    const container = render(
      <SortHeader testID="head-asset" label="Asset" direction={null} onPress={() => undefined} />,
    );
    const head = only(container, "Pressable");
    expect(head.props.accessibilityState).toEqual({ selected: false });
    expect(head.props.accessibilityValue).toBeUndefined();
    const icon = only(container, "Ionicons");
    expect(icon.props.name).toBe("swap-vertical");
    expect(icon.props.color).toBe("#TEXT3");
  });

  it("点击回调 onPress；非当前列也可点（换列）", () => {
    const onPress = vi.fn();
    const container = render(
      <SortHeader testID="head-asset" label="Asset" direction={null} onPress={onPress} />,
    );
    act(() => only(container, "Pressable").props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("size 档决定字号：xs = caption，默认 sm = label", () => {
    const xs = render(
      <SortHeader testID="h" size="xs" label="Vol" direction={null} onPress={() => undefined} />,
    );
    const sm = render(
      <SortHeader testID="h" label="Vol" direction={null} onPress={() => undefined} />,
    );
    expect(String(only(xs, "Text").props.className)).toContain("text-caption");
    expect(String(only(sm, "Text").props.className)).toContain("text-label");
  });

  it("命中区上下补到 44（HIG，ADR-0203 决策 5）：xs 行高 14 补 15、sm 行高 16 补 14，左右 6 不压邻列", () => {
    const xs = render(
      <SortHeader testID="h" size="xs" label="Vol" direction={null} onPress={() => undefined} />,
    );
    const sm = render(
      <SortHeader testID="h" label="Vol" direction={null} onPress={() => undefined} />,
    );
    expect(only(xs, "Pressable").props.hitSlop).toEqual({ top: 15, bottom: 15, left: 6, right: 6 });
    expect(only(sm, "Pressable").props.hitSlop).toEqual({ top: 14, bottom: 14, left: 6, right: 6 });
  });

  it("align end 右对齐，className 透传布局类", () => {
    const container = render(
      <SortHeader
        testID="h"
        label="APY"
        direction={null}
        onPress={() => undefined}
        align="end"
        className="w-16"
      />,
    );
    const className = String(only(container, "Pressable").props.className);
    expect(className).toContain("justify-end");
    expect(className).toContain("w-16");
  });
});
