export type RelativeElapsed =
  | { readonly kind: "just-now" }
  | { readonly kind: "minutes"; readonly count: number }
  | { readonly kind: "hours"; readonly count: number };

/** Structured relative elapsed time so callers branch on numeric thresholds instead of formatted strings. */
export function relativeElapsed(since: number | null, now: number): RelativeElapsed | null {
  if (since === null) return null;
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return { kind: "just-now" };
  if (minutes < 60) return { kind: "minutes", count: minutes };
  return { kind: "hours", count: Math.floor(minutes / 60) };
}

/** 「等你回复 · N 分钟」里的时长；不到一分钟写「刚刚」，满一小时按小时。窗格等你回复条和请求卡片共用。 */
export function waitedLabel(since: number | null, now: number): string {
  const span = relativeElapsed(since, now);
  if (!span) return "";
  if (span.kind === "just-now") return "刚刚";
  if (span.kind === "minutes") return `${span.count} 分钟`;
  return `${span.count} 小时`;
}
