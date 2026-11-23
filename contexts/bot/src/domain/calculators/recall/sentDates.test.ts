import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { historyWithSentDates, SENT_DATE_STAMP_PATTERN, sentDateStamp } from "./sentDates";

const user = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

describe("historyWithSentDates", () => {
  it("有落盘时间的 user 消息前挂 UTC 日期；助手与合成消息不挂；同一条消息的戳不随调用时间变", () => {
    const messages: UIMessage[] = [
      user("prelude", "summary"),
      user("u1", "开空"),
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "好" }] },
      user("u2", "现在呢"),
    ];
    const sentAt = new Map([
      ["u1", new Date("2026-08-01T23:59:59Z")],
      ["u2", new Date("2026-11-07T00:00:01Z")],
    ]);
    const first = historyWithSentDates(messages, sentAt);
    expect(first?.map((message) => message.parts[0])).toEqual([
      { type: "text", text: "summary" },
      { type: "text", text: "[2026-08-01 UTC]" },
      { type: "text", text: "好" },
      { type: "text", text: "[2026-11-07 UTC]" },
    ]);
    expect(historyWithSentDates(messages, new Map(sentAt))).toEqual(first);
  });

  it("一条都没挂 → null；戳能被替身按模式剥掉", () => {
    expect(historyWithSentDates([user("x", "hi")], new Map())).toBeNull();
    const stamp = sentDateStamp(new Date("2026-11-07T08:00:00Z"));
    expect(`${stamp}hello`.replace(SENT_DATE_STAMP_PATTERN, "")).toBe("hello");
  });
});
