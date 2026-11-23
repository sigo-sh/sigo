/**
 * 群聊曳光弹（SIGLA-2289）在真 workerd 里的端到端：建群 → 加入 → 领票连分片 → 发文字 → 对方实时收到 →
 * 断线后经 HTTP 补拉缺口；非成员发言被拒；D1 群投影经 outbox 写入。
 * 扇出扩容（SIGLA-2291）：多分片同批同序、主动 / 被动频道帧、在线数节拍、Analytics Engine 计数。
 */
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import { groupFanoutName } from "./socialSocket";
import {
  addChannel,
  claimTicket,
  clientUlid,
  connectGroup,
  createGroup,
  flushGroupProjections,
  groupSocketRequest,
  groupUser,
  groupView,
  history,
  historyPage,
  isGroupBatch,
  isGroupOnline,
  joinGroup,
  leaveGroup,
  resetGroups,
  resetSocial,
  sendGroupText,
  setFanoutCapacity,
  social,
  tickShard,
  watchChannel,
  type GroupBatchFrameShape,
} from "./testing/groupTestKit";

// 首次唤醒要在 workerd 里冷加载整个 Worker 模块，超过 vitest 默认 5s。
const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

describe("建群与加入", () => {
  it(
    "设了用户名的人建公开群；另一人加入；双方看到同一个群与默认频道",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a, "  BTC desk  ");
      expect(await groupView(b, groupId)).toMatchObject({
        name: "BTC desk",
        visibility: "public",
        origin: "user",
        memberCount: 1,
        myRole: null,
      });
      const joined = await joinGroup(b, groupId);
      expect(joined.status).toBe(200);
      expect(await joined.json()).toEqual({ role: "member" });
      // 再加一次幂等。
      expect((await joinGroup(b, groupId)).status).toBe(200);
      expect(await groupView(a, groupId)).toMatchObject({
        myRole: "owner",
        memberCount: 2,
        channels: [{ channelId: defaultChannelId, isDefault: true, lastSeq: 0 }],
      });
    },
    TIMEOUT_MS,
  );

  it(
    "没设用户名不能建群 / 加入；群名非法、群不存在各有拒绝码",
    async () => {
      const a = await groupUser();
      const unnamed = await groupUser({ named: false });
      const { groupId } = await createGroup(a);
      const create = await social("/groups", "POST", { name: "x" }, unnamed.token);
      expect(create.status).toBe(403);
      expect(await create.json()).toEqual({ error: "USERNAME_REQUIRED" });
      const join = await joinGroup(unnamed, groupId);
      expect(await join.json()).toEqual({ error: "USERNAME_REQUIRED" });
      const blank = await social("/groups", "POST", { name: "   " }, a.token);
      expect(await blank.json()).toEqual({ error: "INVALID_GROUP_NAME" });
      const missing = await joinGroup(a, "grp_01KS1G1A0000000000000000ZZ");
      expect(missing.status).toBe(404);
      expect((await joinGroup(a, "not-a-group")).status).toBe(404);
    },
    TIMEOUT_MS,
  );

  it(
    "退群幂等；owner 须先转让",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId } = await createGroup(a);
      await joinGroup(b, groupId);
      expect(await (await leaveGroup(b, groupId)).json()).toEqual({ left: true });
      expect(await (await leaveGroup(b, groupId)).json()).toEqual({ left: false });
      const owner = await leaveGroup(a, groupId);
      expect(owner.status).toBe(409);
      expect(await owner.json()).toEqual({ error: "OWNER_MUST_TRANSFER" });
    },
    TIMEOUT_MS,
  );

  it(
    "群目录与成员关系经 outbox 写进 SOCIAL_DB，退群删行",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId } = await createGroup(a);
      await joinGroup(b, groupId);
      await flushGroupProjections(groupId);
      const directory = await env.SOCIAL_DB.prepare(
        "SELECT name, owner_id, member_count FROM group_directory WHERE group_id = ?",
      )
        .bind(groupId)
        .first();
      expect(directory).toEqual({ name: "Alpha traders", owner_id: a.userId, member_count: 2 });
      const members = await env.SOCIAL_DB.prepare(
        "SELECT user_id, role FROM group_memberships WHERE group_id = ? ORDER BY role",
      )
        .bind(groupId)
        .all();
      expect(members.results).toEqual(
        expect.arrayContaining([
          { user_id: a.userId, role: "owner" },
          { user_id: b.userId, role: "member" },
        ]),
      );
      await leaveGroup(b, groupId);
      await flushGroupProjections(groupId);
      const after = await env.SOCIAL_DB.prepare(
        "SELECT COUNT(*) AS n FROM group_memberships WHERE group_id = ?",
      )
        .bind(groupId)
        .first<{ n: number }>();
      expect(after?.n).toBe(1);
    },
    TIMEOUT_MS,
  );
});

