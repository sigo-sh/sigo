// Routine 触发器的界面文案（SIGLA-1660 起在 routines/，SIGLA-1661 上提到 bot/：Routine 面与线程确认卡共用）：频率 / 星期 /
// 时间表摘要、条件触发器的「每 N 分钟检查一次」、写入被拒原因码中 Routine 与确认卡共有的那几条。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { RoutineWriteError, ScheduleTrigger, Trigger } from "@sigla/routines";
import type { TemplateTrigger } from "@sigla/routines/shell";

export function useCadenceLabel(): (cadence: ScheduleTrigger["cadence"]) => string {
  const { t } = useLingui();
  return (cadence) => {
    switch (cadence) {
      case "daily":
        return t({ message: "Every day", context: "bot-routine-cadence" });
      case "weekdays":
        return t({ message: "Weekdays", context: "bot-routine-cadence" });
      case "weekly":
        return t({ message: "Weekly", context: "bot-routine-cadence" });
    }
  };
}

/** ISO 星期 1 = 周一 … 7 = 周日。 */
export function useWeekdayLabel(): (weekday: number) => string {
  const { t } = useLingui();
  return (weekday) => {
    switch (weekday) {
      case 1:
        return t`Monday`;
      case 2:
        return t`Tuesday`;
      case 3:
        return t`Wednesday`;
      case 4:
        return t`Thursday`;
      case 5:
        return t`Friday`;
      case 6:
        return t`Saturday`;
      default:
        return t`Sunday`;
    }
  };
}

/** 条件触发器的检查频率「每 N 分钟」（Routine 确认卡的频率行，SIGLA-1681）。间隔只有 5/15/30/60，各语言都落同一复数档。 */
export function useCheckIntervalLabel(): (minutes: number) => string {
  const { i18n } = useLingui();
  return (minutes) => i18n._(msg({ message: `Every ${ph({ minutes })} minutes` }));
}

/** 「每天 08:00 · Asia/Shanghai」/「每周日 20:00 · …」；条件触发器（SIGLA-1661）只说「每 N 分钟检查一次」。 */
export function useTriggerSummary(): (trigger: Trigger) => string {
  const { i18n } = useLingui();
  const cadenceLabel = useCadenceLabel();
  const weekdayLabel = useWeekdayLabel();
  return (trigger) => {
    if (trigger.type === "condition") {
      const minutes = trigger.intervalMin;
      return i18n._(msg({ message: `Checks every ${ph({ minutes })} minutes` }));
    }
    if (trigger.type === "webhook") return i18n._(msg`When a webhook arrives`);
    return scheduleSummary(trigger, cadenceLabel, weekdayLabel, (descriptor) => i18n._(descriptor));
  };
}

/** 窄卡片上的短摘要（New bot sheet 模板卡，SIGLA-1682，稿 `mobile-bot-sheet-form`）：「Daily 08:00」/「Sundays 20:00」/「Every 5 min」，不带时区。 */
export function useTriggerShortSummary(): (trigger: TemplateTrigger) => string {
  const { i18n } = useLingui();
  return (trigger) => {
    if (trigger.type === "condition") {
      const minutes = trigger.intervalMin;
      return i18n._(msg({ message: `Every ${ph({ minutes })} min`, context: "bot-template-card" }));
    }
    const { time } = trigger;
    if (trigger.cadence === "daily")
      return i18n._(msg({ message: `Daily ${ph({ time })}`, context: "bot-template-card" }));
    if (trigger.cadence === "weekdays")
      return i18n._(msg({ message: `Weekdays ${ph({ time })}`, context: "bot-template-card" }));
    switch (trigger.weekday) {
      case 1:
        return i18n._(msg({ message: `Mondays ${ph({ time })}`, context: "bot-template-card" }));
      case 2:
        return i18n._(msg({ message: `Tuesdays ${ph({ time })}`, context: "bot-template-card" }));
      case 3:
        return i18n._(msg({ message: `Wednesdays ${ph({ time })}`, context: "bot-template-card" }));
      case 4:
        return i18n._(msg({ message: `Thursdays ${ph({ time })}`, context: "bot-template-card" }));
      case 5:
        return i18n._(msg({ message: `Fridays ${ph({ time })}`, context: "bot-template-card" }));
      case 6:
        return i18n._(msg({ message: `Saturdays ${ph({ time })}`, context: "bot-template-card" }));
      default:
        return i18n._(msg({ message: `Sundays ${ph({ time })}`, context: "bot-template-card" }));
    }
  };
}

function scheduleSummary(
  trigger: ScheduleTrigger,
  cadenceLabel: (cadence: ScheduleTrigger["cadence"]) => string,
  weekdayLabel: (weekday: number) => string,
  translate: (descriptor: MessageDescriptor) => string,
): string {
  const when =
    trigger.cadence === "weekly" && trigger.weekday !== undefined
      ? weekdayLabel(trigger.weekday)
      : cadenceLabel(trigger.cadence);
  const { time, tz } = trigger;
  return translate(
    msg({
      message: `${ph({ when })} ${ph({ time })} · ${ph({ tz })}`,
      comment: "Routine schedule, e.g. “Every day 08:00 · Asia/Shanghai”",
    }),
  );
}

/** Routine 写入被拒的原因码（服务端 `RoutineWriteError`）→ 一句话。 */
export function useRoutineWriteErrorMessage(): (error: RoutineWriteError) => string {
  const { t } = useLingui();
  return (error) => {
    switch (error) {
      case "active_routine_limit":
        return t`You’ve reached the limit of active routines. Turn some off first.`;
      case "interval_too_short":
        return t`This routine would run too often.`;
      case "unknown_coin":
        return t`A coin in the conditions isn’t a Hyperliquid perp market. Check the coin name.`;
      case "market_data_unavailable":
        return t`Couldn’t check the coin names right now. Try again in a moment.`;
      case "desktop_node_not_found":
        return t`That computer is no longer available. Pick another one or turn it off.`;
      case "connection_unavailable":
        return t`That connection isn’t available to this bot. Check it in Connectors.`;
      case "routine_not_found":
        return t`This routine no longer exists.`;
    }
  };
}
