// 私信会话 DO 用例 + 收件箱投影的单元测试（真 schema、node:sqlite 替身）。线上的端到端行为在 apps/server 的切入点 1 覆盖。
import { beforeEach, describe, expect, it } from "vitest";

import { outboxStats } from "@sigla/durable-work";

import { directPairOf } from "../../domain/dm/directConversation";
import { DM_MESSAGE_ACTION_WINDOW_MS } from "../../domain/dm/messageActions";
import { DM_PENDING_REQUEST_CAP } from "../../domain/dm/requestPolicy";
import {
  INBOX_LOG_RETENTION,
  type ConversationInboxUpdate,
  type InboxEntryView,
} from "../../domain/value-objects/dmProtocol";
import { INBOX_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/inbox/inboxMigrations";
import { migrateChannelSchema } from "../../infrastructure/sqlite/migrate";
import { CHANNEL_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/migrations";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { ackDmFanout, dueDmFanouts, failDmFanout } from "../../testing/dmOutboxProbe";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import { applyInboxUpdate, inboxEntries, planInboxSync } from "../inbox/inboxProjection";
import {
  acceptDirectRequest,
  deleteDirectRequest,
  directMembersViewOf,
  DmError,
  inboxUpdateFor,
  markDirectRead,
  memberSuspended,
  openDirectConversationMember,
  sendDirectMessage,
  setMemberSuspended,
} from "./directConversation";
import { editDirectMessage, reactToDirectMessage, unsendDirectMessage } from "./dmMessageActions";

const A = "user-a";
const B = "user-b";
const AT = "2026-11-08T00:00:00.000Z";
const NOW = Date.parse(AT);
const CONV = "dm_test";
let ulidCounter = 0;
const ulid = () => `01JS1G1A2134${String(++ulidCounter).padStart(14, "0")}`;

let channel: ChannelStorage;

function send(senderId: string, body: string, messageId = ulid()) {
  return sendDirectMessage(channel, { senderId, messageId, body, now: AT, nowMs: NOW });
}

beforeEach(() => {
  channel = createNodeSqliteStorage();
  migrateChannelSchema(channel, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
  openDirectConversationMember(channel, openInput(A, "direct"));
});

function openInput(initiatorId: string, decision: "direct" | "request" | "denied") {
  return {
    pair: directPairOf(A, B),
    initiatorId,
    decision,
    hardDenied: false,
    readReceipts: { initiator: true, recipient: true },
    now: AT,
  } as const;
}

describe("openDirectConversationMember", () => {
  it("幂等：第二次不重建、按成员状态答；只建不投递（outbox 为空）", () => {
    expect(openDirectConversationMember(channel, openInput(B, "request"))).toBe("direct");
    expect(outboxStats(channel.sql, NOW).pending).toBe(0);
  });

  it("已接受的会话不受策略收紧影响；硬拒绝（屏蔽等）照旧拒", () => {
    expect(openDirectConversationMember(channel, openInput(A, "denied"))).toBe("direct");
    expect(
      openDirectConversationMember(channel, { ...openInput(A, "direct"), hardDenied: true }),
    ).toBeNull();
  });
});

describe("消息请求（一条限制在库层）", () => {
  let request: ChannelStorage;
  const sendIn = (storage: ChannelStorage, senderId: string, body: string) =>
    sendDirectMessage(storage, { senderId, messageId: ulid(), body, now: AT, nowMs: NOW });

  beforeEach(() => {
    request = createNodeSqliteStorage();
    migrateChannelSchema(request, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
    expect(openDirectConversationMember(request, openInput(A, "request"))).toBe("request");
  });

  it("状态按成员各自记：发起者 accepted、收件人 request；收件人那行进 requests 分区", () => {
    expect(directMembersViewOf(request, A)).toEqual({ self: "accepted", peer: "request" });
    expect(directMembersViewOf(request, B)).toEqual({ self: "request", peer: "accepted" });
    sendIn(request, A, "hi, saw your BTC call");
    expect(inboxUpdateFor(request, B)).toMatchObject({ folder: "requests", unreadCount: 1 });
    expect(inboxUpdateFor(request, A)).toMatchObject({ folder: "primary" });
  });

  it("接受前发起者只能发一条；绕过用例直接写库也被触发器拦下", () => {
    sendIn(request, A, "one");
    expect(() => sendIn(request, A, "two")).toThrow(/REQUEST_PENDING/);
    const head = request.sql.exec<{ version: number; last_seq: number }>(
      "SELECT version, last_seq FROM channel_head WHERE id = 1",
    );
    const { version, last_seq } = head.one();
    expect(() =>
      request.transactionSync(() => {
        request.sql.exec(
          "UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1",
        );
        request.sql.exec(
          "INSERT INTO messages (seq, message_id, version, sender_id, kind, body, created_at) VALUES (?, ?, ?, ?, 'text', 'bypass', ?)",
          last_seq + 1,
          ulid(),
          version + 1,
          A,
          AT,
        );
      }),
    ).toThrow(/one plain text message/);
  });

  it("请求里的第一条也只能是纯文本（卡片被拦）", () => {
    const { version, last_seq } = request.sql
      .exec<{ version: number; last_seq: number }>(
        "SELECT version, last_seq FROM channel_head WHERE id = 1",
      )
      .one();
    expect(() =>
      request.transactionSync(() => {
        request.sql.exec(
          "UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1",
        );
        request.sql.exec(
          "INSERT INTO messages (seq, message_id, version, sender_id, kind, card_kind, card_ref, created_at) VALUES (?, ?, ?, ?, 'card', 'market', 'BTC', ?)",
          last_seq + 1,
          ulid(),
          version + 1,
          A,
          AT,
        );
      }),
    ).toThrow(/one plain text message/);
  });

  it("接受后不再限制；回复即接受", () => {
    sendIn(request, A, "one");
    acceptDirectRequest(request, { userId: B, now: AT, nowMs: NOW });
    expect(directMembersViewOf(request, A)).toEqual({ self: "accepted", peer: "accepted" });
    expect(sendIn(request, A, "two").message.body).toBe("two");
    expect(() => acceptDirectRequest(request, { userId: B, now: AT, nowMs: NOW })).toThrow(
      /NOT_REQUEST/,
    );

    const other = createNodeSqliteStorage();
    migrateChannelSchema(other, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
    openDirectConversationMember(other, openInput(A, "request"));
    sendIn(other, A, "one");
    expect(sendIn(other, B, "hey").accepted).toBe(true);
    expect(inboxUpdateFor(other, B).folder).toBe("primary");
    expect(sendIn(other, A, "two").accepted).toBe(false);
  });

  it("删除：对收件人隐藏（无可见消息、未读 0），发起者那边不变、限制照旧", () => {
    sendIn(request, A, "one");
    deleteDirectRequest(request, { userId: B, now: AT, nowMs: NOW });
    expect(inboxUpdateFor(request, B)).toMatchObject({ lastMessageId: null, unreadCount: 0 });
    expect(inboxUpdateFor(request, A).lastMessageId).not.toBeNull();
    expect(directMembersViewOf(request, A)).toEqual({ self: "accepted", peer: "request" });
    expect(() => sendIn(request, A, "two")).toThrow(/REQUEST_PENDING/);
  });

  it("再 open：发起者已发过 → 仍是 request（即使策略已收紧）；还没发言 → 按本次判定", () => {
    expect(openDirectConversationMember(request, openInput(A, "denied"))).toBeNull();
    expect(openDirectConversationMember(request, openInput(A, "direct"))).toBe("direct");
    expect(directMembersViewOf(request, B)).toEqual({ self: "accepted", peer: "accepted" });

    const sent = createNodeSqliteStorage();
    migrateChannelSchema(sent, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
    openDirectConversationMember(sent, openInput(A, "request"));
    sendIn(sent, A, "one");
    expect(openDirectConversationMember(sent, openInput(A, "denied"))).toBe("request");
    expect(openDirectConversationMember(sent, openInput(B, "denied"))).toBe("direct");
  });
});

describe("sendDirectMessage", () => {
  it("同一 messageId 重发返回同一条、不再写 outbox", () => {
    const id = ulid();
    const first = send(A, "hello", id);
    const pending = outboxStats(channel.sql, NOW).pending;
    const again = send(A, "hello", id);
    expect(again).toEqual({ message: first.message, duplicate: true, accepted: false });
    expect(outboxStats(channel.sql, NOW).pending).toBe(pending);
  });

  it("消息与两名成员的 outbox 同事务写入；收件人未读 1、发送者 0", () => {
    send(A, "  hi there  ");
    const deliveries = dueDmFanouts(channel, CONV, NOW);
    const byUser = Object.fromEntries(deliveries.map((d) => [d.recipientId, d.update]));
    expect(byUser[B]).toMatchObject({
      conversationId: CONV,
      peerId: A,
      preview: "hi there",
      unreadCount: 1,
    });
    expect(byUser[A]).toMatchObject({ peerId: B, unreadCount: 0, folder: "primary" });
  });

  it("非成员、空正文、非 ULID 被拒", () => {
    expect(() => send("stranger", "x")).toThrow(DmError);
    expect(() => send(A, "   ")).toThrow(/INVALID_BODY/);
    expect(() => send(A, "x", "not-a-ulid")).toThrow(/BAD_REQUEST/);
  });

  it("正文 entity 落库：客户端 mention / cashtag + 服务端识别外链", () => {
    const body = "@bob $BTC https://x.io/a";
    const { message } = sendDirectMessage(channel, {
      senderId: A,
      messageId: ulid(),
      body,
      entities: [
        { kind: "mention", start: 0, end: 4, target: { kind: "user", id: B } },
        { kind: "cashtag", start: 5, end: 9, symbol: "BTC" },
      ],
      now: AT,
      nowMs: NOW,
    });
    expect(message.entities).toEqual([
      { kind: "mention", start: 0, end: 4, target: { kind: "user", id: B } },
      { kind: "cashtag", start: 5, end: 9, symbol: "BTC" },
      { kind: "link", start: 10, end: 24, href: "https://x.io/a" },
    ]);
  });

  it("entity 形状不对 / 提及不是会话成员 → BAD_REQUEST；卡片带 entity 也拒", () => {
    const base = { senderId: A, messageId: ulid(), now: AT, nowMs: NOW };
    expect(() =>
      sendDirectMessage(channel, {
        ...base,
        body: "@bob hi",
        entities: [{ kind: "mention", start: 0, end: 4, target: { kind: "user", id: "x" } }],
      }),
    ).toThrow(/BAD_REQUEST/);
    expect(() =>
      sendDirectMessage(channel, {
        ...base,
        messageId: ulid(),
        body: "hi",
        card: {
          kind: "market",
          ref: "BTC",
          payload: {
            kind: "market",
            snapshotAt: AT,
            coin: "BTC",
            displayName: "BTC-USD",
            markPrice: "1",
            oraclePrice: "1",
            change24hPct: "0",
            volume24hUsd: "0",
            openInterestUsd: "0",
            fundingRatePct: "0",
          },
        },
        entities: [],
      }),
    ).toThrow(/BAD_REQUEST/);
  });

  it("编辑：给了 entity 按新正文重算外链；不给只算外链", () => {
    const sent = send(A, "gm https://x.io");
    expect(sent.message.entities).toEqual([
      { kind: "link", start: 3, end: 15, href: "https://x.io" },
    ]);
    const edited = editDirectMessage(channel, {
      userId: A,
      seq: sent.message.seq,
      body: "@bob yo https://y.io",
      entities: [{ kind: "mention", start: 0, end: 4, target: { kind: "user", id: B } }],
      now: AT,
      nowMs: NOW,
    });
    expect(edited.entities).toEqual([
      { kind: "mention", start: 0, end: 4, target: { kind: "user", id: B } },
      { kind: "link", start: 8, end: 20, href: "https://y.io" },
    ]);
    const bare = editDirectMessage(channel, {
      userId: A,
      seq: sent.message.seq,
      body: "plain https://z.io",
      now: AT,
      nowMs: NOW,
    });
    expect(bare.entities).toEqual([{ kind: "link", start: 6, end: 18, href: "https://z.io" }]);
  });
});

describe("分享卡片（SIGLA-2145）", () => {
  const marketCard = (overrides: Record<string, unknown> = {}) =>
    ({
      kind: "market",
      ref: "BTC",
      payload: {
        kind: "market",
        snapshotAt: AT,
        coin: "BTC",
        displayName: "BTC-USD",
        markPrice: "63060",
        oraclePrice: "63000",
        change24hPct: "2.1",
        volume24hUsd: "1200000",
        openInterestUsd: "900000",
        fundingRatePct: "0.001",
        ...overrides,
      },
    }) as const;
  const sendCard = (
    senderId: string,
    card: ReturnType<typeof marketCard> | Record<string, unknown>,
    messageId = ulid(),
  ) =>
    sendDirectMessage(channel, {
      senderId,
      messageId,
      body: "",
      card: card as never,
      now: AT,
      nowMs: NOW,
    });

  it("卡片落成 kind=card 的行，列表摘要带类型与对象名", () => {
    const sent = sendCard(A, marketCard());
    expect(sent.message).toMatchObject({
      kind: "card",
      body: null,
      cardKind: "market",
      cardRef: "BTC",
      deletedAt: null,
    });
    expect(JSON.parse(sent.message.cardPayloadJson ?? "{}")).toMatchObject({
      kind: "market",
      markPrice: "63060",
    });
    expect(inboxUpdateFor(channel, B)).toMatchObject({
      preview: "Market · BTC-USD",
      unreadCount: 1,
    });
  });

  it("正文与卡片不能同时发；请求未接受时不能发卡片", () => {
    expect(() =>
      sendDirectMessage(channel, {
        senderId: A,
        messageId: ulid(),
        body: "caption",
        card: marketCard() as never,
        now: AT,
        nowMs: NOW,
      }),
    ).toThrow(/BAD_REQUEST/);

    const request = createNodeSqliteStorage();
    migrateChannelSchema(request, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
    openDirectConversationMember(request, openInput(A, "request"));
    expect(() =>
      sendDirectMessage(request, {
        senderId: A,
        messageId: ulid(),
        body: "",
        card: marketCard() as never,
        now: AT,
        nowMs: NOW,
      }),
    ).toThrow(/REQUEST_PENDING/);
  });

  it("非法卡片载荷被拒（INVALID_CARD）；策略引用非已发布快照被拒（CARD_NOT_PUBLISHED）", () => {
    expect(() => sendCard(A, marketCard({ markPrice: "abc" }))).toThrow(/INVALID_CARD/);
    expect(() =>
      sendCard(A, {
        kind: "strategy",
        ref: "01KS1G1A0000000000000000BX",
        payload: {
          kind: "strategy",
          snapshotAt: AT,
          publishedId: "not-a-ulid",
          publishedAt: AT,
          title: "S",
          summary: null,
          authorName: null,
          versionNumber: 1,
          backtestReturnPct: null,
          backtestMaxDrawdownPct: null,
          backtestTrades: null,
          unpublished: false,
        },
      }),
    ).toThrow(/CARD_NOT_PUBLISHED/);
  });

  it("同一 messageId 重发同一张卡不产生第二条", () => {
    const id = ulid();
    const first = sendCard(A, marketCard(), id);
    const again = sendCard(A, marketCard(), id);
    expect(again.duplicate).toBe(true);
    expect(again.message.id).toBe(first.message.id);
  });
});

describe("社交撤权镜像的到期（SIGLA-2345）", () => {
  it("带到期的撤权：到期前发送拒 DM_SUSPENDED，到期后自动恢复；到期后重新撤权换新期限", () => {
    const until = new Date(NOW + 60_000).toISOString();
    expect(setMemberSuspended(channel, { userId: A, suspended: true, until, now: AT })).toBe(true);
    expect(() => send(A, "blocked")).toThrowError(new DmError("DM_SUSPENDED"));
    expect(memberSuspended(channel, A, NOW + 59_999)).toBe(true);
    expect(memberSuspended(channel, A, NOW + 60_000)).toBe(false);
    const later = NOW + 60_000;
    expect(
      sendDirectMessage(channel, {
        senderId: A,
        messageId: ulid(),
        body: "back",
        now: new Date(later).toISOString(),
        nowMs: later,
      }).message.body,
    ).toBe("back");
    // 已到期的镜像按「没撤权」算：重新撤权返回 true（要断线），换上新期限。
    const again = new Date(later + 86_400_000).toISOString();
    expect(
      setMemberSuspended(channel, {
        userId: A,
        suspended: true,
        until: again,
        now: new Date(later).toISOString(),
      }),
    ).toBe(true);
    expect(memberSuspended(channel, A, later + 1)).toBe(true);
    expect(setMemberSuspended(channel, { userId: A, suspended: false, now: AT })).toBe(true);
    expect(memberSuspended(channel, A, later + 1)).toBe(false);
  });
});

describe("markDirectRead", () => {
  it("只前进，清零本人未读并只投本人", () => {
    const { message } = send(A, "one");
    ackDmFanout(channel, A);
    ackDmFanout(channel, B);
    expect(markDirectRead(channel, { userId: B, seq: message.seq, now: AT, nowMs: NOW })).toBe(
      true,
    );
    expect(markDirectRead(channel, { userId: B, seq: message.seq, now: AT, nowMs: NOW })).toBe(
      false,
    );
    const deliveries = dueDmFanouts(channel, CONV, NOW);
    expect(deliveries.map((d) => d.recipientId)).toEqual([B]);
    expect(deliveries[0]?.update.unreadCount).toBe(0);
  });
});

describe("outbox 退避", () => {
  it("失败后推迟到退避之后才再到期；成功即删", () => {
    send(A, "x");
    failDmFanout(channel, B, NOW);
    expect(dueDmFanouts(channel, CONV, NOW).map((d) => d.recipientId)).toEqual([A]);
    const later = dueDmFanouts(channel, CONV, NOW + 1000);
    expect(later.find((d) => d.recipientId === B)?.attempts).toBe(1);
    ackDmFanout(channel, A);
    ackDmFanout(channel, B);
    expect(outboxStats(channel.sql, NOW).pending).toBe(0);
  });
});

describe("收件箱投影", () => {
  let inbox: ChannelStorage;
  beforeEach(() => {
    inbox = createNodeSqliteStorage();
    migrateChannelSchema(inbox, INBOX_SCHEMA_MIGRATIONS, () => new Date(AT));
  });

  const updateFor = (userId: string) => ({
    ...inboxUpdateFor(channel, userId),
    conversationId: CONV,
  });

  it("按 (会话, version) 幂等：同版与旧版丢弃", () => {
    send(A, "x");
    const update = updateFor(B);
    expect(applyInboxUpdate(inbox, update, NOW)?.entry.rev).toBe(1);
    expect(applyInboxUpdate(inbox, update, NOW)).toBeNull();
    expect(applyInboxUpdate(inbox, { ...update, version: update.version - 1 }, NOW)).toBeNull();
  });

  it("游标在保留内给 delta（每会话最新一版），无游标 / 超前给 reset", () => {
    send(A, "one");
    applyInboxUpdate(inbox, updateFor(B), NOW);
    send(A, "two");
    applyInboxUpdate(inbox, updateFor(B), NOW);
    expect(planInboxSync(inbox, 1)).toMatchObject({
      mode: "delta",
      rev: 2,
      entries: [{ preview: "two" }],
    });
    expect(planInboxSync(inbox, 2)).toMatchObject({ mode: "delta", entries: [] });
    expect(planInboxSync(inbox, null)).toMatchObject({ mode: "reset", rev: 2 });
    expect(planInboxSync(inbox, 9)).toMatchObject({ mode: "reset" });
  });

  it("超出保留（7 天）的游标只能拿全量重建", () => {
    send(A, "old");
    applyInboxUpdate(inbox, updateFor(B), NOW);
    send(A, "new");
    applyInboxUpdate(inbox, updateFor(B), NOW + INBOX_LOG_RETENTION.maxAgeMs + 1);
    expect(planInboxSync(inbox, 0)).toMatchObject({ mode: "reset", entries: [{ preview: "new" }] });
    expect(planInboxSync(inbox, 1)).toMatchObject({ mode: "delta" });
  });
});

describe("请求的垃圾格与待处理上限（SIGLA-2138）", () => {
  let storage: ChannelStorage;
  const openRequest = (requestSpam: "reported" | "new_account" | null = null) =>
    openDirectConversationMember(storage, {
      ...openInput(A, "request"),
      requestSpam,
    });
  const sendIn = (senderId: string, body: string) =>
    sendDirectMessage(storage, { senderId, messageId: ulid(), body, now: AT, nowMs: NOW });

  beforeEach(() => {
    storage = createNodeSqliteStorage();
    migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
  });

  it("服务端判为被多人举报：收件人那行进 spam 并带 reported；发起者仍 primary", () => {
    openRequest("reported");
    sendIn(A, "hi");
    expect(inboxUpdateFor(storage, B)).toMatchObject({
      folder: "spam",
      requestSignal: "reported",
    });
    expect(inboxUpdateFor(storage, A)).toMatchObject({
      folder: "primary",
      requestSignal: null,
    });
  });

  it("新账户判据进 spam；请求正文带链接时链接胜出", () => {
    openRequest("new_account");
    sendIn(A, "buy my signals https://t.me/scam");
    expect(inboxUpdateFor(storage, B)).toMatchObject({ folder: "spam", requestSignal: "link" });
  });

  it("接受之后回到 primary，垃圾信号不再影响分区", () => {
    openRequest("reported");
    sendIn(A, "hi");
    acceptDirectRequest(storage, { userId: B, now: AT, nowMs: NOW });
    expect(inboxUpdateFor(storage, B)).toMatchObject({ folder: "primary", requestSignal: null });
  });

  it("每收件人最多保留 500 条待处理：超出的最旧折叠进垃圾格（不丢行）", () => {
    const inbox = createNodeSqliteStorage();
    migrateChannelSchema(inbox, INBOX_SCHEMA_MIGRATIONS, () => new Date(AT));
    const updateOf = (index: number): ConversationInboxUpdate => ({
      conversationId: `dm_${index}`,
      kind: "dm",
      peerId: `peer-${index}`,
      version: 1,
      lastSeq: 1,
      lastMessageId: ulid(),
      lastSenderId: `peer-${index}`,
      preview: "hi",
      lastMessageAt: new Date(NOW + index * 1000).toISOString(),
      lastMessageUnsent: false,
      readSeq: 0,
      unreadCount: 1,
      folder: "requests",
      requestSignal: null,
    });
    let folded: readonly InboxEntryView[] = [];
    for (let index = 0; index <= DM_PENDING_REQUEST_CAP; index += 1) {
      const applied = applyInboxUpdate(inbox, updateOf(index), NOW + index * 1000);
      if (applied !== null) folded = applied.folded;
    }
    const entries = inboxEntries(inbox);
    expect(entries.filter((entry) => entry.folder === "requests")).toHaveLength(
      DM_PENDING_REQUEST_CAP,
    );
    // 最旧的那条（dm_0）被折进垃圾格，行还在。
    expect(folded.map((entry) => entry.conversationId)).toEqual(["dm_0"]);
    expect(entries.find((entry) => entry.conversationId === "dm_0")?.folder).toBe("spam");
  });
});

describe("编辑 / 撤回 / 表情 / 引用回复（SIGLA-2139）", () => {
  const edit = (seq: number, body: string, nowMs = NOW) =>
    editDirectMessage(channel, { userId: A, seq, body, now: AT, nowMs });
  const unsend = (seq: number, nowMs = NOW) =>
    unsendDirectMessage(channel, { userId: A, seq, now: AT, nowMs });
  const react = (seq: number, emoji: string, active: boolean, userId = A) =>
    reactToDirectMessage(channel, { userId, seq, emoji, active, now: AT });

  it("15 分钟内可编辑：正文与 editedAt 落库，收件箱预览同事务改写", () => {
    const sent = send(A, "gm").message;
    const edited = edit(sent.seq, "  gm, long BTC?  ");
    expect(edited).toMatchObject({ body: "gm, long BTC?", editedAt: AT });
    expect(edited.version).toBeGreaterThan(sent.version);
    expect(inboxUpdateFor(channel, B)).toMatchObject({ preview: "gm, long BTC?" });
    // 两个成员各一行 outbox（预览要投给双方）。
    expect(outboxStats(channel.sql, NOW).pending).toBeGreaterThanOrEqual(2);
  });

  it("超过 15 分钟：EDIT_WINDOW_CLOSED；16 分钟那一刻已关（边界 15 分钟仍在）", () => {
    const sent = send(A, "gm").message;
    expect(() => edit(sent.seq, "x", NOW + DM_MESSAGE_ACTION_WINDOW_MS)).not.toThrow();
    expect(() => edit(sent.seq, "y", NOW + DM_MESSAGE_ACTION_WINDOW_MS + 1)).toThrow(
      /EDIT_WINDOW_CLOSED/,
    );
  });

  it("只能改自己的：别人的 → NOT_SENDER；已撤回 / 不存在 → MESSAGE_NOT_FOUND", () => {
    const sent = send(A, "gm").message;
    expect(() =>
      editDirectMessage(channel, { userId: B, seq: sent.seq, body: "hack", now: AT, nowMs: NOW }),
    ).toThrow(/NOT_SENDER/);
    expect(() => edit(999, "x")).toThrow(/MESSAGE_NOT_FOUND/);
    unsend(sent.seq);
    expect(() => edit(sent.seq, "x")).toThrow(/MESSAGE_NOT_FOUND/);
  });

  it("撤回：清正文、留墓碑、清表情；对方未读归零、预览标记为已撤回", () => {
    const sent = send(A, "secret").message;
    react(sent.seq, "👍", true);
    const tombstone = unsend(sent.seq);
    expect(tombstone).toMatchObject({
      body: null,
      cardRef: null,
      cardPayloadJson: null,
      reactions: [],
    });
    expect(tombstone.deletedAt).toBe(AT);
    expect(inboxUpdateFor(channel, B)).toMatchObject({
      preview: null,
      lastMessageUnsent: true,
      unreadCount: 0,
    });
  });

  it("超过 15 分钟撤回 → UNSEND_WINDOW_CLOSED；别人的 → NOT_SENDER", () => {
    const sent = send(A, "gm").message;
    expect(() => unsend(sent.seq, NOW + DM_MESSAGE_ACTION_WINDOW_MS + 1)).toThrow(
      /UNSEND_WINDOW_CLOSED/,
    );
    expect(() =>
      unsendDirectMessage(channel, { userId: B, seq: sent.seq, now: AT, nowMs: NOW }),
    ).toThrow(/NOT_SENDER/);
  });

  it("表情：增 / 删幂等，双方各自一条；撤回后不能加", () => {
    const sent = send(A, "gm").message;
    expect(react(sent.seq, "👍", true).reactions).toEqual([{ emoji: "👍", userIds: [A] }]);
    expect(react(sent.seq, "👍", true).reactions).toEqual([{ emoji: "👍", userIds: [A] }]);
    const both = react(sent.seq, "👍", true, B);
    expect(both.reactions).toEqual([{ emoji: "👍", userIds: [A, B] }]);
    expect(react(sent.seq, "👍", false, B).reactions).toEqual([{ emoji: "👍", userIds: [A] }]);
    expect(() => react(sent.seq, "", true)).toThrow(/INVALID_EMOJI/);
    unsend(sent.seq);
    expect(() => react(sent.seq, "👍", true)).toThrow(/MESSAGE_NOT_FOUND/);
  });

  it("引用回复：带上 replyToSeq；目标不存在 / 已撤回 → MESSAGE_NOT_FOUND", () => {
    const first = send(A, "long?").message;
    const reply = sendDirectMessage(channel, {
      senderId: B,
      messageId: ulid(),
      body: "yes",
      replyToSeq: first.seq,
      now: AT,
      nowMs: NOW,
    });
    expect(reply.message.replyToSeq).toBe(first.seq);
    expect(() =>
      sendDirectMessage(channel, {
        senderId: B,
        messageId: ulid(),
        body: "huh",
        replyToSeq: 999,
        now: AT,
        nowMs: NOW,
      }),
    ).toThrow(/MESSAGE_NOT_FOUND/);
    unsendDirectMessage(channel, { userId: A, seq: first.seq, now: AT, nowMs: NOW });
    expect(() =>
      sendDirectMessage(channel, {
        senderId: B,
        messageId: ulid(),
        body: "huh",
        replyToSeq: first.seq,
        now: AT,
        nowMs: NOW,
      }),
    ).toThrow(/MESSAGE_NOT_FOUND/);
  });

  it("消息请求里的那一条也能在 15 分钟内编辑（触发器只拦插入）", () => {
    const request = createNodeSqliteStorage();
    migrateChannelSchema(request, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
    expect(openDirectConversationMember(request, openInput(A, "request"))).toBe("request");
    const sent = sendDirectMessage(request, {
      senderId: A,
      messageId: ulid(),
      body: "typo",
      now: AT,
      nowMs: NOW,
    }).message;
    const edited = editDirectMessage(request, {
      userId: A,
      seq: sent.seq,
      body: "fixed",
      now: AT,
      nowMs: NOW,
    });
    expect(edited.body).toBe("fixed");
    expect(inboxUpdateFor(request, B)).toMatchObject({ preview: "fixed", folder: "requests" });
  });
});
