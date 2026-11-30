import { ExpoRoot } from "expo-router";
import { useState } from "react";

import { HomeTabContext, type HomeTabBarProps } from "./homeTabContext.ts";
import { homeTabRoutes } from "./route-context.js";

// ExpoRoot 按 linking 的引用缓存路由树；Inbox 流刷新时保持配置稳定，避免重挂标签页。
const linking = {};

/** 与 Sigla 相同的 NativeTabs 容器：原生材质、选中态、尺寸和交互全部交给系统。 */
export function HomeTabBar(props: HomeTabBarProps) {
  const [location] = useState(() => (props.selected === "spaces" ? "/spaces" : "/"));
  return (
    <HomeTabContext value={props}>
      <ExpoRoot context={homeTabRoutes} location={location} linking={linking} />
    </HomeTabContext>
  );
}
