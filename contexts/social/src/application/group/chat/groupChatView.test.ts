// 群投影 → 统一消息视图的契约（ADR-0365 §2，SIG-245）：mention / @全体 / link 转 entity、作者角色、系统消息、
// 审核移除 / 待审、发送拒收与乐观行，以及 `actionsOf` 的角色 / 时限判据。
import { describe, expect, it } from "vitest";

import type { Entity, RichText } from "@sigla/chat-kernel";
import type { ConversationStoreState, OutgoingEntry } from "@sigla/conversation-store";

import type { GroupMessageView } from "../../../domain/value-objects/groupProtocol";
import {
  groupChatActionsOf,
  groupChatMessagesOf,
  groupChatUnreadRuleFor,
  type GroupChatActionContext,
  type GroupChatContext,
} from "./groupChatView";

const GROUP = "grp_01KS1G1A0000000000000000AA";
const CHANNEL = "ch_01KS1G1A0000000000000000AB";
const ME = "me";
const OTHER = "other";

const context: GroupChatContext = { selfId: ME, groupId: GROUP, rules: "Be nice." };

function message(overrides: Partial<GroupMessageView> = {}): GroupMessageView {
  return {
    id: "01KS1G1A000000000000000001",
    channelId: CHANNEL,
    seq: 1,
    senderId: OTHER,
    senderRole: "member",
    kind: "text",
    body: "gm",
    createdAt: "2026-11-11T00:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    moderation: "visible",
    replyTo: null,
    reactions: [],
    mentions: [],
    cashtags: [],
    links: [],
    attachments: [],
    card: null,
    cardKind: null,
    ...overrides,
  };
}

function stateOf(
  messages: readonly GroupMessageView[],
  outbox: readonly OutgoingEntry[] = [],
): ConversationStoreState<GroupMessageView, number> {
  return {
    conversation: {
      syncState: "synced",
      messages,
      hasOlder: false,
      version: null,
      cursorValid: true,
      readBoundary: null,
      readingAnchor: null,
      outbox,
    },
    connected: true,
    connector: null,
    loadingOlder: false,
  };
}

function entitiesOf(text: RichText): Entity[] {
  return text.flatMap((block) =>
    block.kind === "paragraph"
      ? block.inlines.flatMap((inline) => (inline.kind === "entity" ? [inline.entity] : []))
      : [],
  );
}

const actionContext = (
  overrides: Partial<GroupChatActionContext> = {},
): GroupChatActionContext => ({
  selfId: ME,
  nowMs: Date.parse("2026-11-11T00:05:00.000Z"),
  role: "member",
  signedIn: true,
  canModerate: false,
  ...overrides,
});

describe("群消息投影", () => {
  it("服务端 mention / @全体 / link 区间成 entity；提及我或 @全体 标 self", () => {
    const body = "@kai @all https://hyperliquid.xyz/trade";
    const [projected] = groupChatMessagesOf(
      stateOf([
        message({
          body,
          mentions: [
            { kind: "user", start: 0, end: 4, userId: "kai" },
            { kind: "all", start: 5, end: 9 },
          ],
          links: [{ start: 10, end: 35, href: "https://hyperliquid.xyz/trade" }],
        }),
      ]),
      context,
    );
    const text = projected?.content.find((block) => block.type === "text");
    expect(text?.type).toBe("text");
    if (text?.type !== "text") throw new Error("missing text");
    expect(entitiesOf(text.text)).toEqual([
      {
        kind: "mention",
        start: 0,
        end: 4,
        target: { kind: "user", id: "kai" },
        self: false,
      },
      { kind: "mention", start: 5, end: 9, target: { kind: "all" }, self: true },
      { kind: "link", start: 10, end: 35, href: "https://hyperliquid.xyz/trade" },
    ]);
  });

  it("服务端币种标签区间成 cashtag entity（SIG-251）", () => {
    const body = "$BTC and $PURR/USDC";
    const [projected] = groupChatMessagesOf(
      stateOf([
        message({
          body,
          cashtags: [
            { kind: "cashtag", start: 0, end: 4, symbol: "BTC" },
            { kind: "cashtag", start: 9, end: 19, symbol: "PURR/USDC" },
          ],
        }),
      ]),
      context,
    );
    const text = projected?.content.find((block) => block.type === "text");
    if (text?.type !== "text") throw new Error("missing text");
    expect(entitiesOf(text.text)).toEqual([
      { kind: "cashtag", start: 0, end: 4, symbol: "BTC" },
      { kind: "cashtag", start: 9, end: 19, symbol: "PURR/USDC" },
    ]);
  });

  it("作者角色来自服务端 senderRole", () => {
    const [projected] = groupChatMessagesOf(
      stateOf([message({ senderRole: "moderator" })]),
      context,
    );
    expect(projected?.author).toEqual({ kind: "human", id: OTHER, role: "moderator" });
  });

  it("系统消息：作者是 system，rules 画群规、raid 不画正文", () => {
    const [rules, raid] = groupChatMessagesOf(
      stateOf([
        message({ id: "sys-1", kind: "system", systemKind: "rules", senderId: "system" }),
        message({ id: "sys-2", kind: "system", systemKind: "raid", senderId: "system" }),
      ]),
      context,
    );
    expect(rules?.author).toEqual({ kind: "system", id: "system" });
    expect(rules?.systemKind).toBe("rules");
    expect(rules?.content).toEqual([
      {
        type: "text",
        text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "Be nice." }] }],
      },
    ]);
    expect(raid?.systemKind).toBe("raid");
    expect(raid?.content).toEqual([]);
  });

  it("审核移除 / 待审：墓碑、作者本人看原文、他人折叠正文", () => {
    const [removedByStaff, removedByAuthor, heldMine, heldOther] = groupChatMessagesOf(
      stateOf([
        message({
          id: "m1",
          moderation: "removed",
          deletedAt: "2026-11-11T00:01:00.000Z",
        }),
        message({
          id: "m2",
          senderId: ME,
          moderation: "visible",
          deletedAt: "2026-11-11T00:02:00.000Z",
        }),
        message({ id: "m3", senderId: ME, moderation: "held" }),
        message({ id: "m4", moderation: "held" }),
      ]),
      context,
    );
    expect(removedByStaff?.removed).toBe("moderator");
    expect(removedByStaff?.content).toEqual([]);
    expect(removedByAuthor?.removed).toBe("author");
    expect(heldMine?.underReview).toBe("own");
    expect(heldMine?.content).toHaveLength(1);
    expect(heldOther?.underReview).toBe("hidden");
    expect(heldOther?.content).toEqual([]);
  });

  it("引用回复把目标 seq 换成消息 id；目标不在本地时 id = null", () => {
    const [, reply, orphan] = groupChatMessagesOf(
      stateOf([
        message({ id: "target", seq: 1 }),
        message({
          id: "reply",
          seq: 2,
          replyTo: { seq: 1, senderId: OTHER, body: "gm", deleted: false },
        }),
        message({
          id: "orphan",
          seq: 3,
          replyTo: { seq: 99, senderId: OTHER, body: null, deleted: true },
        }),
      ]),
      context,
    );
    expect(reply?.replyTo).toEqual({
      id: "target",
      authorId: OTHER,
      excerpt: "gm",
      removed: false,
    });
    expect(orphan?.replyTo).toEqual({
      id: null,
      authorId: OTHER,
      excerpt: null,
      removed: true,
    });
  });

  it("本地被拒行：没有 seq、带拒收原因与附件预览", () => {
    const [rejected] = groupChatMessagesOf(
      stateOf(
        [],
        [
          {
            messageId: "local-1",
            status: "rejected",
            queuedAt: Date.parse("2026-11-11T00:03:00.000Z"),
            attempts: 1,
            error: JSON.stringify({
              code: "LINK_NOT_ALLOWED",
              retryAfterSeconds: null,
              retryAt: null,
            }),
            payload: {
              body: "evil.com",
              attachments: [
                {
                  token: "t",
                  mime: "image/webp",
                  width: 10,
                  height: 10,
                  localUri: "blob:preview",
                },
              ],
            },
          },
        ],
      ),
      context,
    );
    expect(rejected).toMatchObject({
      id: "local-1",
      seq: null,
      status: "rejected",
      statusReason: "LINK_NOT_ALLOWED",
      sendRejection: {
        code: "LINK_NOT_ALLOWED",
        retryAfterSeconds: null,
        retryAt: null,
      },
    });
    expect(rejected?.attachmentItems[0]).toMatchObject({
      mime: "image/webp",
      localUri: "blob:preview",
    });
  });
});