describe("实时收发与补拉", () => {
  it(
    "A 发 B 收帧；连接时不下发历史；重发同一 clientMessageId 幂等不再广播",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      expect(sb.hello).toMatchObject({
        groupId,
        role: "member",
        heads: [{ channelId: defaultChannelId, lastSeq: 0 }],
      });
      expect(typeof sb.hello.online).toBe("number");
      expect(sb.hello).not.toHaveProperty("messages");

      const id = clientUlid();
      const sent = await sendGroupText(sa.socket, defaultChannelId, "gm", id);
      expect(sent).toMatchObject({ ok: true, result: { message: { seq: 1, body: "gm" } } });
      const frame = await sb.socket.next<GroupBatchFrameShape>(isGroupBatch);
      expect(frame).toMatchObject({
        heads: [{ channelId: defaultChannelId, lastSeq: 1 }],
        messages: [{ id, seq: 1, senderId: a.userId, body: "gm" }],
      });

      const again = await sendGroupText(sa.socket, defaultChannelId, "gm", id);
      expect(again).toMatchObject({ ok: true, result: { message: { seq: 1 } } });
      await sendGroupText(sa.socket, defaultChannelId, "second");
      const next = await sb.socket.next<GroupBatchFrameShape>(isGroupBatch);
      // 重发没有产生第二条广播：B 收到的下一帧就是 seq 2。
      expect(next.messages.map((message) => message.seq)).toEqual([2]);
      sa.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "B 断线期间 A 继续发；B 重连后 hello 给出新 head，按游标 HTTP 补拉缺口",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId);
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      await sendGroupText(sa.socket, defaultChannelId, "m1");
      await sb.socket.next(isGroupBatch);
      sb.socket.close();

      for (const body of ["m2", "m3", "m4"]) await sendGroupText(sa.socket, defaultChannelId, body);

      const reconnected = await connectGroup(b, groupId);
      expect(reconnected.hello.heads).toEqual([{ channelId: defaultChannelId, lastSeq: 4 }]);
      // 本地只有到 seq 1：先拉最新一页，再按 before 游标往前翻，直到接上本地。
      const latest = await historyPage(b, groupId, defaultChannelId, { limit: 2 });
      expect(latest.messages.map((message) => message.body)).toEqual(["m3", "m4"]);
      expect(latest.hasOlder).toBe(true);
      const older = await historyPage(b, groupId, defaultChannelId, { before: 3, limit: 2 });
      expect(older.messages.map((message) => message.body)).toEqual(["m1", "m2"]);
      expect(older.hasOlder).toBe(false);
      sa.socket.close();
      reconnected.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "非成员（公开群访客）能连能读，发言被拒 NOT_MEMBER；退群后同样被拒",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const outsider = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const viewer = await connectGroup(outsider, groupId);
      expect(viewer.hello.role).toBeNull();
      expect(await sendGroupText(viewer.socket, defaultChannelId, "let me in")).toMatchObject({
        ok: false,
        error: "NOT_MEMBER",
      });
      expect((await historyPage(outsider, groupId, defaultChannelId)).messages).toEqual([]);

      const sb = await connectGroup(b, groupId);
      await leaveGroup(b, groupId);
      expect(await sendGroupText(sb.socket, defaultChannelId, "bye")).toMatchObject({
        ok: false,
        error: "NOT_MEMBER",
      });
      viewer.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "票据：过期、换群、缺失都连不上；畸形频道 ID 与不存在的频道读不到历史",
    async () => {
      const a = await groupUser();
      const { groupId } = await createGroup(a);
      const other = await createGroup(a, "Other");
      const { ticket } = await claimTicket(a, groupId);
      expect((await groupSocketRequest(other.groupId, ticket)).status).toBe(401);
      expect((await groupSocketRequest(groupId, "nope")).status).toBe(401);
      clock.advance(61_000);
      expect((await groupSocketRequest(groupId, ticket)).status).toBe(401);
      expect((await history(a, groupId, "general")).status).toBe(404);
      expect((await history(a, groupId, "ch_01KS1G1A0000000000000000ZZ")).status).toBe(404);
    },
    TIMEOUT_MS,
  );
});

