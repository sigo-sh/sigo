// Bot 线程的会话摘要（ADR-0281 §4 / §6 / §8）：Bot 只有「有 / 无」未读，静音映射为 `none`，
// 排序键跟最后一条消息，没有 @ 数（提及只属于群）。
import { describe, expect, it } from "vitest";

import type { BotView } from "../../domain/value-objects/chatProtocol";
import { botConversationSummaryOf } from "./useBotConversationSummaries";

function bot(patch: Partial<BotView> = {}): BotView {
  return {
    botId: "bot_1",
    name: "Alpha",
    instructions: "",
    avatar: { shape: "diamond", color: "teal" },
    templateKey: null,
    notificationsMuted: false,
    lastMessageAt: "2026-11-09T08:00:00.000Z",
    lastMessagePreview: "gm",
    unread: true,
    createdAt: "2026-11-01T08:00:00.000Z",
    updatedAt: "2026-11-09T08:00:00.000Z",
    ...patch,
  };
}

describe("botConversationSummaryOf（收件箱条目形状）", () => {
  it("activityAt 跟 lastMessageAt，未读只有 0 / 1，恒 active + primary、没有 @ 数", () => {
    expect(botConversationSummaryOf(bot())).toMatchObject({
      source: "bot",
      id: "bot_1",
      lastMessageAt: "2026-11-09T08:00:00.000Z",
      activityAt: "2026-11-09T08:00:00.000Z",
      unreadCount: 1,
      mentionCount: 0,
      pinnedAt: null,
      notify: "all",
      folder: "primary",
      state: "active",
    });
  });

  it("没有消息时 activityAt = null；没有未读时未读数为 0", () => {
    expect(
      botConversationSummaryOf(
        bot({ lastMessageAt: null, lastMessagePreview: null, unread: false }),
      ),
    ).toMatchObject({ activityAt: null, lastMessageAt: null, unreadCount: 0 });
  });

  it("静音映射为 notify = none（不是丢掉静音这一事实）", () => {
    expect(botConversationSummaryOf(bot({ notificationsMuted: true })).notify).toBe("none");
  });

  it("模板 key 仍带成小标", () => {
    expect(botConversationSummaryOf(bot({ templateKey: "risk_watch" })).badge).toBe("risk_watch");
  });
});
