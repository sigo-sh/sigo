import type { RoutineRunPayload } from "@sigla/bot/server";
import {
  decodeHits,
  decodeRunDelivery,
  type RunDelivery,
  type RunHit,
} from "@sigla/routines/server";

// 核心 Run 上的 Routine 载荷（命中 / 来件）按 routines 的形状读回（ADR-0327 规则二：核心只透传，形状归 routines）。落库前已由 routines 校验，
// 读回坏形状按没有（不猜）。

/** Run 的条件命中；没有 / 坏形状 → null。 */
export function runHitsOf(run: {
  readonly hits: readonly RoutineRunPayload[] | null;
}): readonly RunHit[] | null {
  return decodeHits(run.hits) ?? null;
}

/** Run 引用的 webhook 来件；没有 / 坏形状 → null。 */
export function runDeliveryOf(run: {
  readonly delivery: RoutineRunPayload | null;
}): RunDelivery | null {
  return decodeRunDelivery(run.delivery) ?? null;
}
