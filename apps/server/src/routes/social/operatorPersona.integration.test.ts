/**
 * 运营账号在群内以运营身份出场（ADR-0283 §6，SIGLA-2312）在真 workerd 里的端到端：
 * 按 userId 现查运营人员目录（未绑定 / 已停用 = 普通成员），群 DO 按运营列放行并审计 `operatorId` + `via: 'persona'`；
 * 自动群 / 官方群的 `@全体` 只许运营账号。
 */
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { newUlid } from "@sigla/shared-kernel/server";
import type { GroupMessageView } from "@sigla/social/server";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import { clearPersonaCache } from "./operatorPersona";
import {
  connectGroup,
  createGroup,
  groupUser,
  joinGroup,
  relaxGroupRules,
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

/** 把自建群改成「自动群 / 官方群」形态：`@全体` 从此只许运营。 */
async function markOfficialAutoGroup(groupId: string): Promise<void> {
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    state.storage.sql.exec(
      "UPDATE group_profile SET origin = 'asset', official = 1, group_key = 'asset:BTC', owner_id = NULL",
    );
  });
}

async function bindPersona(user: DmUser): Promise<string> {
  const operatorId = newUlid();
  const at = new Date(clock.now()).toISOString();
  await env.USER_DB.prepare(
    `INSERT INTO operators(operator_id,email,display_name,role,status,persona_user_id,created_at,updated_at)
     VALUES (?,?,?,?,'active',?,?,?)`,
  )
    .bind(
      operatorId,
      `ops-${operatorId.slice(-8).toLowerCase()}@sigla.pro`,
      "Ops",
      "reviewer",
      user.userId,
      at,
      at,
    )
    .run();
  await clearPersonaCache(user.userId);
  return operatorId;
}

async function setOperatorStatus(
  operatorId: string,
  userId: string,
  status: "active" | "disabled",
) {
  await env.USER_DB.prepare("UPDATE operators SET status = ? WHERE operator_id = ?")
    .bind(status, operatorId)
    .run();
  // 60 秒缓存是生产语义；测试直接清掉，断言的是「停用后立刻失权」这一侧的上界。
  await clearPersonaCache(userId);
}

function mentionAll(body: string) {
  return [{ kind: "all" as const, start: 0, end: body.length }];
}

async function moderationAudit(owner: DmUser, groupId: string) {
  const response = await social(
    `/groups/${groupId}/moderation/audit`,
    "GET",
    undefined,
    owner.token,
  );
  expect(response.status).toBe(200);
  return (await response.json<{ audit: readonly Record<string, unknown>[] }>()).audit;
}

function moderateMessage(user: DmUser, groupId: string, channelId: string, seq: number) {
  return social(
    `/groups/${groupId}/moderation/messages/${channelId}/${seq}`,
    "POST",
    { action: "remove", reason: "spam" },
    user.token,
  );
}

describe("运营账号（persona）", () => {
  it(
    "未绑定 = 普通成员；绑定后可在自动群删别人的消息与 @全体，审计记 operatorId + via persona；停用后失权",
    async () => {
      const owner = await groupUser();
      const persona = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      await joinGroup(persona, groupId);
      await relaxGroupRules(groupId);
      await markOfficialAutoGroup(groupId);

      const ownerSocket = await connectGroup(owner, groupId, { watch: defaultChannelId });
      const personaSocket = await connectGroup(persona, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(ownerSocket.socket, defaultChannelId, "hello from owner");
      expect(sent.ok).toBe(true);
      const targetSeq = (sent.result as { message: GroupMessageView }).message.seq;

      // 未绑定：普通 member 不能 @全体，也不能删别人的消息。
      const before = await social(`/groups/${groupId}`, "GET", undefined, persona.token);
      expect(await before.json()).toMatchObject({ canMentionAll: false, canModerate: false });
      expect(
        await sendGroupText(
          personaSocket.socket,
          defaultChannelId,
          "@all hi",
          undefined,
          undefined,
          mentionAll("@all"),
        ),
      ).toMatchObject({ ok: false, error: "MENTION_ALL_FORBIDDEN" });
      expect(await moderateMessage(persona, groupId, defaultChannelId, targetSeq)).toMatchObject({
        status: 403,
      });

      // 绑定运营账号：重连后领票时会被标成运营候选（同一连接不回溯改身份）。
      const operatorId = await bindPersona(persona);
      personaSocket.socket.close();
      const personaBound = await connectGroup(persona, groupId, { watch: defaultChannelId });
      const view = await social(`/groups/${groupId}`, "GET", undefined, persona.token);
      expect(await view.json()).toMatchObject({ canMentionAll: true, canModerate: true });

      const mentioned = await sendGroupText(
        personaBound.socket,
        defaultChannelId,
        "@all hi",
        undefined,
        undefined,
        mentionAll("@all"),
      );
      expect(mentioned).toMatchObject({ ok: true });
      expect((mentioned.result as { message: GroupMessageView }).message.mentions).toEqual(
        mentionAll("@all"),
      );

      const removed = await moderateMessage(persona, groupId, defaultChannelId, targetSeq);
      expect(removed.status).toBe(200);
      const audit = await moderationAudit(owner, groupId);
      expect(audit[0]).toMatchObject({
        action: "message_remove",
        actorKind: "operator",
        actorId: persona.userId,
        operatorId,
        via: "persona",
        targetUserId: owner.userId,
      });

      // 停用：60 秒缓存清掉后立刻降级为普通成员。
      await setOperatorStatus(operatorId, persona.userId, "disabled");
      expect(
        await sendGroupText(
          personaBound.socket,
          defaultChannelId,
          "@all again",
          undefined,
          undefined,
          mentionAll("@all"),
        ),
      ).toMatchObject({ ok: false, error: "MENTION_ALL_FORBIDDEN" });
      const ownerAgain = await sendGroupText(ownerSocket.socket, defaultChannelId, "after disable");
      expect(ownerAgain.ok).toBe(true);
      const anotherSeq = (ownerAgain.result as { message: GroupMessageView }).message.seq;
      expect(await moderateMessage(persona, groupId, defaultChannelId, anotherSeq)).toMatchObject({
        status: 403,
      });

      personaBound.socket.close();
      ownerSocket.socket.close();
    },
    TIMEOUT_MS,
  );
});
