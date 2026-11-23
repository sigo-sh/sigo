import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { BackButton } from "./BackButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const platform = vi.hoisted(() => ({ OS: "android", Version: 34 as string | number }));
vi.mock("react-native", () => ({ Platform: platform, Pressable: "Pressable", View: "View" }));
vi.mock("../../primitives/glass-icon-button/GlassIconButton", () => ({
  GlassIconButton: "GlassIconButton",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", foreground: "#TEXT", mutedForeground: "#TEXT2" }),
}));
// macro 在构建期已展开成 `@lingui/react` 的 `useLingui()._()`，替身挂在展开后的模块上
// （本仓 RN 组件测试的既有写法）。
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ _: (d: string) => d, i18n: { _: (d: string) => d } }),
}));

function render(node: React.ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function pressable(container: TestInstance): TestInstance {
  const matches = container.queryAll((el) => el.type === "Pressable");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function icon(container: TestInstance): TestInstance {
  const matches = container.queryAll((el) => el.type === "Ionicons");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("BackButton", () => {
  // iOS < 26 / Android 的 JS 退回件：36×36 无底圆、直箭头、满对比色档、hitSlop 补到 44——全 App 返回按钮
  // 锁死这四个参数的单一出处，调用点不该也不能再各自传别的图标名/色档/尺寸。
  // （iOS 26+ 玻璃圆视觉 44×44 归 GlassIconButton，SIGLA-1724。）
  it("锁死返回按钮档：arrow-back / strong / 36×36 圆 / 补到 44 命中区", () => {
    const container = render(<BackButton />);
    expect(icon(container).props.name).toBe("arrow-back");
    expect(icon(container).props.color).toBe("#TEXT");
    expect(pressable(container).props.style).toMatchObject({
      width: 36,
      height: 36,
      borderRadius: 18,
    });
    expect(pressable(container).props.hitSlop).toBe(4);
  });

  it("onPress / testID 透传给底层 Pressable", () => {
    const onPress = vi.fn();
    const container = render(<BackButton onPress={onPress} testID="back-sheet-arrow" />);
    expect(pressable(container).props.onPress).toBe(onPress);
    expect(pressable(container).props.testID).toBe("back-sheet-arrow");
  });
});

describe("BackButton · iOS 26+ 系统字形", () => {
  it("走玻璃圆 + SF Symbol chevron.backward，onPress / testID / 读屏名透传", () => {
    platform.OS = "ios";
    platform.Version = "26.0";
    const onPress = vi.fn();
    const container = render(<BackButton onPress={onPress} testID="back" />);
    const [glass] = container.queryAll((el) => el.type === "GlassIconButton");

    expect(glass?.props).toMatchObject({
      symbol: "chevron.backward",
      accessibilityLabel: { message: "Back" },
      onPress,
      testID: "back",
    });
    expect(container.queryAll((el) => el.type === "Pressable")).toHaveLength(0);
  });

  it("iOS < 26 退回 JS 件", () => {
    platform.OS = "ios";
    platform.Version = "18.4";
    const container = render(<BackButton />);

    expect(container.queryAll((el) => el.type === "GlassIconButton")).toHaveLength(0);
    expect(container.queryAll((el) => el.type === "Pressable")).toHaveLength(1);
  });
});
