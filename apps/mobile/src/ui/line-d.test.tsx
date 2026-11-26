import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { paletteFor } from "../platform/theme/palette.ts";
import { PlatformContext } from "../platform/theme/themeState.ts";
import { FloatingTabBar } from "./patterns/floating-tab-bar/FloatingTabBar.ios.tsx";
import type { TabBarItem } from "./patterns/home-tab-bar/tabBarProps.ts";
import { NavigationBar } from "./patterns/navigation-bar/NavigationBar.android.tsx";
import { Button } from "./primitives/button/Button.tsx";
import { KeyCap } from "./primitives/key-cap/KeyCap.tsx";
import { SpaceTile, spaceTileTone } from "./primitives/space-tile/SpaceTile.tsx";
import {
  STATUS_LABEL,
  StatusDot,
  StatusLabel,
  statusColor,
  type Status,
} from "./primitives/status-badge/StatusBadge.tsx";
import { UnreadTitle, unreadLabel } from "./primitives/unread-title/UnreadTitle.tsx";

const platform = vi.hoisted(() => ({ OS: "ios", Version: "18.0" }));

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
vi.mock("../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({
    accent: "#8B93FF",
    accentForeground: "#0B0B0D",
    foreground: "#FFFFFF",
    mutedForeground: "#C6C5D0",
    glassHighlight: "rgba(255,255,255,0.08)",
  }),
}));

afterEach(() => {
  platform.OS = "ios";
  platform.Version = "18.0";
});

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

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""));
}

const STATUSES: Status[] = ["attention", "active", "done", "idle"];

describe("StatusBadge", () => {
  it("四状态在 iOS / Android 两档都取到定稿色", () => {
    const expected = {
      ios: {
        dark: ["#FF9F0A", "#0A84FF", "#30D158"],
        light: ["#C2410C", "#007AFF", "#248A3D"],
      },
      android: {
        dark: ["#FFB86B", "#8DCDFF", "#7FDB9B"],
        light: ["#A44E00", "#0061A4", "#1B6D35"],
      },
    } as const;
    for (const os of ["ios", "android"] as const)
      for (const scheme of ["dark", "light"] as const) {
        const palette = paletteFor(scheme, os);
        expect(STATUSES.slice(0, 3).map((status) => palette[statusColor(status)])).toEqual(
          expected[os][scheme],
        );
        // 空闲 = 第三级文字色。
        expect(palette[statusColor("idle")]).toBe(palette.text3);
      }
  });

  it("状态点和状态名用各自的 status-* 类", async () => {
    for (const status of STATUSES) {
      const renderer = render(
        <>
          <StatusDot status={status} />
          <StatusLabel status={status} />
        </>,
      );
      expect(byTestID(renderer.container, `status-dot-${status}`).props.className).toContain(
        `bg-status-${status}`,
      );
      const label = renderer.container.queryAll((element) => element.type === "Text")[0];
      expect(label?.props.className).toContain(`text-status-${status}`);
      expect(texts(renderer.container)).toEqual([STATUS_LABEL[status]]);
      await act(async () => renderer.unmount());
    }
  });
});

describe("UnreadTitle", () => {
  function titleClass(unread: boolean, os: "ios" | "android" = "ios"): string {
    const renderer = render(
      <PlatformContext value={os}>
        <UnreadTitle unread={unread}>标题</UnreadTitle>
      </PlatformContext>,
    );
    const className = String(
      renderer.container.queryAll((e) => e.type === "Text")[0]?.props.className,
    );
    act(() => renderer.unmount());
    return className;
  }

  it("iOS 未读 700 + 前景色，已读 400 + muted", () => {
    expect(titleClass(true)).toContain("font-bold text-foreground");
    expect(titleClass(false)).toContain("font-normal text-muted-foreground");
  });

  it("Android 未读 500 + 前景色，已读 400 + muted", () => {
    expect(titleClass(true, "android")).toContain("font-medium text-foreground");
    expect(titleClass(true, "android")).not.toContain("font-bold");
    expect(titleClass(false, "android")).toContain("font-normal text-muted-foreground");
  });

  it("读屏片段只在未读时给「未读」", () => {
    expect(unreadLabel(true)).toBe("未读");
    expect(unreadLabel(false)).toBe("");
  });
});

const ITEMS: TabBarItem<"inbox" | "spaces">[] = [
  { key: "inbox", label: "Inbox", icon: "file-tray-outline", badge: 2, badgeLabel: "2 个等你处理" },
  { key: "spaces", label: "Spaces", icon: "browsers-outline" },
];

