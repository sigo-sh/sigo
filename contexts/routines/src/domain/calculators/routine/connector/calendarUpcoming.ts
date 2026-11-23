import type { CalendarUpcomingCondition } from "../../../value-objects/routine/condition";
import type { CalendarEventReading } from "../../../value-objects/routine/connectorFacts";
import { MAX_HIT_EVENTS } from "../../../value-objects/routine/routineEnums";
import type { CalendarHitEvent } from "../../../value-objects/routine/runHit";
import type {
  CheckReading,
  ConditionEvaluation,
  ConditionRuntimeState,
  EvaluatorSnapshot,
} from "../conditionEvaluator";
import { zonedToUtc } from "../nextFireAt";

// 日程临近（ADR-0297 §3）的判定：纯函数、不读 IO。读数是这一拍按连接读到的 `events.list [now, now + 最大提前量]`（application 经
// `ConnectorHttp` 读、已映射成 (a)(b) 字段），本文件只做筛选、窗口与去重。
//
// - **成立**：开始时间落在 `(now, now + leadMin]` 且（事件 id + 开始时刻）没命中过。实际提前量在 `(leadMin − 间隔, leadMin]` 之间。
// - **改期**：开始时刻变了 = 新的一次（去重键带开始时刻）。
// - **一拍多个合成一次命中**：observed = 本拍新成立的日程数，`events` 带前 {@link MAX_HIT_EVENTS} 个。
// - **基线**：首检把窗口里已有的日程记为「命中过」、不命中（恢复 / 唤醒 / 新建后首检只定基线，错过即跳过）。
// - **去重集合不长胖**：只留开始时刻还在未来的键（开始过了就不可能再成立）。

/** 一个连接在本拍读到的日历（按日历 id）。 */
export interface CalendarConnectionReading {
  readonly dataTime: string;
  readonly calendars: ReadonlyMap<
    string,
    {
      /** 日历时区（全天事件按它的零点算开始）；Google 没给 → UTC。 */
      readonly timeZone: string | null;
      readonly events: readonly CalendarEventReading[];
    }
  >;
}

const MINUTE_MS = 60_000;

/** 开始时刻（毫秒）：定时事件直接解析；全天事件取日历时区的当日零点。解析不了 → null（不参与判定）。 */
export function eventStartInstant(
  start: string,
  allDay: boolean,
  timeZone: string | null,
): number | null {
  if (!allDay) {
    const at = Date.parse(start);
    return Number.isNaN(at) ? null : at;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  if (match === null) return null;
  const [, year, month, day] = match;
  try {
    return zonedToUtc(
      { year: Number(year), month: Number(month), day: Number(day), hour: 0, minute: 0 },
      timeZone ?? "UTC",
    ).getTime();
  } catch {
    return null;
  }
}

/** 本人状态与参会人筛选（ADR-0297 §3 可选筛选）。取消的日程恒不算。 */
export function eventPasses(
  condition: CalendarUpcomingCondition,
  event: CalendarEventReading,
): boolean {
  if (event.status === "cancelled") return false;
  if (condition.skipAllDay && event.allDay) return false;
  if (condition.acceptedOnly && !event.organizerIsSelf && event.selfResponse !== "accepted") {
    return false;
  }
  // 本人是参会人时（有答复）参会人数里含本人
  const others = event.attendeeCount - (event.selfResponse === null ? 0 : 1);
  if (condition.attendees === "with_others" && others <= 0) return false;
  if (condition.attendees === "alone" && others > 0) return false;
  return true;
}

function hitEventOf(event: CalendarEventReading): CalendarHitEvent {
  return {
    eventId: event.eventId,
    calendarId: event.calendarId,
    start: event.start,
    end: event.end,
    allDay: event.allDay,
    organizerIsSelf: event.organizerIsSelf,
    selfResponse: event.selfResponse,
    attendeeCount: event.attendeeCount,
  };
}

/**
 * 命中快照只带 (a)（ADR-0299 §5 第 2 条）：Routine 走的模型不是不训练的模型时，日程 id 与日历 id（(b)，也属不可训练内容）不进快照。
 */
export function withoutShortIdentifiers(events: readonly CalendarHitEvent[]): CalendarHitEvent[] {
  return events.map(({ eventId: _eventId, calendarId: _calendarId, ...rest }) => rest);
}

export function evaluateCalendarUpcoming(
  condition: CalendarUpcomingCondition,
  state: ConditionRuntimeState,
  reading: CheckReading,
): ConditionEvaluation {
  const threshold = String(condition.leadMin);
  const connection = reading.calendars?.get(condition.connectionId);
  if (connection === undefined) {
    // 本拍没读这个连接（不该发生：读失败整条 Routine 已按检查失败处理）：不命中、不迁移。
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold,
      dataTime: reading.checkedAt,
      nextState: state,
    };
  }
  const now = Date.parse(reading.checkedAt);
  const horizon = now + condition.leadMin * MINUTE_MS;

  // 去重集合：只留开始时刻还在未来的键
  const fired: Record<string, string> = {};
  for (const [key, startIso] of Object.entries(state.snapshot?.fired ?? {})) {
    if (Date.parse(startIso) > now) fired[key] = startIso;
  }

  const due: { readonly key: string; readonly at: number; readonly event: CalendarEventReading }[] =
    [];
  const seen = new Set<string>();
  for (const calendarId of condition.calendarIds) {
    const calendar = connection.calendars.get(calendarId);
    if (calendar === undefined) continue;
    for (const event of calendar.events) {
      if (!eventPasses(condition, event)) continue;
      const at = eventStartInstant(event.start, event.allDay, calendar.timeZone);
      if (at === null || at <= now || at > horizon) continue;
      // 同一个日程出现在两个日历里（共享日历）只算一次
      const key = `${event.eventId}|${new Date(at).toISOString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      due.push({ key, at, event });
    }
  }
  due.sort((a, b) => a.at - b.at);

  const fresh =
    state.baselinePending || state.snapshot === null
      ? []
      : due.filter((item) => !(item.key in fired));
  for (const item of due) fired[item.key] = new Date(item.at).toISOString();
  const snapshot: EvaluatorSnapshot = { v: 1, checkedAt: reading.checkedAt, fired };
  const nextState: ConditionRuntimeState = { armed: true, baselinePending: false, snapshot };
  if (fresh.length === 0) {
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold,
      dataTime: connection.dataTime,
      nextState,
    };
  }
  return {
    hit: true,
    coin: null,
    observed: String(fresh.length),
    threshold,
    dataTime: connection.dataTime,
    events: fresh.slice(0, MAX_HIT_EVENTS).map((item) => hitEventOf(item.event)),
    nextState,
  };
}
