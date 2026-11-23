/**
 * 群发送同步规则（ADR-0282 §1–§3，SIGLA-2302）在真 workerd 里的端到端：资格 / 冷静期 / 令牌桶 / 慢速 / 重复 /
 * 密钥 / 新成员媒体档 / 信任档快照 / 社区规则同意 / AutoMod，以及 Analytics Engine 只记规则号与耗时。
 * 只从用户可观察面断言：分片 RPC 的拒绝码与 `retryAfterSeconds`、HTTP 上传的拒绝码、群 DO 的成员行快照。
 */
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import {
  claimTicket,
  connectGroup,
  createGroup,
  groupUser,
  groupView,
  historyPage,
  joinGroup,
  resetGroups,
  resetSocial,
  sendGroupText,
  setGroupModeration,
  social,
  uploadGroupImageRaw,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

async function memberRow(groupId: string, userId: string) {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    return (
      state.storage.sql
        .exec<{
          trust_tier: string | null;
          trust_tier_at: string | null;
          timed_out_until: string | null;
          terms_accepted: number;
        }>(
          "SELECT trust_tier, trust_tier_at, timed_out_until, terms_accepted FROM group_members WHERE user_id = ?",
          userId,
        )
        .toArray()[0] ?? null
    );
  });
}

/** 建群 + 加入 + 连接：返回两个用户的默认频道连接（A 是 owner，B 是成员）。 */
async function connectedPair(a: DmUser, b: DmUser) {
  const { groupId, defaultChannelId } = await createGroup(a);
  await joinGroup(b, groupId);
  const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
  const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
  return { groupId, channelId: defaultChannelId, sa: sa.socket, sb: sb.socket };
}

