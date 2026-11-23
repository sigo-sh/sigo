import { describe, expect, it } from "vitest";

import type { ProfileEntryView } from "../../domain/value-objects/proposalProtocol";
import {
  profileEntriesNewestFirst,
  profileEntrySourceMessage,
  profileIsFull,
  profileUsedPercent,
} from "./profileView";

function entry(overrides: Partial<ProfileEntryView>): ProfileEntryView {
  return {
    entryId: "e1",
    body: "Never above 3× leverage",
    source: "bot_auto",
    sourceBotId: "b1",
    sourceBotName: "Morning Brief",
    sourceRunId: "r1",
    sourceMessageId: "m1",
    revision: 1,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("画像页读模型（SIGLA-2023）", () => {
  it("新的在上", () => {
    const older = entry({ entryId: "old", updatedAt: "2026-10-28T00:00:00.000Z" });
    const newer = entry({ entryId: "new", updatedAt: "2026-11-07T10:14:00.000Z" });
    expect(profileEntriesNewestFirst([older, newer]).map((e) => e.entryId)).toEqual(["new", "old"]);
  });

  it("已用 100% 才算写满", () => {
    expect(profileIsFull({ entries: [], usedPercent: 99 })).toBe(false);
    expect(profileIsFull({ entries: [], usedPercent: 100 })).toBe(true);
  });

  it("跳回原话：bot 写的且 bot 还在 → 那条消息；手写 / bot 已删 / 没记消息 → null", () => {
    expect(profileEntrySourceMessage(entry({}))).toEqual({ botId: "b1", messageId: "m1" });
    expect(profileEntrySourceMessage(entry({ source: "bot_confirmed" }))).toEqual({
      botId: "b1",
      messageId: "m1",
    });
    expect(profileEntrySourceMessage(entry({ source: "user" }))).toBeNull();
    expect(profileEntrySourceMessage(entry({ sourceBotName: null }))).toBeNull();
    expect(profileEntrySourceMessage(entry({ sourceMessageId: null }))).toBeNull();
  });
});

describe("profileUsedPercent（SIGLA-2024）", () => {
  it("展示用的已用 %：夹在 0–100", () => {
    expect(profileUsedPercent({ entries: [], usedPercent: 8 })).toBe(8);
    expect(profileUsedPercent({ entries: [], usedPercent: 130 })).toBe(100);
    expect(profileUsedPercent({ entries: [], usedPercent: -2 })).toBe(0);
  });
});
