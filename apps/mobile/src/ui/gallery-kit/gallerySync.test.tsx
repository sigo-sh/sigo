/// <reference types="vite/client" />
// 组件 Gallery 同步闸（ADR-0185 决策 7，SIGLA-1592 / SIGLA-1593）：入口 `ui/index.ts` 每个组件导出都必须有 Gallery 故事。
//   · 有故事：某个 `*.gallery.tsx` 的 `components` 认领了它（且故事与组件同层）
//   · 非组件导出（hook / 纯函数 / 常量 / 数学模块）：进 `NON_COMPONENT_EXEMPTIONS`，显式登记——唯一的豁免口
// 新增组件导出没写故事即红；没有「先欠着」的待办表。
// 另把每个故事的每个 case 都真渲染一遍：故事坏了在这里红，不必等到设备上点进去才发现。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, createElement, type ComponentType } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { GalleryStory } from "./story";
import { storyLocationOf, type UiLayer } from "./storyPath";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 原生模块换成宿主字符串替身：本测试只关心故事能装配、能渲染，不测视觉。
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  RefreshControl: "RefreshControl",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
  Keyboard: { dismiss: () => undefined },
  StyleSheet: { absoluteFill: {} },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  Platform: {
    OS: "ios",
    select: <T,>(options: { ios?: T; default?: T }) => options.ios ?? options.default,
  },
  Appearance: {
    getColorScheme: () => "light",
    addChangeListener: () => ({ remove: () => undefined }),
  },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Defs: "Defs",
  G: "G",
  Line: "Line",
  LinearGradient: "LinearGradient",
  Path: "Path",
  Polyline: "Polyline",
  Rect: "Rect",
  Stop: "Stop",
  Svg: "Svg",
}));
vi.mock("react-native-gesture-handler", () => {
  const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain });
  return {
    GestureDetector: "GestureDetector",
    Gesture: { Pan: () => chain, Tap: () => chain, Race: () => chain },
  };
});
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", async () => {
  const { createElement } = await vi.importActual<typeof import("react")>("react");
  return {
    default: ({ children }: { children?: unknown }) =>
      createElement("Swipeable", null, children as never),
  };
});
vi.mock("@expo/vector-icons", () => ({ Ionicons: Object.assign(() => null, { glyphMap: {} }) }));
// SwiftUI 宿主（Menu / ContextMenu / Toggle / Picker / Slider / ContentUnavailableView）：带槽位的组件替身成透传子节点的函数组件
vi.mock("@expo/ui/swift-ui", async () => {
  const { createElement } = await vi.importActual<typeof import("react")>("react");
  const passthrough =
    (name: string) =>
    ({ children }: { children?: unknown }) =>
      createElement(name, null, children as never);
  return {
    Host: passthrough("Host"),
    RNHostView: passthrough("RNHostView"),
    Menu: passthrough("SwiftMenu"),
    Picker: passthrough("Picker"),
    Text: passthrough("SwiftText"),
    Button: passthrough("SwiftButton"),
    Toggle: passthrough("SwiftToggle"),
    Slider: passthrough("SwiftSlider"),
    ContentUnavailableView: passthrough("ContentUnavailableView"),
    Rectangle: passthrough("Rectangle"),
    ContextMenu: Object.assign(passthrough("SwiftContextMenu"), {
      Items: passthrough("Items"),
      Trigger: passthrough("Trigger"),
      Preview: passthrough("Preview"),
    }),
  };
});
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  tag: (value: string) => ({ tag: value }),
  pickerStyle: (style: string) => ({ pickerStyle: style }),
  tint: (color: string) => ({ tint: color }),
  labelsHidden: () => ({ labelsHidden: true }),
  disabled: (value: boolean) => ({ disabled: value }),
  controlSize: (size: string) => ({ controlSize: size }),
  accessibilityLabel: (label: string) => ({ accessibilityLabel: label }),
  accessibilityIdentifier: (id: string) => ({ accessibilityIdentifier: id }),
  foregroundStyle: (style: string) => ({ foregroundStyle: style }),
  glassEffect: (params: unknown) => ({ glassEffect: params }),
}));
vi.mock("@react-native-community/datetimepicker", () => ({
  default: "RNDateTimePicker",
  DateTimePickerAndroid: { open: () => undefined },
}));
// Header 是原生导航栏配置件：故事里只断言能渲染，options 交给替身吞掉。
vi.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
vi.mock("expo-router/react-navigation", async () => {
  const { createContext } = await vi.importActual<typeof import("react")>("react");
  return { HeaderHeightContext: createContext<number | undefined>(undefined) };
});
vi.mock("expo-clipboard", () => ({ setStringAsync: () => Promise.resolve(true) }));
vi.mock("react-native-qrcode-styled", () => ({ default: "QRCodeStyled" }));
vi.mock("react-native-worklets", () => ({
  scheduleOnUI: (worklet: (...args: unknown[]) => void, ...args: unknown[]) => worklet(...args),
}));
vi.mock("react-native-safe-area-context", async () => {
  const { createContext } = await vi.importActual<typeof import("react")>("react");
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return { SafeAreaInsetsContext: createContext(insets), useSafeAreaInsets: () => insets };
});
vi.mock("react-native-pager-view", async () =>
  (await import("../../../__mocks__/pagerViewMock")).createPagerViewMock(),
);
// 虚拟化列表只在设备上有意义；这里换宿主字符串，故事照样装配。
vi.mock("../infra/flash-list/FlashList", () => ({ FlashList: "FlashList" }));
// `Coin` 的 logo 清单走 React Query + 网络配置；闸只验装配，一律按「无 logo」落回品牌色头像。
vi.mock("../../platform/asset-branding/useAssetLogo", () => ({
  useAssetLogo: () => ({ status: "missing" }),
}));
vi.mock("../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: (coin: string) => ({
    network: "testnet",
    kind: "perp",
    protocolIdentity: coin,
  }),
}));
vi.mock("../../platform/feedback/feedback", () => ({
  notify: () => undefined,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../platform/haptics/haptics", () => ({
  hapticSelection: () => undefined,
  hapticImpact: () => undefined,
  hapticSuccess: () => undefined,
  hapticError: () => undefined,
}));
vi.mock("@lingui/react", () => {
  const translate = (d: string | { id: string; message?: string }) =>
    typeof d === "string" ? d : (d.message ?? d.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "writable",
  }),
);

