import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { androidMetrics } from "../../../platform/theme/shape.generated.ts";
import type { TabBarItem } from "../home-tab-bar/tabBarProps.ts";
import { NavigationBar } from "./NavigationBar.android.tsx";

const SAFE_BOTTOM = 34;

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: SAFE_BOTTOM, left: 0 }),
}));
vi.mock("../../../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({ accentDimForeground: "#DFE0FF", mutedForeground: "#C6C5D0" }),
}));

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

describe("NavigationBar（Android M3）", () => {
  it("选中项 pill 用 primary-dim，图标取 accent-dim-foreground，角标带读屏说明", async () => {
    const onSelect = vi.fn();
    const renderer = render(<NavigationBar items={ITEMS} selected="inbox" onSelect={onSelect} />);
    expect(byTestID(renderer.container, "navigation-bar").props.accessibilityRole).toBe("tablist");
    expect(byTestID(renderer.container, "tab-inbox-pill").props.className).toContain(
      "bg-primary-dim",
    );
    expect(byTestID(renderer.container, "tab-spaces-pill").props.className).not.toContain(
      "bg-primary-dim",
    );
    const icons = renderer.container.queryAll((element) => element.type === "Ionicons");
    expect(icons.map((icon) => icon.props.color)).toEqual(["#DFE0FF", "#C6C5D0"]);
    expect(byTestID(renderer.container, "tab-inbox").props.accessibilityLabel).toBe(
      "Inbox，2 个等你处理",
    );
    act(() => byTestID(renderer.container, "tab-spaces").props.onPress());
    expect(onSelect).toHaveBeenCalledWith("spaces");
    await act(async () => renderer.unmount());
  });

  it("高度 = M3 栏高，底部留白让位给更大的系统安全区", async () => {
    const renderer = render(<NavigationBar items={ITEMS} selected="inbox" onSelect={vi.fn()} />);
    expect(byTestID(renderer.container, "navigation-bar").props.style).toEqual({
      height:
        androidMetrics["navigation-bar-height"] -
        androidMetrics["navigation-bar-bottom"] +
        SAFE_BOTTOM,
      paddingBottom: SAFE_BOTTOM,
    });
    await act(async () => renderer.unmount());
  });
});
