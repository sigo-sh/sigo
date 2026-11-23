// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  canMentionAll,
  groupCanMentionAll,
  groupMentionCandidateIds,
} from "../../domain/group/groupMentions";
import type { GroupInboxMentionView } from "../../domain/value-objects/groupInboxProtocol";
import { useGroupMentionJump } from "./useGroupMentions";

function mention(seq: number, channelId = "ch_1"): GroupInboxMentionView {
  return {
    channelId,
    seq,
    messageId: `m${seq}`,
    senderId: "u2",
    kind: "mention",
    preview: null,
    at: "2026-11-11T00:00:00.000Z",
  };
}

describe("groupMentionCandidateIds", () => {
  it("最近发言的人在前、去重、排除自己、限量", () => {
    const items = ["a", "me", "b", "a", "c"].map((senderId) => ({ senderId }));
    expect(groupMentionCandidateIds(items, "me")).toEqual(["c", "a", "b"]);
    expect(groupMentionCandidateIds(items, "me", 2)).toEqual(["c", "a"]);
  });
});

describe("groupCanMentionAll", () => {
  it("admin 才能 @全体；服务端下发的 allowAll 优先", () => {
    expect(groupCanMentionAll({ role: "member" })).toBe(false);
    expect(groupCanMentionAll({ role: "admin" })).toBe(true);
    expect(groupCanMentionAll({ role: "admin" })).toBe(canMentionAll("admin"));
    expect(groupCanMentionAll({ role: "member", allowAll: true })).toBe(true);
    expect(groupCanMentionAll({ role: "admin", allowAll: false })).toBe(false);
  });
});

describe("useGroupMentionJump", () => {
  it("记下第一次非空的未读提及，按 seq 逐条跳、跳过的划掉；只算当前频道", () => {
    const { result, rerender } = renderHook(
      ({ mentions }) => useGroupMentionJump(mentions, "ch_1"),
      { initialProps: { mentions: [] as GroupInboxMentionView[] } },
    );
    expect(result.current.pendingCount).toBe(0);
    rerender({ mentions: [mention(9), mention(3), mention(5, "ch_2")] });
    expect(result.current.pendingCount).toBe(2);
    // 标已读把收件箱里的清空了：按钮仍按打开时的那份走。
    rerender({ mentions: [] });
    let next: GroupInboxMentionView | null = null;
    act(() => {
      next = result.current.next();
    });
    expect(next).toMatchObject({ seq: 3 });
    expect(result.current.pendingCount).toBe(1);
    act(() => {
      next = result.current.next();
    });
    expect(next).toMatchObject({ seq: 9 });
    expect(result.current.pendingCount).toBe(0);
  });
});
