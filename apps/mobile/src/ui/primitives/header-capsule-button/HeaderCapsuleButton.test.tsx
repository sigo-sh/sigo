// 导航栏标题胶囊：iOS 26+ 走 SwiftUI plain Button + 可交互 capsule 玻璃，RN 内容经 RNHostView 托进 label；
// iOS < 26 / Android 退回无底 Pressable。两条路同一份 44 高胶囊几何。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const platform = { OS: "ios", Version: "26" };

vi.mock("react-native", () => ({
  Platform: platform,
  Pressable: "Pressable",
  View: "View",
  Text: "Text",
}));
vi.mock("@expo/ui/swift-ui", () => ({
  Host: "Host",
  Button: "SwiftButton",
  RNHostView: "RNHostView",
}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  accessibilityIdentifier: (id: string) => ({ $type: "accessibilityIdentifier", id }),
  accessibilityLabel: (label: string) => ({ $type: "accessibilityLabel", label }),
  buttonStyle: (style: string) => ({ $type: "buttonStyle", style }),
  glassEffect: (params: object) => ({ $type: "glassEffect", ...params }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "light" }));

const { HeaderCapsuleButton } = await import("./HeaderCapsuleButton");

interface Modifier {
  readonly $type: string;
  readonly [key: string]: unknown;
}

function render(node: ReactElement): TestInstance {
  const renderer = createRoot();
  act(() => renderer.render(node));
  return renderer.container;
}

function only(container: TestInstance, type: string): TestInstance {
  const found = container.queryAll((element) => element.type === type);
  expect(found).toHaveLength(1);
  return found[0] as TestInstance;
}

function modifier(view: TestInstance, type: string): Modifier | undefined {
  return (view.props.modifiers as Modifier[]).find((m) => m.$type === type);
}

const capsule = (onPress = vi.fn()) => (
  <HeaderCapsuleButton accessibilityLabel="ETH-USDC" onPress={onPress} testID="trigger">
    <Text>ETH-USDC</Text>
  </HeaderCapsuleButton>
);
const Text = "Text" as unknown as (props: { children: string }) => ReactElement;

describe("HeaderCapsuleButton", () => {
  beforeEach(() => {
    platform.OS = "ios";
    platform.Version = "26";
  });

  it("iOS 26+：plain Button 挂可交互 capsule 玻璃，读屏名与 testID 落在 Button 上", () => {
    const onPress = vi.fn();
    const container = render(capsule(onPress));
    const button = only(container, "SwiftButton");

    expect(modifier(button, "buttonStyle")?.style).toBe("plain");
    expect(modifier(button, "glassEffect")).toMatchObject({
      glass: { variant: "regular", interactive: true },
      shape: "capsule",
    });
    expect(modifier(button, "accessibilityLabel")?.label).toBe("ETH-USDC");
    expect(modifier(button, "accessibilityIdentifier")?.id).toBe("trigger");
    // testID 不重复挂到 Host（SIGLA-2372）
    expect(container.queryAll((element) => element.props.testID === "trigger")).toHaveLength(0);

    act(() => (button.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("iOS 26+：RN 内容托进 RNHostView，胶囊几何 44 高、左内距 6", () => {
    const container = render(capsule());
    const host = only(container, "RNHostView");
    const [content] = host.children as TestInstance[];

    expect(content?.props.className).toContain("h-[44px]");
    expect(content?.props.className).toContain("rounded-full");
    expect(content?.props.className).toContain("pl-[6px]");
  });

  it.each([
    ["ios", "18"],
    ["android", 35],
  ])("%s %s：退回无底 Pressable，同一份几何", (os, version) => {
    platform.OS = os;
    platform.Version = String(version);
    const onPress = vi.fn();
    const container = render(capsule(onPress));
    const pressable = only(container, "Pressable");

    expect(container.queryAll((element) => element.type === "SwiftButton")).toHaveLength(0);
    expect(pressable.props.testID).toBe("trigger");
    expect(pressable.props.accessibilityRole).toBe("button");
    expect(pressable.props.accessibilityLabel).toBe("ETH-USDC");
    expect(pressable.props.className).toContain("h-[44px]");

    act(() => (pressable.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
