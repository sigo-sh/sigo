import type { BotOwner } from "../../src/owner/BotOwner";
import type { OwnerKernel } from "../../src/owner/kernel/OwnerKernel";

/** `runInDurableObject` 拿到的所有者 DO 实例 → 它的组合根（内部服务与编排都在这里，ADR-0327 §5）。 */
export function kernelOf(instance: unknown): OwnerKernel {
  return (instance as BotOwner).kernel;
}