describe("FloatingTabBar（iOS）", () => {
  it("选中项是 selected 胶囊、accent 着色，角标带读屏说明，点按回调", async () => {
    const onSelect = vi.fn();
    const renderer = render(<FloatingTabBar items={ITEMS} selected="inbox" onSelect={onSelect} />);
    const bar = byTestID(renderer.container, "floating-tab-bar");
    expect(bar.props.accessibilityRole).toBe("tablist");
    // iOS < 26 兜底：glass / glass-edge 半透明面。
    expect(bar.props.className).toContain("bg-glass");
    expect(bar.props.className).toContain("border-glass-edge");
    expect(bar.props.className).toContain("h-[62px]");
    expect(bar.props.style.boxShadow).toContain("rgba(255,255,255,0.08)");

    const inbox = byTestID(renderer.container, "tab-inbox");
    expect(inbox.props.className).toContain("bg-selected");
    expect(inbox.props.accessibilityState).toEqual({ selected: true });
    expect(inbox.props.accessibilityLabel).toBe("Inbox，2 个等你处理");
    expect(byTestID(renderer.container, "tab-spaces").props.className).not.toContain("bg-selected");
    expect(texts(renderer.container)).toContain("2");

    act(() => byTestID(renderer.container, "tab-spaces").props.onPress());
    expect(onSelect).toHaveBeenCalledWith("spaces");
    await act(async () => renderer.unmount());
  });

  it("iOS 26+ 改用系统玻璃，不再铺 glass token", async () => {
    platform.Version = "26.0";
    const renderer = render(<FloatingTabBar items={ITEMS} selected="spaces" onSelect={vi.fn()} />);
    expect(byTestID(renderer.container, "floating-tab-bar").props.className).not.toContain(
      "bg-glass",
    );
    await act(async () => renderer.unmount());
  });
});

describe("NavigationBar（Android M3）", () => {
  it("选中项 64×32 pill 用 primary-dim，标签加粗，角标读屏与安全区高度", async () => {
    platform.OS = "android";
    const onSelect = vi.fn();
    const renderer = render(<NavigationBar items={ITEMS} selected="inbox" onSelect={onSelect} />);
    const bar = byTestID(renderer.container, "navigation-bar");
    expect(bar.props.accessibilityRole).toBe("tablist");
    expect(bar.props.className).toContain("bg-card");
    expect(bar.props.style).toEqual({ height: 102, paddingBottom: 34 });
    const pill = byTestID(renderer.container, "tab-inbox-pill");
    expect(pill.props.className).toContain("h-[32px] w-[64px]");
    expect(pill.props.className).toContain("bg-primary-dim");
    expect(byTestID(renderer.container, "tab-spaces-pill").props.className).not.toContain(
      "bg-primary-dim",
    );
    expect(byTestID(renderer.container, "tab-inbox").props.accessibilityLabel).toBe(
      "Inbox，2 个等你处理",
    );
    act(() => byTestID(renderer.container, "tab-spaces").props.onPress());
    expect(onSelect).toHaveBeenCalledWith("spaces");
    await act(async () => renderer.unmount());
  });
});

describe("KeyCap / SpaceTile / Button accent", () => {
  it("KeyCap 平时 key 底、锁定 key-active 底，等宽字体", async () => {
    const renderer = render(
      <>
        <KeyCap testID="esc" label="esc" />
        <KeyCap testID="ctrl" label="⌃" accessibilityLabel="Control" active />
      </>,
    );
    expect(byTestID(renderer.container, "esc").props.className).toContain("bg-key ");
    const ctrl = byTestID(renderer.container, "ctrl");
    expect(ctrl.props.className).toContain("bg-key-active");
    expect(ctrl.props.accessibilityLabel).toBe("Control");
    expect(ctrl.props.accessibilityState).toMatchObject({ selected: true });
    const glyph = renderer.container.queryAll((e) => e.type === "Text")[0];
    expect(glyph?.props.className).toContain("font-mono");
    await act(async () => renderer.unmount());
  });

  it("SpaceTile 同名同色，四档取 tile-n 槽", async () => {
    expect(spaceTileTone("herdbeat")).toBe(spaceTileTone("herdbeat"));
    expect(new Set(["a", "b", "c", "d"].map(spaceTileTone))).toEqual(new Set([1, 2, 3, 4]));
    const renderer = render(<SpaceTile letter="H" tone={2} />);
    const tile = renderer.container.queryAll((e) => e.type === "View")[0];
    expect(tile?.props.className).toContain("bg-tile-2");
    expect(tile?.props.className).toContain("rounded-[10px]");
    await act(async () => renderer.unmount());
  });

  it("Button 默认是 accent 填充", async () => {
    const renderer = render(<Button>继续</Button>);
    const button = renderer.container.queryAll((e) => e.props.accessibilityRole === "button")[0];
    expect(button?.props.className).toContain("bg-accent");
    const label = renderer.container.queryAll((e) => e.type === "Text")[0];
    expect(label?.props.className).toContain("text-accent-foreground");
    await act(async () => renderer.unmount());
  });
});
