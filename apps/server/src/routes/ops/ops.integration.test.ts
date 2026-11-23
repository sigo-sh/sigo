/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营台骨架（SIG-261，ADR-0369 §3 / §4）：真 workerd + 真 USER_DB，夹具直写目录与会话行。
// 断言运营台可观察的行为：主机名门、会话门（过期 / 停用 / 跨站）、角色边界、目录不变量与审计查询。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createD1OperatorDirectory } from "@sigla/users/server";

import { resetSocial } from "../social/testing/groupTestKit";
import { clock, resetUsers, runtime } from "../users/testing/pairingTestKit";
import {
  ops,
  PUBLIC_HOST,
  seedOperator,
  seedSession,
  setupOps,
  teardownOps,
  type TestOperator,
} from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  // 停用运营人员会去 SOCIAL_DB 放认领（SIGLA-2347）：社交库要有表。
  await resetSocial();
  await setupOps();
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

async function body<T>(response: Response): Promise<T> {
  return response.json<T>();
}

describe("鉴权门", () => {
  it(
    "公共 API 主机上运营路由不存在（404），运营台主机名之外一律打不开",
    async () => {
      const admin = await seedOperator("access_admin");
      const response = await ops("/me", admin, { host: PUBLIC_HOST });
      expect(response.status).toBe(404);
      expect(await body(response)).toEqual({ error: "not found" });
    },
    TIMEOUT_MS,
  );

  it(
    "没有会话 cookie → 401",
    async () => {
      const me = await ops("/me", null);
      expect(me.status).toBe(401);
      expect(await body(me)).toEqual({ error: "UNAUTHORIZED" });
      // 业务路由同样在门口被拦（不是先 404 / 先查库）。
      expect((await ops("/reports", null)).status).toBe(401);
      expect((await ops("/operators", null)).status).toBe(401);
    },
    TIMEOUT_MS,
  );

  it(
    "未知 / 伪造 token → 401，不回退到任何其它凭据",
    async () => {
      // 形状合法（43 位 base64url）但库里没有这行。
      expect((await ops("/me", { sessionToken: "A".repeat(43) })).status).toBe(401);
      // 带 Authorization 也不能替代会话（本门不认 bearer）。
      const withBearer = await ops("/me", null, {
        headers: { Authorization: `Bearer ${"A".repeat(43)}` },
      });
      expect(withBearer.status).toBe(401);
      expect(await body(withBearer)).toEqual({ error: "UNAUTHORIZED" });
      // 会话只认自己的那一行：两个人都能用自己的 token 进门。
      const admin = await seedOperator("access_admin");
      const reviewer = await seedOperator("reviewer");
      expect((await ops("/me", admin)).status).toBe(200);
      expect((await ops("/me", reviewer)).status).toBe(200);
    },
    TIMEOUT_MS,
  );

  it(
    "过期会话 → 401，并顺手删掉该行",
    async () => {
      const reviewer = await seedOperator("reviewer");
      const now = clock.now();
      const expired = await seedSession(reviewer.operatorId, {
        createdAtMs: now - 13 * 60 * 60 * 1000,
        expiresAtMs: now - 60 * 60 * 1000,
      });
      const response = await ops("/me", { sessionToken: expired });
      expect(response.status).toBe(401);
      expect(await body(response)).toEqual({ error: "UNAUTHORIZED" });
      const row = await env.USER_DB.prepare(
        "SELECT COUNT(*) AS n FROM ops_sessions WHERE operator_id=?",
      )
        .bind(reviewer.operatorId)
        .first<{ n: number }>();
      // seedOperator 签的那条仍在；过期这条已被清掉。
      expect(row?.n).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "会话有效但目录里已停用 → 403",
    async () => {
      const disabled = await seedOperator("lead", "disabled");
      const response = await ops("/me", disabled);
      expect(response.status).toBe(403);
      expect(await body(response)).toEqual({ error: "OPERATOR_DENIED" });
    },
    TIMEOUT_MS,
  );

  it(
    "单因子会话打业务 API → 403 TOTP_ENROLLMENT_REQUIRED，/auth/* 仍可打",
    async () => {
      const reviewer = await seedOperator("reviewer");
      const singleFactor = await seedSession(reviewer.operatorId, { secondFactor: false });

      for (const path of ["/me", "/reports", "/appeals", "/operators"]) {
        const blocked = await ops(path, { sessionToken: singleFactor });
        expect(blocked.status).toBe(403);
        expect(await body(blocked)).toEqual({ error: "TOTP_ENROLLMENT_REQUIRED" });
      }
      // 认证端点不走会话门：还能查身份 / 登出（壳据 auth/me 的 totpEnrolled 强制去 /enroll）。
      const me = await ops("/auth/me", { sessionToken: singleFactor });
      expect(me.status).toBe(200);
      expect(await body(me)).toMatchObject({ totpEnrolled: false });
    },
    TIMEOUT_MS,
  );

  it(
    "停用当场失权：同一个会话先 200，目录置 disabled 后立刻 403（不缓存）",
    async () => {
      const reviewer = await seedOperator("reviewer");
      expect((await ops("/me", reviewer)).status).toBe(200);
      await env.USER_DB.prepare("UPDATE operators SET status='disabled' WHERE operator_id=?")
        .bind(reviewer.operatorId)
        .run();
      expect((await ops("/me", reviewer)).status).toBe(403);
    },
    TIMEOUT_MS,
  );

  it(
    "非 GET 的跨站 Origin → 403；同源 Origin 放行",
    async () => {
      const admin = await seedOperator("access_admin");
      const crossSite = await ops("/operators", admin, {
        method: "POST",
        origin: "https://evil.example",
        body: {
          email: "csrf@sigla.pro",
          displayName: "CSRF",
          role: "reviewer",
          note: "Cross-site attempt.",
        },
      });
      expect(crossSite.status).toBe(403);
      expect(await body(crossSite)).toEqual({ error: "CSRF_ORIGIN_MISMATCH" });

      const noOrigin = await ops("/operators", admin, {
        method: "POST",
        origin: null,
        body: {
          email: "csrf@sigla.pro",
          displayName: "CSRF",
          role: "reviewer",
          note: "No origin.",
        },
      });
      expect(noOrigin.status).toBe(403);

      // 默认 fixture 带 `https://ops.sigla.test`，同源放行。
      const sameOrigin = await ops("/operators", admin, {
        method: "POST",
        body: {
          email: "csrf@sigla.pro",
          displayName: "CSRF",
          role: "reviewer",
          note: "Same origin.",
        },
      });
      expect(sameOrigin.status).toBe(201);
    },
    TIMEOUT_MS,
  );

  it(
    "本地开发：OPS_HOSTNAME=localhost 期望 http（页面端口 :7300 不钉），https 不放行",
    async () => {
      const admin = await seedOperator("access_admin");
      Object.assign(runtime, { OPS_HOSTNAME: "localhost" });
      const input = {
        email: "local@sigla.pro",
        displayName: "Local",
        role: "reviewer",
        note: "Local dev write.",
      };
      const localHttp = await ops("/operators", admin, {
        method: "POST",
        host: "localhost",
        origin: "http://localhost:7300",
        body: input,
      });
      expect(localHttp.status).toBe(201);

      const localHttps = await ops("/operators", admin, {
        method: "POST",
        host: "localhost",
        origin: "https://localhost:7300",
        body: { ...input, email: "local-https@sigla.pro" },
      });
      expect(localHttps.status).toBe(403);
      expect(await body(localHttps)).toEqual({ error: "CSRF_ORIGIN_MISMATCH" });
    },
    TIMEOUT_MS,
  );

  it(
    "未绑 USER_DB → 503（fail closed）",
    async () => {
      const admin = await seedOperator("access_admin");
      Object.assign(runtime, { USER_DB: undefined });
      expect((await ops("/me", admin)).status).toBe(503);
    },
    TIMEOUT_MS,
  );

  it(
    "合法会话 + active 运营人员 → 拿到自己的目录条目",
    async () => {
      const reviewer = await seedOperator("reviewer");
      const response = await ops("/me", reviewer);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await body(response)).toMatchObject({
        operator: { operatorId: reviewer.operatorId, role: "reviewer", status: "active" },
      });
    },
    TIMEOUT_MS,
  );
});

