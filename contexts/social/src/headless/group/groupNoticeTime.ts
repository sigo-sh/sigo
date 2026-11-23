// 群处置通知的时间格式（纯函数，两壳共用）：到期 / 处置时刻 → 本地时间文案。文案类别码见 `groupNoticeFormat.ts`。
import type { I18n } from "@lingui/core";

import { isSameLocalDay } from "../../domain/calculators/localDay";

/** 到期时刻（本地时间）：当天 `16:40`，跨天 `Nov 19, 16:40`；坏值 null（照 `web-group-states` 稿）。 */
export function untilLabel(i18n: I18n, expiresAt: string, nowMs: number): string | null {
  const at = new Date(expiresAt);
  // 坏时间戳不渲染原文：退回不带期限的文案。
  if (Number.isNaN(at.getTime())) return null;
  const sameDay = isSameLocalDay(at.getTime(), nowMs);
  return i18n.date(
    at,
    sameDay
      ? { hour: "2-digit", minute: "2-digit" }
      : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  );
}

/** 日期（`Nov 17`）；坏值 null。 */
export function dayLabel(i18n: I18n, iso: string | null | undefined): string | null {
  if (iso === null || iso === undefined) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : i18n.date(at, { month: "short", day: "numeric" });
}

/** 处置时刻（申诉摘要的 Date 行）：当天 = 时刻（壳拼成 `Today 14:22`），跨天 = 日期（`Nov 11`）；坏值 null。 */
export function decisionTimeOf(
  i18n: I18n,
  iso: string,
  nowMs: number,
): { readonly today: boolean; readonly label: string } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const today = isSameLocalDay(at.getTime(), nowMs);
  return {
    today,
    label: today
      ? i18n.date(at, { hour: "2-digit", minute: "2-digit" })
      : i18n.date(at, { month: "short", day: "numeric" }),
  };
}
