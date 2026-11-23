import type { z } from "zod";

import {
  buildConnectorReadOutput,
  ConnectorToolError,
  toConnectorToolFailure,
  type ConnectorToolFailure,
  type TaintSource,
} from "@sigla/agent-tooling";

import type { ConnectionReconnectCardWire } from "../../../domain/connections/connectionCards";
import type { CalendarEventReading } from "../../../domain/connectors/google-calendar/calendarReadings";
import {
  GetEventInputSchema,
  GetEventOutputSchema,
  GetFreeBusyInputSchema,
  GetFreeBusyOutputSchema,
  GOOGLE_CALENDAR_CONNECTOR_ID,
  GOOGLE_CALENDAR_TOOL_NAMES,
  isGoogleCalendarWriteTool,
  ListCalendarsInputSchema,
  ListCalendarsOutputSchema,
  ListEventsInputSchema,
  ListEventsOutputSchema,
  type GoogleCalendarReadToolName,
} from "../../../domain/connectors/google-calendar/googleCalendarTools";
import {
  busyIntervalOf,
  eventDetail,
  eventSummary,
  getEventRaw,
  listCalendars,
  listEventsRaw,
  type CalendarApi,
} from "../../../infrastructure/connectors/google-calendar/googleCalendarApi";

// `google_calendar__*` 读 tool 的用例（SIGLA-2391）：校验入参 → 经连接的 `ConnectorHttp` 句柄调 Calendar API → 外壳构建器按字段
// 信任级清洗并算污染来源。失败一律作为 `{ error, message }` 结果回给模型（不中断本轮），消息不含上游原文与凭据。

/** free/busy 每个日历一次取多少事件（Google `events.list` 单页上限 2500）。 */
const FREE_BUSY_EVENTS_PER_CALENDAR = 250;

export interface CalendarReadResult {
  readonly output: unknown;
  readonly errorCode: string | null;
  readonly taintSources: readonly TaintSource[];
  /** 撞上待重新授权的连接（附了 Reconnect 卡）：它的 id；其余 null。Routine 据此推送所有者。 */
  readonly reauthConnectionId: string | null;
}

/** 只读 tool（写 tool 走对外写管线，不经这里）。 */
export function isGoogleCalendarTool(name: string): name is GoogleCalendarReadToolName {
  return (
    (Object.values(GOOGLE_CALENDAR_TOOL_NAMES) as string[]).includes(name) &&
    !isGoogleCalendarWriteTool(name)
  );
}

export async function runGoogleCalendarRead(
  name: GoogleCalendarReadToolName,
  input: unknown,
  api: CalendarApi,
  now: () => number,
  /** 该 bot 在这个 connector 上有多个连接时，本次用的连接别名（外壳 `connection`，ADR-0288 §11）。 */
  connection?: string,
): Promise<CalendarReadResult> {
  try {
    const built = await read(name, input, api, now, connection);
    return {
      output: built.output,
      errorCode: null,
      taintSources: built.taintSources,
      reauthConnectionId: null,
    };
  } catch (error) {
    return failureResult(toConnectorToolFailure(error, "Google Calendar"));
  }
}

/**
 * 调用前就失败的（连接不可用 / scope 不够 / 没选连接）：同一形状回给模型；连接待重新授权时附 Reconnect 卡（ADR-0295 §9），壳在聊天里
 * 渲染「Reconnect」就地发起重新授权。
 */
export function calendarFailure(
  error: ConnectorToolError<string>,
  cards: readonly ConnectionReconnectCardWire[] = [],
): CalendarReadResult {
  return failureResult({ error: error.code, message: error.message }, cards);
}

function failureResult(
  failure: ConnectorToolFailure,
  cards: readonly ConnectionReconnectCardWire[] = [],
): CalendarReadResult {
  return {
    output: cards.length === 0 ? failure : { ...failure, cards },
    errorCode: failure.error,
    taintSources: [],
    reauthConnectionId: cards[0]?.connectionId ?? null,
  };
}

function inputOf<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ConnectorToolError(
      "invalid_input",
      issue === undefined
        ? "invalid input"
        : `${issue.path.join(".") || "input"}: ${issue.message}`,
    );
  }
  return parsed.data;
}

