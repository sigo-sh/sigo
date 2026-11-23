// SIGLA-1696（ADR-0203 决策 3）：Header 是原生导航栏的声明式配置件——把 props 翻成 native-stack 的
// screen options 交给 expo-router `Stack.Screen`，自己只在屏体里渲染 `sub` 行。
import { act, createElement, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { FONT_FAMILY } from "../../../platform/theme/fontFamily";
import { typeRamp } from "../../../platform/theme/typeRamp.generated";
import { Header } from "./Header";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const env = vi.hoisted(() => ({ version: "18.0" }));

vi.mock("react-native", () => ({
  Platform: {
    OS: "ios",
    get Version() {
      return env.version;
    },
  },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../../primitives/icon-button/IconButton", () => ({
  IconButton: "IconButton",
}));
vi.mock("expo-router", () => ({ Stack: { Screen: "StackScreen" } }));
vi.mock("expo-router/react-navigation", async () => {
  const { createContext } = await vi.importActual<typeof import("react")>("react");
  return { HeaderHeightContext: createContext<number | undefined>(undefined) };
});
vi.mock("../../../platform/theme/ThemeScope", () => ({
  ThemeScope: ({
    children,
    ...scope
  }: {
    children: ReactElement;
    theme: string;
    surface: string;
  }) => createElement("ThemeScope", scope, children),
}));
vi.mock("../../../platform/theme/themeState", () => ({
  useResolvedTheme: () => "dark",
  useScreenSurface: () => "grouped",
  useSurfaceLevel: () => "base",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ background: "#bg", foreground: "#fg" }),
}));

interface HeaderOptions {
  readonly headerShown: boolean;
  readonly title: string;
  readonly headerBackButtonDisplayMode: string;
  readonly headerBackVisible: boolean;
  readonly headerShadowVisible: boolean;
  readonly headerTintColor: string;
  readonly headerStyle?: { readonly backgroundColor: string };
  readonly headerTransparent: boolean;
  readonly headerLargeTitleEnabled: boolean;
  readonly headerLargeTitleShadowVisible: boolean;
  readonly headerLargeStyle?: { readonly backgroundColor: string };
  readonly headerLargeTitleStyle: {
    readonly fontFamily: string;
    readonly fontSize: number;
    readonly color: string;
  };
  readonly headerTitleStyle: { readonly fontFamily: string; readonly color: string };
  readonly headerTitle?: () => ReactElement;
  readonly headerLeft?: () => ReactElement;
  readonly unstable_headerLeftItems?: () => ReadonlyArray<{
    readonly type: string;
    readonly element: ReactElement;
    readonly hidesSharedBackground?: boolean;
  }>;
  readonly headerRight?: () => ReactElement;
  readonly unstable_headerRightItems?: () => ReadonlyArray<{
    readonly type: string;
    readonly label: string;
    readonly accessibilityLabel?: string;
    readonly labelStyle?: { readonly fontFamily?: string; readonly fontWeight?: string };
    readonly icon?: { readonly type: string; readonly name: string };
    readonly sharesBackground?: boolean;
    readonly onPress: () => void;
  }>;
  readonly headerSearchBarOptions?: {
    readonly placeholder: string;
    readonly onChangeText: (event: { nativeEvent: { text: string } }) => void;
    readonly autoCapitalize: string;
    readonly obscureBackground: boolean;
    readonly hideWhenScrolling: boolean;
    readonly hideNavigationBar: boolean;
    readonly autoFocus?: boolean;
  };
}

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function optionsOf(container: TestInstance): HeaderOptions {
  const screen = container.queryAll((element) => element.type === "StackScreen")[0];
  return screen?.props.options as HeaderOptions;
}

