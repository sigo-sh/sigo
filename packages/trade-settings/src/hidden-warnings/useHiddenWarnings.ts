/**
 * 可隐藏 warning 的读写口——横幅消费方与设置面共用这一组。
 *
 * 网络段：读侧 hook 与写侧 `useHideWarning()` 经 `useCurrentNetwork()` 取注入的平台运行时网络；
 * 非 hook 的 `hideWarning` / `restoreAllHiddenWarnings` 由调用方显式传网络（ADR-0323 §3，不再 import
 * kernel 单例）。网络是页面生命周期常量（ADR-0019），切网走整页
 * reload，故这里不需要订阅网络变化。
 */
import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Network } from "@sigla/shared-kernel";

import { tradeSettingsStore } from "../store/tradeSettingsStore";
import {
  countHiddenWarningsOnNetwork,
  hiddenWarningKey,
  withHiddenWarning,
  withoutNetworkHiddenWarnings,
  type WarningIdentity,
} from "./hiddenWarnings";

// 响应式读须经 `use*` 命名调用：裸 store 调用会被 React Compiler 当普通函数按 `network` 记忆化
// → 订阅失效、隐藏 / 恢复后不重渲（与 usePlatformRuntime 同处一 hook 时实测踩过）。
const useTradeSettingsStore = tradeSettingsStore;

/** 当前网络下这条 warning 是否已被用户永久隐藏（反应式）。 */
export function useIsWarningHidden(identity: WarningIdentity): boolean {
  const key = hiddenWarningKey(useCurrentNetwork(), identity);
  return useTradeSettingsStore((state) => state.hiddenWarnings.includes(key));
}

/** 永久隐藏一条 warning（只作用于传入网络）。壳 / headless 走 `useHideWarning()`，这里留给非组件场景。 */
export function hideWarning(network: Network, identity: WarningIdentity): void {
  const state = tradeSettingsStore.getState();
  state.set("hiddenWarnings", withHiddenWarning(state.hiddenWarnings, network, identity));
}

/** 绑定当前网络的隐藏写口：返回 `(identity) => void`，调用方不必自己取网络。 */
export function useHideWarning(): (identity: WarningIdentity) => void {
  const network = useCurrentNetwork();
  return (identity) => hideWarning(network, identity);
}

/** 当前网络下被隐藏的 warning 条数——设置面文案与恢复按钮 enabled 态由此派生，不另存 boolean。 */
export function useHiddenWarningCount(): number {
  const network = useCurrentNetwork();
  return useTradeSettingsStore((state) =>
    countHiddenWarningsOnNetwork(state.hiddenWarnings, network),
  );
}

/** 恢复当前网络下全部被隐藏的 warning。 */
export function restoreAllHiddenWarnings(network: Network): void {
  const state = tradeSettingsStore.getState();
  state.set("hiddenWarnings", withoutNetworkHiddenWarnings(state.hiddenWarnings, network));
}
