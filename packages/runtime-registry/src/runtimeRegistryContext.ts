import { createContext, use } from "react";

import {
  EMPTY_RUNTIME_REGISTRY,
  readRuntime,
  type RuntimeRegistry,
  type RuntimeSlot,
} from "./runtimeSlot";

/** 全仓唯一一个 runtime DI context——所有 context 的 runtime 共用它，故壳侧只需一层 provider。 */
export const RuntimeRegistryContext = createContext<RuntimeRegistry>(EMPTY_RUNTIME_REGISTRY);

/** 读某个 context 的 runtime；未注入即抛（点名 slot label）。 */
export function useRuntime<TRuntime>(slot: RuntimeSlot<TRuntime>): TRuntime {
  return readRuntime(use(RuntimeRegistryContext), slot);
}
