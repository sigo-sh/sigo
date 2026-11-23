/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 发言者视图切入点（SIGLA-2295）：`GET /groups/:groupId/speakers` 只对「开启公开交易表现」的人回地址；
// 未开启 / 不存在 / 已注销的人只有 userId。经 Worker 入口，真 users 会话与 USER_DB。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { newUlid } from "@sigla/shared-kernel/server";
import type { GroupSpeakerResponse } from "@sigla/social/server";

import { call, clock, resetUsers } from "../users/testing/pairingTestKit";
import { clearPersonaCache } from "./operatorPersona";
import { dmUser, resetSocial, type DmUser } from "./testing/dmTestKit";
import {
  createGroup,
  flushGroupProjections,
  groupUser,
  joinGroup,
  resetGroups,
  social,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

async function speakers(
  viewer: DmUser,
  groupId: string,
  ids: readonly string[],
): Promise<{ status: number; body?: GroupSpeakerResponse }> {
  const response = await social(
    `/groups/${groupId}/speakers?ids=${ids.map(encodeURIComponent).join(",")}`,
    "GET",
    undefined,
    viewer.token,
  );
  return response.status === 200
    ? { status: response.status, body: await response.json<GroupSpeakerResponse>() }
    : { status: response.status };
}

describe("群发言者视图（SIGLA-2295）", () => {
  beforeEach(async () => {
    await resetUsers();
    await resetSocial();
    await resetGroups();
  });

  // 本文件会改「公开交易表现」开关（写 user_settings）；resetUsers 不删这张表，留下它会让下一次删 users 撞外键。
  afterEach(async () => {
    try {
      await env.USER_DB.prepare("DELETE FROM user_settings").run();
    } catch {
      // 首个用例前迁移还没跑：表不存在就不用清。
    }
  });

  it(
    "只对开启公开交易表现的人带地址；其余人只有 userId；未知 id 不泄露",
    async () => {
      const owner = await groupUser();
      const peer = await groupUser();
      const { groupId } = await createGroup(owner, "Alpha traders");
      await joinGroup(peer, groupId);
      await flushGroupProjections(groupId);

      const both = await speakers(owner, groupId, [peer.userId, owner.userId, "nobody_here"]);
      expect(both.status).toBe(200);
      expect(both.body?.speakers).toEqual([
        { userId: peer.userId, role: "member", operator: false, address: peer.walletAddress },
        { userId: owner.userId, role: "owner", operator: false, address: owner.walletAddress },
        { userId: "nobody_here", role: null, operator: false },
      ]);

      // 关掉公开交易表现：地址立刻消失（显示时现读，不是发送时快照）。
      const off = await call("/me", "PATCH", { showTradingStats: false }, peer.token);
      expect(off.status).toBe(200);
      const after = await speakers(owner, groupId, [peer.userId, owner.userId]);
      expect(after.body?.speakers).toEqual([
        { userId: peer.userId, role: "member", operator: false },
        { userId: owner.userId, role: "owner", operator: false, address: owner.walletAddress },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "重复 id 去重且保持入参顺序；超过上限 400",
    async () => {
      const owner = await groupUser();
      const peer = await groupUser();
      const { groupId } = await createGroup(owner, "Alpha traders");
      await joinGroup(peer, groupId);
      const deduped = await speakers(owner, groupId, [peer.userId, owner.userId, peer.userId]);
      expect(deduped.body?.speakers.map((row) => row.userId)).toEqual([peer.userId, owner.userId]);
      const tooMany = await speakers(
        owner,
        groupId,
        Array.from({ length: 51 }, (_, index) => `user_${index}`),
      );
      expect(tooMany.status).toBe(400);
    },
    TIMEOUT_MS,
  );

  it(
    "不是群成员也能读公开群的发言者地址（与访客读群页同权）",
    async () => {
      const owner = await groupUser();
      const visitor = await dmUser();
      const { groupId } = await createGroup(owner, "Alpha traders");
      const result = await speakers(visitor, groupId, [owner.userId]);
      expect(result.body?.speakers).toEqual([
        { userId: owner.userId, role: null, operator: false, address: owner.walletAddress },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "运营角色由服务端下发（SIGLA-2329）：绑定 active 运营人员的账号 operator = true，停用后 false",
    async () => {
      const owner = await groupUser();
      const ops = await groupUser();
      const { groupId } = await createGroup(owner, "Alpha traders");
      await joinGroup(ops, groupId);
      await flushGroupProjections(groupId);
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
          ops.userId,
          at,
          at,
        )
        .run();
      await clearPersonaCache(ops.userId);
      const on = await speakers(owner, groupId, [ops.userId, owner.userId]);
      expect(on.body?.speakers.map((row) => [row.userId, row.role, row.operator])).toEqual([
        [ops.userId, "member", true],
        [owner.userId, "owner", false],
      ]);
      await env.USER_DB.prepare("UPDATE operators SET status = 'disabled' WHERE operator_id = ?")
        .bind(operatorId)
        .run();
      await clearPersonaCache(ops.userId);
      const off = await speakers(owner, groupId, [ops.userId]);
      expect(off.body?.speakers[0]?.operator).toBe(false);
    },
    TIMEOUT_MS,
  );
});
