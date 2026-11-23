import type { Trigger } from "../../value-objects/routine/trigger";
import { nextCheckAt } from "./checkCadence";
import { nextFireAt } from "./nextFireAt";

// 触发器在 `after` 之后的下一次唤起（SIGLA-1681）：定时触发器按时区日历（`nextFireAt`），条件触发器按所有者的检查节拍
// （`nextCheckAt`）。线程里的 Routine 提议卡用它预告「首次检查 / 首次运行」——建好后真正排程的也是这两条式子。
// webhook 触发器（ADR-0305 §1）由外部来件唤起，没有可预告的时刻 → null。

export function nextTriggerAt(trigger: Trigger, ownerId: string, after: Date): Date | null {
  if (trigger.type === "webhook") return null;
  return trigger.type === "schedule"
    ? nextFireAt(trigger, after)
    : nextCheckAt(ownerId, trigger.intervalMin, after);
}
