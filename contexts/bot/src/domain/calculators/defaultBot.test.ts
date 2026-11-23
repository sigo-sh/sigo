import { describe, expect, it } from "vitest";

import type { BotView } from "../value-objects/chatProtocol";
import { defaultComposerBot } from "./defaultBot";

const bot = (botId: string, lastMessageAt: string | null): BotView => ({
  botId,
  name: botId,
  instructions: "",
  avatar: { shape: "bell", color: "amber" },
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt,
  lastMessagePreview: null,
  unread: false,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
});

describe("defaultComposerBot", () => {
  it("默认选最近聊过的，都没聊过选第一个，没有 bot 为 undefined", () => {
    const bots = [
      bot("a", "2026-10-29T10:00:00Z"),
      bot("b", null),
      bot("c", "2026-10-30T08:00:00Z"),
    ];
    expect(defaultComposerBot(bots)?.botId).toBe("c");
    expect(defaultComposerBot([bot("x", null), bot("y", null)])?.botId).toBe("x");
    expect(defaultComposerBot([])).toBeUndefined();
  });
});
