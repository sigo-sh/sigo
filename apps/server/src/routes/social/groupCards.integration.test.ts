/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 群分享卡片切入点（SIGLA-2295）：真 workerd，经 Worker 入口建群 / 加入，经分片 WS 发五种卡片，
// 只断言用户可观察的 RPC 结果与 HTTP 历史里的卡片快照；非法载荷 / 非已发布策略 / 卡片夹带正文在这里拒绝。
import { beforeEach, describe, expect, it } from "vitest";

import type { GroupMessageView } from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import { clientUlid, resetSocial } from "./testing/dmTestKit";
import {
  connectGroup,
  createGroup,
  groupUser,
  historyPage,
  joinGroup,
  resetGroups,
  sendGroupCard,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;
const SNAPSHOT = "2026-11-11T10:00:00.000Z";
const PUBLISHED_ID = "01KS1G1A0000000000000000BX";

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
      startedAt: "2026-11-11T09:59:00.000Z",
      inputTokens: 1200,
      outputTokens: 340,
      costUsd: "0.012",
    },
  };
}

function strategyCard() {
  return {
    kind: "strategy",
    ref: PUBLISHED_ID,
    payload: {
      kind: "strategy",
      snapshotAt: SNAPSHOT,
      publishedId: PUBLISHED_ID,
      publishedAt: "2026-11-10T08:00:00.000Z",
      title: "Momentum",
      summary: null,
      authorName: "alice",
      versionNumber: 3,
      backtestReturnPct: "12.5",
      backtestMaxDrawdownPct: "-4.2",
      backtestTrades: 88,
      unpublished: false,
    },
  };
}

function marketCard() {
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
    },
  };
}

/** 建群（作者是 owner）+ 拉第二个成员进来。 */
async function groupWithPeer() {
  const owner = await groupUser();
  const peer = await groupUser();
  const { groupId, defaultChannelId } = await createGroup(owner, "Alpha traders");
  expect((await joinGroup(peer, groupId)).status).toBe(200);
  return { owner, peer, groupId, channelId: defaultChannelId };
}

describe("群分享卡片（SIGLA-2295）", () => {
  beforeEach(async () => {
    await resetUsers();
    await resetSocial();
    await resetGroups();
  });

  it(
    "五种卡片可发；发送者拿回快照，另一个成员从历史读到同一份快照",
    async () => {
      const { owner, peer, groupId, channelId } = await groupWithPeer();
      const { socket } = await connectGroup(owner, groupId, { watch: channelId });
      const cards = [positionCard(), orderCard(), botRunCard(), strategyCard(), marketCard()];
      for (const card of cards) {
        const result = await sendGroupCard(socket, channelId, card);
        expect(result).toMatchObject({ ok: true, result: { message: { kind: "card" } } });
        const message = (result.result as { message: GroupMessageView }).message;
        expect(message.card).toEqual(card);
        expect(message.cardKind).toBe(card.kind);
        expect(message.body).toBeNull();
      }
      const page = await historyPage(peer, groupId, channelId);
      expect(page.messages).toHaveLength(5);
      expect(page.messages.map((message) => message.card)).toEqual(cards);
      socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "卡片是快照不是金融权威：后一条卡片的数值变化不改已发出的那条",
    async () => {
      const { owner, groupId, channelId } = await groupWithPeer();
      const { socket } = await connectGroup(owner, groupId, { watch: channelId });
      const first = marketCard();
      const second = marketCard();
      second.payload.markPrice = "99999";
      await sendGroupCard(socket, channelId, first);
      await sendGroupCard(socket, channelId, second);
      const page = await historyPage(owner, groupId, channelId);
      expect((page.messages[0]?.card?.payload as { markPrice: string }).markPrice).toBe("63060");
      expect((page.messages[1]?.card?.payload as { markPrice: string }).markPrice).toBe("99999");
      socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "坏载荷 / 非已发布策略 / 卡片夹带正文一律拒收且不落库",
    async () => {
      const { owner, groupId, channelId } = await groupWithPeer();
      const { socket } = await connectGroup(owner, groupId, { watch: channelId });
      const broken = await sendGroupCard(socket, channelId, {
        kind: "market",
        ref: "BTC",
        payload: { kind: "market", snapshotAt: SNAPSHOT },
      });
      expect(broken).toMatchObject({ ok: false, error: "INVALID_CARD" });

      const unpublished = strategyCard();
      unpublished.payload.publishedId = "not-a-ulid";
      expect(await sendGroupCard(socket, channelId, unpublished)).toMatchObject({
        ok: false,
        error: "CARD_NOT_PUBLISHED",
      });

      const withBody = await socket.request("sigla_group_rpc", "sigla_group_rpc_result", "send", {
        clientMessageId: clientUlid(),
        channelId,
        body: "look at this",
        card: positionCard(),
      });
      expect(withBody).toMatchObject({ ok: false, error: "BAD_REQUEST" });

      const page = await historyPage(owner, groupId, channelId);
      expect(page.messages).toHaveLength(0);
      socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "卡片不可编辑；撤回后卡片载荷一并清空",
    async () => {
      const { owner, groupId, channelId } = await groupWithPeer();
      const { socket } = await connectGroup(owner, groupId, { watch: channelId });
      const sent = await sendGroupCard(socket, channelId, positionCard());
      expect(sent).toMatchObject({ ok: true });
      const seq = (sent.result as { message: GroupMessageView }).message.seq;

      expect(
        await socket.request("sigla_group_rpc", "sigla_group_rpc_result", "edit", {
          channelId,
          seq,
          body: "edited",
        }),
      ).toMatchObject({ ok: false, error: "INVALID_BODY" });

      expect(
        await socket.request("sigla_group_rpc", "sigla_group_rpc_result", "unsend", {
          channelId,
          seq,
        }),
      ).toMatchObject({ ok: true });
      const page = await historyPage(owner, groupId, channelId);
      expect(page.messages[0]).toMatchObject({
        kind: "card",
        card: null,
        deletedAt: expect.any(String),
      });
      socket.close();
    },
    TIMEOUT_MS,
  );
});
