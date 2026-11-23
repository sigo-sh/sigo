// Routine 面的界面文案（SIGLA-1660 / 1684）：写入失败、模板花费估算、列表行两行副标题与相对时间。服务端只给封闭的原因码。触发器摘要（频率 /
// 星期 / 时间表 / 检查间隔）在 `../triggerCopy`（线程确认卡共用）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { TemplateCostEstimate } from "@sigla/bot";
import type { BotRoutineFailure, RoutineView, RoutineViewBlocker } from "@sigla/routines";
import { deviceTimeZone, relativeDay, splitTime } from "@sigla/routines/shell";
import { safeBN } from "@sigla/shared-kernel";

import { compactAmount } from "../../../platform/format/compactAmount";
import { useRunStatusLabel } from "../runCopy";
import {
  useCadenceLabel,
  useCheckIntervalLabel,
  useRoutineWriteErrorMessage,
  useWeekdayLabel,
} from "../triggerCopy";

/** `enabled && blocker !== null` 时的暂停原因句（SIGLA-1671）。 */
export function useRoutineBlockerReason(): (blocker: RoutineViewBlocker) => string {
  const { t } = useLingui();
  return (blocker) => {
    switch (blocker) {
      case "connection":
        return t`Connection off or disconnected`;
      case "credential":
        return t`Model key invalid`;
      case "owner_inactive":
        return t`Bot is stopped or dormant`;
      case "paused":
        return t`Under maintenance`;
      case "allowance_exhausted":
        return t`Daily usage limit reached`;
      case "routine_allowance":
        return t`Routine daily limit reached`;
      case "hosted_unavailable":
        return t`Hosted model unavailable`;
    }
  };
}

