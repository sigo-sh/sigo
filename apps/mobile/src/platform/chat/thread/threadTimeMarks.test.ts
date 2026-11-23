import { describe, expect, it } from "vitest";

import { threadTimeMarks } from "./threadTimeMarks";

const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 10, day, hour, minute).toISOString();
const message = (id: string, iso?: string) => ({ id, createdAt: iso ?? null });
const createdAtOf = (item: { createdAt: string | null }) => item.createdAt;
const marks = (items: readonly { id: string; createdAt: string | null }[]) =>
  threadTimeMarks(items, createdAtOf);

describe("threadTimeMarks", () => {
  it("第一条带日期；同一天隔满一小时只留时刻（稿 08:00 → 10:12）", () => {
    const first = at(5, 8, 0);
    const later = at(5, 10, 12);
    expect(marks([message("a", first), message("b", at(5, 8, 30)), message("c", later)])).toEqual([
      { messageId: "a", iso: first, withDay: true },
      { messageId: "c", iso: later, withDay: false },
    ]);
  });

  it("与上一条隔满一小时才再插，差一分钟不插", () => {
    expect(
      marks([message("a", at(5, 8, 0)), message("b", at(5, 8, 59))]).map((mark) => mark.messageId),
    ).toEqual(["a"]);
    expect(
      marks([message("a", at(5, 8, 0)), message("c", at(5, 9, 0))]).map((mark) => mark.messageId),
    ).toEqual(["a", "c"]);
  });

  it("跨本地日必带日期，即便间隔不到一小时", () => {
    const late = at(4, 23, 40);
    const early = at(5, 0, 10);
    expect(marks([message("a", late), message("b", early)])).toEqual([
      { messageId: "a", iso: late, withDay: true },
      { messageId: "b", iso: early, withDay: true },
    ]);
  });

  it("没有时间的消息不插分隔，也不打断前后有时间的消息", () => {
    const first = at(5, 8, 0);
    expect(marks([message("a", first), message("old"), message("b", at(5, 8, 20))])).toEqual([
      { messageId: "a", iso: first, withDay: true },
    ]);
  });
});
