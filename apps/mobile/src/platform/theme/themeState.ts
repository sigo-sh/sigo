// 主题的**发布态**（SIGLA-520）——刻意零 RN / 零 storage 依赖：
// `useThemeColors()` 与全部消费组件只经本模块拿主题，于是 98 份组件测试不必为了「某组件读了颜色」
// 而多 mock 一层 react-native / AsyncStorage。RN Appearance 订阅与持久化在 `themeRuntime.ts`，
// 它是本模块唯一的写入方。
//
// 主题变化只改 presentation state：本 store 是模块级 zustand，**不是 provider**——切主题不会重建
// 账户/金融 runtime、QueryClient、WS/candle feed，也不重挂任何 order-ticket store（AC）。
import { createContext, use } from "react";
import { create } from "zustand";

import type { ScreenSurface, SurfaceLevel } from "./palette";
import { resolveTheme, type ResolvedTheme, type ThemePreference } from "./themePreference";

interface MobileThemeState {
  /** 用户持久化选择 */
  readonly preference: ThemePreference;
  /** 最近一次读到的 OS appearance；读不出来为 null */
  readonly systemScheme: ResolvedTheme | null;
  /** 当前实际渲染主题 = resolveTheme(preference, systemScheme) */
  readonly resolved: ResolvedTheme;
  /** 持久值是否已读回（bootstrap 放行可交互导航树的前提之一） */
  readonly hydrated: boolean;
}

const INITIAL_PREFERENCE: ThemePreference = "system";

export const useMobileThemeStore = create<MobileThemeState>()(() => ({
  preference: INITIAL_PREFERENCE,
  systemScheme: null,
  resolved: resolveTheme(INITIAL_PREFERENCE, null),
  hydrated: false,
}));

/** 用户改偏好（或 hydration 读回持久值）时调用；resolved 由 preference + 当前 systemScheme 重算。 */
export function applyThemePreference(preference: ThemePreference): void {
  useMobileThemeStore.setState((state) => ({
    preference,
    resolved: resolveTheme(preference, state.systemScheme),
  }));
}

/** OS appearance 变化时调用；显式 light/dark 档下 resolveTheme 会忽略它。 */
export function applySystemColorScheme(systemScheme: ResolvedTheme | null): void {
  useMobileThemeStore.setState((state) => ({
    systemScheme,
    resolved: resolveTheme(state.preference, systemScheme),
  }));
}

/** hydration 收口：写入清洗后的持久偏好并放行 bootstrap。读失败也必须走到这里（安全降级 system）。 */
export function markThemeHydrated(preference: ThemePreference): void {
  useMobileThemeStore.setState((state) => ({
    preference,
    resolved: resolveTheme(preference, state.systemScheme),
    hydrated: true,
  }));
}

/**
 * 子树局部主题覆盖（SIGLA-1592，组件 Gallery 的页内 light / dark 切换）——只换渲染档，不写 store、
 * 不改持久偏好。写入方只有 `ThemeScope`（同目录，它同时在子树根打对应档的 `vars()`，className 侧随之切档）。
 */
export const ThemeOverrideContext = createContext<ResolvedTheme | null>(null);

/** 当前渲染主题：处在 `ThemeScope` 子树内取局部档，否则取全局 store。 */
export function useResolvedTheme(): ResolvedTheme {
  const override = use(ThemeOverrideContext);
  const resolved = useMobileThemeStore((state) => state.resolved);
  return override ?? resolved;
}

/**
 * 面作用域（ADR-0195 决策 3 / 4）：屏型由 `Screen` / sheet 宿主声明，sheet 子树为 `elevated`。
 * 写入方只有 `ThemeScope`（同目录，它同时在子树根打对应作用域的 `vars()`）。
 */
export const ScreenSurfaceContext = createContext<ScreenSurface>("plain");
export const SurfaceLevelContext = createContext<SurfaceLevel>("base");

export function useScreenSurface(): ScreenSurface {
  return use(ScreenSurfaceContext);
}

export function useSurfaceLevel(): SurfaceLevel {
  return use(SurfaceLevelContext);
}

export function useThemePreference(): ThemePreference {
  return useMobileThemeStore((state) => state.preference);
}

export function useMobileThemeHydrated(): boolean {
  return useMobileThemeStore((state) => state.hydrated);
}