interface OperatorWire {
  operatorId: string;
  role: string;
  status: string;
  createdBy: string | null;
}

async function addOperator(as: TestOperator, input: Record<string, unknown>) {
  return ops("/operators", as, {
    method: "POST",
    body: {
      email: "new@sigla.pro",
      displayName: "New Operator",
      role: "reviewer",
      note: "Joined the trust and safety team.",
      ...input,
    },
  });
}

describe("运营人员管理与角色边界", () => {
  it(
    "只有权限管理员能看目录、加人、改人；审核员与主管 403",
    async () => {
      const admin = await seedOperator("access_admin");
      for (const role of ["reviewer", "lead"] as const) {
        const caller = await seedOperator(role);
        expect((await ops("/operators", caller)).status).toBe(403);
        expect((await addOperator(caller, {})).status).toBe(403);
        const patch = await ops(`/operators/${admin.operatorId}`, caller, {
          method: "PATCH",
          body: { status: "disabled", note: "Left the company." },
        });
        expect(patch.status).toBe(403);
      }
      const list = await ops("/operators", admin);
      expect(list.status).toBe(200);
      expect((await body<{ operators: OperatorWire[] }>(list)).operators).toHaveLength(3);
    },
    TIMEOUT_MS,
  );

  it(
    "加人：邮箱唯一（大小写归一），重复登记 409；新人记创建人、立即可登录",
    async () => {
      const admin = await seedOperator("access_admin");
      const created = await addOperator(admin, { email: "new@sigla.pro", role: "lead" });
      expect(created.status).toBe(201);
      const { operator } = await body<{ operator: OperatorWire }>(created);
      expect(operator).toMatchObject({
        role: "lead",
        status: "active",
        createdBy: admin.operatorId,
      });
      const duplicate = await addOperator(admin, { email: "NEW@sigla.pro" });
      expect(duplicate.status).toBe(409);
      expect(await body(duplicate)).toEqual({ error: "OPERATOR_EMAIL_TAKEN" });
      // 目录立即可用：登录端点给他发一条会话就能进门（会话由认证端点签发，不在本管理端点里）。
      const sessionToken = await seedSession(operator.operatorId);
      expect((await ops("/me", { sessionToken })).status).toBe(200);
    },
    TIMEOUT_MS,
  );

  it(
    "不能改自己的角色或状态",
    async () => {
      const admin = await seedOperator("access_admin");
      await seedOperator("access_admin");
      const response = await ops(`/operators/${admin.operatorId}`, admin, {
        method: "PATCH",
        body: { role: "reviewer", note: "Promote myself." },
      });
      expect(response.status).toBe(409);
      expect(await body(response)).toEqual({ error: "OPERATOR_SELF_CHANGE" });
    },
    TIMEOUT_MS,
  );

  it(
    "至少保留一个 active 权限管理员：还有别人时放行；条件写在只剩目标一人时拒绝且不写审计",
    async () => {
      const first = await seedOperator("access_admin");
      const second = await seedOperator("access_admin");
      const disable = await ops(`/operators/${first.operatorId}`, second, {
        method: "PATCH",
        body: { status: "disabled", note: "Left the company." },
      });
      expect(disable.status).toBe(200);
      expect((await ops("/me", first)).status).toBe(403);

      // 经 API 时调用方本人就是另一位 active 管理员，只有并发互相降级才会撞上不变量；
      // 并发窗口由 D1 条件写兜住：second 已是唯一 active 权限管理员，再停用它必须被拒、审计不落笔。
      const audits = () =>
        env.USER_DB.prepare("SELECT COUNT(*) AS n FROM ops_audit").first<{ n: number }>();
      const before = await audits();
      const at = new Date(clock.now()).toISOString();
      const result = await createD1OperatorDirectory(env.USER_DB).update(
        second.operatorId,
        { status: "disabled" },
        at,
        {
          auditId: crypto.randomUUID(),
          operatorId: first.operatorId,
          via: "console",
          action: "operator.update",
          targetKind: "operator",
          targetId: second.operatorId,
          reason: null,
          detail: {},
          requestId: "req-race",
          createdAt: at,
        },
      );
      expect(result).toEqual({ kind: "last_access_admin" });
      expect((await audits())?.n).toBe(before?.n);
      expect((await ops("/me", second)).status).toBe(200);
    },
    TIMEOUT_MS,
  );
});

