/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信分享卡片切入点 1（SIGLA-2145）：真 workerd，两条真实 users 会话经 Worker 入口连会话 WS，
// 只断言用户可观察的 RPC 结果、同步帧与收件箱预览；非法卡片 / 非已发布策略引用在这里拒绝。
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { ChannelMessageView, InboxEntryView } from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import {
  clientUlid,
  connectConversation,
  connectInbox,
  dmUser,
  follow,
  isInboxDelta,
  openDm,
  resetSocial,
  sendCard,
  sendText,
  social,
  type DmUser,
  type InboxFrameShape,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;
const SNAPSHOT = "2026-11-09T10:00:00.000Z";
const PUBLISHED_ID = "01KS1G1A0000000000000000BX";

async function mutualPair(): Promise<[DmUser, DmUser]> {
  const a = await dmUser();
  const b = await dmUser();
  await follow(a, b);
  await follow(b, a);
  return [a, b];
}

function marketCard(overrides: Record<string, unknown> = {}) {
  return {
    kind: "market",
    ref: "BTC",
    payload: {
      kind: "market",
      snapshotAt: SNAPSHOT,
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
  };
}

function positionCard() {
  return {
    kind: "position",
    ref: "ETH",
    payload: {
      kind: "position",
      snapshotAt: SNAPSHOT,
      coin: "ETH",
      displayName: "ETH-USD",
      isLong: true,
      leverage: 5,
      roePct: "5.1",
      entryPrice: "2500",
      markPrice: "2627.5",
    },
  };
}

function orderCard() {
  return {
    kind: "order",
    ref: "42",
    payload: {
      kind: "order",
      snapshotAt: SNAPSHOT,
      coin: "SOL",
      displayName: "SOL-USD",
      isBuy: false,
      directionLabel: "Short",
      orderType: "Limit",
      size: "10",
      originalSize: "10",
      price: "150",
      triggerPrice: null,
      isTrigger: false,
      isTrailingStop: false,
      reduceOnly: false,
      closesEntirePosition: false,
    },
  };
}

function botRunCard() {
  return {
    kind: "bot_run",
    ref: "run_1",
    payload: {
      kind: "bot_run",
      snapshotAt: SNAPSHOT,
      botId: "bot_1",
      botName: "Trend bot",
      runId: "run_1",
      title: "Chat",
      status: "completed",
      model: "deepseek-v3",
      startedAt: "2026-11-09T09:59:00.000Z",
      inputTokens: 1200,
      outputTokens: 340,
      costUsd: "0.012",
    },
  };
}

function strategyCard(overrides: Record<string, unknown> = {}) {
  return {
    kind: "strategy",
    ref: PUBLISHED_ID,
    payload: {
      kind: "strategy",
      snapshotAt: SNAPSHOT,
      publishedId: PUBLISHED_ID,
      publishedAt: "2026-11-01T00:00:00.000Z",
      title: "EMA trend BTC 4h",
      summary: "Long when EMA fast crosses slow.",
      authorName: "alice",
      versionNumber: 3,
      backtestReturnPct: "12.5",
      backtestMaxDrawdownPct: "-4.2",
      backtestTrades: 41,
      unpublished: false,
      ...overrides,
    },
  };
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

describe("分享卡片收发（五种）", () => {
  it(
    "A 发五种卡 → B 的同步帧拿到 card_kind / card_ref / 快照 payload，列表预览带类型与对象名",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const inboxB = await connectInbox(b);

      const cards = [positionCard(), orderCard(), strategyCard(), botRunCard(), marketCard()];
      for (const card of cards) expect((await sendCard(convA.socket, card)).ok).toBe(true);

      const convB = await connectConversation(b, conversationId);
      expect(convB.sync.messages).toHaveLength(5);
      expect(convB.sync.messages.map((m) => m.kind)).toEqual([
        "card",
        "card",
        "card",
        "card",
        "card",
      ]);
      expect(convB.sync.messages.map((m) => m.cardKind)).toEqual([
        "position",
        "order",
        "strategy",
        "bot_run",
        "market",
      ]);
      expect(convB.sync.messages.map((m) => m.body)).toEqual([null, null, null, null, null]);
      expect(JSON.parse(convB.sync.messages[4]?.cardPayloadJson ?? "{}")).toMatchObject({
        kind: "market",
        snapshotAt: SNAPSHOT,
        markPrice: "63060",
      });
      expect(convB.sync.messages[3]?.cardRef).toBe("run_1");

      const lastRow = await inboxB.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) &&
          (frame["entries"] as InboxEntryView[])[0]?.preview === "Market · BTC-USD",
      );
      expect(lastRow.entries[0]).toMatchObject({ preview: "Market · BTC-USD", unreadCount: 5 });

      convA.socket.close();
      convB.socket.close();
      inboxB.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "收件人实时收到卡片增量帧；撤回后卡片快照被清空",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      expect((await sendCard(convA.socket, marketCard())).ok).toBe(true);
      const delta = await convB.socket.next<{ type: string; messages: ChannelMessageView[] }>(
        (frame) =>
          frame["type"] === "sigla_channel_delta" &&
          (frame["messages"] as ChannelMessageView[]).some((m) => m.kind === "card"),
      );
      const card = delta.messages.find((m) => m.kind === "card");
      expect(card).toMatchObject({ cardKind: "market", cardRef: "BTC" });
      expect((await convA.socket.rpc("unsend", { seq: card?.seq })).ok).toBe(true);
      const convA2 = await connectConversation(a, conversationId);
      const tombstone = convA2.sync.messages.find((m) => m.id === card?.id);
      expect(tombstone).toMatchObject({ cardPayloadJson: null, cardRef: null, body: null });

      convA.socket.close();
      convB.socket.close();
      convA2.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("非法引用拒绝", () => {
  it(
    "非法卡片载荷 → INVALID_CARD；正文 + 卡片 → BAD_REQUEST；非已发布策略 → CARD_NOT_PUBLISHED",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);

      const invalid = await sendCard(convA.socket, marketCard({ markPrice: "abc" }));
      expect(invalid).toMatchObject({ ok: false, error: "INVALID_CARD" });

      const withBody = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "caption",
        card: marketCard(),
      });
      expect(withBody).toMatchObject({ ok: false, error: "BAD_REQUEST" });

      for (const broken of [
        strategyCard({ publishedId: null, publishedAt: null }),
        strategyCard({ publishedId: "not-a-ulid" }),
      ]) {
        const rejected = await sendCard(convA.socket, broken);
        expect(rejected).toMatchObject({ ok: false, error: "CARD_NOT_PUBLISHED" });
      }

      // 被拒的卡片没有落进会话。
      const convB = await connectConversation(b, conversationId);
      expect(convB.sync.messages).toEqual([]);
      convA.socket.close();
      convB.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "请求未接受时发起者不能发卡片（REQUEST_PENDING）",
    async () => {
      const a = await dmUser({ established: true });
      const b = await dmUser();
      // B 没关注 A：A 发出的是消息请求。
      await follow(a, b);
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const rejected = await sendCard(convA.socket, marketCard());
      expect(rejected).toMatchObject({ ok: false, error: "REQUEST_PENDING" });

      // 纯文本仍然可以走一条。
      expect((await sendText(convA.socket, "hi")).ok).toBe(true);
      convA.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "成员之外的人拿不到会话；卡片不改变会话鉴权",
    async () => {
      const [a, b] = await mutualPair();
      const outsider = await dmUser();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      expect((await sendCard(convA.socket, marketCard())).ok).toBe(true);
      const response = await social(
        `/dm/${conversationId}/socket`,
        "GET",
        undefined,
        outsider.token,
        {
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": `sigla.bearer, ${outsider.token}`,
        },
      );
      expect(response.status).toBe(404);
      convA.socket.close();
    },
    TIMEOUT_MS,
  );
});

// 避免未使用 binding 触发 lint（其他私信测试同款）。
void env;
