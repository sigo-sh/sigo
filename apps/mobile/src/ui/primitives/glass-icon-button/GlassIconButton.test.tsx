// SIGLA-1696（ADR-0203 决策 3 / 7）：iOS 26+ 的系统字形玻璃圆按钮——SwiftUI `Button` + SF Symbol +
// glass / glassProminent 样式；只把 props 翻成原生件，形状与材质归系统。
// SIGLA-1724：几何对齐系统栏按钮——默认档 + label 定框 30 ⇒ 玻璃视觉 44×44（iOS 27.0 模拟器像素量）。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { GlassIconButton } from "./GlassIconButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host", Button: "SwiftButton", Image: "SwiftImage" }));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  accessibilityIdentifier: (id: string) => ({ $type: "accessibilityIdentifier", id }),
  accessibilityLabel: (label: string) => ({ $type: "accessibilityLabel", label }),
  buttonBorderShape: (shape: string) => ({ $type: "buttonBorderShape", shape }),
  buttonStyle: (style: string) => ({ $type: "buttonStyle", style }),
  disabled: (value: boolean) => ({ $type: "disabled", value }),
  font: (params: object) => ({ $type: "font", ...params }),
  foregroundStyle: (color: string) => ({ $type: "foregroundStyle", color }),
  frame: (params: object) => ({ $type: "frame", ...params }),
  imageScale: (scale: string) => ({ $type: "imageScale", scale }),
  tint: (color: string) => ({ $type: "tint", color }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#fg", primary: "#pri", primaryForeground: "#prifg" }),
}));

interface Modifier {
  readonly $type: string;
  readonly [key: string]: unknown;
}

function render(node: ReactElement): TestInstance {
  const renderer = createRoot();
  act(() => renderer.render(node));
  return renderer.container;
}

function swiftButton(container: TestInstance): TestInstance {
  const [button] = container.queryAll((element) => element.type === "SwiftButton");
  if (button === undefined) throw new Error("no SwiftButton");
  return button;
}

function swiftImage(container: TestInstance): TestInstance {
  const [image] = container.queryAll((element) => element.type === "SwiftImage");
  if (image === undefined) throw new Error("no SwiftImage");
  return image;
}

function modifier(view: TestInstance, type: string): Modifier | undefined {
  return (view.props.modifiers as Modifier[]).find((m) => m.$type === type);
}

describe("GlassIconButton", () => {
  it("SF Symbol 字形 label + 玻璃圆，读屏名走 accessibilityLabel", () => {
    const onPress = vi.fn();
    const container = render(
      <GlassIconButton symbol="chevron.backward" accessibilityLabel="Back" onPress={onPress} />,
    );
    const button = swiftButton(container);

    expect(swiftImage(container).props.systemName).toBe("chevron.backward");
    expect(button.props.label).toBeUndefined();
    expect(modifier(button, "accessibilityLabel")?.label).toBe("Back");
    expect(modifier(button, "buttonStyle")?.style).toBe("glass");
    expect(modifier(button, "buttonBorderShape")?.shape).toBe("circle");
    expect(modifier(button, "foregroundStyle")?.color).toBe("#fg");
    button.props.onPress();
    expect(onPress).toHaveBeenCalledOnce();
  });

  // 系统栏按钮：玻璃 44×44、字形 17pt medium + imageScale large。large 档实画约 47，不许回退。
  it("几何对齐系统栏按钮：默认档 + label 定框 30（⇒ 玻璃 44），字形 17 medium large", () => {
    const container = render(<GlassIconButton symbol="xmark" accessibilityLabel="Close" />);
    const image = swiftImage(container);

    expect(modifier(swiftButton(container), "controlSize")).toBeUndefined();
    expect(modifier(image, "frame")).toMatchObject({ width: 30, height: 30 });
    expect(modifier(image, "font")).toMatchObject({ size: 17, weight: "medium" });
    expect(modifier(image, "imageScale")?.scale).toBe("large");
  });

  it("variant=prominent ⇒ glassProminent，填充走中性 primary、字形走 primaryForeground", () => {
    const button = swiftButton(
      render(<GlassIconButton symbol="checkmark" accessibilityLabel="Done" variant="prominent" />),
    );

    expect(modifier(button, "buttonStyle")?.style).toBe("glassProminent");
    expect(modifier(button, "tint")?.color).toBe("#pri");
    expect(modifier(button, "foregroundStyle")?.color).toBe("#prifg");
  });

  it("disabled 透传；testID 只挂原生 Button identifier，Host 不带（SIGLA-2372：同 id 双节点 ⇒ 按 id 点击判歧义不派发）", () => {
    const container = render(
      <GlassIconButton symbol="checkmark" accessibilityLabel="Done" disabled testID="done" />,
    );
    const button = swiftButton(container);

    expect(modifier(button, "disabled")?.value).toBe(true);
    expect(modifier(button, "accessibilityIdentifier")?.id).toBe("done");
    expect(
      container.queryAll((element) => element.type === "Host")[0]?.props.testID,
    ).toBeUndefined();
  });
});
