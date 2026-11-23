/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营人员页照稿还原（SIGLA-2347，ADR-0283 §4 §6 §7）：写动作必填备注进 ops_audit.reason、绑定 / 解绑运营账号
// （409 OPERATOR_ACCOUNT_TAKEN）、停用时释放其认领的举报回队列、目录卡片三个角色都能读。只从 HTTP 与 D1 可观察面断言。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createGroup,
  groupUser,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
} from "../social/testing/groupTestKit";
import { resetUsers } from "../users/testing/pairingTestKit";
import { ops, seedOperator, setupOps, teardownOps } from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await setupOps();
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

interface OperatorBody {
  operator: {
    operatorId: string;
    personaUserId: string | null;
    status: string;
  };
}

async function auditOf(targetId: string) {
  const { results } = await env.USER_DB.prepare(
    "SELECT action, reason, detail_json FROM ops_audit WHERE target_id = ? ORDER BY created_at, audit_id",
  )
    .bind(targetId)
    .all<{ action: string; reason: string | null; detail_json: string }>();
  return results;
}

describe("运营人员写动作必填备注", () => {
  it(
    "加人 / 改角色缺 Note → 400 不落笔；带 Note 写进 ops_audit.reason",
    async () => {
      const admin = await seedOperator("access_admin");
      const reviewer = await seedOperator("reviewer");
      const missing = await ops(`/operators/${reviewer.operatorId}`, admin, {
        method: "PATCH",
        body: { role: "lead" },
      });
      expect(missing.status).toBe(400);
      const noNoteAdd = await ops("/operators", admin, {
        method: "POST",
        body: {
          email: "a@sigla.pro",
          displayName: "A",
          role: "reviewer",
        },
      });
      expect(noNoteAdd.status).toBe(400);
      expect(await auditOf(reviewer.operatorId)).toEqual([]);

      const changed = await ops(`/operators/${reviewer.operatorId}`, admin, {
        method: "PATCH",
        body: { role: "lead", note: "Covers weekends now." },
      });
      expect(changed.status).toBe(200);
      expect(await auditOf(reviewer.operatorId)).toEqual([
        expect.objectContaining({
          action: "operator.update",
          reason: "Covers weekends now.",
        }),
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "目录卡片：审核员与主管也能读名字 / 角色 / 状态，不带邮箱；完整目录仍只给权限管理员",
    async () => {
      const admin = await seedOperator("access_admin");
      const reviewer = await seedOperator("reviewer");
      const cards = await ops("/operator-cards", reviewer);
      expect(cards.status).toBe(200);
      const body = await cards.json<{ operators: Record<string, unknown>[] }>();
      expect(body.operators).toEqual(
        expect.arrayContaining([
          {
            operatorId: admin.operatorId,
            displayName: "access_admin",
            role: "access_admin",
            status: "active",
          },
        ]),
      );
      expect(body.operators.every((card) => !("email" in card))).toBe(true);
      const full = await ops("/operators", reviewer);
      expect(full.status).toBe(403);
      expect(await full.json()).toEqual({ error: "OPERATOR_FORBIDDEN" });
    },
    TIMEOUT_MS,
  );
});

describe("绑定 / 解绑运营账号", () => {
  it(
    "权限管理员能给自己绑；同一账号再绑给别人 → 409 OPERATOR_ACCOUNT_TAKEN 且不落笔；解绑后能绑给别人",
    async () => {
      const admin = await seedOperator("access_admin");
      const lead = await seedOperator("lead");
      const account = await groupUser();

      const own = await ops(`/operators/${admin.operatorId}/account`, admin, {
        method: "PUT",
        body: { user: account.userId, note: "My operator account." },
      });
      expect(own.status).toBe(200);
      expect((await own.json<OperatorBody>()).operator.personaUserId).toBe(account.userId);

      const taken = await ops(`/operators/${lead.operatorId}/account`, admin, {
        method: "PUT",
        body: { user: account.userId, note: "Reuse it." },
      });
      expect(taken.status).toBe(409);
      expect(await taken.json()).toEqual({ error: "OPERATOR_ACCOUNT_TAKEN" });
      expect(await auditOf(lead.operatorId)).toEqual([]);

      const again = await ops(`/operators/${admin.operatorId}/account`, admin, {
        method: "PUT",
        body: { user: (await groupUser()).userId, note: "Second one." },
      });
      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({ error: "OPERATOR_ACCOUNT_BOUND" });

      const unbound = await ops(`/operators/${admin.operatorId}/account`, admin, {
        method: "DELETE",
        body: { note: "Lost the device." },
      });
      expect(unbound.status).toBe(200);
      expect((await unbound.json<OperatorBody>()).operator.personaUserId).toBeNull();
      const moved = await ops(`/operators/${lead.operatorId}/account`, admin, {
        method: "PUT",
        body: { user: account.userId, note: "Lead posts in groups." },
      });
      expect(moved.status).toBe(200);

      expect(await auditOf(admin.operatorId)).toEqual([
        {
          action: "operator.account.bind",
          reason: "My operator account.",
          detail_json: JSON.stringify({
            personaUserId: { from: null, to: account.userId },
          }),
        },
        {
          action: "operator.account.unbind",
          reason: "Lost the device.",
          detail_json: JSON.stringify({
            personaUserId: { from: account.userId, to: null },
          }),
        },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "只有权限管理员能绑；账号不存在 404；没绑过的人解绑 409",
    async () => {
      const admin = await seedOperator("access_admin");
      const lead = await seedOperator("lead");
      const account = await groupUser();
      const byLead = await ops(`/operators/${lead.operatorId}/account`, lead, {
        method: "PUT",
        body: { user: account.userId, note: "Self service." },
      });
      expect(byLead.status).toBe(403);
      const nobody = await ops(`/operators/${lead.operatorId}/account`, admin, {
        method: "PUT",
        body: { user: "@nobody_here", note: "Typo." },
      });
      expect(nobody.status).toBe(404);
      expect(await nobody.json()).toEqual({ error: "USER_NOT_FOUND" });
      const notBound = await ops(`/operators/${lead.operatorId}/account`, admin, {
        method: "DELETE",
        body: { note: "Nothing there." },
      });
      expect(notBound.status).toBe(409);
      expect(await notBound.json()).toEqual({
        error: "OPERATOR_ACCOUNT_NOT_BOUND",
      });
    },
    TIMEOUT_MS,
  );
});

describe("停用运营人员释放认领", () => {
  it(
    "停用时他认领中的 open 举报回到队列，别人认领的不动；启用不放认领",
    async () => {
      const owner = await groupUser();
      const reporter = await groupUser();
      const targets = [await groupUser(), await groupUser()];
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(reporter, groupId)).status).toBe(200);
      const reportIds: string[] = [];
      for (const target of targets) {
        expect((await joinGroup(target, groupId)).status).toBe(200);
        const filed = await social(
          `/groups/${groupId}/users/${target.userId}/report`,
          "POST",
          { reason: "spam" },
          reporter.token,
        );
        expect(filed.status).toBe(201);
        reportIds.push((await filed.json<{ reportId: string }>()).reportId);
      }
      const [mine, theirs] = reportIds as [string, string];
      const admin = await seedOperator("access_admin");
      const leaving = await seedOperator("reviewer");
      const staying = await seedOperator("reviewer");
      expect((await ops(`/reports/${mine}/claim`, leaving, { method: "POST" })).status).toBe(200);
      expect((await ops(`/reports/${theirs}/claim`, staying, { method: "POST" })).status).toBe(200);

      const disabled = await ops(`/operators/${leaving.operatorId}`, admin, {
        method: "PATCH",
        body: { status: "disabled", note: "Left the company." },
      });
      expect(disabled.status).toBe(200);
      expect(await disabled.json()).toMatchObject({
        operator: { status: "disabled" },
        releasedClaims: 1,
      });
      const claims = await env.SOCIAL_DB.prepare(
        "SELECT report_id, claimed_by, status FROM content_reports ORDER BY report_id",
      ).all<{ report_id: string; claimed_by: string | null; status: string }>();
      expect(Object.fromEntries(claims.results.map((row) => [row.report_id, row]))).toEqual({
        [mine]: { report_id: mine, claimed_by: null, status: "open" },
        [theirs]: {
          report_id: theirs,
          claimed_by: staying.operatorId,
          status: "open",
        },
      });
      // 回到队列：别的审核员当场能认领。
      expect((await ops(`/reports/${mine}/claim`, staying, { method: "POST" })).status).toBe(200);

      const enabled = await ops(`/operators/${leaving.operatorId}`, admin, {
        method: "PATCH",
        body: { status: "active", note: "Came back." },
      });
      expect(await enabled.json()).toMatchObject({ releasedClaims: 0 });
    },
    TIMEOUT_MS,
  );
});
