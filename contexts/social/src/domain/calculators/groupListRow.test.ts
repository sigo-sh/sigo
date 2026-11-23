import { describe, expect, it } from "vitest";

import type { GroupHeadView, GroupInboxEntryView } from "../value-objects/groupInboxProtocol";
import {
  groupInviterLookupId,
  groupInviterNameOf,
  groupListRowStateOf,
  groupNotifyLevelsFor,
} from "./groupListRow";

const NOW = Date.parse("2026-11-13T10:00:00.000Z");

function entry(overrides: Partial<GroupInboxEntryView> = {}): GroupInboxEntryView {
  return {
    groupId: "g1",
    name: "Whale Room",
    role: "member",
    visibility: "private",
    joinedAt: "2026-11-01T00:00:00.000Z",
    archivedAt: null,
    notify: "all",
    pinnedAt: null,
    reads: [{ channelId: "c1", readSeq: 2 }],
    lastReadAt: null,
    mutedUntil: null,
    mentions: [
      {
        channelId: "c1",
        seq: 5,
        messageId: "m5",
        senderId: "u2",
        preview: "hi",
        kind: "mention",
        at: "2026-11-13T09:00:00.000Z",
      },
    ],
    lastMentionAt: null,
    version: 1,
    rev: 1,
    ...overrides,
  } as GroupInboxEntryView;
}

function head(overrides: Partial<GroupHeadView> = {}): GroupHeadView {
  return {
    groupId: "g1",
    name: "Whale Room",
    visibility: "private",
    archived: false,
    myRole: "member",
    channels: [{ channelId: "c1", audience: "members", lastSeq: 9, lastMessageAt: null }],
    latest: null,
    ...overrides,
  } as GroupHeadView;
}

describe("groupListRowStateOf（会话列表群行状态，SIGLA-2332）", () => {
  it("正常群：生效级别、未读 = lastSeq − readSeq、@ 数", () => {
    expect(groupListRowStateOf(entry(), head(), NOW)).toEqual({
      notify: "all",
      quiet: false,
      archived: false,
      unreadCount: 7,
      mentionCount: 1,
    });
  });

  it("限时静音中 → 生效 none、挂静音", () => {
    const state = groupListRowStateOf(
      entry({ mutedUntil: "2026-11-13T11:00:00.000Z" }),
      head(),
      NOW,
    );
    expect(state).toMatchObject({ notify: "none", quiet: true });
  });

  it("群头已归档但条目没跟上 → 照样算归档、计数归零", () => {
    expect(groupListRowStateOf(entry(), head({ archived: true }), NOW)).toMatchObject({
      archived: true,
      unreadCount: 0,
      mentionCount: 0,
    });
  });

  it("条目已归档 → 归档、计数归零", () => {
    expect(
      groupListRowStateOf(entry({ archivedAt: "2026-11-10T00:00:00.000Z" }), head(), NOW),
    ).toMatchObject({ archived: true, unreadCount: 0, mentionCount: 0 });
  });

  it("正开着这个群 → 不算未读 / @", () => {
    expect(groupListRowStateOf(entry(), head(), NOW, true)).toMatchObject({
      unreadCount: 0,
      mentionCount: 0,
    });
  });
});

describe("groupNotifyLevelsFor（ADR-0281 §6）", () => {
  it("私密群三档，公开群没有 all", () => {
    expect(groupNotifyLevelsFor("private")).toEqual(["all", "mentions", "none"]);
    expect(groupNotifyLevelsFor("public")).toEqual(["mentions", "none"]);
  });
});

describe("邀请人展示名（SIGLA-2332）", () => {
  it("快照有名字：不现取资料，直接用快照", () => {
    const invite = { inviteInviterName: "Leo", invitedBy: "u1" };
    expect(groupInviterLookupId(invite)).toBe("");
    expect(groupInviterNameOf(invite, "")).toBe("Leo");
  });

  it("旧邀请没快照：按 invitedBy 现取，资料未到 / 出错的空名不画", () => {
    const invite = { inviteInviterName: null, invitedBy: "u1" };
    expect(groupInviterLookupId(invite)).toBe("u1");
    expect(groupInviterNameOf(invite, "")).toBeNull();
    expect(groupInviterNameOf(invite, "@leo")).toBe("@leo");
  });

  it("连邀请人都没有 → 不取、不画", () => {
    const invite = { inviteInviterName: null, invitedBy: null };
    expect(groupInviterLookupId(invite)).toBe("");
    expect(groupInviterNameOf(invite, "")).toBeNull();
  });
});
