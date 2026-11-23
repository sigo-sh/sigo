// Android 返回键先关抽屉（ADR-0286 §6 第 6 条，SIGLA-2357）：抽屉开着时挂一个 `hardwareBackPress` 监听，
// 只关抽屉并吃掉这次返回；关着时撤掉，返回键照常交给导航。iOS 没有返回键，监听永不触发。
//
// 为什么不用原生 `OnBackPressedCallback`（ADR 原写法）：`ReactActivity` 覆写了 `onBackPressed()`，返回键与
// 返回手势（manifest `enableOnBackInvokedCallback=false`）直接进 RN 再进 JS `BackHandler`，dispatcher 里排在
// 最后的启用回调根本轮不到（实测：回调在队尾且启用，按返回却是导航栈先后退）。JS 侧后注册的监听先跑，
// 抽屉开时才注册 ⇒ 天然排在导航的监听之前。
import { useEffect } from "react";
import { BackHandler } from "react-native";

import { closeDrawer } from "../../../platform/navigation/drawer/drawerController";

export function useCloseDrawerOnBack(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeDrawer();
      return true;
    });
    return () => subscription.remove();
  }, [open]);
}
