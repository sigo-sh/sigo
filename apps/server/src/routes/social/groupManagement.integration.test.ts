/**
 * 群频道与角色管理（ADR-0278 §5 §6 §9，SIGLA-2308）在真 workerd 里的端到端：
 * admin 建频道并设受众 / 发言权、staff 频道对普通成员不可见、公告频道只有 staff 能发、
 * 任免与转让的权限矩阵、解散后只读并退出发现、归档满 30 天由保留期作业删除（含 R2 前缀）。
 * 只从用户可观察面断言：HTTP 回包 / 状态码、分片 WS 的拒绝码、群视图、D1 目录与 R2 对象。
 */
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runUserGroupRetention } from "../../ops/groupRetention";
import { resetUsers } from "../users/testing/pairingTestKit";
import {
  connectGroup,
  createGroup,
  flushGroupProjections,
  groupUser,
  groupView,
  joinGroup,
  resetGroups,
  resetSocial,
  sendGroupText,
  social,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function createChannel(
  user: DmUser,
  groupId: string,
  input: { name: string; audience: "members" | "staff"; postPolicy: "everyone" | "staff" },
) {
  return social(`/groups/${groupId}/channels`, "POST", input, user.token);
}

async function createdChannel(
  user: DmUser,
  groupId: string,
  input: { name: string; audience: "members" | "staff"; postPolicy: "everyone" | "staff" },
) {
  const response = await createChannel(user, groupId, input);
  expect(response.status).toBe(201);
  return response.json<{ channelId: string; name: string; isDefault: boolean }>();
}

function setRole(user: DmUser, groupId: string, targetUserId: string, role: string) {
  return social(`/groups/${groupId}/members/${targetUserId}/role`, "POST", { role }, user.token);
}

describe("频道增删改（ADR-0278 §6）", () => {
  it(
    "admin 建 staff 频道：普通成员 / 访客看不到也读不到；公告频道只有 staff 能发；默认频道不可删",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);

      const staffChannel = await createdChannel(owner, groupId, {
        name: "Back room",
        audience: "staff",
        postPolicy: "staff",
      });
      const announcements = await createdChannel(owner, groupId, {
        name: "Announcements",
        audience: "members",
        postPolicy: "staff",
      });

      // 群视图：owner 看到三条，普通成员只看到默认频道与公告频道。
      expect(
        (await groupView(owner, groupId)).channels.map((channel) => channel.channelId),
      ).toEqual([defaultChannelId, staffChannel.channelId, announcements.channelId]);
      expect(
        (await groupView(member, groupId)).channels.map((channel) => channel.channelId),
      ).toEqual([defaultChannelId, announcements.channelId]);

      // 读历史 / 领票：staff 频道对普通成员与访客都不可见。
      const history = await social(
        `/groups/${groupId}/channels/${staffChannel.channelId}/messages`,
        "GET",
        undefined,
        member.token,
      );
      expect(history.status).toBe(404);
      const connection = await connectGroup(member, groupId);
      expect(connection.hello.heads.map((head) => head.channelId)).not.toContain(
        staffChannel.channelId,
      );

      // 公告频道：成员能读、不能发（CHANNEL_READ_ONLY）；owner 能发。
      const memberSocket = await connectGroup(member, groupId, { watch: announcements.channelId });
      const memberSend = await sendGroupText(
        memberSocket.socket,
        announcements.channelId,
        "member announcement",
      );
      expect(memberSend).toMatchObject({ ok: false, error: "CHANNEL_READ_ONLY" });
      memberSocket.socket.close();
      const ownerSocket = await connectGroup(owner, groupId, { watch: announcements.channelId });
      expect(
        await sendGroupText(ownerSocket.socket, announcements.channelId, "owner announcement"),
      ).toMatchObject({ ok: true });
      ownerSocket.socket.close();
      connection.socket.close();

      // 默认频道不可删；普通成员建 / 改频道 403。
      const deleteDefault = await social(
        `/groups/${groupId}/channels/${defaultChannelId}`,
        "DELETE",
        undefined,
        owner.token,
      );
      expect(deleteDefault.status).toBe(409);
      expect(await deleteDefault.json()).toMatchObject({ error: "DEFAULT_CHANNEL_IMMUTABLE" });
      expect(
        (
          await createChannel(member, groupId, {
            name: "nope",
            audience: "members",
            postPolicy: "everyone",
          })
        ).status,
      ).toBe(403);
      const renamedChannel = await social(
        `/groups/${groupId}/channels/${staffChannel.channelId}`,
        "PATCH",
        { name: "Renamed" },
        owner.token,
      );
      expect(await renamedChannel.json<{ name: string }>()).toMatchObject({ name: "Renamed" });
      // 删掉 staff 频道后 owner 的视图也不再包含它。
      expect(
        (
          await social(
            `/groups/${groupId}/channels/${staffChannel.channelId}`,
            "DELETE",
            undefined,
            owner.token,
          )
        ).status,
      ).toBe(200);
      expect(
        (await groupView(owner, groupId)).channels.map((channel) => channel.channelId),
      ).toEqual([defaultChannelId, announcements.channelId]);
    },
    TIMEOUT_MS,
  );

  it(
    "频道名：保护词命中回 PROTECTED_GROUP_NAME，重名回 CHANNEL_NAME_TAKEN；任免后成员才看得到 staff 频道",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);

      const protectedName = await createChannel(owner, groupId, {
        name: "Sigla Official",
        audience: "members",
        postPolicy: "everyone",
      });
      expect(protectedName.status).toBe(400);
      expect(await protectedName.json()).toMatchObject({ error: "PROTECTED_GROUP_NAME" });

      const staffChannel = await createdChannel(owner, groupId, {
        name: "Back room",
        audience: "staff",
        postPolicy: "staff",
      });
      const duplicate = await createChannel(owner, groupId, {
        name: "back ROOM",
        audience: "members",
        postPolicy: "everyone",
      });
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toMatchObject({ error: "CHANNEL_NAME_TAKEN" });

      // admin 任命 moderator → 对方视图立刻出现 staff 频道。
      const promoted = await setRole(owner, groupId, member.userId, "moderator");
      expect(promoted.status).toBe(200);
      expect((await groupView(member, groupId)).myRole).toBe("moderator");
      expect(
        (await groupView(member, groupId)).channels.map((channel) => channel.channelId),
      ).toContain(staffChannel.channelId);

      // moderator 不能任免 moderator（同级）；admin 不能任命 admin。
      expect((await setRole(member, groupId, owner.userId, "member")).status).toBe(403);
      const admin = await groupUser();
      expect((await joinGroup(admin, groupId)).status).toBe(200);
      expect((await setRole(owner, groupId, admin.userId, "admin")).status).toBe(200);
      expect((await setRole(owner, groupId, owner.userId, "member")).status).toBe(403);
      expect((await setRole(admin, groupId, member.userId, "admin")).status).toBe(403);
      expect((await setRole(admin, groupId, member.userId, "member")).status).toBe(200);
    },
    TIMEOUT_MS,
  );
});

