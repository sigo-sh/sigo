import { describe, expect, it } from "vitest";

import {
  isEmptyConversation,
  landingOf,
  unreadAboveCount,
  unreadDividerOf,
  type ConversationUnreadRule,
} from "./conversationView";

interface Msg {
  readonly id: string;
  readonly seq: number;
  readonly mine: boolean;
}

const msg = (id: string, seq: number, mine = false): Msg => ({ id, seq, mine });

/** 社交形状的规则：对方发的、seq 大于 `last_read_seq`（0 = 从未读）。 */
const seqRule: ConversationUnreadRule<Msg, number> = {
  isInbound: (message) => !message.mine,
  isUnread: (message, boundary) => !message.mine && message.seq > (boundary ?? 0),
};

describe("isEmptyConversation", () => {
  it("只有已同步 && 0 条 && 没有更早的才是空会话", () => {
    expect(isEmptyConversation({ syncState: "synced", messageCount: 0, hasOlder: false })).toBe(
      true,
    );
    // 同步中 0 条不判为空（连上了但快照还没到）
    expect(isEmptyConversation({ syncState: "syncing", messageCount: 0, hasOlder: false })).toBe(
      false,
    );
    expect(isEmptyConversation({ syncState: "hydrating", messageCount: 0, hasOlder: false })).toBe(
      false,
    );
    expect(isEmptyConversation({ syncState: "synced", messageCount: 0, hasOlder: true })).toBe(
      false,
    );
    expect(isEmptyConversation({ syncState: "synced", messageCount: 1, hasOlder: false })).toBe(
      false,
    );
  });
});

describe("landingOf（推送定位 > 阅读锚点 > 贴底）", () => {
  const ids = ["m1", "m2", "m3"];
  const anchor = { messageId: "m2", offset: 8 };

  it("推送要定位的消息在会话里 → 推送定位优先于锚点", () => {
    expect(landingOf({ focusMessageId: "m1", anchor, messageIds: ids })).toEqual({
      kind: "focus",
      messageId: "m1",
    });
  });

  it("没有推送 / 推送那条不在已载入范围 → 阅读锚点", () => {
    expect(landingOf({ focusMessageId: null, anchor, messageIds: ids })).toEqual({
      kind: "anchor",
      messageId: "m2",
      offset: 8,
    });
    expect(landingOf({ focusMessageId: "gone", anchor, messageIds: ids })).toMatchObject({
      kind: "anchor",
    });
  });

  it("锚点那条已不在（reset 丢了）/ 没有锚点 → 贴底", () => {
    expect(
      landingOf({ focusMessageId: null, anchor: { messageId: "x", offset: 0 }, messageIds: ids }),
    ).toEqual({ kind: "bottom" });
    expect(landingOf({ focusMessageId: null, anchor: null, messageIds: ids })).toEqual({
      kind: "bottom",
    });
  });
});

describe("未读分界与计数（规则由来源给）", () => {
  const channel = [
    msg("m1", 1, true),
    msg("m2", 2),
    msg("m3", 3, true),
    msg("m4", 4),
    msg("m5", 5),
  ];

  it("分界在分界之后的第一条对方产出前（自己发的不算未读）", () => {
    expect(unreadDividerOf(channel, 3, seqRule)).toBe("m4");
    expect(unreadDividerOf(channel, 2, seqRule)).toBe("m4");
  });

  it("从未读过（null）→ 第一条对方产出；没有对方产出 → 没有分界", () => {
    expect(unreadDividerOf(channel, null, seqRule)).toBe("m2");
    expect(unreadDividerOf([msg("m1", 1, true)], null, seqRule)).toBeNull();
  });

  it("全部已读 → 没有分界", () => {
    expect(unreadDividerOf(channel, 5, seqRule)).toBeNull();
  });

  it("「↑ N 条未读」= 视口首条之前的对方产出条数", () => {
    expect(unreadAboveCount(channel, "m4", "m5", seqRule)).toBe(1);
    expect(unreadAboveCount(channel, "m4", "m1", seqRule)).toBe(0);
    // 视口已经越过最后一条未读（首条在列表外）→ 全算
    expect(unreadAboveCount(channel, "m4", null, seqRule)).toBe(2);
    expect(unreadAboveCount(channel, null, "m5", seqRule)).toBe(0);
  });
});
