// 对话面（线程 + 检查栏）的界面文案（SIGLA-1815，web 照 mobile `chatCopy` / `runCopy` / `conditionCopy` / `triggerCopy` /
// `routineCopy` 复制；web 不复用 mobile 文案文件）。服务端只给封闭的原因码，provider 原文永不上屏。
// 🔒 全产品不说「实时」：条件按检查间隔判定，卡片写明「每 N 分钟检查一次」。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  STRATEGY_TOOL_NAMES,
  WEB_TOOL_NAMES,
  type RunFailureReason,
  type RunSource,
  type RunStatus,
  type StrategyToolName,
  type WebToolName,
} from "@sigla/agent-tooling";
import type { ChatRejectReason } from "@sigla/bot";
import { SHOW_SETTING_TOOL, THREAD_SEARCH_TOOL } from "@sigla/bot/shell";
import type {
  Condition,
  ConditionKind,
  ConditionTrigger,
  FundingSide,
  RoutineView,
  RoutineViewBlocker,
  RoutineWriteError,
  RunHit,
  ScheduleTrigger,
  Trigger,
} from "@sigla/routines";
import { deviceTimeZone, LIST_ROUTINES_TOOL, relativeDay, splitTime } from "@sigla/routines/shell";
import { isOneOf } from "@sigla/shared-kernel";
import type { HlReadToolName } from "@sigla/trade-execution";
import { HL_READ_TOOL_NAMES } from "@sigla/trade-execution/shell";

export function useChatRejectMessage(): (reason: ChatRejectReason) => string {
  const { t } = useLingui();
  return (reason) => {
    switch (reason) {
      case "no_credential":
        return t`Connect a model before chatting with your bot.`;
      case "invalid_key":
        return t`Your model key stopped working. Replace it in Bot settings, then send again.`;
      case "out_of_credit":
        return t`Your model key is out of credit. Top up or raise the spending limit with your provider, then send again.`;
      case "allowance_exhausted":
        return t`You’ve reached today’s usage limit. Your bots can reply again after it resets.`;
      case "hosted_unavailable":
        return t`Your bot is busy right now. Try again in a few minutes, or use your own API key to keep going.`;
      case "owner_storage_full":
        return t`Bot storage is full. Delete bots or files you no longer need to keep chatting.`;
      case "service_unavailable":
        return t`Bot couldn’t verify your sign-in right now. Try again in a moment.`;
    }
  };
}

export function useRunSourceLabel(): (source: RunSource) => string {
  const { t } = useLingui();
  return (source) => {
    switch (source) {
      case "routine":
        return t({ message: "Routine", context: "bot-run-source" });
      case "desktop_command":
        return t({ message: "Your computer", context: "bot-run-source" });
      case "user":
        return t({ message: "You", context: "bot-run-source" });
    }
  };
}

export function useRunFailureMessage(): (reason: RunFailureReason) => string {
  const { t } = useLingui();
  return (reason) => {
    switch (reason) {
      case "invalid_key":
        return t`The model key was rejected.`;
      case "out_of_credit":
        return t`The model key is out of credit.`;
      case "allowance_exhausted":
        return t`You reached today’s usage limit. The reply so far is kept.`;
      case "rate_limited":
        return t`Your provider rate limited this key.`;
      case "plan_limit_reached":
        return t`Your subscription plan reached its usage limit. It resets on its own, so try again later.`;
      case "model_error":
        return t`The model returned an error.`;
      case "tool_budget_exceeded":
        return t`The bot used up its tool budget for this run.`;
      case "timeout":
        return t`The run took too long and was stopped.`;
      case "cancelled":
        return t`The run was cancelled.`;
      case "internal":
        return t`Something went wrong on Sigla’s side.`;
    }
  };
}

export function useRunStatusLabel(): (status: RunStatus) => string {
  const { t } = useLingui();
  return (status) => {
    switch (status) {
      case "running":
        return t({ message: "Running", context: "bot-run-status" });
      case "succeeded":
        return t({ message: "Completed", context: "bot-run-status" });
      case "failed":
        return t({ message: "Failed", context: "bot-run-status" });
      case "cancelled":
        return t({ message: "Cancelled", context: "bot-run-status" });
    }
  };
}