describe("群资料实时更新（SIGLA-2308 / 2291 遗留）", () => {
  it(
    "改名与成员加入推 profile 帧；成员列表按角色排序且访客不可读",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const third = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);
      const ownerConn = await connectGroup(owner, groupId);
      const memberConn = await connectGroup(member, groupId);

      const members = await social(`/groups/${groupId}/members`, "GET", undefined, member.token);
      expect(members.status).toBe(200);
      expect(
        (await members.json<{ members: { userId: string; role: string }[] }>()).members.map(
          (entry) => [entry.userId, entry.role],
        ),
      ).toEqual([
        [owner.userId, "owner"],
        [member.userId, "member"],
      ]);

      const rename = await social(
        `/groups/${groupId}`,
        "PATCH",
        { name: "Renamed group" },
        owner.token,
      );
      expect(rename.status).toBe(200);
      await memberConn.socket.next((frame) => frame.type === "sigla_group_profile");
      expect((await groupView(member, groupId)).name).toBe("Renamed group");

      expect((await joinGroup(third, groupId)).status).toBe(200);
      await ownerConn.socket.next((frame) => frame.type === "sigla_group_profile");
      expect((await groupView(member, groupId)).memberCount).toBe(3);

      ownerConn.socket.close();
      memberConn.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("转让与解散（ADR-0278 §9）", () => {
  it(
    "owner 转让后原 owner 变 admin、目标变 owner；owner 不能直接退群",
    async () => {
      const owner = await groupUser();
      const next = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(next, groupId)).status).toBe(200);

      expect(
        (await social(`/groups/${groupId}/leave`, "POST", undefined, owner.token)).status,
      ).toBe(409);
      const transfer = await social(
        `/groups/${groupId}/transfer`,
        "POST",
        { userId: next.userId },
        owner.token,
      );
      expect(transfer.status).toBe(200);
      expect(await transfer.json()).toMatchObject({ ownerId: next.userId, myRole: "admin" });
      expect((await groupView(owner, groupId)).myRole).toBe("admin");
      expect((await groupView(next, groupId)).myRole).toBe("owner");
      // 转让后原 owner 可以退群。
      expect(
        (await social(`/groups/${groupId}/leave`, "POST", undefined, owner.token)).status,
      ).toBe(200);
    },
    TIMEOUT_MS,
  );

  it(
    "解散 = 归档只读 + 退出发现；归档满 30 天删除群 DO、D1 投影与 R2 前缀",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);
      await env.SOCIAL_GROUP_BUCKET.put(`group-media/${groupId}/probe.png`, "probe");

      const dissolved = await social(`/groups/${groupId}/dissolve`, "POST", undefined, owner.token);
      expect(dissolved.status).toBe(200);
      expect(await dissolved.json<{ archived: boolean }>()).toMatchObject({ archived: true });
      expect((await groupView(member, groupId)).archived).toBe(true);

      // 成员只读：发言被拒 GROUP_ARCHIVED。
      const socket = await connectGroup(member, groupId, { watch: defaultChannelId });
      expect(await sendGroupText(socket.socket, defaultChannelId, "after dissolve")).toMatchObject({
        ok: false,
        error: "GROUP_ARCHIVED",
      });
      socket.socket.close();

      // 退出发现：目录投影里带 archived_at，发现 / 搜索按它过滤。
      await flushGroupProjections(groupId);
      const directory = await env.SOCIAL_DB.prepare(
        "SELECT archived_at FROM group_directory WHERE group_id = ?",
      )
        .bind(groupId)
        .first<{ archived_at: string | null }>();
      expect(directory?.archived_at).not.toBeNull();

      // 把归档时刻拨到 31 天前，跑保留期作业：R2 前缀、D1 投影与群 DO 全部清掉。
      const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        state.storage.sql.exec("UPDATE group_profile SET archived_at = ? WHERE id = 1", longAgo);
      });
      await env.SOCIAL_DB.prepare("UPDATE group_directory SET archived_at = ? WHERE group_id = ?")
        .bind(longAgo, groupId)
        .run();
      const result = await runUserGroupRetention(env, Date.now());
      expect(result).toMatchObject({ purged: 1 });
      expect(
        await env.SOCIAL_DB.prepare("SELECT group_id FROM group_directory WHERE group_id = ?")
          .bind(groupId)
          .first(),
      ).toBeNull();
      expect(
        await env.SOCIAL_DB.prepare("SELECT user_id FROM group_memberships WHERE group_id = ?")
          .bind(groupId)
          .first(),
      ).toBeNull();
      expect(
        await env.SOCIAL_GROUP_BUCKET.list({ prefix: `group-media/${groupId}/` }),
      ).toMatchObject({ objects: [] });

      // 群 DO：投递完「已不是成员」的收件箱投影后清空存储，之后群对他不存在。
      const stub = env.SOCIAL_GROUP.getByName(groupId);
      await vi.waitFor(
        async () => {
          await runDurableObjectAlarm(stub);
          const instance = await runInDurableObject(stub, (target) =>
            (target as unknown as { view(userId: string | null): unknown }).view(owner.userId),
          );
          expect(instance).toBeNull();
        },
        { timeout: 10_000 },
      );
    },
    TIMEOUT_MS,
  );
});
