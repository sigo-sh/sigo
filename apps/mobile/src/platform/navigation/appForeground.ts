/**
 * AppState 的 React 读口，供壳级需求判定共用：`ScreenDemandBoundary`（屏级失焦闸）与根部常驻租约
 * （`TradeCapacityLease`）。两者对「前台」的口径刻意不同，见各自的 hook。
 */
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

const readAppState = () => AppState.currentState;
const subscribeAppState = (listener: () => void) => {
  const subscription = AppState.addEventListener("change", listener);
  return () => subscription.remove();
};

/** 屏级展示 + 数据需求：只有 `active` 算在屏上——`inactive`（来电横幅 / 下拉通知中心）就停渲染。 */
export function useIsAppActive(): boolean {
  return useSyncExternalStore(subscribeAppState, readAppState, readAppState) === "active";
}

/**
 * 常驻租约的口径：只有真正进后台才算离开。iOS 的 `inactive` 是 Face ID / 系统弹窗 / 控制中心 /
 * 来电横幅这类**短暂**打断，此时释放 graceMs 为 0 的订阅会当场擦掉已到手的帧，回来又得等一轮往返。
 */
export function useIsAppInBackground(): boolean {
  return useSyncExternalStore(subscribeAppState, readAppState, readAppState) === "background";
}
