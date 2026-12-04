import { createContext, use, type ReactNode } from "react";

import type { TabBarProps } from "./tabBarProps.ts";

export type HomeTabKey = "inbox" | "spaces";

export interface HomeTabBarProps extends TabBarProps<HomeTabKey> {
  readonly inbox: ReactNode;
  readonly spaces: ReactNode;
  readonly hidden?: boolean;
}

export const HomeTabContext = createContext<HomeTabBarProps | undefined>(undefined);

export function useHomeTabContext(): HomeTabBarProps {
  const context = use(HomeTabContext);
  if (!context) throw new Error("Home routes must be rendered inside HomeTabBar");
  return context;
}

export const HomeTabBottomInsetContext = createContext(0);

/** 原生标签页的安全区已经包含标签栏高度；普通页面与 iPad 侧栏默认不额外留白。 */
export function useHomeTabBottomInset(): number {
  return use(HomeTabBottomInsetContext);
}