/** 非组件导出：按名登记，不要求故事。**只许放 hook / 纯函数 / 常量**（下方用例断言无一是组件）。 */
const NON_COMPONENT_EXEMPTIONS = [
  // foundation
  "capsule",
  "capsuleShape",
  "supportsLiquidGlass",
  "concentric",
  "hitSlopFor",
  "RAD",
  "motionDurations",
  "motionEasings",
  "toneClass",
  "fixedColors",
  "ICON_SF_SYMBOLS",
  // primitives
  "useLineTabsIndicator",
  "skeletonSlotKeys",
  "useChartScrubGesture",
  "NO_HIT",
  "nearestPointIndexByX",
  "scrubValueAt",
  "stackReadoutYByAnchor",
  "PERCENT_NOTCHES",
  "clampPercent",
  "positionToPercent",
  "snapToNotch",
  "areaCurvePoints",
  "pointsToAreaPath",
  "pointsToPolyline",
  // infra
  "useHeaderOverlap",
  "PUSH_HEADER_BASE_OPTIONS",
  "useSwipeTabsPager",
  "dismissAllSheets",
  "isSheetOpen",
  "subscribeSheetIdle",
  "useIsSheetOpen",
  "useIsSheetOccludingScreen",
  "useSheet",
  "useSheetWith",
  "useSheetBodyAlive",
  "sheetBodyListMaxHeight",
  "KEYBOARD_BOTTOM_OFFSET",
  "useLongPressCopyAddress",
  "useCopy",
  "useConfirmDestructive",
] as const;