async function read(
  name: GoogleCalendarReadToolName,
  rawInput: unknown,
  api: CalendarApi,
  now: () => number,
  connection: string | undefined,
) {
  const envelope = () => ({
    asOf: new Date(now()).toISOString(),
    connector: GOOGLE_CALENDAR_CONNECTOR_ID,
    ...(connection === undefined ? {} : { connection }),
  });
  switch (name) {
    case GOOGLE_CALENDAR_TOOL_NAMES.listCalendars: {
      inputOf(ListCalendarsInputSchema, rawInput);
      const calendars = await listCalendars(api);
      return buildConnectorReadOutput(ListCalendarsOutputSchema, {
        envelope: envelope(),
        body: { calendars, cards: [] },
        origin: { kind: "connector", ref: name },
      });
    }
    case GOOGLE_CALENDAR_TOOL_NAMES.listEvents: {
      const input = inputOf(ListEventsInputSchema, rawInput);
      const page = await listEventsRaw(api, {
        calendarId: input.calendarId,
        timeMin: input.timeMin,
        timeMax: input.timeMax,
        limit: input.limit,
        ...(input.query === undefined ? {} : { query: input.query }),
      });
      const events = page.events.map((event) => {
        const summary = eventSummary(input.calendarId, event);
        return input.detail === "titles"
          ? { ...summary, title: event.summary ?? "", location: event.location ?? "" }
          : summary;
      });
      return buildConnectorReadOutput(ListEventsOutputSchema, {
        envelope: {
          ...envelope(),
          // 还有下一页：显式标注（不静默截断），总数 Google 不给，按「至少多一条」报。
          ...(page.more ? { truncated: { shown: events.length, total: events.length + 1 } } : {}),
        },
        body: { calendarId: input.calendarId, timeZone: page.timeZone, events, cards: [] },
        origin: { kind: "connector", ref: `${input.calendarId}:${input.timeMin}` },
      });
    }
    case GOOGLE_CALENDAR_TOOL_NAMES.getEvent: {
      const input = inputOf(GetEventInputSchema, rawInput);
      const event = await getEventRaw(api, input);
      return buildConnectorReadOutput(GetEventOutputSchema, {
        envelope: envelope(),
        body: { event: eventDetail(input.calendarId, event), cards: [] },
        origin: { kind: "connector", ref: `${input.calendarId}:${input.eventId}` },
      });
    }
    case GOOGLE_CALENDAR_TOOL_NAMES.getFreeBusy: {
      const input = inputOf(GetFreeBusyInputSchema, rawInput);
      const intervals: { start: number; end: number }[] = [];
      const unavailableCalendars: string[] = [];
      for (const calendarId of new Set(input.calendarIds)) {
        try {
          const page = await listEventsRaw(api, {
            calendarId,
            timeMin: input.timeMin,
            timeMax: input.timeMax,
            limit: FREE_BUSY_EVENTS_PER_CALENDAR,
          });
          for (const event of page.events) {
            const interval = busyIntervalOf(event);
            if (interval !== null) intervals.push(interval);
          }
        } catch (error) {
          // 单个日历不存在 / 没权限：记下来，其余照算；连接级失败照常抛。
          if (error instanceof ConnectorToolError && error.code === "invalid_input") {
            unavailableCalendars.push(calendarId);
          } else {
            throw error;
          }
        }
      }
      const windowStart = Date.parse(input.timeMin);
      const windowEnd = Date.parse(input.timeMax);
      const busy = mergeIntervals(intervals, windowStart, windowEnd).map((interval) => ({
        start: new Date(interval.start).toISOString(),
        end: new Date(interval.end).toISOString(),
      }));
      return buildConnectorReadOutput(GetFreeBusyOutputSchema, {
        envelope: envelope(),
        body: {
          timeMin: input.timeMin,
          timeMax: input.timeMax,
          busy,
          unavailableCalendars,
          cards: [],
        },
        origin: { kind: "connector", ref: name },
      });
    }
  }
}

/** 日程临近条件一次读一个日历最多多少个日程（`events.list` 按开始排序，窗口 ≤ 1 天）。 */
const UPCOMING_EVENTS_PER_CALENDAR = 250;

/**
 * 日程临近条件的读（ADR-0297 §2）：`events.list [timeMin, timeMax]` → (a)(b) 字段。不经模型、不经外壳构建器（结果不进任何 tool part），
 * 也不经 `admit`——条件拉取不计入每日调用上限（ADR-0298 §2）。
 */
export async function readUpcomingEvents(
  api: CalendarApi,
  input: { readonly calendarId: string; readonly timeMin: string; readonly timeMax: string },
): Promise<{ readonly timeZone: string | null; readonly events: CalendarEventReading[] }> {
  const page = await listEventsRaw(api, { ...input, limit: UPCOMING_EVENTS_PER_CALENDAR });
  return {
    timeZone: page.timeZone,
    events: page.events.map((event) => eventSummary(input.calendarId, event)),
  };
}

/** 夹进时间窗、按开始排序、合并重叠与相接的区间。 */
export function mergeIntervals(
  intervals: readonly { readonly start: number; readonly end: number }[],
  windowStart: number,
  windowEnd: number,
): { start: number; end: number }[] {
  const clipped = intervals
    .map((interval) => ({
      start: Math.max(interval.start, windowStart),
      end: Math.min(interval.end, windowEnd),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const interval of clipped) {
    const last = merged.at(-1);
    if (last !== undefined && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}
