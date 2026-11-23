import { use, useState, type ReactNode } from "react";

import { RuntimeRegistryContext } from "./runtimeRegistryContext";
import { extendRuntimeRegistry, type RuntimeBinding } from "./runtimeSlot";

interface RuntimeRegistryProviderProps {
  readonly children?: ReactNode;
  /**
   * 建 runtime 的工厂——**只在挂载时跑一次**（`useState` 惰性初值），与旧的每-context
   * `useState(() => createXxxRuntime(deps))` 语义逐字一致：runtime 与 provider 同寿。
   */
  readonly create: () => readonly RuntimeBinding[];
}

/**
 * runtime 装配层：在父 registry 之上叠自己的绑定。
 *
 * 壳在根部渲一次、一把喂满所有 context；测试里各 context 的 `XxxRuntimeProvider` 也走它，
 * 只叠自己那一条——嵌套时内层覆盖同名 slot，外层其余原样透传。
 */
export function RuntimeRegistryProvider({ children, create }: RuntimeRegistryProviderProps) {
  const parent = use(RuntimeRegistryContext);
  // 挂载时一次性并进父 registry。父 registry 按构造恒定（根那层的 parent 是模块级空 Map、
  // bindings 又来自 useState，整条链因此不变），快照不会过期；value 引用于是**结构性**稳定
  // ——不押在 React Compiler 记忆化上，也就不必手写 memo。引用一抖就是整棵树重渲。
  const [registry] = useState(() => extendRuntimeRegistry(parent, create()));
  return <RuntimeRegistryContext value={registry}>{children}</RuntimeRegistryContext>;
}