describe("Header → 原生导航栏 options", () => {
  it("开原生头：标题、系统返回键只留字形、前景色 tint、底色跟屏型", () => {
    const options = optionsOf(render(<Header title="History" />));

    expect(options.headerShown).toBe(true);
    expect(options.title).toBe("History");
    expect(options.headerBackButtonDisplayMode).toBe("minimal");
    expect(options.headerTintColor).toBe("#fg");
    expect(options.headerStyle?.backgroundColor).toBe("#bg");
    expect(options.headerTitleStyle.color).toBe("#fg");
  });

  it("border 默认开，border={false} 关掉底部分隔线", () => {
    expect(optionsOf(render(<Header title="A" />)).headerShadowVisible).toBe(true);
    expect(optionsOf(render(<Header title="A" border={false} />)).headerShadowVisible).toBe(false);
  });

  it("left / right 进原生头左右槽；不给则不占槽（系统返回键留在左侧）", () => {
    const left = <View testID="left" />;
    const right = <View testID="right" />;
    const withSlots = optionsOf(render(<Header title="A" left={left} right={right} />));
    const bare = optionsOf(render(<Header title="A" />));

    expect((withSlots.headerLeft?.().props as { children: unknown }).children).toBe(left);
    expect(withSlots.headerBackVisible).toBe(true);
    expect((withSlots.headerRight?.().props as { children: unknown }).children).toBe(right);
    expect(bare.headerLeft).toBeUndefined();
    expect(bare.headerRight).toBeUndefined();
    expect(bare.unstable_headerRightItems).toBeUndefined();
  });

  it("旧系统：rightLabel 是 44 高文字按钮，不进原生栏项", () => {
    const onPress = vi.fn();
    const options = optionsOf(
      render(<Header title="Bot" rightLabel="Edit" onRightLabelPress={onPress} />),
    );
    expect(options.unstable_headerRightItems).toBeUndefined();
    const slot = options.headerRight?.();
    const button = (slot?.props as { children: TestInstance }).children;
    expect(button.props.accessibilityLabel).toBe("Edit");
    expect(button.props.className).toContain("h-[44px]");
    expect(button.props.className).toContain("px-gutter");
    act(() => button.props.onPress());
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("槽位内容包上所在屏的主题作用域（header 树不在 Screen 的 ThemeScope 里）", () => {
    const slot = optionsOf(
      render(<Header title="A" right={<View testID="right" />} />),
    ).headerRight?.();

    expect((slot?.type as { name: string }).name).toBe("ThemeScope");
    expect(slot?.props).toMatchObject({ theme: "dark", surface: "grouped", level: "base" });
  });

  it("titleView 进原生头标题槽（替代文字标题）；不给则走文字标题", () => {
    const chip = <View testID="title-chip" />;
    const custom = optionsOf(render(<Header title="BTC" titleView={chip} />));
    const plain = optionsOf(render(<Header title="BTC" />));

    expect((custom.headerTitle?.().props as { children: unknown }).children).toBe(chip);
    // 文字标题仍在：返回菜单与读屏用它作屏名
    expect(custom.title).toBe("BTC");
    expect(plain.headerTitle).toBeUndefined();
  });

  it("sub 渲染在屏体里，不进原生头", () => {
    const container = render(<Header title="A" sub={<View testID="sub-row" />} />);

    expect(container.queryAll((element) => element.props.testID === "sub-row")).toHaveLength(1);
    // 与迁移前同一页槽内缩，sub 行不贴屏幕左缘
    const [wrapper] = container.queryAll((element) => element.type === "View");
    expect(wrapper?.props.className).toContain("px-[18px]");
  });
});

function View(props: { readonly testID: string }) {
  return createElement("View", props);
}

describe("Header → 大标题", () => {
  it("large 开原生大标题，默认 inline", () => {
    expect(optionsOf(render(<Header title="Bot" large />)).headerLargeTitleEnabled).toBe(true);
    expect(optionsOf(render(<Header title="Bot" />)).headerLargeTitleEnabled).toBe(false);
  });

  it("大标题取 display 档、800 字重、前景色，无分隔阴影，栏底色同 inline 栏", () => {
    const options = optionsOf(render(<Header title="Bot" large />));
    expect(options.headerLargeTitleStyle).toEqual({
      fontFamily: FONT_FAMILY.sans[800],
      fontSize: typeRamp.display.size,
      color: "#fg",
    });
    expect(options.headerLargeTitleShadowVisible).toBe(false);
    expect(options.headerLargeStyle).toEqual(options.headerStyle);
  });
});

// SIGLA-1698：iOS 26+ 栏是玻璃底板，内容从栏下滚过；旧系统保持不透明头（上面各例即 iOS 18 口径）。
describe("Header → iOS 26+ 透明玻璃头", () => {
  async function loadOnIos26() {
    vi.resetModules();
    env.version = "26.0";
    const module = await import("./Header");
    // 重置模块后 context 也是新实例，要与新 Header 取同一份
    const navigation = await import("expo-router/react-navigation");
    env.version = "18.0";
    return { GlassHeader: module.Header, HeaderHeightContext: navigation.HeaderHeightContext };
  }

  it("透明头：不给栏底色、不画分隔线（分层交给 scroll edge effect）", async () => {
    const { GlassHeader } = await loadOnIos26();
    const options = optionsOf(render(<GlassHeader title="History" />));

    expect(options.headerTransparent).toBe(true);
    expect(options.headerStyle).toBeUndefined();
    expect(options.headerShadowVisible).toBe(false);
  });

  it("文字栏按钮走系统栏项：600 / title 字号，不占 headerRight", async () => {
    const { GlassHeader } = await loadOnIos26();
    const onPress = vi.fn();
    const options = optionsOf(
      render(<GlassHeader title="Bot" rightLabel="Edit" onRightLabelPress={onPress} />),
    );
    expect(options.headerRight).toBeUndefined();
    const [item] = options.unstable_headerRightItems?.() ?? [];
    expect(item).toMatchObject({
      type: "button",
      label: "Edit",
      accessibilityLabel: "Edit",
      labelStyle: {
        fontFamily: FONT_FAMILY.sans[600],
        fontWeight: "600",
        fontSize: typeRamp.title.size,
      },
    });
    // 显式字色会盖住玻璃胶囊，浅色栏上洗成白字。颜色交给栏的 headerTintColor。
    expect(item?.labelStyle === undefined || !("color" in item.labelStyle)).toBe(true);
    item?.onPress();
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("图标栏按钮走系统符号，单颗不共享背景，label 留空", async () => {
    const { GlassHeader } = await loadOnIos26();
    const onPress = vi.fn();
    const options = optionsOf(
      render(
        <GlassHeader
          title="BTC"
          rightIcons={[{ name: "star", accessibilityLabel: "Remove from favorites", onPress }]}
        />,
      ),
    );
    const [item] = options.unstable_headerRightItems?.() ?? [];
    expect(item).toMatchObject({
      type: "button",
      label: "",
      accessibilityLabel: "Remove from favorites",
      icon: { type: "sfSymbol", name: "star.fill" },
    });
    // 显式 tint 会把玻璃胶囊的符号洗掉，颜色交给栏的 headerTintColor。
    expect(item === undefined || !("tintColor" in item)).toBe(true);
    expect(item?.sharesBackground).toBeUndefined();
  });

  it("leftGlass={false}：左槽走 custom 栏项并隐藏系统玻璃底，默认仍是 headerLeft", async () => {
    const { GlassHeader } = await loadOnIos26();
    const left = <View testID="avatar" />;
    const bare = optionsOf(render(<GlassHeader title="A" left={left} leftGlass={false} />));
    const glassy = optionsOf(render(<GlassHeader title="A" left={left} />));

    expect(bare.headerLeft).toBeUndefined();
    const [item] = bare.unstable_headerLeftItems?.() ?? [];
    expect(item).toMatchObject({ type: "custom", hidesSharedBackground: true });
    expect(
      render(item?.element ?? <View testID="none" />).queryAll((e) => e.props.testID === "avatar"),
    ).toHaveLength(1);
    expect(glassy.headerLeft).toBeDefined();
    expect(glassy.unstable_headerLeftItems).toBeUndefined();
  });

  it("leftGlass={false} 在旧系统上照常走 headerLeft（无玻璃底可隐藏）", () => {
    const options = optionsOf(
      render(<Header title="A" left={<View testID="avatar" />} leftGlass={false} />),
    );
    expect(options.headerLeft).toBeDefined();
    expect(options.unstable_headerLeftItems).toBeUndefined();
  });

  it("sub 行先让开栏高，不被玻璃底板盖住", async () => {
    const { GlassHeader, HeaderHeightContext } = await loadOnIos26();
    const container = render(
      <HeaderHeightContext.Provider value={116}>
        <GlassHeader title="A" sub={<View testID="sub-row" />} />
      </HeaderHeightContext.Provider>,
    );
    const [wrapper] = container.queryAll((element) => element.type === "View");

    expect(wrapper?.props.style).toEqual({ paddingTop: 116 });
  });
});

describe("Header search → 原生搜索栏（ADR-0248）", () => {
  it("不给 search 不挂搜索栏", () => {
    expect(optionsOf(render(<Header title="A" />)).headerSearchBarOptions).toBeUndefined();
  });

  it("search 翻成 headerSearchBarOptions：占位、文本回调拆 nativeEvent、不压暗不随滚动藏起、激活时收起导航栏", () => {
    const onChangeText = vi.fn();
    const bar = optionsOf(
      render(<Header title="Search" search={{ placeholder: "Find", onChangeText }} />),
    ).headerSearchBarOptions;

    expect(bar).toMatchObject({
      placeholder: "Find",
      autoCapitalize: "none",
      obscureBackground: false,
      hideWhenScrolling: false,
      // 激活时收起导航栏，结果贴状态栏（系统默认；ADR-0286 §4 2026-11-19 修订后 Search 不放头像）
      hideNavigationBar: true,
    });
    expect(bar?.autoFocus).toBeUndefined();
    bar?.onChangeText({ nativeEvent: { text: "BTC" } });
    expect(onChangeText).toHaveBeenCalledWith("BTC");
  });

  it("autoFocus 只在显式给时透传", () => {
    const bar = optionsOf(
      render(
        <Header
          title="Search"
          search={{ placeholder: "Find", onChangeText: vi.fn(), autoFocus: true }}
        />,
      ),
    ).headerSearchBarOptions;
    expect(bar?.autoFocus).toBe(true);
  });
});
