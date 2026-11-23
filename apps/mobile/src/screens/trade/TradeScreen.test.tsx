import { act, type ReactNode } from "react";
import type { LayoutChangeEvent } from "react-native";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradeScreen } from "./TradeScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  kind: "perp" as "perp" | "spot" | "outcome",
  kindListeners: new Set<() => void>(),
  perpsMount: vi.fn(),
  spotMount: vi.fn(),
  outcomeMount: vi.fn(),
  safeAreaMount: vi.fn(),
  tabsMount: vi.fn(),
}));

/** 真实 `useTradeTargetKind` 是 zustand 订阅——store 变化自己会拉着调用方重渲，不靠父级传新
 * props（SIGLA-713 抽出 `TradeScreenBody` 后，父级 `TradeScreen` 自身不再持有这个 hook，
 * React Compiler 的自动 memo 会在「父重渲但子 props 不变」时跳过子——假件若只读一个裸全局变量、
 * 没有订阅机制，第二次改 `mocks.kind` 就等不到重渲）。用 `useSyncExternalStore` 忠实模拟这条
 * 订阅语义，而不是简化成裸变量读。 */
function setTradeTargetKind(kind: "perp" | "spot" | "outcome") {
  mocks.kind = kind;
  for (const listener of [...mocks.kindListeners]) listener();
}

interface SurfaceProps {
  readonly budget: {
    readonly columnBudget: number | undefined;
    readonly onViewportLayout: (event: LayoutChangeEvent) => void;
    readonly onOrderFormLayout: (event: LayoutChangeEvent) => void;
  };
}

const layout = (height: number) =>
  ({ nativeEvent: { layout: { height } } }) as unknown as LayoutChangeEvent;

vi.mock("../../ui", async () => ({ Screen: "Screen" }));
vi.mock("react-native", () => ({ View: "View", Text: "Text" }));
// ScreenErrorBoundary（SIGLA-713）的回退 UI 拉进这三个真实模块——本文件不测边界触发路径
// （见 ScreenErrorBoundary.test.tsx），只需假件让 import 图不炸。
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("../../platform/market-picker/tradeTarget", async () => {
  const { useSyncExternalStore } = await vi.importActual<typeof import("react")>("react");
  const subscribe = (listener: () => void) => {
    mocks.kindListeners.add(listener);
    return () => mocks.kindListeners.delete(listener);
  };
  return {
    useTradeTargetKind: () => useSyncExternalStore(subscribe, () => mocks.kind),
  };
});
vi.mock("react-native-safe-area-context", async () => {
  const { useEffect } = await vi.importActual<typeof import("react")>("react");
  return {
    SafeAreaView: ({ children }: { readonly children?: ReactNode }) => {
      useEffect(() => mocks.safeAreaMount(), []);
      return children;
    },
  };
});
vi.mock("./market-data/TradeMarketTypeTabs", async () => {
  const { useEffect } = await vi.importActual<typeof import("react")>("react");
  return {
    TradeMarketTypeTabs: () => {
      useEffect(() => mocks.tabsMount(), []);
      return null;
    },
  };
});
vi.mock("./PerpsTradeSurface", () => ({
  PerpsTradeSurface: (props: SurfaceProps) => {
    mocks.perpsMount(props);
    return null;
  },
}));
vi.mock("./outcome/browse/OutcomeBrowseScreen", async () => {
  const { useEffect } = await vi.importActual<typeof import("react")>("react");
  return {
    OutcomeBrowseScreen: () => {
      useEffect(() => mocks.outcomeMount(), []);
      return null;
    },
  };
});
vi.mock("./SpotTradeSurface", () => ({
  SpotTradeSurface: (props: SurfaceProps) => {
    mocks.spotMount(props);
    return null;
  },
}));

vi.mock("../../platform/navigation/ScreenDemandBoundary", () => ({
  ScreenDemandBoundary: ({ children }: { children: ReactNode }) => children,
}));

describe("TradeScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.kindListeners.clear();
  });

  it("Perps target 只挂 Perps surface", async () => {
    mocks.kind = "perp";
    const renderer = createRoot();
    await act(async () => renderer.render(<TradeScreen />));

    expect(mocks.perpsMount).toHaveBeenCalledOnce();
    expect(mocks.spotMount).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Trade 根页不放抽屉触发件（SIGLA-2356 裁决），各 kind 都不挂", async () => {
    for (const kind of ["perp", "spot", "outcome"] as const) {
      mocks.kind = kind;
      const renderer = createRoot();
      await act(async () => renderer.render(<TradeScreen />));
      expect(
        renderer.container.queryAll((node) => node.type === "DrawerAvatarTrigger"),
      ).toHaveLength(0);
      await act(async () => renderer.unmount());
    }
  });

  it("Spot target 只挂 Spot surface", async () => {
    mocks.kind = "spot";
    const renderer = createRoot();
    await act(async () => renderer.render(<TradeScreen />));

    expect(mocks.spotMount).toHaveBeenCalledOnce();
    expect(mocks.perpsMount).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Outcome target 只挂 Outcome surface，往返 perp 后各 surface 互斥", async () => {
    mocks.kind = "outcome";
    const renderer = createRoot();
    await act(async () => renderer.render(<TradeScreen />));

    expect(mocks.outcomeMount).toHaveBeenCalledOnce();
    expect(mocks.perpsMount).not.toHaveBeenCalled();
    expect(mocks.spotMount).not.toHaveBeenCalled();

    await act(async () => setTradeTargetKind("perp"));
    await act(async () => renderer.render(<TradeScreen />));
    expect(mocks.perpsMount).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  // 屏级 chrome 不随 kind 重挂：SafeAreaView 重挂首帧 top inset 为 0，整页会先上移再弹回。
  it("切换 kind 时安全区与 mode tabs 不重挂，只换 body", async () => {
    mocks.kind = "perp";
    const renderer = createRoot();
    await act(async () => renderer.render(<TradeScreen />));

    await act(async () => setTradeTargetKind("spot"));
    await act(async () => renderer.render(<TradeScreen />));

    expect(mocks.safeAreaMount).toHaveBeenCalledOnce();
    expect(mocks.tabsMount).toHaveBeenCalledOnce();
    expect(mocks.spotMount).toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  // 高度预算挂在屏级：切 kind 不从 undefined 重量，盘口不退回骨架。
  it("切换 kind 时两列高度预算带过去，新 surface 首帧就有预算", async () => {
    mocks.kind = "perp";
    const renderer = createRoot();
    await act(async () => renderer.render(<TradeScreen />));

    const perpsProps = mocks.perpsMount.mock.calls.at(-1)?.[0] as SurfaceProps;
    expect(perpsProps.budget.columnBudget).toBeUndefined();
    await act(async () => {
      perpsProps.budget.onViewportLayout(layout(600));
      perpsProps.budget.onOrderFormLayout(layout(420));
    });

    await act(async () => setTradeTargetKind("spot"));
    await act(async () => renderer.render(<TradeScreen />));

    const spotProps = mocks.spotMount.mock.calls.at(-1)?.[0] as SurfaceProps;
    expect(spotProps.budget.columnBudget).toBe(420);
    await act(async () => renderer.unmount());
  });
});