/** 运行详情里 tool 的人话名：按 tool 名穷举，新增 tool 时 tsc 逼着补文案；未知名字原样显示。 */
export function useResearchToolLabel(): (tool: string) => string {
  const { t } = useLingui();
  const labels: Record<
    | HlReadToolName
    | WebToolName
    | StrategyToolName
    | typeof LIST_ROUTINES_TOOL
    | typeof THREAD_SEARCH_TOOL
    | typeof SHOW_SETTING_TOOL,
    string
  > = {
    hl__get_account: t`Account overview`,
    hl__get_markets: t`Market overview`,
    hl__get_market: t`Market detail`,
    hl__get_orders: t`Orders`,
    hl__get_trade_history: t`Trade history`,
    hl__get_candles: t`Candles`,
    hl__get_portfolio_performance: t`Portfolio performance`,
    hl__get_trader: t`Trader overview`,
    hl__get_leaderboard: t`Top traders`,
    web_search: t`Web search`,
    fetch_url: t`Read web page`,
    get_strategy_guide: t`Strategy script guide`,
    list_strategies: t`Strategy scripts`,
    get_strategy: t`Strategy script`,
    save_strategy_version: t`Save strategy version`,
    run_backtest: t`Backtest`,
    list_custom_observations: t`Observations`,
    get_custom_observation: t`Observation`,
    save_custom_observation: t`Save observation`,
    list_routines: t`Routines`,
    thread_search: t`Conversation search`,
    show_setting: t`Open settings`,
  };
  return (tool) =>
    isOneOf(HL_READ_TOOL_NAMES, tool) ||
    isOneOf(WEB_TOOL_NAMES, tool) ||
    isOneOf(STRATEGY_TOOL_NAMES, tool) ||
    tool === LIST_ROUTINES_TOOL ||
    tool === THREAD_SEARCH_TOOL ||
    tool === SHOW_SETTING_TOOL
      ? labels[tool]
      : tool;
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

function useFundingSideLabel(): (side: FundingSide) => string {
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

/** 单条条件的一句话（确认卡共用）；数值原样照抄，不换算。 */
export function useConditionSummary(): (condition: Condition) => string {
  const { t, i18n } = useLingui();
  const sideLabel = useFundingSideLabel();
  return (condition) => {
    switch (condition.kind) {
      case "price_cross": {
        const { coin, price } = condition;
        return condition.direction === "above"
          ? i18n._(msg({ message: `${ph({ coin })} price crosses above ${ph({ price })}` }))
          : i18n._(msg({ message: `${ph({ coin })} price crosses below ${ph({ price })}` }));
      }
      case "liquidation_distance": {
        const pct = condition.thresholdPct;
        if (condition.target.scope === "coin") {
          const coin = condition.target.coin;
          return i18n._(
            msg({ message: `${ph({ coin })} position within ${ph({ pct })}% of liquidation` }),
          );
        }
        return i18n._(msg({ message: `Any position within ${ph({ pct })}% of liquidation` }));
      }
      case "margin_ratio": {
        const ratio = condition.threshold;
        return i18n._(msg({ message: `Account margin ratio at or above ${ph({ ratio })}` }));
      }
      case "funding_rate": {
        const rate = condition.hourlyRatePct;
        const side = sideLabel(condition.side);
        if (condition.target.scope === "coin") {
          const coin = condition.target.coin;
          return i18n._(
            msg({
              message: `${ph({ coin })} funding at or above ${ph({ rate })}%/h · ${ph({ side })}`,
            }),
          );
        }
        return i18n._(
          msg({
            message: `Funding on coins I hold at or above ${ph({ rate })}%/h · ${ph({ side })}`,
          }),
        );
      }
      case "position_change": {
        const coin = condition.target.scope === "coin" ? condition.target.coin : null;
        const pct = condition.sizeChangePct;
        if (pct !== undefined) {
          return coin === null
            ? i18n._(
                msg({ message: `Any position opens, closes, flips or changes by ${ph({ pct })}%` }),
              )
            : i18n._(
                msg({
                  message: `${ph({ coin })} position opens, closes, flips or changes by ${ph({ pct })}%`,
                }),
              );
        }
        return coin === null
          ? t`Any position opens, closes or flips`
          : i18n._(msg({ message: `${ph({ coin })} position opens, closes or flips` }));
      }
      case "calendar_upcoming": {
        const minutes = condition.leadMin;
        return i18n._(
          msg({ message: `A calendar event starts within ${ph({ minutes })} minutes` }),
        );
      }
      case "email_received": {
        const senders = condition.senders.join(", ");
        return i18n._(msg({ message: `New email from ${ph({ senders })}` }));
      }
    }
  };
}

/** 「每 N 分钟检查一次」之下的说明：价格类「检查间隔内的穿越也会提醒」/ 状态类「按检查时刻判断」。 */
export function useConditionNotes(): (trigger: ConditionTrigger) => readonly string[] {
  const { t } = useLingui();
  return (trigger) => {
    const kinds = trigger.conditions.map((condition) => condition.kind);
    const notes: string[] = [];
    if (kinds.includes("price_cross")) {
      notes.push(t`Price conditions also alert on crossings between checks.`);
    }
    if (
      kinds.some(
        (kind) =>
          kind !== "price_cross" && kind !== "calendar_upcoming" && kind !== "email_received",
      )
    ) {
      notes.push(t`Account and funding conditions are judged at each check.`);
    }
    if (kinds.includes("calendar_upcoming")) {
      notes.push(
        t`Calendar conditions see times and attendance only, never titles. Each event alerts once.`,
      );
    }
    if (kinds.includes("email_received")) {
      notes.push(
        t`Email conditions see the sender and sign-in checks only, never subjects or bodies. New mail since the last check alerts once.`,
      );
    }
    return notes;
  };
}

/** 线程命中卡的一行：kind + 币 + 观测值 vs 阈值（数值照抄 hits，单位按 kind）。 */
export function useHitLine(): (hit: RunHit) => { label: string; value: string } {
  const { i18n } = useLingui();
  const kindLabel = useConditionKindLabel();
  return (hit) => {
    const { observed, threshold } = hit;
    const label = hit.coin === null ? kindLabel(hit.kind) : `${kindLabel(hit.kind)} · ${hit.coin}`;
    switch (hit.kind) {
      case "liquidation_distance":
        return {
          label,
          value: i18n._(msg({ message: `${ph({ observed })}% · threshold ${ph({ threshold })}%` })),
        };
      case "funding_rate":
        return {
          label,
          value: i18n._(
            msg({ message: `${ph({ observed })}%/h · threshold ${ph({ threshold })}%/h` }),
          ),
        };
      case "position_change":
        return {
          label,
          value: i18n._(msg({ message: `Size ${ph({ observed })} · was ${ph({ threshold })}` })),
        };
      case "price_cross":
      case "margin_ratio":
        return {
          label,
          value: i18n._(msg({ message: `${ph({ observed })} · threshold ${ph({ threshold })}` })),
        };
      case "calendar_upcoming":
        return {
          label,
          value: i18n._(
            msg({ message: `${ph({ observed })} event(s) within ${ph({ threshold })} min` }),
          ),
        };
      case "email_received":
        return { label, value: i18n._(msg({ message: `${ph({ observed })} new email(s)` })) };
    }
  };
}

function useCadenceLabel(): (cadence: ScheduleTrigger["cadence"]) => string {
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
function useWeekdayLabel(): (weekday: number) => string {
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

/** 条件触发器的检查频率「每 N 分钟」。 */
export function useCheckIntervalLabel(): (minutes: number) => string {
  const { i18n } = useLingui();
  return (minutes) => i18n._(msg({ message: `Every ${ph({ minutes })} minutes` }));
}

/** 「每天 08:00 · Asia/Shanghai」/「每周日 20:00 · …」；条件触发器只说「每 N 分钟检查一次」。 */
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
    const when =
      trigger.cadence === "weekly" && trigger.weekday !== undefined
        ? weekdayLabel(trigger.weekday)
        : cadenceLabel(trigger.cadence);
    const { time, tz } = trigger;
    return i18n._(
      msg({
        message: `${ph({ when })} ${ph({ time })} · ${ph({ tz })}`,
        comment: "Routine schedule, e.g. “Every day 08:00 · Asia/Shanghai”",
      }),
    );
  };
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

function clockFormat(locale: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone });
}

/** 某时刻在 `tz` 里的相对日 + 时分：day =「today」「tomorrow」「Monday」「Nov 5」（句中小写），time =「08:00」。 */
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

function useClockLabel(): (time: string) => string {
  const { i18n } = useLingui();
  return (time) => {
    const { hour, minute } = splitTime(time);
    const wall = Date.UTC(2000, 0, 1, Number.parseInt(hour, 10), Number.parseInt(minute, 10));
    return clockFormat(i18n.locale, "UTC").format(wall);
  };
}

/** 检查栏 Routine 行第一行：「Every day 08:00」/ 条件「Every 15 minutes」。 */
export function useRoutineWhenLine(): (routine: RoutineView) => string {
  const { i18n } = useLingui();
  const cadenceLabel = useCadenceLabel();
  const weekdayLabel = useWeekdayLabel();
  const checkIntervalLabel = useCheckIntervalLabel();
  const clockLabel = useClockLabel();
  return (routine) => {
    const trigger = routine.trigger;
    if (trigger.type === "condition") return checkIntervalLabel(trigger.intervalMin);
    if (trigger.type === "webhook") return i18n._(msg`When a webhook arrives`);
    const time = clockLabel(trigger.time);
    const weekday = weekdayLabel(trigger.weekday ?? 1);
    const when =
      trigger.cadence === "weekly"
        ? i18n._(msg({ message: `Every ${ph({ weekday })}`, context: "bot-routine-cadence" }))
        : cadenceLabel(trigger.cadence);
    return i18n._(
      msg({ message: `${ph({ when })} ${ph({ time })}`, context: "bot-routine-schedule" }),
    );
  };
}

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

/** 检查栏 Routine 行第二行：「Last ran …」/「Off」/「Paused · 原因」（SIGLA-1671）；检查暂不可用接在后面。 */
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
              comment: "Routine list state when enabled but not active",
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