describe("R2 入群冷静期", () => {
  it(
    "普通成员入群后立刻发言被拒 JOIN_COOLDOWN 并带剩余秒数；可信成员直接放行",
    async () => {
      const owner = await groupUser();
      // 8 天前注册、但没成交 = 普通档（不是新成员，仍受冷静期约束）。
      const standard = await groupUser({ traded: false });
      const verified = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      expect((await joinGroup(standard, groupId)).status).toBe(200);
      expect((await joinGroup(verified, groupId)).status).toBe(200);
      const sStandard = await connectGroup(standard, groupId, { watch: defaultChannelId });
      const sVerified = await connectGroup(verified, groupId, { watch: defaultChannelId });

      const cooled = await sendGroupText(sStandard.socket, defaultChannelId, "first words");
      expect(cooled).toMatchObject({ ok: false, error: "JOIN_COOLDOWN" });
      // 剩余 = 600 − 入群以来流逝的秒数。入群时刻按注入的应用时钟（钉在 START），群 DO 按真时钟判：下限按两者实测差算，
      // 不赌本文件从开跑到这里不到 10 秒（负载下会超，SIGLA-2321）
      const elapsedSeconds = Math.ceil((Date.now() - clock.now()) / 1000);
      expect(cooled.retryAfterSeconds).toBeGreaterThanOrEqual(600 - elapsedSeconds - 1);
      expect(cooled.retryAfterSeconds).toBeLessThanOrEqual(600);

      const allowed = await sendGroupText(sVerified.socket, defaultChannelId, "first words");
      expect(allowed).toMatchObject({ ok: true });
      expect(await memberRow(groupId, standard.userId)).toMatchObject({ trust_tier: "standard" });
      expect(await memberRow(groupId, verified.userId)).toMatchObject({ trust_tier: "verified" });
      sStandard.socket.close();
      sVerified.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("R3 令牌桶", () => {
  it(
    "普通档 5 条 / 10 秒：第 6 条被拒 RATE_LIMITED 带 retryAfter；新成员档 1 条 / 10 秒",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      for (let index = 1; index <= 5; index += 1)
        expect(await sendGroupText(sb, channelId, `message ${index}`)).toMatchObject({ ok: true });
      const limited = await sendGroupText(sb, channelId, "message 6");
      expect(limited).toMatchObject({ ok: false, error: "RATE_LIMITED" });
      // 5 条 / 10 秒 = 容量 5、每秒回填 0.5 条：桶空后 2 秒能再发一条。
      expect(limited.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(limited.retryAfterSeconds).toBeLessThanOrEqual(2);
      sb.close();

      // 新成员档：关掉冷静期，留 1 条 / 10 秒。
      const fresh = await groupUser({ traded: false, established: false });
      expect((await joinGroup(fresh, groupId)).status).toBe(200);
      await setGroupModeration(groupId, { joinCooldownSeconds: 0, rateLimitMessages: 2 });
      const sFresh = await connectGroup(fresh, groupId, { watch: channelId });
      expect(await sendGroupText(sFresh.socket, channelId, "new member one")).toMatchObject({
        ok: true,
      });
      const second = await sendGroupText(sFresh.socket, channelId, "new member two");
      expect(second).toMatchObject({ ok: false, error: "RATE_LIMITED" });
      expect(second.retryAfterSeconds).toBeGreaterThanOrEqual(9);
      sFresh.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "staff 豁免桶：owner 10 秒内连发超过容量全部放行，不因桶为负撞 CHECK 回 INTERNAL_ERROR（SIGLA-2331）",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { channelId, sa, sb } = await connectedPair(owner, member);
      for (let index = 1; index <= 7; index += 1)
        expect(await sendGroupText(sa, channelId, `owner ${index}`)).toMatchObject({ ok: true });
      sa.close();
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("R4 慢速模式", () => {
  it(
    "自动群默认频道慢速 5 秒：第二条被拒 SLOW_MODE 并带剩余秒数；staff 不受限",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const admin = await groupUser();
      const { groupId, defaultChannelId: channelId } = await createGroup(owner);
      await joinGroup(member, groupId);
      // 自动群默认频道慢速 5 秒（ADR-0282 §2）；自建群默认不开，这里直接改成 5 秒。
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        state.storage.sql.exec("UPDATE group_channels SET slow_mode_seconds = 5");
      });
      const sMember = await connectGroup(member, groupId, { watch: channelId });
      expect(await sendGroupText(sMember.socket, channelId, "one")).toMatchObject({ ok: true });
      const slow = await sendGroupText(sMember.socket, channelId, "two");
      expect(slow).toMatchObject({ ok: false, error: "SLOW_MODE" });
      expect(slow.retryAfterSeconds).toBeGreaterThanOrEqual(4);
      expect(slow.retryAfterSeconds).toBeLessThanOrEqual(5);

      // staff 豁免：直接把 admin 设成 admin 角色（角色任命归后续票，这里只测豁免）。
      await joinGroup(admin, groupId);
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        state.storage.sql.exec(
          "UPDATE group_members SET role = 'admin' WHERE user_id = ?",
          admin.userId,
        );
      });
      const sAdmin = await connectGroup(admin, groupId, { watch: channelId });
      expect(await sendGroupText(sAdmin.socket, channelId, "one")).toMatchObject({ ok: true });
      expect(await sendGroupText(sAdmin.socket, channelId, "two")).toMatchObject({ ok: true });
      sMember.socket.close();
      sAdmin.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("R5 重复正文", () => {
  it(
    "60 秒内发同样的归一化正文被拒 DUPLICATE 并带剩余秒数；大小写 / 空白归一化后算同一条",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { channelId, sb } = await connectedPair(owner, member);
      expect(await sendGroupText(sb, channelId, "Hello  traders")).toMatchObject({ ok: true });
      const duplicate = await sendGroupText(sb, channelId, "  hello TRADERS ");
      expect(duplicate).toMatchObject({ ok: false, error: "DUPLICATE" });
      expect(duplicate.retryAfterSeconds).toBeGreaterThanOrEqual(59);
      expect(duplicate.retryAfterSeconds).toBeLessThanOrEqual(60);
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("R6 密钥", () => {
  it(
    "助记词强证据被拒 SECRET_DETECTED，不落库也不广播",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      const phrase =
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
      const rejected = await sendGroupText(sb, channelId, phrase);
      expect(rejected).toMatchObject({ ok: false, error: "SECRET_DETECTED" });
      expect(await historyPage(owner, groupId, channelId)).toMatchObject({ messages: [] });
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("R11 媒体档：新成员不能发图", () => {
  it(
    "新成员领图片票据被拒 MEDIA_NOT_ALLOWED；普通成员照常",
    async () => {
      const owner = await groupUser();
      const fresh = await groupUser({ traded: false, established: false });
      const standard = await groupUser({ traded: false });
      const { groupId, defaultChannelId } = await createGroup(owner);
      await joinGroup(fresh, groupId);
      await joinGroup(standard, groupId);
      const rejected = await uploadGroupImageRaw(fresh, groupId, defaultChannelId);
      expect(rejected.status).toBe(403);
      await expect(rejected.json()).resolves.toEqual({ error: "MEDIA_NOT_ALLOWED" });
      expect((await uploadGroupImageRaw(standard, groupId, defaultChannelId)).status).toBe(200);
    },
    TIMEOUT_MS,
  );
});

describe("社区规则同意与社交撤权", () => {
  it(
    "未同意社区规则的成员能加入能读，但发言被拒 TERMS_REQUIRED；群视图告诉壳要弹同意",
    async () => {
      const owner = await groupUser();
      const member = await groupUser({ termsAccepted: false });
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      expect(await sendGroupText(sb, channelId, "hello")).toMatchObject({
        ok: false,
        error: "TERMS_REQUIRED",
      });
      expect((await groupView(member, groupId)).termsAccepted).toBe(false);
      expect((await groupView(owner, groupId)).termsAccepted).toBe(true);
      sb.close();
    },
    TIMEOUT_MS,
  );

  it(
    "未同意社区规则不能建群（TERMS_REQUIRED）；社交撤权中不能建群 / 加入（SOCIAL_SUSPENDED）",
    async () => {
      const unnamedTerms = await groupUser({ termsAccepted: false });
      const created = await social("/groups", "POST", { name: "new room" }, unnamedTerms.token);
      expect(created.status).toBe(403);
      await expect(created.json()).resolves.toEqual({ error: "TERMS_REQUIRED" });

      const owner = await groupUser();
      const { groupId } = await createGroup(owner);
      const suspended = await groupUser();
      await env.SOCIAL_DB.prepare(
        `INSERT INTO social_settings (user_id, social_suspended_at, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET social_suspended_at = excluded.social_suspended_at`,
      )
        .bind(
          suspended.userId,
          new Date(clock.now()).toISOString(),
          new Date(clock.now()).toISOString(),
        )
        .run();
      const join = await joinGroup(suspended, groupId);
      expect(join.status).toBe(403);
      await expect(join.json()).resolves.toEqual({ error: "SOCIAL_SUSPENDED" });
      const create = await social("/groups", "POST", { name: "suspended room" }, suspended.token);
      expect(create.status).toBe(403);
      await expect(create.json()).resolves.toEqual({ error: "SOCIAL_SUSPENDED" });
    },
    TIMEOUT_MS,
  );
});

describe("AutoMod", () => {
  it(
    "1 分钟内被拒 5 次自动禁言 10 分钟：下一次发言回 TIMED_OUT 并带剩余秒数",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      expect(await sendGroupText(sb, channelId, "repeat me")).toMatchObject({ ok: true });
      for (let index = 1; index <= 5; index += 1) {
        const denied = await sendGroupText(sb, channelId, "repeat me");
        expect(denied).toMatchObject({ ok: false, error: "DUPLICATE" });
      }
      const muted = await sendGroupText(sb, channelId, "am I muted");
      expect(muted).toMatchObject({ ok: false, error: "TIMED_OUT" });
      expect(muted.retryAfterSeconds).toBeGreaterThanOrEqual(599);
      expect(muted.retryAfterSeconds).toBeLessThanOrEqual(600);
      expect((await memberRow(groupId, member.userId))?.timed_out_until).not.toBeNull();
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("信任档快照", () => {
  it(
    "24 小时有效：领票时过期才重算；新成员成交后刷新为可信，冷静期随之豁免",
    async () => {
      const owner = await groupUser();
      const member = await groupUser({ traded: false, established: false });
      const { groupId, defaultChannelId: channelId } = await createGroup(owner);
      await joinGroup(member, groupId);
      expect((await memberRow(groupId, member.userId))?.trust_tier).toBe("new");

      // 把快照改成 25 小时前，再领一次票（模拟次日重连）。
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        state.storage.sql.exec(
          "UPDATE group_members SET trust_tier_at = ? WHERE user_id = ?",
          new Date(clock.now() - 25 * 60 * 60_000).toISOString(),
          member.userId,
        );
      });
      // 这个账户现在有了成交（HL 只读事实）。
      const { markTraded } = await import("./testing/dmTestKit");
      markTraded(member);
      await claimTicket(member, groupId);
      expect((await memberRow(groupId, member.userId))?.trust_tier).toBe("verified");

      const socket = await connectGroup(member, groupId, { watch: channelId });
      expect(await sendGroupText(socket.socket, channelId, "verified now")).toMatchObject({
        ok: true,
      });
      socket.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("Analytics Engine", () => {
  it(
    "每条发送记规则号与耗时；被拒正文不进指标",
    async () => {
      const points: { blobs: string[]; doubles: number[] }[] = [];
      const sink = {
        writeDataPoint: (point: { blobs: string[]; doubles: number[] }) => points.push(point),
      };
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (instance) => {
        const target = instance as unknown as { env: object };
        target.env = { ...target.env, SOCIAL_METRICS: sink };
      });
      const body = "unique body 42";
      expect(await sendGroupText(sb, channelId, body)).toMatchObject({ ok: true });
      expect(await sendGroupText(sb, channelId, body)).toMatchObject({
        ok: false,
        error: "DUPLICATE",
      });
      expect(points).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ blobs: ["group_send_rule", "ok"] }),
          expect.objectContaining({ blobs: ["group_send_rule", "DUPLICATE"] }),
        ]),
      );
      for (const point of points) {
        expect(point.doubles[0]).toBeGreaterThanOrEqual(0);
        expect(JSON.stringify(point)).not.toContain(body);
      }
      sb.close();
    },
    TIMEOUT_MS,
  );
});
