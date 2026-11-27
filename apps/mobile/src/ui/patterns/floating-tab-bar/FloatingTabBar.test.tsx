import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { generatedElevations } from "../../../platform/theme/elevation.generated.ts";
import type { TabBarItem } from "../home-tab-bar/tabBarProps.ts";
import { FloatingTabBar } from "./FloatingTabBar.ios.tsx";

const platform = vi.hoisted(() => ({ OS: "ios", Version: "18.0" }));
const HIGHLIGHT = "rgba(255,255,255,0.08)";

vi.mock("react-native", () => ({
  Platform: platform,
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({ accent: "#8B93FF", fg: "#FFFFFF", lineGlassHighlight: HIGHLIGHT }),
}));

afterEach(() => {
  platform.Version = "18.0";
});

const ITEMS: TabBarItem<"inbox" | "spaces">[] = [
  { key: "inbox", label: "Inbox", icon: "file-tray-outline", badge: 2, badgeLabel: "2 个等你处理" },
  { key: "spaces", label: "Spaces", icon: "browsers-outline" },
];

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestID(container: TestInstance, testID: string): TestInstance {
  const match = container.queryAll((element) => element.props.testID === testID)[0];
  if (match === undefined) throw new Error(`Missing ${testID}`);
  return match;
}

describe("FloatingTabBar（iOS）", () => {
  it("选中项是 selected 胶囊、accent 着色，角标带读屏说明，点按回调", async () => {
    const onSelect = vi.fn();
    const renderer = render(<FloatingTabBar items={ITEMS} selected="inbox" onSelect={onSelect} />);
    const bar = byTestID(renderer.container, "floating-tab-bar");
    expect(bar.props.accessibilityRole).toBe("tablist");

    const inbox = byTestID(renderer.container, "tab-inbox");
    expect(inbox.props.className).toContain("bg-fill-selected");
    expect(inbox.props.accessibilityState).toEqual({ selected: true });
    expect(inbox.props.accessibilityLabel).toBe("Inbox，2 个等你处理");
    expect(byTestID(renderer.container, "tab-spaces").props.className).not.toContain(
      "bg-fill-selected",
    );
    const icons = renderer.container.queryAll((element) => element.type === "Ionicons");
    expect(icons.map((icon) => icon.props.color)).toEqual(["#8B93FF", "#FFFFFF"]);
    expect(
      renderer.container
        .queryAll((element) => element.type === "Text")
        .map((element) => element.children.join("")),
    ).toContain("2");

    act(() => byTestID(renderer.container, "tab-spaces").props.onPress());
    expect(onSelect).toHaveBeenCalledWith("spaces");
    await act(async () => renderer.unmount());
  });

  it("外圈是 glass-highlight 内描边叠 floating 抬升阴影", async () => {
    const renderer = render(<FloatingTabBar items={ITEMS} selected="inbox" onSelect={vi.fn()} />);
    const { boxShadow } = byTestID(renderer.container, "floating-tab-bar").props.style;
    expect(boxShadow).toBe(
      `inset 0px 1px 0px ${HIGHLIGHT}, ${String(generatedElevations.ios.dark.floating)}`,
    );
    await act(async () => renderer.unmount());
  });

  it("iOS < 26 铺 glass token 兜底，iOS 26+ 改用系统玻璃", async () => {
    const legacy = render(<FloatingTabBar items={ITEMS} selected="spaces" onSelect={vi.fn()} />);
    expect(byTestID(legacy.container, "floating-tab-bar").props.className).toContain(
      "bg-surface-glass",
    );
    await act(async () => legacy.unmount());

    platform.Version = "26.0";
    const glass = render(<FloatingTabBar items={ITEMS} selected="spaces" onSelect={vi.fn()} />);
    expect(byTestID(glass.container, "floating-tab-bar").props.className).not.toContain(
      "bg-surface-glass",
    );
    await act(async () => glass.unmount());
  });
});
