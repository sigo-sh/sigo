import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { ExecutionTargetRuntime } from "../../infrastructure/client/executionTargetRuntime";

/** 壳注入所有者会话读取口的 slot（label 与壳 `RuntimeDeps` 的键同名 `executionTarget`）。 */
export const executionTargetRuntimeSlot =
  createRuntimeSlot<ExecutionTargetRuntime>("executionTarget");

export function useExecutionTargetRuntime(): ExecutionTargetRuntime {
  return useRuntime(executionTargetRuntimeSlot);
}
