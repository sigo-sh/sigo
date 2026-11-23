import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * Sidebar 形态与收起状态（ADR-0214 §1 / ADR-0200 §1）。
 *
 * - ≥1280：展开 248 / 图标栏 64，收起状态**全局唯一**，只由顶部按钮与 ⌘\ 改变；
 * - 1024–1279：强制图标栏；
 * - <1024：off-canvas 抽屉。
 * 手动切过按记住的值；从未切过（`collapsed === null`）按窗口宽度 <1440 默认收起。
 */
export const SIDEBAR_DRAWER_MAX_WIDTH = 1023;
export const SIDEBAR_FORCED_RAIL_MAX_WIDTH = 1279;
export const SIDEBAR_DEFAULT_COLLAPSE_BELOW = 1440;

export type SidebarForm = "drawer" | "rail" | "expanded";

interface SidebarState {
  /** `null` = 用户从未手动切换。 */
  collapsed: boolean | null;
  drawerOpen: boolean;
  setCollapsed: (collapsed: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
}

export const useSidebarStore = create<SidebarState>()(
  persist(
    (set) => ({
      collapsed: null,
      drawerOpen: false,
      setCollapsed: (collapsed) => set({ collapsed }),
      setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
    }),
    {
      name: "sigla-sidebar",
      storage: typeof window === "undefined" ? undefined : createJSONStorage(() => localStorage),
      partialize: (state) => ({ collapsed: state.collapsed }),
    },
  ),
);

/** 纯函数：视口宽度 + 用户记忆 → 实际形态。 */
export function resolveSidebarForm(width: number, collapsed: boolean | null): SidebarForm {
  if (width <= SIDEBAR_DRAWER_MAX_WIDTH) return "drawer";
  if (width <= SIDEBAR_FORCED_RAIL_MAX_WIDTH) return "rail";
  const rail = collapsed ?? width < SIDEBAR_DEFAULT_COLLAPSE_BELOW;
  return rail ? "rail" : "expanded";
}

function subscribeToViewport(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

export function useSidebarLayout(): { form: SidebarForm; canToggle: boolean } {
  const collapsed = useSidebarStore((s) => s.collapsed);
  const width = useSyncExternalStore(
    subscribeToViewport,
    () => window.innerWidth,
    () => SIDEBAR_DEFAULT_COLLAPSE_BELOW,
  );
  // 1024–1279 强制图标栏，不可展开。
  return {
    form: resolveSidebarForm(width, collapsed),
    canToggle: width <= SIDEBAR_DRAWER_MAX_WIDTH || width > SIDEBAR_FORCED_RAIL_MAX_WIDTH,
  };
}

/** 顶部按钮 / ⌘\ 的统一动作：抽屉形态开合抽屉，≥1280 切收起，强制图标栏无动作。 */
export function toggleSidebar(form: SidebarForm): void {
  const { setCollapsed, setDrawerOpen, drawerOpen } = useSidebarStore.getState();
  if (form === "drawer") setDrawerOpen(!drawerOpen);
  else if (form === "expanded") setCollapsed(true);
  else if (window.innerWidth > SIDEBAR_FORCED_RAIL_MAX_WIDTH) setCollapsed(false);
}
