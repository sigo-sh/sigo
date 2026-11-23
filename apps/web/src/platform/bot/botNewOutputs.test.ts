import { describe, expect, it } from "vitest";

import type { BotView } from "@sigla/bot";

import { botNewOutputs } from "./botNewOutputs";

const bot = (over: Partial<BotView>): BotView => ({
  botId: "b1",
  name: "Morning Brief",
  instructions: "",
  avatar: { shape: "bell", color: "amber" },
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt: "2026-10-30T08:00:00.000Z",
  lastMessagePreview: "hi",
  unread: false,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  ...over,
});

describe("botNewOutputs", () => {
  const prev = [bot({})];
  const fresh = bot({ unread: true, lastMessageAt: "2026-10-30T08:05:00.000Z" });

  it("首份快照只定基线", () => expect(botNewOutputs(undefined, [fresh], null)).toEqual([]));
  it("未读且消息更晚 → 提示", () => expect(botNewOutputs(prev, [fresh], null)).toEqual([fresh]));
  it("正看着该线程 → 不提示", () => expect(botNewOutputs(prev, [fresh], "b1")).toEqual([]));
  it("静音 → 不提示", () =>
    expect(botNewOutputs(prev, [{ ...fresh, notificationsMuted: true }], null)).toEqual([]));
  it("消息没变 → 不提示", () =>
    expect(botNewOutputs(prev, [bot({ unread: true })], null)).toEqual([]));
  it("新建的 bot → 不提示", () => expect(botNewOutputs([], [fresh], null)).toEqual([]));
});
