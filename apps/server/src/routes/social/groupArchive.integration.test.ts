/**
 * 群热窗口归档到 R2（SIGLA-2296，ADR-0279 §6 §7）在真 workerd 里：
 *  * 拨快群 DO 的时钟 → 闹钟按频道封段写 R2（gzip NDJSON，key 带 redactRev）→ 热窗口只剩最新一条；
 *  * 翻历史跨越热窗口与 R2 段，序号连续无缺口、表情 / 图片随段保留；
 *  * 抹除已归档的一条：读路径立即看不到正文，闹钟重写段（redactRev + 1）、旧对象删除；注销抹除一个人的全部消息与图片；
 *  * 归档消息只读：编辑 / 撤回 / 表情被拒，置顶照常。
 * 只断言用户可观察的响应、帧与桶里的对象（外加段索引这一归档的契约面）。
 */
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import {
  decodeGroupArchiveSegment,
  GROUP_HOT_WINDOW_MS,
  type GroupMessageView,
} from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import {
  connectGroup,
  createGroup,
  flushGroupObjectDeletes,
  groupAction,
  groupArchiveState,
  groupMediaSessionPath,
  groupObjectKeys,
  groupPins,
  groupUser,
  historyPage,
  isGroupChange,
  joinGroup,
  readGroupMedia,
  resetGroups,
  resetSocial,
  runGroupArchive,
  seedGroupMessage,
  sendGroupImages,
  sendGroupText,
  uploadGroupImage,
  type GroupChangeFrameShape,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 60_000;
const MINUTE = 60_000;
/** 拨快到热窗口之外（72 小时 + 段窗口 1 小时 + 余量）。 */
const PAST_HOT_WINDOW_MS = GROUP_HOT_WINDOW_MS + 2 * 60 * MINUTE;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

/** 翻完整个频道：从最新一页起，按 `before` 一页页往前，直到没有更早的。 */
async function allHistory(
  user: Awaited<ReturnType<typeof groupUser>>,
  groupId: string,
  channelId: string,
  limit: number,
): Promise<GroupMessageView[]> {
  const pages: GroupMessageView[][] = [];
  let before: number | undefined;
  for (let guard = 0; guard < 50; guard += 1) {
    const page = await historyPage(user, groupId, channelId, {
      limit,
      ...(before === undefined ? {} : { before }),
    });
    pages.unshift([...page.messages]);
    if (!page.hasOlder) break;
    before = page.messages[0]?.seq;
    expect(before).toBeDefined();
  }
  return pages.flat();
}

/**
 * 公共场景：9 条「80 小时前」的消息（每 25 分钟一条，跨三个 1 小时段窗口）+ 3 条现在发的
 *（10 = 成员的文字，11 = 群主的图，12 = 群主回复 10）。第 2 条带一个表情、被置顶。
 */
async function archivedGroup() {
  const owner = await groupUser();
  const member = await groupUser();
  const { groupId, defaultChannelId: channelId } = await createGroup(owner);
  expect((await joinGroup(member, groupId)).status).toBe(200);
  const ownerConn = await connectGroup(owner, groupId, { watch: channelId });
  const memberConn = await connectGroup(member, groupId, { watch: channelId });
  const start = Date.now() - 80 * 60 * MINUTE;
  for (let index = 0; index < 9; index += 1)
    await seedGroupMessage(groupId, channelId, {
      senderId: index % 2 === 0 ? owner.userId : member.userId,
      body: `old ${index + 1}`,
      createdAt: new Date(start + index * 25 * MINUTE).toISOString(),
    });
  expect(
    await groupAction(memberConn.socket, "react", { channelId, seq: 2, emoji: "👍", active: true }),
  ).toMatchObject({ ok: true });
  expect(await groupAction(ownerConn.socket, "pin", { channelId, seq: 2 })).toMatchObject({
    ok: true,
  });
  expect(await sendGroupText(memberConn.socket, channelId, "secret 10")).toMatchObject({
    ok: true,
  });
  const { token } = await uploadGroupImage(owner, groupId, channelId);
  const image = await sendGroupImages(ownerConn.socket, channelId, [token], "photo 11");
  expect(image).toMatchObject({ ok: true });
  const imageMessage = (image.result as { message: GroupMessageView }).message;
  expect(
    await sendGroupText(ownerConn.socket, channelId, "replying to 10", undefined, 10),
  ).toMatchObject({ ok: true });
  return { owner, member, groupId, channelId, ownerConn, memberConn, imageMessage };
}

describe("封段与跨热窗口翻历史", () => {
  it(
    "超过 72 小时的按 1 小时窗口封段；拨快时钟后近的也封，只留最新一条；翻历史连续无缺口",
    async () => {
      const { owner, member, groupId, channelId, imageMessage } = await archivedGroup();

      // 不拨时钟：只有 80 小时前的那 9 条过了热窗口，按 1 小时窗口封成三段。
      await runGroupArchive(groupId);
      let state = await groupArchiveState(groupId, channelId);
      expect(state.segments).toEqual([
        { firstSeq: 1, lastSeq: 3, state: "sealed", redactRev: 0 },
        { firstSeq: 4, lastSeq: 6, state: "sealed", redactRev: 0 },
        { firstSeq: 7, lastSeq: 9, state: "sealed", redactRev: 0 },
      ]);
      expect(state.hotSeqs).toEqual([10, 11, 12]);

      // 拨快时钟：10–11 也过了热窗口；最新的 12 永远留在热窗口（群头预览要它）。
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      state = await groupArchiveState(groupId, channelId);
      expect(state.segments.at(-1)).toEqual({
        firstSeq: 10,
        lastSeq: 11,
        state: "sealed",
        redactRev: 0,
      });
      expect(state.hotSeqs).toEqual([12]);
      expect((await groupObjectKeys(`group-archive/${groupId}/${channelId}/`)).sort()).toEqual(
        [
          `group-archive/${groupId}/${channelId}/1-3.r0.ndjson.gz`,
          `group-archive/${groupId}/${channelId}/10-11.r0.ndjson.gz`,
          `group-archive/${groupId}/${channelId}/4-6.r0.ndjson.gz`,
          `group-archive/${groupId}/${channelId}/7-9.r0.ndjson.gz`,
        ].sort(),
      );

      // 每页 4 条从最新往前翻：1–12 连续、不重不漏，最后一页 hasOlder = false。
      const messages = await allHistory(member, groupId, channelId, 4);
      expect(messages.map((message) => message.seq)).toEqual(
        Array.from({ length: 12 }, (_, index) => index + 1),
      );
      expect(messages[0]?.body).toBe("old 1");
      expect(messages[9]?.body).toBe("secret 10");
      expect(messages[11]?.replyTo).toMatchObject({ seq: 10, body: "secret 10", deleted: false });
      // 表情随段保留。
      expect(messages[1]?.reactions).toEqual([{ emoji: "👍", userIds: [member.userId] }]);
      // 图片随段保留：签名公开读与会话读都还能读到。
      const archivedImage = messages[10]!;
      expect(archivedImage.attachments).toHaveLength(1);
      expect(archivedImage.attachments[0]!.url).toMatch(/[?&]s=/);
      expect((await readGroupMedia(archivedImage.attachments[0]!.url!)).status).toBe(200);
      expect(
        (await readGroupMedia(groupMediaSessionPath(groupId, imageMessage.id), owner.token)).status,
      ).toBe(200);

      // 页边界正好落在热窗口与 R2 之间：最新一页 = 热窗口 1 条 + R2 补 3 条。
      const latest = await historyPage(member, groupId, channelId, { limit: 4 });
      expect(latest.messages.map((message) => message.seq)).toEqual([9, 10, 11, 12]);
      expect(latest.hasOlder).toBe(true);
    },
    TIMEOUT_MS,
  );
});

describe("抹除", () => {
  it(
    "抹除一条已归档消息：历史立即读不到正文、引用它的摘要清空；闹钟重写段，旧对象被删",
    async () => {
      const { member, groupId, channelId } = await archivedGroup();
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      const segmentKey = (rev: number) =>
        `group-archive/${groupId}/${channelId}/10-11.r${rev}.ndjson.gz`;

      const stub = env.SOCIAL_GROUP.getByName(groupId);
      expect(await stub.eraseMessage({ channelId, seq: 10 })).toBe(true);

      // 读路径立即生效（段还没重写）：正文没了，热窗口里引用它的那条摘要也清了。
      const before = await allHistory(member, groupId, channelId, 50);
      expect(before[9]).toMatchObject({ seq: 10, body: null, reactions: [], mentions: [] });
      expect(before[9]?.deletedAt).not.toBeNull();
      expect(before[11]?.replyTo).toMatchObject({ seq: 10, body: null, deleted: true });

      // 闹钟重写段：redactRev + 1，新对象里没有原文；旧对象过了宽限期被删。
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      const state = await groupArchiveState(groupId, channelId);
      expect(state.segments.find((segment) => segment.firstSeq === 10)?.redactRev).toBe(1);
      const rewritten = await env.SOCIAL_GROUP_BUCKET.get(segmentKey(1));
      expect(rewritten).not.toBeNull();
      const records = await decodeGroupArchiveSegment(
        new Uint8Array(await rewritten!.arrayBuffer()),
      );
      expect(JSON.stringify(records)).not.toContain("secret 10");
      expect(records.find((record) => record.seq === 11)?.body).toBe("photo 11");
      await flushGroupObjectDeletes(groupId);
      expect(await env.SOCIAL_GROUP_BUCKET.head(segmentKey(0))).toBeNull();

      // 抹除记录已物理落进段、被清掉；历史照旧是墓碑。
      const erasures = await runInDurableObjectCount(groupId, "group_archive_erasures");
      expect(erasures).toBe(0);
      const after = await allHistory(member, groupId, channelId, 50);
      expect(after[9]).toMatchObject({ seq: 10, body: null });
      expect(after.map((message) => message.seq)).toEqual(
        Array.from({ length: 12 }, (_, index) => index + 1),
      );
    },
    TIMEOUT_MS,
  );

  it(
    "注销抹除：一个人的热窗口与已归档消息全变墓碑，他的归档图片对象被删，别人的消息不动",
    async () => {
      const { owner, member, groupId, channelId, imageMessage } = await archivedGroup();
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toHaveLength(1);

      await env.SOCIAL_GROUP.getByName(groupId).eraseUser(owner.userId);

      const messages = await allHistory(member, groupId, channelId, 50);
      const bySender = (userId: string) =>
        messages.filter((message) => message.senderId === userId);
      expect(bySender(owner.userId).every((message) => message.body === null)).toBe(true);
      expect(bySender(owner.userId).every((message) => message.deletedAt !== null)).toBe(true);
      expect(bySender(member.userId).map((message) => message.body)).toEqual([
        "old 2",
        "old 4",
        "old 6",
        "old 8",
        "secret 10",
      ]);
      // 他的图片：会话读立即 404，对象随后被删；他置顶过的快照（发送者是他）也不再出现。
      expect(
        (await readGroupMedia(groupMediaSessionPath(groupId, imageMessage.id), member.token))
          .status,
      ).toBe(404);
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      await flushGroupObjectDeletes(groupId);
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toEqual([]);
      for (const key of await groupObjectKeys(`group-archive/${groupId}/`)) {
        const object = await env.SOCIAL_GROUP_BUCKET.get(key);
        const text = JSON.stringify(
          await decodeGroupArchiveSegment(new Uint8Array(await object!.arrayBuffer())),
        );
        expect(text).not.toContain("old 1");
        expect(text).not.toContain("photo 11");
      }
      expect(await runInDurableObjectCount(groupId, "group_archive_erased_senders")).toBe(0);
    },
    TIMEOUT_MS,
  );
});

describe("归档消息只读", () => {
  it(
    "编辑 / 表情被拒 MESSAGE_ARCHIVED；置顶照常；热窗口里的照常可点",
    async () => {
      const { owner, member, groupId, channelId, memberConn, ownerConn } = await archivedGroup();
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);

      expect(
        await groupAction(memberConn.socket, "react", {
          channelId,
          seq: 10,
          emoji: "🔥",
          active: true,
        }),
      ).toMatchObject({ ok: false, error: "MESSAGE_ARCHIVED" });
      expect(
        await groupAction(memberConn.socket, "edit", { channelId, seq: 10, body: "changed" }),
      ).toMatchObject({ ok: false, error: "MESSAGE_ARCHIVED" });
      // 热窗口里的最新一条照常。
      expect(
        await groupAction(memberConn.socket, "react", {
          channelId,
          seq: 12,
          emoji: "🔥",
          active: true,
        }),
      ).toMatchObject({ ok: true });

      // 置顶照常：归档前置顶的快照还在，能取消；`archived` 由服务端下发（SIGLA-2329，置顶列表标 Archived）。
      expect(await groupPins(member, groupId, channelId)).toMatchObject([
        { seq: 2, archived: true, deleted: false },
      ]);
      expect(await groupAction(ownerConn.socket, "unpin", { channelId, seq: 2 })).toMatchObject({
        ok: true,
      });
      expect(await groupPins(owner, groupId, channelId)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe("作者撤回已归档消息（PRD §D 作者随时可删）", () => {
  it(
    "走抹除通路：回墓碑并推变更帧，历史读不到正文；段重写、旧段对象与图片对象被删；别人撤不了、撤两次回不存在",
    async () => {
      const { member, groupId, channelId, memberConn, ownerConn, imageMessage } =
        await archivedGroup();
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      const segmentKey = (rev: number) =>
        `group-archive/${groupId}/${channelId}/10-11.r${rev}.ndjson.gz`;

      // 别人的归档消息撤不了。
      expect(await groupAction(ownerConn.socket, "unsend", { channelId, seq: 10 })).toMatchObject({
        ok: false,
        error: "NOT_SENDER",
      });

      // 作者撤回：回墓碑，对方实时收到变更帧。
      const unsent = await groupAction(memberConn.socket, "unsend", { channelId, seq: 10 });
      expect(unsent).toMatchObject({
        ok: true,
        result: { message: { seq: 10, senderId: member.userId, body: null, reactions: [] } },
      });
      expect((unsent.result as { message: GroupMessageView }).message.deletedAt).not.toBeNull();
      // 之前的表情 / 置顶也推过变更帧：一直读到带 seq 10 的那一帧。
      let pushed: GroupMessageView | undefined;
      while (pushed === undefined) {
        const frame = await ownerConn.socket.next<GroupChangeFrameShape>(isGroupChange);
        pushed = frame.messages.find((message) => message.seq === 10);
      }
      expect(pushed).toMatchObject({ seq: 10, body: null });

      // 读路径立即生效：正文没了，引用它的那条标原消息已删除。
      const before = await allHistory(member, groupId, channelId, 50);
      expect(before[9]).toMatchObject({ seq: 10, body: null });
      expect(before[11]?.replyTo).toMatchObject({ seq: 10, body: null, deleted: true });

      // 再撤一次 = 不存在。
      expect(await groupAction(memberConn.socket, "unsend", { channelId, seq: 10 })).toMatchObject({
        ok: false,
        error: "MESSAGE_NOT_FOUND",
      });

      // 群主撤回自己那条已归档的图片消息：图片对象随之删除。
      expect(await groupAction(ownerConn.socket, "unsend", { channelId, seq: 11 })).toMatchObject({
        ok: true,
        result: { message: { seq: 11, body: null, attachments: [] } },
      });
      expect(
        (await readGroupMedia(groupMediaSessionPath(groupId, imageMessage.id), member.token))
          .status,
      ).toBe(404);

      // 闹钟重写段（两次撤回之间闹钟可能已自己跑过一轮：按当前版本读）：新对象没有原文，旧版本与图片对象被删。
      await runGroupArchive(groupId, PAST_HOT_WINDOW_MS);
      const rev =
        (await groupArchiveState(groupId, channelId)).segments.find(
          (segment) => segment.firstSeq === 10,
        )?.redactRev ?? 0;
      expect(rev).toBeGreaterThanOrEqual(1);
      const rewritten = await env.SOCIAL_GROUP_BUCKET.get(segmentKey(rev));
      expect(rewritten).not.toBeNull();
      const text = JSON.stringify(
        await decodeGroupArchiveSegment(new Uint8Array(await rewritten!.arrayBuffer())),
      );
      expect(text).not.toContain("secret 10");
      expect(text).not.toContain("photo 11");
      await flushGroupObjectDeletes(groupId);
      expect(await groupObjectKeys(`group-archive/${groupId}/${channelId}/10-11.`)).toEqual([
        segmentKey(rev),
      ]);
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toEqual([]);
      const after = await allHistory(member, groupId, channelId, 50);
      expect(after.slice(9, 11).map((message) => message.body)).toEqual([null, null]);
    },
    TIMEOUT_MS,
  );
});

async function runInDurableObjectCount(groupId: string, table: string): Promise<number> {
  return runInDurableObject(
    env.SOCIAL_GROUP.getByName(groupId),
    (_instance, state) =>
      state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n,
  );
}
