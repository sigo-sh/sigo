/**
 * 群消息动作（SIGLA-2292，PRD §D）在真 workerd 里的端到端：回复 → 表情 → 编辑 → 删除 → 置顶。
 * 每个动作都断言两件事：**广播帧**（对方实时收到的那一条）与**历史读到的结果**（HTTP 补拉 / 重连后看到的一致）。
 * 拒绝码：编辑超 15 分钟（EDIT_WINDOW_CLOSED）、非作者编辑 / 删除（NOT_SENDER）、非 staff 置顶（FORBIDDEN）、
 * 回复已删消息（REPLY_NOT_FOUND）、表情超 20 种（REACTION_LIMIT）。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { resetUsers } from "../users/testing/pairingTestKit";
import {
  addChannel,
  connectGroup,
  createGroup,
  groupAction,
  groupPins,
  groupUser,
  historyPage,
  isGroupBatch,
  isGroupChange,
  isGroupPins,
  joinGroup,
  resetGroups,
  resetSocial,
  seedGroupMessage,
  sendGroupImages,
  sendGroupText,
  setGroupMemberRole,
  uploadGroupImage,
  type GroupBatchFrameShape,
  type GroupChangeFrameShape,
  type GroupPinsFrameShape,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

describe("回复（SIGLA-2292）", () => {
  it(
    "同频道引用：消息带 120 字快照；广播帧与历史一致；原消息删后显示已删除",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });

      const original = "这是一条会被引用的原始消息";
      const sent = await sendGroupText(sa.socket, defaultChannelId, original);
      expect(sent.ok).toBe(true);
      // A 自己也会收到自己那条的广播：先消费掉，下面的"下一条批次"才是回复。
      await sa.socket.next(isGroupBatch);
      const first = await sb.socket.next<GroupBatchFrameShape>(isGroupBatch);
      const target = first.messages[0]!;

      const reply = await sendGroupText(
        sb.socket,
        defaultChannelId,
        "我回复上面这条",
        undefined,
        target.seq,
      );
      expect(reply).toMatchObject({
        ok: true,
        result: {
          message: {
            seq: target.seq + 1,
            replyTo: {
              seq: target.seq,
              senderId: a.userId,
              body: original,
              deleted: false,
            },
          },
        },
      });
      // 广播帧：A 实时收到带引用快照的那条。
      const broadcast = await sa.socket.next<GroupBatchFrameShape>(isGroupBatch);
      expect(broadcast.messages[0]).toMatchObject({
        body: "我回复上面这条",
        replyTo: { seq: target.seq, senderId: a.userId, body: original },
      });
      // 历史：同一份快照。
      const page = await historyPage(a, groupId, defaultChannelId);
      expect(page.messages.map((message) => message.replyTo)).toEqual([
        null,
        { seq: target.seq, senderId: a.userId, body: original, deleted: false },
      ]);

      // 删原消息后，引用显示「已删除」（快照正文留着给壳判断，deleted 为准）。
      // 群 DO 的扇出合批是「静默后首条立即发」：原消息与引用它的那条若跨过 100 ms 窗口，会分到两帧，
      // 客户端按 seq 合并即可。这里收集到两条都到齐，不假设同一帧。
      expect(
        (await groupAction(sa.socket, "unsend", { channelId: defaultChannelId, seq: target.seq }))
          .ok,
      ).toBe(true);
      const changed = new Map<number, GroupChangeFrameShape["messages"][number]>();
      for (let frameCount = 0; frameCount < 2 && changed.size < 2; frameCount += 1) {
        const frame = await sb.socket.next<GroupChangeFrameShape>(isGroupChange);
        for (const message of frame.messages) changed.set(message.seq, message);
      }
      expect(changed.size).toBe(2);
      expect(changed.get(target.seq)).toMatchObject({ seq: target.seq, body: null });
      expect(changed.get(target.seq + 1)).toMatchObject({
        seq: target.seq + 1,
        replyTo: { seq: target.seq, deleted: true },
      });
      const after = await historyPage(b, groupId, defaultChannelId);
      expect(after.messages[1]?.replyTo).toMatchObject({ seq: target.seq, deleted: true });
      // 已删的消息不能再被回复。
      expect(
        await sendGroupText(sb.socket, defaultChannelId, "再回一次", undefined, target.seq),
      ).toMatchObject({ ok: false, error: "REPLY_NOT_FOUND" });
      // 序号在别的频道里存在也不算：引用目标必须同频道。
      const otherChannel = "ch_01KS1G1A0000000000000000OTH";
      await addChannel(groupId, otherChannel);
      const elsewhere = await sendGroupText(sa.socket, otherChannel, "另一频道的一条");
      const elsewhereSeq = (elsewhere.result as { message: { seq: number } }).message.seq;
      expect(
        await sendGroupText(sb.socket, defaultChannelId, "跨频道回复", undefined, elsewhereSeq),
      ).toMatchObject({ ok: false, error: "REPLY_NOT_FOUND" });
      sa.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("表情（SIGLA-2292）", () => {
  it(
    "加 / 取消都广播变更帧；历史一致；访客只能看计数、不能点",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const outsider = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(sa.socket, defaultChannelId, "点个表情");
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      await sb.socket.next(isGroupBatch);

      expect(
        (
          await groupAction(sb.socket, "react", {
            channelId: defaultChannelId,
            seq,
            emoji: "👍",
            active: true,
          })
        ).ok,
      ).toBe(true);
      const change = await sa.socket.next<GroupChangeFrameShape>(isGroupChange);
      expect(change).toMatchObject({
        channelId: defaultChannelId,
        messages: [{ seq, reactions: [{ emoji: "👍", userIds: [b.userId] }] }],
      });
      expect((await historyPage(a, groupId, defaultChannelId)).messages[0]?.reactions).toEqual([
        { emoji: "👍", userIds: [b.userId] },
      ]);

      // 幂等：同一个人同一种表情只算一次。
      await groupAction(sb.socket, "react", {
        channelId: defaultChannelId,
        seq,
        emoji: "👍",
        active: true,
      });
      expect((await historyPage(a, groupId, defaultChannelId)).messages[0]?.reactions).toEqual([
        { emoji: "👍", userIds: [b.userId] },
      ]);

      // 取消：广播帧里这条的表情变空。
      expect(
        (
          await groupAction(sb.socket, "react", {
            channelId: defaultChannelId,
            seq,
            emoji: "👍",
            active: false,
          })
        ).ok,
      ).toBe(true);
      const removed = await sa.socket.next<GroupChangeFrameShape>(isGroupChange);
      expect(removed.messages[0]?.reactions).toEqual([]);

      // 访客读得到计数，但不能点。
      const viewer = await connectGroup(outsider, groupId, { watch: defaultChannelId });
      expect(
        await groupAction(viewer.socket, "react", {
          channelId: defaultChannelId,
          seq,
          emoji: "🔥",
          active: true,
        }),
      ).toMatchObject({ ok: false, error: "NOT_MEMBER" });
      expect(
        (await historyPage(outsider, groupId, defaultChannelId)).messages[0]?.reactions,
      ).toEqual([]);

      // 超过 20 种：第 21 种被拒。
      const emojis = [
        "😀",
        "😁",
        "😂",
        "🤣",
        "😃",
        "😄",
        "😅",
        "😆",
        "😉",
        "😊",
        "😋",
        "😎",
        "😍",
        "😘",
        "🥰",
        "😗",
        "😙",
        "😚",
        "🙂",
        "🤗",
      ];
      for (const emoji of emojis)
        expect(
          (
            await groupAction(sb.socket, "react", {
              channelId: defaultChannelId,
              seq,
              emoji,
              active: true,
            })
          ).ok,
        ).toBe(true);
      expect(
        await groupAction(sb.socket, "react", {
          channelId: defaultChannelId,
          seq,
          emoji: "🤔",
          active: true,
        }),
      ).toMatchObject({ ok: false, error: "REACTION_LIMIT" });
      sa.socket.close();
      sb.socket.close();
      viewer.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("编辑（SIGLA-2292）", () => {
  it(
    "编辑带 entities：mention / cashtag 按 trim 后的区间落库；非法实体 BAD_REQUEST（SIG-255）",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(sa.socket, defaultChannelId, "待改");
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      await sa.socket.next(isGroupBatch);

      // 客户端 trim 后算好的区间，服务端按 trim 后的正文（"gm @bob $BTC"）校验并落库。
      const edited = await groupAction(sa.socket, "edit", {
        channelId: defaultChannelId,
        seq,
        body: "  gm @bob $BTC  ",
        mentions: [{ kind: "user", start: 3, end: 7, userId: b.userId }],
        cashtags: [{ kind: "cashtag", start: 8, end: 12, symbol: "BTC" }],
      });
      expect(edited).toMatchObject({
        ok: true,
        result: {
          message: {
            seq,
            body: "gm @bob $BTC",
            mentions: [{ kind: "user", start: 3, end: 7, userId: b.userId }],
            cashtags: [{ kind: "cashtag", start: 8, end: 12, symbol: "BTC" }],
          },
        },
      });
      expect((await historyPage(b, groupId, defaultChannelId)).messages[0]).toMatchObject({
        body: "gm @bob $BTC",
        mentions: [{ kind: "user", start: 3, end: 7, userId: b.userId }],
        cashtags: [{ kind: "cashtag", start: 8, end: 12, symbol: "BTC" }],
      });

      // 不传实体 = 清空（与私信同一口径）：老客户端改正文不会留下旧区间。
      expect(
        await groupAction(sa.socket, "edit", {
          channelId: defaultChannelId,
          seq,
          body: "gm @bob $BTC",
        }),
      ).toMatchObject({ ok: true, result: { message: { mentions: [], cashtags: [] } } });
      expect((await historyPage(b, groupId, defaultChannelId)).messages[0]).toMatchObject({
        body: "gm @bob $BTC",
        mentions: [],
        cashtags: [],
      });

      // 区间越界 / 符号与正文不一致：与发送同一套校验，整条拒收。
      expect(
        await groupAction(sa.socket, "edit", {
          channelId: defaultChannelId,
          seq,
          body: "gm",
          mentions: [{ kind: "user", start: 0, end: 4, userId: b.userId }],
        }),
      ).toMatchObject({ ok: false, error: "BAD_REQUEST" });
      expect(
        await groupAction(sa.socket, "edit", {
          channelId: defaultChannelId,
          seq,
          body: "gm $ETH",
          cashtags: [{ kind: "cashtag", start: 3, end: 7, symbol: "BTC" }],
        }),
      ).toMatchObject({ ok: false, error: "BAD_REQUEST" });
      sa.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "作者 15 分钟内可改，广播帧与历史都带 editedAt；非作者 NOT_SENDER；超窗口 EDIT_WINDOW_CLOSED",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(sa.socket, defaultChannelId, "有错别字");
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      await sb.socket.next(isGroupBatch);

      expect(
        await groupAction(sa.socket, "edit", { channelId: defaultChannelId, seq, body: "改好了" }),
      ).toMatchObject({
        ok: true,
        result: { message: { seq, body: "改好了", editedAt: expect.any(String) } },
      });
      const change = await sb.socket.next<GroupChangeFrameShape>(isGroupChange);
      expect(change.messages[0]).toMatchObject({ seq, body: "改好了" });
      expect(change.messages[0]?.editedAt).toBeTruthy();
      expect((await historyPage(b, groupId, defaultChannelId)).messages[0]).toMatchObject({
        body: "改好了",
        editedAt: change.messages[0]?.editedAt,
      });

      // 别人的消息不能改。
      expect(
        await groupAction(sb.socket, "edit", { channelId: defaultChannelId, seq, body: "hack" }),
      ).toMatchObject({ ok: false, error: "NOT_SENDER" });

      // 超过 15 分钟：直接种一条老消息（群 DO 的时间是真实时钟）。
      const oldSeq = await seedGroupMessage(groupId, defaultChannelId, {
        senderId: a.userId,
        body: "很久以前",
        createdAt: new Date(Date.now() - 16 * 60_000).toISOString(),
      });
      expect(
        await groupAction(sa.socket, "edit", {
          channelId: defaultChannelId,
          seq: oldSeq,
          body: "改不动了",
        }),
      ).toMatchObject({ ok: false, error: "EDIT_WINDOW_CLOSED" });
      sa.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("删除（SIGLA-2292）", () => {
  it(
    "作者随时可删（留墓碑），广播帧与历史一致；表情随之清空；别人不能删",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(sa.socket, defaultChannelId, "这句话要撤回");
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      await sb.socket.next(isGroupBatch);
      await groupAction(sb.socket, "react", {
        channelId: defaultChannelId,
        seq,
        emoji: "👍",
        active: true,
      });
      // 自己点的表情也会广播回来：先消费掉，下面才是撤回的变更帧。
      await sb.socket.next(isGroupChange);

      expect(
        await groupAction(sb.socket, "unsend", { channelId: defaultChannelId, seq }),
      ).toMatchObject({ ok: false, error: "NOT_SENDER" });
      const removed = await groupAction(sa.socket, "unsend", { channelId: defaultChannelId, seq });
      expect(removed).toMatchObject({
        ok: true,
        result: { message: { seq, body: null, deletedAt: expect.any(String), reactions: [] } },
      });
      const change = await sb.socket.next<GroupChangeFrameShape>(isGroupChange);
      expect(change.messages[0]).toMatchObject({ seq, body: null });
      expect(change.messages[0]?.deletedAt).toBeTruthy();
      expect((await historyPage(b, groupId, defaultChannelId)).messages[0]).toMatchObject({
        seq,
        body: null,
        reactions: [],
      });
      sa.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("置顶（SIGLA-2292）", () => {
  it(
    "moderator 及以上才能置顶；置顶帧与列表口径一致；成员被拒 FORBIDDEN",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const c = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      await joinGroup(c, groupId);
      await setGroupMemberRole(groupId, c.userId, "moderator");
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      const sc = await connectGroup(c, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(sa.socket, defaultChannelId, "重要公告");
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      await sc.socket.next(isGroupBatch);

      // 普通成员被拒。
      expect(
        await groupAction(sb.socket, "pin", { channelId: defaultChannelId, seq }),
      ).toMatchObject({ ok: false, error: "FORBIDDEN" });

      const pinned = await groupAction(sc.socket, "pin", { channelId: defaultChannelId, seq });
      expect(pinned).toMatchObject({
        ok: true,
        result: {
          pins: [
            {
              seq,
              senderId: a.userId,
              body: "重要公告",
              messageCreatedAt: expect.any(String),
            },
          ],
        },
      });
      // 广播：正在看这个频道的连接收到完整置顶列表（跳转靠 seq）。
      const frame = await sa.socket.next<GroupPinsFrameShape>(isGroupPins);
      expect(frame).toMatchObject({
        channelId: defaultChannelId,
        pins: [{ seq, body: "重要公告" }],
      });
      expect(await groupPins(b, groupId, defaultChannelId)).toMatchObject([
        { seq, body: "重要公告", archived: false, deleted: false, imageCount: 0 },
      ]);

      // 纯图片消息的置顶没有正文快照：服务端下发图片张数，壳显示 Photo 占位（SIGLA-2331）。
      const upload = await uploadGroupImage(a, groupId, defaultChannelId);
      const photo = await sendGroupImages(sa.socket, defaultChannelId, [upload.token]);
      const photoSeq = (photo.result as { message: { seq: number } }).message.seq;
      expect(
        await groupAction(sc.socket, "pin", { channelId: defaultChannelId, seq: photoSeq }),
      ).toMatchObject({ ok: true });
      expect(await groupPins(b, groupId, defaultChannelId)).toMatchObject([
        { seq: photoSeq, body: null, imageCount: 1 },
        { seq, imageCount: 0 },
      ]);
      expect(
        await groupAction(sc.socket, "unpin", { channelId: defaultChannelId, seq: photoSeq }),
      ).toMatchObject({ ok: true });

      // 作者撤回后置顶仍在，服务端下发 deleted（SIGLA-2329：壳显示 Message deleted，不推算）。
      expect(
        await groupAction(sa.socket, "unsend", { channelId: defaultChannelId, seq }),
      ).toMatchObject({ ok: true });
      expect(await groupPins(b, groupId, defaultChannelId)).toMatchObject([
        { seq, archived: false, deleted: true },
      ]);

      // 取消置顶：列表清空。
      expect(
        await groupAction(sc.socket, "unpin", { channelId: defaultChannelId, seq }),
      ).toMatchObject({ ok: true, result: { pins: [] } });
      expect(await groupPins(b, groupId, defaultChannelId)).toEqual([]);
      sa.socket.close();
      sb.socket.close();
      sc.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "每频道上限 50 条：第 51 条置顶被拒 PIN_LIMIT",
    async () => {
      const a = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const seqs: number[] = [];
      for (let index = 0; index < 51; index += 1)
        seqs.push(
          await seedGroupMessage(groupId, defaultChannelId, {
            senderId: a.userId,
            body: `m${index}`,
            createdAt: new Date().toISOString(),
          }),
        );
      for (const seq of seqs.slice(0, 50))
        expect((await groupAction(sa.socket, "pin", { channelId: defaultChannelId, seq })).ok).toBe(
          true,
        );
      expect(
        await groupAction(sa.socket, "pin", { channelId: defaultChannelId, seq: seqs[50]! }),
      ).toMatchObject({ ok: false, error: "PIN_LIMIT" });
      expect(await groupPins(a, groupId, defaultChannelId)).toHaveLength(50);
      sa.socket.close();
    },
    TIMEOUT_MS,
  );
});
