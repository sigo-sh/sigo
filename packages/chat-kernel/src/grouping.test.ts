import { describe, expect, it } from "vitest";

import { chatAuthorRunsOf, chatTimeMarksOf } from "./grouping";
import type { ChatAuthor } from "./message";

const human = (id: string): ChatAuthor => ({ kind: "human", id });
const msg = (id: string, createdAt: string, author: ChatAuthor = human("a")) => ({
  id,
  createdAt,
  author,
});

describe("chatTimeMarksOf", () => {
  it("第一条与换日处带日期词，同日间隔满一小时只留时刻", () => {
    const messages = [
      msg("a", "2026-11-08T09:12:00"),
      msg("b", "2026-11-08T09:20:00"),
      msg("c", "2026-11-08T10:41:00"),
      msg("d", "2026-11-09T08:00:00"),
    ];
    expect(chatTimeMarksOf(messages)).toEqual([
      { messageId: "a", iso: "2026-11-08T09:12:00", withDay: true },
      { messageId: "c", iso: "2026-11-08T10:41:00", withDay: false },
      { messageId: "d", iso: "2026-11-09T08:00:00", withDay: true },
    ]);
  });

  it("没有合法时刻的消息不插分隔", () => {
    expect(chatTimeMarksOf([msg("a", "nope"), msg("b", "2026-11-09T08:00:00")])).toEqual([
      { messageId: "b", iso: "2026-11-09T08:00:00", withDay: true },
    ]);
  });
});

describe("chatAuthorRunsOf", () => {
  it("同作者 5 分钟内连发并成一组；换作者 / 超时 / 时间分隔 / 系统消息断组", () => {
    const runs = chatAuthorRunsOf([
      msg("1", "2026-11-09T08:00:00"),
      msg("2", "2026-11-09T08:03:00"),
      msg("3", "2026-11-09T08:04:00", human("b")),
      msg("4", "2026-11-09T08:20:00", human("b")),
      msg("5", "2026-11-09T08:21:00", { kind: "system", id: "rules" }),
      msg("6", "2026-11-09T08:22:00", human("b")),
      msg("7", "2026-11-09T09:30:00", human("b")),
    ]);
    expect(Object.fromEntries(runs)).toEqual({
      "1": { first: true, last: false },
      "2": { first: false, last: true },
      "3": { first: true, last: true },
      "4": { first: true, last: true },
      "5": { first: true, last: true },
      "6": { first: true, last: true },
      "7": { first: true, last: true },
    });
  });

  it("同 id 不同来源类型的作者不并组", () => {
    const runs = chatAuthorRunsOf([
      msg("1", "2026-11-09T08:00:00", { kind: "bot", id: "x" }),
      msg("2", "2026-11-09T08:01:00", human("x")),
    ]);
    expect(runs.get("2")).toEqual({ first: true, last: true });
  });
});
