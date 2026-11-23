import type { StrategyIntent } from "./dsl";

export interface RuleNotification {
  readonly kind: "rule_notification";
  readonly time: number;
  readonly ruleId: string;
}

/** 同一根 K 线内同一个通知 ID 只记一条。 */
export function ruleNotifications(
  intents: readonly StrategyIntent[],
  time: number,
): { readonly notifications?: readonly RuleNotification[] } {
  const ids = new Set(intents.flatMap((intent) => (intent.kind === "notify" ? [intent.id] : [])));
  return ids.size === 0
    ? {}
    : { notifications: [...ids].map((ruleId) => ({ kind: "rule_notification", time, ruleId })) };
}
