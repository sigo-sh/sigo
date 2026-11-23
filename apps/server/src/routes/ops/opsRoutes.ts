/**
 * 运营台 API（ADR-0283 §2–§5 / §7，SIGLA-2310）：挂在 `/api/ops/v1`，只在运营台主机名上存在。
 * 鉴权 = `__Host-sigla_ops` 会话 + 运营人员目录（`middleware/opsAccess.ts`，ADR-0369 §3）；本文件是运营人员管理（含绑定 /
 * 解绑运营账号，SIGLA-2347），审计 / 访问日志查询在 `opsLogRoutes`，举报与社交撤权在 `opsModerationRoutes`。
 */
import { Hono, type Context } from "hono";
import { z } from "zod";

import { createD1ContentReportRepository, createD1OpsUserSocialReader } from "@sigla/social/server";
import {
  addOperator,
  bindOperatorAccount,
  changeOperator,
  listOperatorCards,
  listOperators,
  OPERATOR_ROLES,
  OPERATOR_STATUSES,
  recordOpsAudit,
  unbindOperatorAccount,
  type Operator,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { opsAccess } from "../../middleware/opsAccess";
import { clearPersonaCache } from "../social/operatorPersona";
import { readUserBody, userMethodGate } from "../users/userHttp";
import { opsGroupBindingRoutes } from "./opsGroupBindingRoutes";
import { opsGroupConfigRoutes } from "./opsGroupConfigRoutes";
import { opsActor, opsDirectory, opsErrorResponse, opsNoteSchema, socialDatabase } from "./opsHttp";
import { opsLogRoutes } from "./opsLogRoutes";
import { opsModerationRoutes } from "./opsModerationRoutes";
import { opsNamesFor } from "./opsNames";
import { lookupOpsUser, opsPeopleRoutes } from "./opsPeopleRoutes";

export const opsRoutes = new Hono<ServerEnv>();

opsRoutes.use("*", opsAccess);
opsRoutes.onError(opsErrorResponse);

function operatorWire(operator: Operator) {
  return {
    operatorId: operator.operatorId,
    email: operator.email,
    displayName: operator.displayName,
    role: operator.role,
    status: operator.status,
    personaUserId: operator.personaUserId,
    createdBy: operator.createdBy,
    createdAt: operator.createdAt,
    updatedAt: operator.updatedAt,
  };
}

/** 当前运营人员：运营台据此决定显示哪些页面（权限仍以服务端用例判定为准）。 */
opsRoutes.all("/me", userMethodGate("GET"), async (c) => {
  const actor = opsActor(c);
  const operator = await opsDirectory(c).directory.findById(actor.operatorId);
  return c.json({ operator: operator === null ? null : operatorWire(operator) });
});

/** 目录（只有权限管理员）：带运营账号的用户名，页面不用逐个再查。 */
opsRoutes.all("/operators", userMethodGate("GET", "POST"), async (c) => {
  const actor = opsActor(c);
  const deps = opsDirectory(c);
  if (c.req.method === "GET") {
    const operators = await listOperators(deps, actor);
    const names = await opsNamesFor(c, {
      userIds: operators.map((operator) => operator.personaUserId),
      groupIds: [],
      operatorIds: [],
    });
    return c.json({ operators: operators.map(operatorWire), accounts: names.users });
  }
  const { note, ...input } = await readUserBody(
    c,
    z.strictObject({
      email: z.email().max(254),
      displayName: z.string().trim().min(1).max(60),
      role: z.enum(OPERATOR_ROLES),
      note: opsNoteSchema,
    }),
  );
  const operator = await addOperator(deps, actor, input, note);
  return c.json({ operator: operatorWire(operator) }, 201);
});

/** 目录卡片（SIGLA-2347）：名字 + 角色 + 状态，三个角色都能读（审计页按人筛选、显示名）。 */
opsRoutes.all("/operator-cards", userMethodGate("GET"), async (c) => {
  return c.json({ operators: await listOperatorCards(opsDirectory(c), opsActor(c)) });
});

opsRoutes.all("/operators/:operatorId", userMethodGate("PATCH"), async (c) => {
  const { note, ...change } = await readUserBody(
    c,
    z
      .strictObject({
        role: z.enum(OPERATOR_ROLES).optional(),
        status: z.enum(OPERATOR_STATUSES).optional(),
        displayName: z.string().trim().min(1).max(60).optional(),
        note: opsNoteSchema,
      })
      .refine((body) => Object.keys(body).length > 1),
  );
  const deps = opsDirectory(c);
  const actor = opsActor(c);
  const operatorId = c.req.param("operatorId");
  const before = await deps.directory.findById(operatorId);
  const operator = await changeOperator(deps, actor, operatorId, change, note);
  // 停用：他认领中的举报回到队列（SIGLA-2347，2317 第 4 批裁决 3）。只在本次 active → disabled 时放，
  // 对已停用者改角色 / 名字不动认领。SOCIAL_DB 与目录不同库，目录先落笔再放认领，放回条数另记一条审计。
  const disabledNow = before?.status === "active" && operator.status === "disabled";
  const releasedClaims = disabledNow
    ? await createD1ContentReportRepository(socialDatabase(c)).releaseClaimsOf(operator.operatorId)
    : 0;
  if (disabledNow)
    await recordOpsAudit(deps, actor, {
      action: "operator.claims_released",
      targetKind: "operator",
      targetId: operator.operatorId,
      reason: note,
      detail: { releasedClaims },
    });
  // 运营账号的权限变化（ADR-0283 §6，SIGLA-2312）：清掉 60 秒缓存；停用时让在线群连接重拉视图。
  if (change.status !== undefined && operator.personaUserId !== null) {
    await clearPersonaCache(operator.personaUserId);
    if (change.status === "disabled") await notifyPersonaChanged(c, operator.personaUserId);
  }
  return c.json({ operator: operatorWire(operator), releasedClaims });
});

/**
 * 绑定 / 解绑运营账号（ADR-0283 §6，SIGLA-2347）：只有权限管理员，自己那行也可以。
 * 绑定按用户名 / userId / 钱包地址找账号；账号已被别人绑 = 409 `OPERATOR_ACCOUNT_TAKEN`。
 * 两种都清 60 秒运营身份缓存，并让该账号在线的群连接重拉视图（徽章与能力当场跟上）。
 */
opsRoutes.all("/operators/:operatorId/account", userMethodGate("PUT", "DELETE"), async (c) => {
  const deps = opsDirectory(c);
  const actor = opsActor(c);
  const operatorId = c.req.param("operatorId");
  if (c.req.method === "DELETE") {
    const { note } = await readUserBody(c, z.strictObject({ note: opsNoteSchema }));
    const { operator, releasedUserId } = await unbindOperatorAccount(deps, actor, operatorId, note);
    await clearPersonaCache(releasedUserId);
    await notifyPersonaChanged(c, releasedUserId);
    return c.json({ operator: operatorWire(operator) });
  }
  const body = await readUserBody(
    c,
    z.strictObject({ user: z.string().trim().min(1).max(80), note: opsNoteSchema }),
  );
  const { user } = await lookupOpsUser(c, body.user);
  if (user === null) return c.json({ error: "USER_NOT_FOUND" }, 404);
  if (user.deactivatedAt !== null) return c.json({ error: "USER_DEACTIVATED" }, 409);
  const operator = await bindOperatorAccount(deps, actor, operatorId, user.userId, body.note);
  await clearPersonaCache(user.userId);
  await notifyPersonaChanged(c, user.userId);
  return c.json({ operator: operatorWire(operator) });
});

/** 运营账号权限变化：给本人所在群的在线连接推一帧 profile（壳重拉群视图，徽章 / `@all` 等能力跟上）。 */
async function notifyPersonaChanged(c: Context<ServerEnv>, personaUserId: string): Promise<void> {
  const database = c.env.SOCIAL_DB;
  const groups = c.env.SOCIAL_GROUP;
  if (database === undefined || groups === undefined) return;
  const groupIds = await createD1OpsUserSocialReader(
    database.withSession("first-primary"),
  ).groupIdsOf(personaUserId);
  await Promise.all(
    groupIds.map((groupId) =>
      groups
        .getByName(groupId)
        .personaAccessChanged()
        .catch(() => undefined),
    ),
  );
}

opsRoutes.route("/", opsLogRoutes);
opsRoutes.route("/", opsGroupConfigRoutes);
opsRoutes.route("/", opsGroupBindingRoutes);
opsRoutes.route("/", opsPeopleRoutes);
opsRoutes.route("/", opsModerationRoutes);
