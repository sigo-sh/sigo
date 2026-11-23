import type { ComponentType, ReactNode } from "react";

import { RuntimeRegistryProvider } from "./RuntimeRegistryProvider";
import { bindRuntime, type RuntimeSlot } from "./runtimeSlot";

export interface RuntimeProviderProps<TDeps> {
  readonly children?: ReactNode;
  readonly deps: TDeps;
}

/**
 * 造一个「只喂自己那一个 slot」的单点注入门。
 *
 * 各 context 的 `XxxRuntimeProvider` 全部由它产出——八份手写实现除了名字逐字相同，留着就是
 * 八处等着各自漂移的副本。生产壳不用这个门（一次 `RuntimeRegistryProvider` 喂满），它服务的是
 * 测试与局部装配：嵌套时内层覆盖同名 slot，外层其余原样透传。
 */
export function createRuntimeProvider<TDeps, TRuntime>(
  slot: RuntimeSlot<TRuntime>,
  createRuntime: (deps: TDeps) => TRuntime,
): ComponentType<RuntimeProviderProps<TDeps>> {
  function RuntimeProvider({ children, deps }: RuntimeProviderProps<TDeps>) {
    return (
      <RuntimeRegistryProvider create={() => [bindRuntime(slot, createRuntime(deps))]}>
        {children}
      </RuntimeRegistryProvider>
    );
  }
  // 工厂产物在 devtools / 报错栈里默认都叫 `RuntimeProvider`，逐个点名才认得出是哪个 context。
  RuntimeProvider.displayName = `${slot.label}RuntimeProvider`;
  return RuntimeProvider;
}
