import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { ModelAccessRuntime } from "../../infrastructure/client/modelAccessRuntime";

/** 壳注入所有者会话读取口的 slot（label 与壳 `RuntimeDeps` 的键同名 `modelAccess`）。 */
export const modelAccessRuntimeSlot = createRuntimeSlot<ModelAccessRuntime>("modelAccess");

export function useModelAccessRuntime(): ModelAccessRuntime {
  return useRuntime(modelAccessRuntimeSlot);
}
