import { describe, expect, it } from "vitest";

import { formatEndDate } from "@sigla/prediction/shell";

import { formatWindowRange } from "./windowRangeLabel";

/** 5M 窗：同一本地日内的一小段。 */
const SHORT_END_MS = Date.parse("2026-07-28T16:00:00Z");
const SHORT_START_MS = SHORT_END_MS - 5 * 60_000;
const SYSTEM_LOCALE = Intl.DateTimeFormat().resolvedOptions().locale;
/**
 * 跨日窗。取 **48h** 而非 daily 的 24h 是为了让断言**无条件**成立：24h 跨度在夏令时那天
 * 可能整段落在同一个本地日里（本地日最长 25h），断言就得包在 `if` 里 = 可能什么都没测。
 */
const CROSS_DAY_START_MS = SHORT_END_MS - 48 * 60 * 60_000;

describe("formatWindowRange — Outcome 卡的窗口区间（票 06）", () => {
  it("出两端时刻、无时区缀（与页面其它时间读数同一本地口径，D9a）", () => {
    const label = formatWindowRange(SHORT_START_MS, SHORT_END_MS)!;
    // 两个时刻读数（`9:55 – 10:00 PM` 这种合并写法也满足）。
    expect(label).toMatch(/\d{1,2}:\d{2}/);
    expect(label).not.toMatch(/GMT|UTC|[+-]\d{2}:?\d{2}/);
  });

  it("同页自洽：区间里的日期与 `Ends` 同一时区口径", () => {
    // `formatEndDate` 是本页 `Ends` stat 的口径。区间跨不跨日都由本地时区说了算，
    // 故拿终点那天的本地日期做锚——两者不一致就是同页两种时区并存（D9a 明禁）。
    expect(formatWindowRange(SHORT_START_MS, SHORT_END_MS)).toContain(
      formatEndDate(new Date(SHORT_END_MS).toISOString(), SYSTEM_LOCALE)!,
    );
  });

  it("跨日窗两端各带日期，不只出时刻（同日窗由 Intl 自动折掉重复日期）", () => {
    const label = formatWindowRange(CROSS_DAY_START_MS, SHORT_END_MS)!;
    expect(label).toContain(String(new Date(CROSS_DAY_START_MS).getDate()));
    expect(label).toContain(String(new Date(SHORT_END_MS).getDate()));
  });

  it("任一端取不到 / 非法 → `null`（卡上显 `—`，不渲半截区间）", () => {
    expect(formatWindowRange(null, SHORT_END_MS)).toBeNull();
    expect(formatWindowRange(SHORT_START_MS, null)).toBeNull();
    expect(formatWindowRange(Number.NaN, SHORT_END_MS)).toBeNull();
    expect(formatWindowRange(SHORT_START_MS, Number.NaN)).toBeNull();
  });
});
