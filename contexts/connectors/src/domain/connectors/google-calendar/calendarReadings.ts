import type { RESPONSE_STATUSES } from "./googleCalendarTools";

// Google Calendar 一拍读到的日程读数（ADR-0297 §3）：`googleCalendarReads` 产出、Routine 的「日程临近」条件判定消费。读数形状归产出方。

/** 一个日程在本拍的读数（Calendar `eventSummary` 的 (a)(b) 字段）。 */
export interface CalendarEventReading {
  readonly eventId: string;
  readonly calendarId: string;
  readonly status: "confirmed" | "tentative" | "cancelled";
  /** 定时事件是带偏移的时刻，全天事件是日期（`YYYY-MM-DD`）。 */
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly organizerIsSelf: boolean;
  readonly selfResponse: (typeof RESPONSE_STATUSES)[number] | null;
  /** 参会人数（不含会议室等资源，含本人）。 */
  readonly attendeeCount: number;
}
