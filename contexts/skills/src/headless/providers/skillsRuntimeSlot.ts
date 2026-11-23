import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { SkillsRuntime } from "../../infrastructure/client/skillsRuntime";

/** 壳注入所有者会话读取口的 slot（label 与壳 `RuntimeDeps` 的键同名 `skills`）。 */
export const skillsRuntimeSlot = createRuntimeSlot<SkillsRuntime>("skills");

export function useSkillsRuntime(): SkillsRuntime {
  return useRuntime(skillsRuntimeSlot);
}