describe("群消息 actionsOf", () => {
  const sent = (overrides: Partial<GroupMessageView> = {}) => {
    const [view] = groupChatMessagesOf(stateOf([message({ ...overrides })]), context);
    return view!;
  };

  it("成员：别人的消息可回应 / 回复 / 举报；自己的 15 分钟内可编辑、随时可删除", () => {
    expect(groupChatActionsOf(sent(), actionContext())).toEqual([
      "react",
      "reply",
      "report",
      "report-author",
    ]);
    expect(groupChatActionsOf(sent({ senderId: ME }), actionContext())).toEqual([
      "react",
      "reply",
      "edit",
      "remove",
      "report",
    ]);
  });

  it("编辑时限过了就没有 edit；撤回不受时限", () => {
    const actions = groupChatActionsOf(
      sent({ senderId: ME }),
      actionContext({ nowMs: Date.parse("2026-11-11T01:00:00.000Z") }),
    );
    expect(actions).toContain("remove");
    expect(actions).not.toContain("edit");
  });

  it("staff：可置顶任何消息、处置别人的消息，但不对自己的消息出 moderate", () => {
    const staff = actionContext({ role: "moderator", canModerate: true });
    expect(groupChatActionsOf(sent(), staff)).toContain("pin");
    expect(groupChatActionsOf(sent(), staff)).toContain("moderate");
    const mine = groupChatActionsOf(sent({ senderId: ME }), staff);
    expect(mine).toContain("pin");
    expect(mine).not.toContain("moderate");
  });

  it("访客：已登录只给举报，未登录什么都不给；墓碑与本地失败行没有操作", () => {
    const guest = actionContext({ role: null });
    expect(groupChatActionsOf(sent(), guest)).toEqual(["report", "report-author"]);
    expect(groupChatActionsOf(sent(), actionContext({ role: null, signedIn: false }))).toEqual([]);
    expect(groupChatActionsOf(sent({ moderation: "removed" }), actionContext())).toEqual([]);
    const [local] = groupChatMessagesOf(
      stateOf(
        [],
        [
          {
            messageId: "local",
            status: "pending",
            queuedAt: 0,
            attempts: 0,
            error: null,
            payload: { body: "gm" },
          },
        ],
      ),
      context,
    );
    expect(groupChatActionsOf(local!, actionContext())).toEqual([]);
  });

  it("未读规则：对方的、seq 大于阅读分界", () => {
    const rule = groupChatUnreadRuleFor(ME);
    const mine = sent({ senderId: ME, seq: 3 });
    const other = sent({ seq: 4 });
    expect(rule.isInbound(mine)).toBe(false);
    expect(rule.isUnread(other, 3)).toBe(true);
    expect(rule.isUnread(other, 4)).toBe(false);
  });
});