/** 解析入口源码：运行时导出名 → 所在层（跳过 `type` 导出）。入口本身不 import——那会拖进整棵原生依赖。 */
function entryExports(): ReadonlyMap<string, UiLayer> {
  const source = readFileSync(resolve(import.meta.dirname, "../index.ts"), "utf8");
  const exports = new Map<string, UiLayer>();
  for (const match of source.matchAll(/export\s+(type\s+)?\{([^}]*)\}\s+from\s+"\.\/(\w+)\//g)) {
    const [, typeOnly, names, layer] = match;
    if (typeOnly !== undefined) continue;
    for (const raw of names.split(",")) {
      const name = raw.trim();
      if (name === "" || name.startsWith("type ")) continue;
      exports.set(name, layer as UiLayer);
    }
  }
  return exports;
}

/** 组件 = PascalCase 且含小写（`Button` / `FlashList`）；`RAD` / `NO_HIT` 是常量，`use*` / camelCase 是 hook 与函数。 */
function isComponentName(name: string): boolean {
  return /^[A-Z]/.test(name) && /[a-z]/.test(name);
}

const storyModules = import.meta.glob<{ story: GalleryStory }>("../**/*.gallery.tsx", {
  eager: true,
});
const storySources = import.meta.glob<string>("../**/*.gallery.tsx", {
  eager: true,
  query: "?raw",
  import: "default",
});
const stories = Object.entries(storyModules).map(([path, module]) => ({
  path,
  location: storyLocationOf(path),
  story: module.story,
}));
const exportsByName = entryExports();
const storied = new Map<string, unknown>(
  stories.flatMap(({ location, story }) =>
    story.components.map((name) => [name, location] as const),
  ),
);

describe("组件 Gallery 同步闸（ADR-0185 决策 7）", () => {
  it("入口解析出了导出（防正则失配导致整个闸空跑）", () => {
    expect(exportsByName.size).toBeGreaterThan(50);
    expect(exportsByName.get("Button")).toBe("primitives");
  });

  it("每个故事文件都在「层/组件文件夹/X.gallery.tsx」形状上，路由 id 不重名", () => {
    expect(stories.filter(({ location }) => location === null).map(({ path }) => path)).toEqual([]);
    const ids = stories.map(({ location }) => location?.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("故事认领的组件真从入口导出，且与组件同层", () => {
    const mismatched = stories.flatMap(({ path, location, story }) =>
      story.components
        .filter((name) => exportsByName.get(name) !== location?.layer)
        .map((name) => `${path} → ${name}`),
    );
    expect(mismatched).toEqual([]);
  });

  it("故事真的渲染了它认领的组件（源码里有 `<Name`，防只挂名不演示）", () => {
    const unrendered = stories.flatMap(({ path, story }) =>
      story.components
        .filter((name) => !storySources[path]?.includes(`<${name}`))
        .map((name) => `${path} → ${name}`),
    );
    expect(unrendered).toEqual([]);
  });

  it("入口每个组件导出都有故事；每个非组件导出都在豁免表里", () => {
    const exempt = new Set<string>(NON_COMPONENT_EXEMPTIONS);
    const unregistered = [...exportsByName.keys()].filter(
      (name) => !storied.has(name) && !exempt.has(name),
    );
    expect(unregistered, "新导出要么写 *.gallery.tsx，要么（仅非组件）登记豁免表").toEqual([]);
  });

  it("豁免表只含非组件导出，且每项仍在入口里", () => {
    expect(NON_COMPONENT_EXEMPTIONS.filter(isComponentName)).toEqual([]);
    expect(NON_COMPONENT_EXEMPTIONS.filter((name) => !exportsByName.has(name))).toEqual([]);
  });

  it.each(stories.map(({ path, story }) => [path, story] as const))(
    "%s 每个 case 都能渲染",
    async (_, story) => {
      for (const { label, Demo } of story.cases) {
        const renderer = createRoot();
        await act(async () => renderer.render(createElement(Demo as ComponentType)));
        expect(renderer.container.children.length, label).toBeGreaterThan(0);
        await act(async () => renderer.unmount());
      }
    },
  );
});