describe("扇出扩容（SIGLA-2291）", () => {
  /** 收批次直到本频道 head 到 `through`，回每帧里的 seq 列表。 */
  async function batchesThrough(
    socket: Awaited<ReturnType<typeof connectGroup>>["socket"],
    channelId: string,
    through: number,
  ): Promise<number[][]> {
    const batches: number[][] = [];
    let head = 0;
    while (head < through) {
      const frame = await socket.next<GroupBatchFrameShape>(isGroupBatch);
      batches.push(frame.messages.map((message) => message.seq));
      head = frame.heads.find((entry) => entry.channelId === channelId)?.lastSeq ?? head;
    }
    return batches;
  }

  it(
    "按在线数扩分片：不同分片上的连接收到同样的批次、同样的顺序；客户端写被合批",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const c = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      await joinGroup(c, groupId);
      await setFanoutCapacity(groupId, 1);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      const sc = await connectGroup(c, groupId, { watch: defaultChannelId });
      expect([sa.shard, sb.shard, sc.shard]).toEqual([0, 1, 2]);

      const results = await Promise.all(
        ["m1", "m2", "m3", "m4", "m5"].map((body) =>
          sendGroupText(sa.socket, defaultChannelId, body),
        ),
      );
      expect(results.every((result) => result.ok)).toBe(true);
      const onB = await batchesThrough(sb.socket, defaultChannelId, 5);
      const onC = await batchesThrough(sc.socket, defaultChannelId, 5);
      expect(onB.flat()).toEqual([1, 2, 3, 4, 5]);
      // 星形拓扑：群 DO 定序，同一批次推给每个分片——批次边界与顺序都一致。
      expect(onC).toEqual(onB);
      // 合批：5 条不会拆成 5 帧。
      expect(onB.length).toBeLessThan(5);
      for (const s of [sa, sb, sc]) s.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "只对正在看的频道收全文，其它频道只收 head；切换后随之切换",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const other = "ch_01KS1G1A0000000000000000ZY";
      await addChannel(groupId, other);
      const sa = await connectGroup(a, groupId);
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });

      await sendGroupText(sa.socket, other, "elsewhere");
      expect(await sb.socket.next<GroupBatchFrameShape>(isGroupBatch)).toEqual({
        type: "sigla_group_batch",
        messages: [],
        heads: [{ channelId: other, lastSeq: 1 }],
      });

      await watchChannel(sb.socket, other);
      await sendGroupText(sa.socket, other, "now watching");
      expect(await sb.socket.next<GroupBatchFrameShape>(isGroupBatch)).toMatchObject({
        messages: [{ channelId: other, seq: 2, body: "now watching" }],
        heads: [{ channelId: other, lastSeq: 2 }],
      });
      await sendGroupText(sa.socket, defaultChannelId, "back home");
      expect(await sb.socket.next<GroupBatchFrameShape>(isGroupBatch)).toEqual({
        type: "sigla_group_batch",
        messages: [],
        heads: [{ channelId: defaultChannelId, lastSeq: 1 }],
      });
      // 没声明正在看的连接：只收 head。
      expect(
        sa.socket.frames
          .filter(isGroupBatch)
          .every(
            (f) => f["messages"] instanceof Array && (f["messages"] as unknown[]).length === 0,
          ),
      ).toBe(true);
      sa.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "在线数：分片节拍汇报（成员 / 访客分计），变了就下发；新连接的 hello 带当前在线数",
    async () => {
      const a = await groupUser();
      const outsider = await groupUser();
      const { groupId } = await createGroup(a);
      const sa = await connectGroup(a, groupId);
      // 冷群第一条连接：还没有任何汇报，hello 也算上自己。
      expect(sa.hello.online).toBe(1);
      const viewer = await connectGroup(outsider, groupId);
      expect(viewer.hello.role).toBeNull();
      await tickShard(groupId, 0);
      expect(await sa.socket.next(isGroupOnline)).toEqual({
        type: "sigla_group_online",
        online: 2,
      });
      expect(await viewer.socket.next(isGroupOnline)).toMatchObject({ online: 2 });
      // hello 的在线数 = 已汇报的 2 + 这条新连接。
      const late = await connectGroup(a, groupId);
      expect(late.hello.online).toBe(3);
      for (const s of [sa, viewer, late]) s.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "Analytics Engine：分片按节拍写连接数与帧数，群 DO 写分片 RPC 次数",
    async () => {
      const points: { blobs: string[]; doubles: number[] }[] = [];
      const sink = {
        writeDataPoint: (point: { blobs: string[]; doubles: number[] }) => points.push(point),
      };
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId);
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      const stub = env.SOCIAL_GROUP.getByName(groupId);
      const shard = env.SOCIAL_GROUP_FANOUT.getByName(groupFanoutName(groupId, 0));
      await runInDurableObject(stub, (instance) => {
        const target = instance as unknown as { env: object; fanoutStatsSince: number };
        target.env = { ...target.env, SOCIAL_METRICS: sink };
        target.fanoutStatsSince = 0;
      });
      await runInDurableObject(shard, (instance) => {
        const target = instance as unknown as { env: object };
        target.env = { ...target.env, SOCIAL_METRICS: sink };
      });
      await sendGroupText(sa.socket, defaultChannelId, "count me");
      await sb.socket.next(isGroupBatch);
      await tickShard(groupId, 0);
      expect(points).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            indexes: [groupId],
            blobs: ["group_fanout", ""],
          }),
          expect.objectContaining({ indexes: [groupId], blobs: ["group_shard", "0"] }),
        ]),
      );
      const fanoutPoint = points.find((point) => point.blobs[0] === "group_fanout")!;
      // 群资料推送（SIGLA-2308）也会产生一次 deliver：RPC / 合批至少各 1 次，消息至少 1 条。
      expect(fanoutPoint.doubles[0]).toBeGreaterThanOrEqual(1);
      expect(fanoutPoint.doubles[1]).toBeGreaterThanOrEqual(1);
      expect(fanoutPoint.doubles[2]).toBeGreaterThanOrEqual(1);
      expect(fanoutPoint.doubles[3]).toBe(0);
      const shardPoint = points.find((point) => point.blobs[0] === "group_shard")!;
      // 两个成员连接；至少 2 帧批次（A 与 B 各一帧）+ 在线帧；1 次分片 → 群 DO 写 RPC。
      expect(shardPoint.doubles[0]).toBe(2);
      expect(shardPoint.doubles[1]).toBe(0);
      expect(shardPoint.doubles[2]).toBeGreaterThanOrEqual(2);
      expect(shardPoint.doubles[3]).toBe(1);
      sa.socket.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("保护词（ADR-0282 §7 / ADR-0284 §5，SIGLA-2304）", () => {
  it(
    "群名命中保护词被拒；运营账号建的群不受限",
    async () => {
      const owner = await groupUser();
      const rejected = await social("/groups", "POST", { name: "Sig1a official" }, owner.token);
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toEqual({ error: "PROTECTED_GROUP_NAME" });
      // 正常群名照旧。
      const normal = await createGroup(owner, "BTC 多头");
      expect(await groupView(owner, normal.groupId)).toMatchObject({ name: "BTC 多头" });
      // 运营账号（badge = official）豁免。
      await env.USER_DB.prepare("UPDATE users SET badge = 'official' WHERE user_id = ?")
        .bind(owner.userId)
        .run();
      const official = await createGroup(owner, "Sig1a official");
      expect(await groupView(owner, official.groupId)).toMatchObject({ name: "Sig1a official" });
    },
    TIMEOUT_MS,
  );

  it(
    "消息头角色徽章：服务端在消息视图里下发发送者在本群的角色",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sa = await connectGroup(a, groupId);
      await sendGroupText(sa.socket, defaultChannelId, "gm");
      sa.socket.close();
      const page = await historyPage(b, groupId, defaultChannelId);
      expect(page.messages).toMatchObject([{ senderId: a.userId, senderRole: "owner" }]);
    },
    TIMEOUT_MS,
  );
});
