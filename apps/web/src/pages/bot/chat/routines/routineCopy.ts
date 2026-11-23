// Routine 编辑弹层的界面文案（SIGLA-1815，从 mobile `routineCopy` / `triggerCopy` / `conditionCopy` 移植为 web Lingui）：
// 频率 / 星期 / 检查间隔、条件 kind 名与说明、写入失败原因码、下一次触发的相对日。服务端只给封闭的原因码。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  BotRoutineFailure,
  CalendarAttendeeFilter,
  ConditionKind,
  ConditionTrigger,
  FundingSide,
  ScheduleTrigger,
} from "@sigla/routines";
import { deviceTimeZone, relativeDay } from "@sigla/routines/shell";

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

export function useConditionKindLabel(): (kind: ConditionKind) => string {
  const { t } = useLingui();
  return (kind) => {
    switch (kind) {
      case "price_cross":
        return t`Price cross`;
      case "liquidation_distance":
        return t`Liquidation distance`;
      case "margin_ratio":
        return t`Margin ratio`;
      case "funding_rate":
        return t`Funding rate`;
      case "position_change":
        return t`Position change`;
      case "calendar_upcoming":
        return t`Upcoming calendar event`;
      case "email_received":
        return t`New email`;
    }
  };
}

export function useFundingSideLabel(): (side: FundingSide) => string {
  const { t } = useLingui();
  return (side) => {
    switch (side) {
      case "long_pays":
        return t`Longs pay`;
      case "short_pays":
        return t`Shorts pay`;
      case "either":
        return t`Either side`;
      case "adverse":
        return t`Against my position`;
    }
  };
}

/** 日程临近的参会人筛选（ADR-0297 §3）。 */
export function useCalendarAttendeesLabel(): (filter: CalendarAttendeeFilter) => string {
  const { t } = useLingui();
  return (filter) => {
    switch (filter) {
      case "any":
        return t({ message: "Any", context: "bot-calendar-attendees" });
      case "with_others":
        return t`With others`;
      case "alone":
        return t`Just me`;
    }
  };
}

/** 「Every N minutes」：条件触发器的检查频率。间隔只有 5/15/30/60，各语言都落同一复数档。 */
export function useCheckIntervalLabel(): (minutes: number) => string {
  const { i18n } = useLingui();
  return (minutes) =>
    i18n._(msg({ message: `${ph({ minutes })} min`, context: "bot-check-interval" }));
}

/**
 * 条件触发器的说明（🔒 全产品不说「实时」：条件按检查间隔判定）：「Checks every N minutes」+
 * 价格类 / 状态类各一句。
 */
export function useConditionNotes(): (trigger: ConditionTrigger) => readonly string[] {
  const { t, i18n } = useLingui();
  return (trigger) => {
    const minutes = trigger.intervalMin;
    const notes: string[] = [i18n._(msg({ message: `Checks every ${ph({ minutes })} minutes` }))];
    const kinds = trigger.conditions.map((condition) => condition.kind);
    if (kinds.some((kind) => kind === "price_cross"))
      notes.push(t`Price conditions also alert on crossings between checks.`);
    if (
      kinds.some(
        (kind) =>
          kind !== "price_cross" && kind !== "calendar_upcoming" && kind !== "email_received",
      )
    )
      notes.push(t`Account and funding conditions are judged at each check.`);
    if (kinds.some((kind) => kind === "calendar_upcoming"))
      notes.push(
        t`Calendar conditions see times and attendance only, never titles. Each event alerts once.`,
      );
    if (kinds.some((kind) => kind === "email_received"))
      notes.push(
        t`Email conditions see the sender and sign-in checks only, never subjects or bodies. New mail since the last check alerts once.`,
      );
    return notes;
  };
}

/** Routine 写入失败原因码 → 一句话。 */
export function useRoutineFailureMessage(): (failure: BotRoutineFailure) => string {
  const { t } = useLingui();
  return (failure) => {
    switch (failure) {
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
      case "phone_required":
        return t`Turning on automatic orders for a routine, or raising its budget, only works in the Sigla app on your phone. Here you can turn it off or lower it.`;
      case "credential_unavailable":
        return t`Connect a working model first. Fix it in model settings, then try again.`;
      case "allowance_exhausted":
        return t`You’ve reached today’s usage limit. Try again after it resets, or use your own API key.`;
      case "validation_error":
        return t`Check the name, trigger and task, then try again.`;
      case "bot_not_found":
        return t`This bot no longer exists.`;
      case "session_invalid":
        return t`Your sign-in has expired. Sign in again to continue.`;
      case "paused":
      case "unknown":
        return t`Couldn’t reach Bot. Check your connection and try again.`;
    }
  };
}

function clockFormat(locale: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone });
}

/**
 * 某时刻在 `tz` 里的相对日 + 时分：day = 「today」「tomorrow」「Monday」「Nov 5」（句中小写），time = 「08:00」。
 * 下一次触发按 Routine 自己的时区说（与时间表墙钟同一时区，别一行里混两个钟）。
 */
export function useRelativeWhen(): (
  instant: number,
  now: number,
  tz?: string,
) => { readonly day: string; readonly time: string } {
  const { t, i18n } = useLingui();
  const weekdayLabel = useWeekdayLabel();
  return (instant, now, tz = deviceTimeZone()) => {
    const relative = relativeDay(instant, now, tz);
    const time = clockFormat(i18n.locale, tz).format(instant);
    switch (relative.kind) {
      case "today":
        return { day: t({ message: "today", context: "bot-routine-day" }), time };
      case "tomorrow":
        return { day: t({ message: "tomorrow", context: "bot-routine-day" }), time };
      case "yesterday":
        return { day: t({ message: "yesterday", context: "bot-routine-day" }), time };
      case "weekday":
        return { day: weekdayLabel(relative.weekday), time };
      case "date":
        return {
          day: new Intl.DateTimeFormat(i18n.locale, {
            month: "short",
            day: "numeric",
            timeZone: tz,
          }).format(instant),
          time,
        };
    }
  };
}
