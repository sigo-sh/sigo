import type { ConditionTrigger, ScheduleTrigger } from "./trigger";

// 官方 bot 模板预置 Routine 的触发器（SIGLA-1660 / SIGLA-1644 第 8 条，SIG-234 从核心的模板常量收回 routines：触发器是 Routine 的领域）。模板的
// 身份、职能说明、头像、Routine 文案与官方 skill 引用归核心（`BOT_TEMPLATES`），组合根与两壳按模板 key 把这里的触发器拼上。

/** 模板预置的触发器：定时类不带 `tz`（实例化时补设备时区），条件类原样。 */
export type TemplateTrigger = Omit<ScheduleTrigger, "tz"> | ConditionTrigger;

/** 有预置 Routine 的模板 key（与核心 `TEMPLATE_KEYS` 同值）。 */
export type RoutineTemplateKey = "morning_brief" | "risk_watch" | "trade_review";

export const TEMPLATE_ROUTINE_TRIGGERS: Readonly<Record<RoutineTemplateKey, TemplateTrigger>> = {
  morning_brief: { type: "schedule", v: 1, cadence: "daily", time: "08:00" },
  risk_watch: {
    type: "condition",
    v: 1,
    intervalMin: 5,
    conditions: [
      {
        kind: "liquidation_distance",
        v: 1,
        target: { scope: "held" },
        thresholdPct: "10",
      },
      { kind: "margin_ratio", v: 1, threshold: "0.8" },
      { kind: "position_change", v: 1, target: { scope: "all" } },
      {
        kind: "funding_rate",
        v: 1,
        target: { scope: "held" },
        side: "adverse",
        hourlyRatePct: "0.01",
      },
    ],
  },
  trade_review: { type: "schedule", v: 1, cadence: "weekly", weekday: 7, time: "20:00" },
};