describe("审计与访问日志查询", () => {
  it(
    "运营人员变更写审计，所有角色可按人 / 按目标查，时间倒序翻页",
    async () => {
      const admin = await seedOperator("access_admin");
      const reviewer = await seedOperator("reviewer");
      for (const role of ["lead", "access_admin", "reviewer"] as const) {
        await ops(`/operators/${reviewer.operatorId}`, admin, {
          method: "PATCH",
          body: { role, note: `Now ${role}.` },
        });
        clock.advance(1000);
      }
      const page1 = await ops(`/audit?targetId=${reviewer.operatorId}&limit=2`, reviewer);
      expect(page1.status).toBe(200);
      const first = await body<{
        items: { operatorId: string; action: string; detail: { role: { to: string } } }[];
        nextBefore: string | null;
      }>(page1);
      expect(first.items.map((item) => item.detail.role.to)).toEqual(["reviewer", "access_admin"]);
      expect(first.items.every((item) => item.operatorId === admin.operatorId)).toBe(true);
      expect(first.nextBefore).not.toBeNull();
      const page2 = await ops(
        `/audit?targetId=${reviewer.operatorId}&limit=2&before=${encodeURIComponent(first.nextBefore ?? "")}`,
        reviewer,
      );
      const second = await body<{
        items: { detail: { role: { to: string } } }[];
        nextBefore: null;
      }>(page2);
      expect(second.items.map((item) => item.detail.role.to)).toEqual(["lead"]);
      expect(second.nextBefore).toBeNull();

      const byOperator = await ops(`/audit?operatorId=${reviewer.operatorId}`, admin);
      expect((await body<{ items: unknown[] }>(byOperator)).items).toEqual([]);
      const access = await ops("/access-log", reviewer);
      expect(access.status).toBe(200);
      expect(await body(access)).toMatchObject({ items: [], nextBefore: null });
    },
    TIMEOUT_MS,
  );
});