export function useRoutineFailureMessage(): (failure: BotRoutineFailure) => string {
  const { t } = useLingui();
  const writeErrorMessage = useRoutineWriteErrorMessage();
  return (failure) => {
    switch (failure) {
      case "active_routine_limit":
      case "interval_too_short":
      case "unknown_coin":
      case "market_data_unavailable":
      case "desktop_node_not_found":
      case "connection_unavailable":
      case "routine_not_found":
        return writeErrorMessage(failure);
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

/** 模板日均 token 估算（N × K → compactAmount，SIGLA-1685）。 */
export function dailyUsageTokens(estimate: TemplateCostEstimate): string {
  return compactAmount(safeBN(estimate.runsPerDay).times(safeBN(estimate.tokensPerRun)));
}

/** 模板详情 Usage 行：N × K 相乘成「About 23K tokens a day」。 */
export function useDailyUsageLabel(): (estimate: TemplateCostEstimate) => string {
  const { i18n } = useLingui();
  return (estimate) => {
    const tokens = dailyUsageTokens(estimate);
    return i18n._(msg({ message: `About ${ph({ tokens })} tokens a day` }));
  };
}

/** 时分（App 语言，12 / 24 小时制跟 locale，同 `TimePicker`；不带秒）。 */
function clockFormat(locale: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone });
}

/** 时间表里的墙钟「HH:mm」按 App 语言排版（「08:00」/「8:00 AM」）。 */
function useClockLabel(): (time: string) => string {
  const { i18n } = useLingui();
  return (time) => {
    const { hour, minute } = splitTime(time);
    const wall = Date.UTC(2000, 0, 1, Number.parseInt(hour, 10), Number.parseInt(minute, 10));
    return clockFormat(i18n.locale, "UTC").format(wall);
  };
}

/**
 * 某时刻在 `tz` 里的相对日 + 时分：day = 「today」「tomorrow」「Monday」「Nov 5」（句中小写），time = 「08:00」。
 * 下一次触发按 Routine 自己的时区说（与时间表墙钟同一时区，别一行里混两个钟）；上次运行这类事后时刻按设备时区。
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

/**
 * 列表行第一行副标题：时间表 + 开着时的下一次，如「Every day 08:00 · next tomorrow 08:00」；条件 Routine「Every 15 minutes」。
 * 开着但不生效（`blocker`）时不给下次时刻，改标「paused」（SIGLA-1671）。
 * 整行按 Routine 的时区说；它与本机时区不同时时间表后带上时区名，免得读成本机时间。
 */
export function useRoutineScheduleLine(): (routine: RoutineView, now: number) => string {
  const { t, i18n } = useLingui();
  const cadenceLabel = useCadenceLabel();
  const weekdayLabel = useWeekdayLabel();
  const checkIntervalLabel = useCheckIntervalLabel();
  const clockLabel = useClockLabel();
  const relativeWhen = useRelativeWhen();
  return (routine, now) => {
    const trigger = routine.trigger;
    if (trigger.type === "condition") return checkIntervalLabel(trigger.intervalMin);
    if (trigger.type === "webhook") return t`When a webhook arrives`;
    const time = clockLabel(trigger.time);
    const weekday = weekdayLabel(trigger.weekday ?? 1);
    const when =
      trigger.cadence === "weekly"
        ? i18n._(msg({ message: `Every ${ph({ weekday })}`, context: "bot-routine-cadence" }))
        : cadenceLabel(trigger.cadence);
    const tz = trigger.tz;
    const schedule =
      tz === deviceTimeZone()
        ? i18n._(
            msg({ message: `${ph({ when })} ${ph({ time })}`, context: "bot-routine-schedule" }),
          )
        : i18n._(
            msg({
              message: `${ph({ when })} ${ph({ time })} · ${ph({ tz })}`,
              comment: "Routine schedule, e.g. “Every day 08:00 · Asia/Shanghai”",
            }),
          );
    if (routine.enabled && routine.blocker !== null) {
      const paused = t({ message: "paused", context: "bot-routine-next" });
      return i18n._(msg({ message: `${ph({ schedule })} · ${ph({ paused })}` }));
    }
    if (!routine.enabled || routine.nextFireAt === null) return schedule;
    const { day, time: nextTime } = relativeWhen(Date.parse(routine.nextFireAt), now, tz);
    return i18n._(
      msg({ message: `${ph({ schedule })} · next ${ph({ day })} ${ph({ nextTime })}` }),
    );
  };
}

/**
 * 列表行第二行副标题：「Last ran today 08:00」/ 关着「Off · last ran yesterday 22:45」/「Off」；
 * 开着但不生效「Paused · 原因」（SIGLA-1671）；上次失败、检查暂不可用接在后面。都没有 = null。
 */
export function useRoutineLastLine(): (routine: RoutineView, now: number) => string | null {
  const { t, i18n } = useLingui();
  const statusLabel = useRunStatusLabel();
  const relativeWhen = useRelativeWhen();
  const blockerReason = useRoutineBlockerReason();
  return (routine, now) => {
    const parts: string[] = [];
    const paused =
      routine.enabled && routine.blocker !== null
        ? i18n._(
            msg({
              message: `Paused · ${ph({ reason: blockerReason(routine.blocker) })}`,
              comment:
                "Routine list state when enabled but not active, e.g. “Paused · Model key invalid”",
            }),
          )
        : null;
    const lastRun = routine.lastRun;
    if (lastRun === null) {
      if (paused !== null) parts.push(paused);
      else if (!routine.enabled) parts.push(t({ message: "Off", context: "bot-routine-state" }));
    } else {
      const { day, time } = relativeWhen(Date.parse(lastRun.startedAt), now);
      if (paused !== null) {
        parts.push(paused);
        parts.push(i18n._(msg({ message: `Last ran ${ph({ day })} ${ph({ time })}` })));
      } else {
        parts.push(
          routine.enabled
            ? i18n._(msg({ message: `Last ran ${ph({ day })} ${ph({ time })}` }))
            : i18n._(msg({ message: `Off · last ran ${ph({ day })} ${ph({ time })}` })),
        );
      }
      if (lastRun.status === "failed") parts.push(statusLabel(lastRun.status));
    }
    if (routine.checkUnavailable) parts.push(t`Checks temporarily unavailable`);
    return parts.length === 0 ? null : parts.join(" · ");
  };
}
