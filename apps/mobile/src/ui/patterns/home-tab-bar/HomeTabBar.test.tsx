import { act } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HomeTabContext, type HomeTabBarProps } from "./homeTabContext.ts";
import { redirectSystemPath } from "./routes/+native-intent.ts";
import HomeTabLayout from "./routes/_layout.tsx";

const state = vi.hoisted(() => ({
  platform: { OS: "ios" },
  pathname: "/",
  router: { navigate: vi.fn() },
}));

vi.mock("react-native", () => ({ Platform: state.platform }));
vi.mock("expo-router", () => ({
  ThemeProvider: "NavigationThemeProvider",
  DarkTheme: {},
  DefaultTheme: {},
  useRouter: () => state.router,
  usePathname: () => state.pathname,
}));
vi.mock("expo-router/native-tabs", async () => {
  const { createElement } = await import("react");
  const host = (name: string) => (props: Record<string, unknown>) => createElement(name, props);
  return {
    NativeTabs: Object.assign(host("NativeTabs"), {
      Trigger: Object.assign(host("NativeTabTrigger"), {
        Icon: host("NativeTabIcon"),
        Label: host("NativeTabLabel"),
        Badge: host("NativeTabBadge"),
      }),
    }),
  };
});
vi.mock("../../../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({ fg: "foreground", surfaceCanvas: "canvas", fillRegular: "regular" }),
}));

function props(selected: "inbox" | "spaces" = "inbox"): HomeTabBarProps {
  return {
    items: [
      {
        key: "inbox",
        label: "Inbox",
        icon: { sf: "tray.fill", md: "inbox" },
        badge: 102,
        badgeLabel: "102 个等你处理",
      },
      { key: "spaces", label: "Spaces", icon: { sf: "square.stack.fill", md: "view_agenda" } },
    ],
    selected,
    onSelect: vi.fn(),
    inbox: null,
    spaces: null,
  };
}

beforeEach(() => {
  state.platform.OS = "ios";
  state.pathname = "/";
  state.router.navigate.mockClear();
});

describe("首页原生标签导航", () => {
  it("iOS 把玻璃与选中态交给系统；标签点按回传外壳，角标包含请求数", () => {
    const input = props();
    const root = createRoot();
    act(() =>
      root.render(
        <HomeTabContext value={input}>
          <HomeTabLayout />
        </HomeTabContext>,
      ),
    );
    const bar = root.container.queryAll((node) => node.type === "NativeTabs")[0];
    expect(bar?.props.backgroundColor).toBeUndefined();
    expect(bar?.props.tintColor).toBe("foreground");
    expect(bar?.props.minimizeBehavior).toBe("never");
    expect(bar?.props.disableTransparentOnScrollEdge).toBe(true);
    const triggers = root.container.queryAll((node) => node.type === "NativeTabTrigger");
    expect(triggers[0]?.props.accessibilityLabel).toBe("Inbox, 102 个等你处理");
    expect(
      root.container.queryAll((node) => node.type === "NativeTabBadge")[0]?.props.children,
    ).toBe("99+");
    act(() => triggers[1]?.props.listeners.tabPress());
    expect(input.onSelect).toHaveBeenCalledWith("spaces");
    act(() => root.unmount());
  });

  it("外壳从终端或推送选择 Spaces 时同步路由；设置隐藏底栏而不移除标签", () => {
    const root = createRoot();
    act(() =>
      root.render(
        <HomeTabContext value={{ ...props("spaces"), hidden: true }}>
          <HomeTabLayout />
        </HomeTabContext>,
      ),
    );
    expect(state.router.navigate).toHaveBeenCalledWith("/spaces");
    expect(root.container.queryAll((node) => node.type === "NativeTabs")[0]?.props.hidden).toBe(
      true,
    );
    expect(root.container.queryAll((node) => node.type === "NativeTabTrigger")).toHaveLength(2);
    act(() => root.unmount());
  });

  it("Android 给系统 Material 3 底栏提供背景和选中指示器", () => {
    state.platform.OS = "android";
    const root = createRoot();
    act(() =>
      root.render(
        <HomeTabContext value={props()}>
          <HomeTabLayout />
        </HomeTabContext>,
      ),
    );
    const bar = root.container.queryAll((node) => node.type === "NativeTabs")[0];
    expect(bar?.props.backgroundColor).toBe("canvas");
    expect(bar?.props.indicatorColor).toBe("regular");
    expect(
      root.container.queryAll((node) => node.type === "NativeTabTrigger")[0]?.props
        .disableAutomaticContentInsets,
    ).toBe(false);
    act(() => root.unmount());
  });

  it("仅接受内部初始标签地址；系统扫码、终端与登录 URL 不得改写标签路由", () => {
    expect(redirectSystemPath({ path: "/spaces", initial: true })).toBe("/spaces");
    for (const path of [
      "sigo://add-device?code=test",
      "sigo://inbox",
      "sigo://auth/callback",
      "https://sigo.sh/terminals/t1",
    ]) {
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
      expect(redirectSystemPath({ path, initial: true })).toBeNull();
    }
  });
});
