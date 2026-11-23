import { act, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindDrawerDriver } from "../../platform/navigation/drawer/drawerController";
import { useRegisterTabScrollToTop } from "../../platform/navigation/tabScrollToTop";
import { RootIndexRoute } from "./RootIndexRoute";
import { TabsLayout } from "./TabsLayout";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Listeners = { tabPress?: (event: unknown) => void; focus?: () => void };
type ScreenListenersFn = (arg: {
  route: { name: string };
  navigation: { isFocused: () => boolean };
}) => Listeners;

/**
 * 假 NativeTabs：原生容器在 vitest 下跑不起来，只经 spy 截下 props 供断言；`screen` 充当 tab 屏体，
 * 挂在容器之内（与真实树一样落在回顶注册表的 Provider 之下）。
 */
const mocks = vi.hoisted(() => ({
  nativeTabs: vi.fn<(props: { screenListeners: ScreenListenersFn }) => void>(),
  trigger: vi.fn<(props: Record<string, unknown>) => void>(),
  icon: vi.fn<(props: Record<string, unknown>) => void>(),
  label: vi.fn<(props: { children?: ReactNode }) => void>(),
  redirect: vi.fn<(props: { href: string }) => void>(),
  screen: { current: null as ReactNode },
}));

vi.mock("expo-router", () => ({
  // root 入口的冷启动落点：只截 `href` 供断言（真实 Redirect 会直接改导航状态）。
  Redirect: function Redirect(props: { href: string }) {
    mocks.redirect(props);
    return null;
  },
}));

vi.mock("expo-router/native-tabs", () => {
  const Trigger = Object.assign(
    function Trigger(props: Record<string, unknown> & { children?: ReactNode }) {
      mocks.trigger(props);
      return <>{props.children}</>;
    },
    {
      Icon: function Icon(props: Record<string, unknown>) {
        mocks.icon(props);
        return null;
      },
      Label: function Label(props: { children?: ReactNode }) {
        mocks.label(props);
        return null;
      },
      Badge: function Badge() {
        return null;
      },
    },
  );
  const NativeTabs = Object.assign(
    function NativeTabs(props: { screenListeners: ScreenListenersFn; children: ReactNode }) {
      mocks.nativeTabs(props);
      return (
        <>
          {props.children}
          {mocks.screen.current}
        </>
      );
    },
    { Trigger },
  );
  return { NativeTabs };
});
// 抽屉宿主（Reanimated / RNGH）在 vitest 下跑不起来，透传 children；关抽屉的接线经真 drawerController 断言。
vi.mock("./drawer/GlobalDrawer", () => ({
  GlobalDrawer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: "26.5" },
}));
// macro 展开后 `t` 落在 `@lingui/react` 的 `useLingui()._` 上，替身按原文回吐。
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: { id: string; message?: string }) => descriptor.message ?? descriptor.id,
  }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "primary",
    primaryDim: "primaryDim",
    background: "background",
  }),
}));

/** 站在 trade 槽里的假容器——断言回顶信号有没有落到它身上。 */
function FakeTradeScroll({ scrollToTop }: { scrollToTop: () => void }) {
  useRegisterTabScrollToTop("trade", scrollToTop);
  return null;
}

async function renderLayout(scrollToTop: () => void) {
  mocks.screen.current = <FakeTradeScroll scrollToTop={scrollToTop} />;
  const renderer = createRoot();
  await act(async () => renderer.render(<TabsLayout />));
  return renderer;
}

function pressTab(name: string, isFocused: boolean) {
  const screenListeners = mocks.nativeTabs.mock.lastCall?.[0].screenListeners;
  const listeners = screenListeners?.({
    route: { name },
    navigation: { isFocused: () => isFocused },
  });
  listeners?.tabPress?.({ data: { isPrevented: false } });
}

