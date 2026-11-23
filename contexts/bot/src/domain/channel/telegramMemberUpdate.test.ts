import { describe, expect, it } from "vitest";

import { parseTelegramBlocked } from "./telegramMemberUpdate";

function memberUpdate(input: {
  readonly status: string;
  readonly chatId?: number;
  readonly fromId?: number;
  readonly chatType?: string;
}) {
  return {
    update_id: 77,
    my_chat_member: {
      chat: { id: input.chatId ?? 4242, type: input.chatType ?? "private" },
      from: { id: input.fromId ?? 4242, is_bot: false, first_name: "Trader" },
      date: 1_700_000_000,
      old_chat_member: { status: "member", user: { id: 1, is_bot: true, first_name: "Sigla" } },
      new_chat_member: { status: input.status, user: { id: 1, is_bot: true, first_name: "Sigla" } },
    },
  };
}

describe("parseTelegramBlocked（ADR-0306 §8：私聊里拉黑平台 bot）", () => {
  it("私聊里本人把 bot 状态改成 kicked → 拉黑", () => {
    expect(parseTelegramBlocked(memberUpdate({ status: "kicked" }))).toEqual({
      updateId: 77,
      fromId: "4242",
      chatId: "4242",
    });
  });

  it("变回 member（解除拉黑）、群聊、发件人不是 chat 本人、不是 my_chat_member → 不算", () => {
    expect(parseTelegramBlocked(memberUpdate({ status: "member" }))).toBeNull();
    expect(
      parseTelegramBlocked(memberUpdate({ status: "kicked", chatType: "group", chatId: -100 })),
    ).toBeNull();
    expect(parseTelegramBlocked(memberUpdate({ status: "kicked", fromId: 9 }))).toBeNull();
    expect(parseTelegramBlocked({ update_id: 1, message: { text: "hi" } })).toBeNull();
    expect(parseTelegramBlocked(null)).toBeNull();
  });
});
