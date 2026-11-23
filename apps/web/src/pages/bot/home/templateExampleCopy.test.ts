import { describe, expect, it } from "vitest";

import { TEMPLATE_EXAMPLE_THREADS } from "@sigla/bot/shell";

import { TEMPLATE_EXAMPLE_REPLY_COPY } from "./templateExampleCopy";

describe("示例对话文案 msgid 与示例常量逐字一致（source-text-as-id）", () => {
  const replies = Object.values(TEMPLATE_EXAMPLE_THREADS).flatMap((thread) =>
    thread.messages.filter((message) => message.from === "bot"),
  );

  it("每条 bot 回报都有文案、没有多余条目", () => {
    expect(Object.keys(TEMPLATE_EXAMPLE_REPLY_COPY).toSorted()).toEqual(
      replies.map((message) => message.id).toSorted(),
    );
  });

  it.each(replies.map((message) => [message.id, message] as const))("%s", (id, message) => {
    expect(TEMPLATE_EXAMPLE_REPLY_COPY[id]?.message).toBe(message.text);
  });
});