describe("TabsLayout（SIGLA-942 / ADR-0157）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("按下已激活的 tab：回顶信号落到该 tab 注册的容器", async () => {
    const scrollToTop = vi.fn();
    const renderer = await renderLayout(scrollToTop);

    await act(async () => pressTab("trade", true));

    expect(scrollToTop).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("按下未激活的 tab：只切换，不回顶", async () => {
    const scrollToTop = vi.fn();
    const renderer = await renderLayout(scrollToTop);

    await act(async () => pressTab("trade", false));

    expect(scrollToTop).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("换到某个 tab（深链 / 点通知的程序化切换）即关全局抽屉（ADR-0286 §6）", async () => {
    const driver = { open: vi.fn(), close: vi.fn(), closeAfterPush: vi.fn() };
    const unbind = bindDrawerDriver(driver);
    const renderer = await renderLayout(vi.fn());

    const screenListeners = mocks.nativeTabs.mock.lastCall?.[0].screenListeners;
    await act(async () =>
      screenListeners?.({
        route: { name: "portfolio" },
        navigation: { isFocused: () => true },
      }).focus?.(),
    );

    expect(driver.close).toHaveBeenCalledTimes(1);
    unbind();
    await act(async () => renderer.unmount());
  });

  it("iOS 图标走 SF Symbols 实心款、Android 保留品牌 drawable（SIGLA-1692）", async () => {
    const renderer = await renderLayout(vi.fn());

    expect(mocks.icon.mock.calls.map(([props]) => [props.sf, props.drawable])).toEqual([
      ["sparkles", { default: "tab_bot", selected: "tab_bot_selected" }],
      [
        "arrow.left.arrow.right.circle.fill",
        { default: "tab_trade", selected: "tab_trade_selected" },
      ],
      ["chart.pie.fill", { default: "tab_prediction", selected: "tab_prediction_selected" }],
      ["person.crop.circle.fill", { default: "tab_portfolio", selected: "tab_portfolio_selected" }],
      ["magnifyingglass", { default: "tab_search", selected: "tab_search_selected" }],
    ]);
    expect(mocks.icon.mock.calls.some(([props]) => "xcasset" in props)).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("底栏按 ADR-0286 §1 排成 Chats · Trade · Account · Search；prediction 常量隐藏；每格关掉系统自动 inset 与系统回顶", async () => {
    const renderer = await renderLayout(vi.fn());

    const triggers = mocks.trigger.mock.calls.map(([props]) => props);
    const destinations = triggers.filter((t) => t.role === undefined);
    expect(destinations.map((t) => [t.name, t.testID, t.hidden])).toEqual([
      ["bot", "tab-bot", false],
      ["trade", "tab-trade", false],
      ["prediction", "tab-prediction", true],
      ["portfolio", "tab-portfolio", false],
    ]);
    // 触发件顺序即屏上从左到右的顺序 ⇒ 文案顺序就是用户看到的格序（隐藏格不计）。
    expect(mocks.label.mock.calls.map(([props]) => props.children)).toEqual([
      "Chats",
      "Trade",
      "Prediction",
      "Account",
      "Search",
    ]);
    for (const trigger of destinations) {
      expect(trigger.disableAutomaticContentInsets).toBe(true);
      expect(trigger.disableScrollToTop).toBe(true);
    }
    await act(async () => renderer.unmount());
  });

  it("冷启动（无深链）默认落在 Chats —— 即底栏第一格（SIGLA-2350 / ADR-0286 §1）", async () => {
    const tabsRenderer = await renderLayout(vi.fn());
    const firstVisible = mocks.trigger.mock.calls
      .map(([props]) => props)
      .filter((trigger) => trigger.role === undefined && trigger.hidden !== true)[0];

    // root 入口的 redirect 与底栏第一格同源（`DEFAULT_TAB`）：换序 / 改默认而不改另一处，这条一起红。
    expect(firstVisible?.name).toBe("bot");
    const routeRenderer = createRoot();
    await act(async () => routeRenderer.render(<RootIndexRoute />));
    expect(mocks.redirect.mock.calls.map(([props]) => props.href)).toEqual([
      `/(tabs)/${firstVisible?.name}`,
    ]);

    await act(async () => {
      routeRenderer.unmount();
      tabsRenderer.unmount();
    });
  });

  it("搜索 tab（ADR-0248）：末格、系统 search 角色、可选中、不关自动搜索激活与自动 inset", async () => {
    const renderer = await renderLayout(vi.fn());

    const last = mocks.trigger.mock.calls.at(-1)?.[0];
    expect(last).toMatchObject({ name: "search", testID: "tab-search", role: "search" });
    expect(last?.disabled).toBeUndefined();
    expect(last?.disableAutomaticSearchActivation).toBeUndefined();
    expect(last?.disableAutomaticContentInsets).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("点搜索 tab：交给系统切 tab 激活搜索，不发回顶信号", async () => {
    const scrollToTop = vi.fn();
    const renderer = await renderLayout(scrollToTop);

    await act(async () => pressTab("search", false));
    await act(async () => pressTab("search", true));

    expect(scrollToTop).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});
