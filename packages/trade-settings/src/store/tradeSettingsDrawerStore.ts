/**
 * 设置抽屉的开合状态（瞬态，不持久化——与偏好值 store `tradeSettingsStore` 分开）。
 * 齿轮入口卸载重挂时要跨实例排队复位（见下），故放模块级 store 而非组件 state。
 */
import { create } from "zustand";

import type { SettingsTab } from "./tradeSettingsStore";

interface TradeSettingsDrawerState {
  readonly open: boolean;
  readonly tab: SettingsTab;
  readonly setOpen: (open: boolean) => void;
  readonly setTab: (tab: SettingsTab) => void;
}

export const tradeSettingsDrawerStore = create<TradeSettingsDrawerState>()((set) => ({
  // 默认落在「布局」tab（与抽屉原有默认一致）。
  open: false,
  tab: "layout",
  setOpen: (open) => set({ open }),
  setTab: (tab) => set({ tab }),
}));

// 🔴 store 只准经 `use` 前缀 hook 读：裸调 `tradeSettingsDrawerStore(selector)` 会被
// React Compiler 当普通函数记忆化 → 订阅失效、抽屉点了不开（实测踩过）。
export function useTradeSettingsDrawerOpen(): boolean {
  return tradeSettingsDrawerStore((s) => s.open);
}

export function useTradeSettingsDrawerTab(): SettingsTab {
  return tradeSettingsDrawerStore((s) => s.tab);
}

export function setTradeSettingsDrawerOpen(open: boolean): void {
  tradeSettingsDrawerStore.getState().setOpen(open);
}

export function setTradeSettingsDrawerTab(tab: SettingsTab): void {
  tradeSettingsDrawerStore.getState().setTab(tab);
}

/**
 * 复位（关闭 + 回默认 tab）——入口组件卸载时调。
 * 模块级状态不随组件消失：交易页开着抽屉切走再切回来，会自己弹开、且 tab 停在上次所选。
 */
function resetTradeSettingsDrawer(): void {
  tradeSettingsDrawerStore.setState({ open: false, tab: "layout" });
}

let pendingReset: ReturnType<typeof setTimeout> | undefined;

/**
 * 卸载时排队复位，而不是立刻复位：切数字格式会以档位为 key 重挂整棵路由树（ADR-0168 决策 5），
 * 齿轮随之卸载又立刻挂回——立刻复位会把用户正在操作的抽屉关掉。重挂发生在同一次提交内，
 * 挂载时 {@link cancelTradeSettingsDrawerReset} 撤销即可；真离开交易页则无人撤销，复位照常落地。
 */
export function scheduleTradeSettingsDrawerReset(): void {
  cancelTradeSettingsDrawerReset();
  pendingReset = setTimeout(() => {
    pendingReset = undefined;
    resetTradeSettingsDrawer();
  }, 0);
}

export function cancelTradeSettingsDrawerReset(): void {
  if (pendingReset === undefined) return;
  clearTimeout(pendingReset);
  pendingReset = undefined;
}
