import { describe, expect, it } from "vitest";

import type { BotView } from "@sigla/bot";

import { latestBots, unreadCount } from "./botHomeModel";

const bot = (botId: string, lastMessageAt: string | null, unread = false): BotView => ({
  botId,
  name: botId,
  instructions: "",
  avatar: { shape: "bell", color: "amber" },
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt,
  lastMessagePreview: null,
  unread,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
});

describe("botHomeModel", () => {
  const bots = [
    bot("a", "2026-10-29T10:00:00Z"),
    bot("b", null),
    bot("c", "2026-10-30T08:00:00Z", true),
  ];
  it("最新列表按最后消息倒序且丢掉没发过消息的", () => {
    expect(latestBots(bots).map((b) => b.botId)).toEqual(["c", "a"]);
  });
  it("数未读", () => {
    expect(unreadCount(bots)).toBe(1);
  });
});
