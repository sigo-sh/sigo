/**
 * 运营台自动群配置（ADR-0280 §1–§6、ADR-0282 §2、ADR-0283 §5 §7，SIGLA-2314 / 2346）：
 *  * 模板（只追加版本；版本历史的作者与原因从 `ops_audit` 取）、Used by / Overridden in 统计；
 *  * 平台屏蔽词（字面 / 通配 / 正则，正则带样例且拒绝嵌套重复）与平台链接白名单（带版本，短链 / 邀请链接永远拒）；
 *  * 单群模板覆盖（逐字段，投影到 D1 供 Overridden in 统计）；
 *  * 市场绑定见 `opsGroupBindingRoutes`；
 *  * 任命 moderator。
 * 写动作只给运营主管及以上，必填备注，写 D1 `ops_audit`（群内动作另写群治理审计）。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import {
  AUTO_GROUP_TEMPLATE_KINDS,
  autoGroupOverriddenFieldIds,
  checkPlatformBlockedTerm,
  createD1GroupConfig,
  createD1OpsGroupReader,
  effectiveAutoGroupTemplate,
  groupKeyOrigin,
  isGroupId,
  parseAutoGroupOverrides,
  PLATFORM_BLOCKED_LINK_HOSTS,
  PLATFORM_BLOCKED_TERM_KINDS,
  type AutoGroupTemplateKind,
} from "@sigla/social/server";
import { recordOpsAudit, requireOperatorRole, searchOpsAudit } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { autoGroupTemplates, socialDb } from "../social/socialServer";
import { readUserBody, userMethodGate } from "../users/userHttp";
import { opsActor, opsDirectory, opsNoteSchema, socialDatabase } from "./opsHttp";
import { opsNamesFor } from "./opsNames";
import { lookupOpsUser } from "./opsPeopleRoutes";

export const opsGroupConfigRoutes = new Hono<ServerEnv>();

const groupIdParam = (c: Context<ServerEnv>): string => {
  const groupId = c.req.param("groupId") ?? "";
  if (!isGroupId(groupId)) throw new HTTPException(404, { message: "GROUP_NOT_FOUND" });
  return groupId;
};

export function groupsOf(c: Context<ServerEnv>) {
  const groups = c.env.SOCIAL_GROUP;
  if (!groups) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return groups;
}

function groupConfigStore(c: Context<ServerEnv>) {
  return createD1GroupConfig(socialDb(c), () => c.get("nowMs"));
}

export function consoleActor(c: Context<ServerEnv>) {
  const actor = opsActor(c);
  return {
    kind: "operator" as const,
    userId: actor.operatorId,
    operatorId: actor.operatorId,
    via: "console" as const,
  };
}

export async function audit(
  c: Context<ServerEnv>,
  input: {
    readonly action: string;
    readonly targetKind: string;
    readonly targetId: string;
    readonly reason: string;
    readonly detail?: Record<string, unknown>;
  },
): Promise<void> {
  await recordOpsAudit(opsDirectory(c), opsActor(c), input);
}

export const nowIso = (c: Context<ServerEnv>) => new Date(c.get("nowMs")).toISOString();

const templateKindSchema = z.enum(AUTO_GROUP_TEMPLATE_KINDS);

/** 模板字段取值的形状（字段语义由 social 域校验：长度、范围、主机名、词条）。 */
const templateValueSchema = z.union([
  z.string().max(4_000),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(1_000)).max(500),
]);

/** 模板正文：三项必填，审核配置与两张表可省略（保存时补默认值）。 */
const templateBodySchema = z.object({
  defaultChannelName: z.string().max(200),
  staffChannelName: z.string().max(200),
  rules: z.string().max(4_000),
  moderation: z.record(z.string(), templateValueSchema).optional(),
  linkHosts: z.array(z.string().max(253)).max(500).optional(),
  blockedTerms: z.array(z.string().max(1_000)).max(500).optional(),
});

const termSamplesSchema = z.strictObject({
  match: z.array(z.string().max(1_000)).max(50),
  noMatch: z.array(z.string().max(1_000)).max(50),
});

/** 平台词条：已有词条原样带回（多出的 addedBy / addedAt 由服务端按上一版本取，这里丢弃）。 */
const termEntrySchema = z.object({
  kind: z.enum(PLATFORM_BLOCKED_TERM_KINDS),
  pattern: z.string().max(1_000),
  samples: termSamplesSchema.optional(),
});
export const groupKeySchema = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .refine((value) => groupKeyOrigin(value) !== null, {
    message: "INVALID_GROUP_KEY",
  });

/** 版本行的 `ops_audit` 目标 ID（版本历史按它取原因）。模板沿用 SIGLA-2314 的 `<kind>:v<n>`。 */
const AUDIT_TARGET = {
  template: (kind: string, version: number) => `${kind}:v${version}`,
  terms: (version: number) => `blocked_terms:v${version}`,
  links: (version: number) => `link_allowlist:v${version}`,
} as const;

/** 版本历史的原因：按版本目标 ID 取最近一条 `ops_audit`（内置播种没有审计 = null）。 */
async function auditReasons(
  c: Context<ServerEnv>,
  targetIds: readonly string[],
): Promise<Record<string, string | null>> {
  const directory = opsDirectory(c).directory;
  const entries = await Promise.all(
    targetIds.map(async (targetId) => {
      const page = await searchOpsAudit(directory, { targets: [targetId], limit: 1 });
      return [targetId, page.items[0]?.reason ?? null] as const;
    }),
  );
  return Object.fromEntries(entries);
}

async function operatorNames(
  c: Context<ServerEnv>,
  ids: Iterable<string>,
): Promise<Record<string, string>> {
  return (await opsNamesFor(c, { userIds: [], groupIds: [], operatorIds: ids })).operators;
}

/**
 * 平台配置总览：最新模板 + 平台词表 / 白名单（含版本）+ 模板使用数与逐字段覆盖数 + 永远拒绝的域名。
 * 所有运营角色可读。
 */
opsGroupConfigRoutes.all("/group-config", userMethodGate("GET"), async (c) => {
  const store = groupConfigStore(c);
  const [templates, blockedTerms, linkAllowlist, usage, assetOverrides, outcomeOverrides] =
    await Promise.all([
      store.latestTemplates(),
      store.platformBlockedTerms(),
      store.platformLinkAllowlist(),
      store.templateUsage(),
      store.overrideCounts("asset"),
      store.overrideCounts("outcome"),
    ]);
  const names = await operatorNames(
    c,
    blockedTerms.entries.map((entry) => entry.addedBy),
  );
  return c.json({
    templates,
    usage,
    overrideCounts: { asset: assetOverrides, outcome: outcomeOverrides },
    blockedTerms,
    linkAllowlist,
    blockedLinkHosts: PLATFORM_BLOCKED_LINK_HOSTS,
    names: { operators: names },
  });
});

/** 模板版本历史（右栏 = 变更审计：谁、何时、原因；改了哪些字段由运营台逐版本对比）。 */
opsGroupConfigRoutes.all(
  "/group-config/templates/:kind/versions",
  userMethodGate("GET"),
  async (c) => {
    const kind = templateKindSchema.parse(c.req.param("kind"));
    const history = await groupConfigStore(c).templateHistory(kind);
    const [reasons, names] = await Promise.all([
      auditReasons(
        c,
        history.map((row) => AUDIT_TARGET.template(kind, row.version)),
      ),
      operatorNames(
        c,
        history.map((row) => row.createdBy),
      ),
    ]);
    return c.json({
      versions: history.map((row) => ({
        version: row.version,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        reason: reasons[AUDIT_TARGET.template(kind, row.version)] ?? null,
        template: row.template,
      })),
      names: { operators: names },
    });
  },
);

/** 覆盖了某个模板字段的活着的群（Overridden in 点进去）。 */
opsGroupConfigRoutes.all(
  "/group-config/templates/:kind/overrides/:field",
  userMethodGate("GET"),
  async (c) => {
    const kind = templateKindSchema.parse(c.req.param("kind"));
    const groupIds = await groupConfigStore(c).overriddenGroups(kind, c.req.param("field"));
    const names = await opsNamesFor(c, {
      userIds: [],
      groupIds,
      operatorIds: [],
    });
    return c.json({
      groups: groupIds.map((groupId) => ({
        groupId,
        name: names.groups[groupId]?.name ?? null,
      })),
    });
  },
);

/** 发布模板：写一个新版本，未覆盖该项的自动群在下次连接时按引用跟随。原因必填，进版本历史与审计。 */
opsGroupConfigRoutes.all("/group-config/templates/:kind", userMethodGate("PUT"), async (c) => {
  const actor = opsActor(c);
  requireOperatorRole(actor, "lead");
  const kind = templateKindSchema.parse(c.req.param("kind"));
  const body = await readUserBody(
    c,
    z.strictObject({
      template: templateBodySchema,
      reason: opsNoteSchema,
      /** Restore as vN+1：从哪个旧版本另存（只进审计）。 */
      restoredFrom: z.number().int().min(1).optional(),
    }),
  );
  const result = await groupConfigStore(c).saveTemplate({
    kind,
    body: body.template,
    operatorId: actor.operatorId,
    now: nowIso(c),
  });
  if (!result.ok) return c.json({ error: result.error }, 400);
  await audit(c, {
    action: "group.template.save",
    targetKind: "auto_group_template",
    targetId: AUDIT_TARGET.template(kind, result.template.version),
    reason: body.reason,
    detail: {
      kind,
      version: result.template.version,
      ...(body.restoredFrom === undefined ? {} : { restoredFrom: body.restoredFrom }),
    },
  });
  return c.json({ template: result.template });
});

const termDraftSchema = z.strictObject({
  kind: z.enum(PLATFORM_BLOCKED_TERM_KINDS),
  pattern: z.string().max(1_000),
  samples: termSamplesSchema.optional(),
});

/** 加词条弹窗的现算预览：类型 / 长度 / 编译 / 嵌套重复 / 样例逐条结果（与保存同一套判据）。 */
opsGroupConfigRoutes.all(
  "/group-config/platform/blocked-terms/check",
  userMethodGate("POST"),
  async (c) => {
    requireOperatorRole(opsActor(c), "lead");
    const body = await readUserBody(c, termDraftSchema);
    return c.json(checkPlatformBlockedTerm(body));
  },
);

/**
 * 保存平台屏蔽词（整份替换成一个新版本）：上一版本已有的词条原样沿用，新词条逐条严格校验，任一不过整份拒绝。
 */
opsGroupConfigRoutes.all(
  "/group-config/platform/blocked-terms",
  userMethodGate("PUT"),
  async (c) => {
    const actor = opsActor(c);
    requireOperatorRole(actor, "lead");
    const body = await readUserBody(
      c,
      z.strictObject({
        entries: z.array(termEntrySchema).max(2_000),
        reason: opsNoteSchema,
        /** 这次改了什么（运营台给出的一句话，只进审计 detail）。 */
        change: z.string().trim().max(500).optional(),
      }),
    );
    const result = await groupConfigStore(c).savePlatformBlockedTerms({
      entries: body.entries,
      operatorId: actor.operatorId,
      now: nowIso(c),
    });
    if (!result.ok)
      return c.json(
        {
          error: result.error,
          ...(result.pattern === undefined ? {} : { pattern: result.pattern }),
        },
        400,
      );
    await audit(c, {
      action: "group.platform_terms.save",
      targetKind: "platform_blocked_terms",
      targetId: AUDIT_TARGET.terms(result.set.version),
      reason: body.reason,
      detail: {
        version: result.set.version,
        count: result.set.entries.length,
        ...(body.change === undefined ? {} : { change: body.change }),
      },
    });
    return c.json({ blockedTerms: result.set });
  },
);

/** 平台屏蔽词版本历史（谁、何时、原因；改了什么由运营台逐版本对比）。 */
opsGroupConfigRoutes.all(
  "/group-config/platform/blocked-terms/versions",
  userMethodGate("GET"),
  async (c) => {
    const history = await groupConfigStore(c).platformBlockedTermHistory();
    const [reasons, names] = await Promise.all([
      auditReasons(
        c,
        history.map((row) => AUDIT_TARGET.terms(row.version)),
      ),
      operatorNames(
        c,
        history.map((row) => row.createdBy),
      ),
    ]);
    return c.json({
      versions: history.map((row) => ({
        version: row.version,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        reason: reasons[AUDIT_TARGET.terms(row.version)] ?? null,
        entries: row.entries,
      })),
      names: { operators: names },
    });
  },
);

/** 保存平台链接白名单（去重 / 规范化 / 拒平台黑名单；整份替换成一个新版本）。 */
opsGroupConfigRoutes.all(
  "/group-config/platform/link-allowlist",
  userMethodGate("PUT"),
  async (c) => {
    const actor = opsActor(c);
    requireOperatorRole(actor, "lead");
    const body = await readUserBody(
      c,
      z.strictObject({
        hosts: z.array(z.string().max(253)).max(2_000),
        reason: opsNoteSchema,
        change: z.string().trim().max(500).optional(),
      }),
    );
    const result = await groupConfigStore(c).savePlatformLinkAllowlist({
      hosts: body.hosts,
      operatorId: actor.operatorId,
      now: nowIso(c),
    });
    if (!result.ok) return c.json({ error: result.error }, 400);
    await audit(c, {
      action: "group.platform_links.save",
      targetKind: "platform_link_allowlist",
      targetId: AUDIT_TARGET.links(result.allowlist.version),
      reason: body.reason,
      detail: {
        version: result.allowlist.version,
        count: result.allowlist.hosts.length,
        ...(body.change === undefined ? {} : { change: body.change }),
      },
    });
    return c.json({ linkAllowlist: result.allowlist });
  },
);

/** 平台链接白名单版本历史。 */
opsGroupConfigRoutes.all(
  "/group-config/platform/link-allowlist/versions",
  userMethodGate("GET"),
  async (c) => {
    const history = await groupConfigStore(c).platformLinkAllowlistHistory();
    const [reasons, names] = await Promise.all([
      auditReasons(
        c,
        history.map((row) => AUDIT_TARGET.links(row.version)),
      ),
      operatorNames(
        c,
        history.map((row) => row.createdBy),
      ),
    ]);
    return c.json({
      versions: history.map((row) => ({
        version: row.version,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        reason: reasons[AUDIT_TARGET.links(row.version)] ?? null,
        hosts: row.hosts,
      })),
      names: { operators: names },
    });
  },
);

/**
 * SIGLA-2346 之前写的覆盖没有 D1 投影：读到投影与群 DO 不一致时补一次（只在缺 / 错时写，读路径平时零写入）。
 * 写路径（PATCH 覆盖）每次都投影，补齐后不会再触发。
 */
async function healOverrideProjection(
  c: Context<ServerEnv>,
  groupId: string,
  templateKind: AutoGroupTemplateKind,
  fields: readonly string[],
): Promise<void> {
  const store = groupConfigStore(c);
  const projected = await store.projectedOverrideFields(groupId);
  const wanted = [...fields].sort();
  if (projected.length === wanted.length && projected.every((field, i) => field === wanted[i]))
    return;
  await store.projectOverrides({ groupId, templateKind, fields: wanted, now: nowIso(c) });
}

/** 单群配置（群详情 Overrides 页签）：当前模板 + 本群覆盖 + 有效模板。 */
opsGroupConfigRoutes.all("/groups/:groupId/config", userMethodGate("GET"), async (c) => {
  const groupId = groupIdParam(c);
  const reader = createD1OpsGroupReader(socialDatabase(c));
  const row = await reader.find(groupId);
  if (row === null) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const detail = await groupsOf(c).getByName(groupId).opsAutoConfig();
  if (detail === null) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const templateKind = detail.config.templateKind;
  const template = templateKind === null ? null : await autoGroupTemplates(c)(templateKind);
  const overrides = parseAutoGroupOverrides(detail.config.overridesJson);
  const overriddenFields = autoGroupOverriddenFieldIds(overrides);
  if (templateKind !== null)
    await healOverrideProjection(c, groupId, templateKind, overriddenFields);
  return c.json({
    groupKey: row.groupKey,
    config: detail.config,
    overrides,
    overriddenFields,
    template,
    effective: template === null ? null : effectiveAutoGroupTemplate(template, overrides),
  });
});

/** 模板单群覆盖改一个字段（`value = null` 清回模板）：写群 DO + 群治理审计，再投影到 D1、记 `ops_audit`。 */
opsGroupConfigRoutes.all(
  "/groups/:groupId/template-overrides",
  userMethodGate("PATCH"),
  async (c) => {
    const actor = opsActor(c);
    requireOperatorRole(actor, "lead");
    const groupId = groupIdParam(c);
    const body = await readUserBody(
      c,
      z.strictObject({
        field: z.string().min(1).max(64),
        value: z.record(z.string(), templateValueSchema).nullable(),
        note: opsNoteSchema,
      }),
    );
    const now = nowIso(c);
    const outcome = await groupsOf(c)
      .getByName(groupId)
      .opsSetTemplateOverride({
        actor: consoleActor(c),
        field: body.field,
        value: body.value,
        note: body.note,
        now,
        nowMs: c.get("nowMs"),
      });
    if (!outcome.ok) return c.json({ error: outcome.error }, configErrorStatus(outcome.error));
    await groupConfigStore(c).projectOverrides({
      groupId,
      templateKind: outcome.value.templateKind,
      fields: outcome.value.overriddenFields,
      now,
    });
    await audit(c, {
      action: body.value === null ? "group.template_override.clear" : "group.template_override.set",
      targetKind: "group",
      targetId: groupId,
      reason: body.note,
      detail: { field: body.field, value: body.value },
    });
    return c.json(outcome.value);
  },
);

/**
 * 任命 / 撤销自动群与官方群的 moderator（ADR-0278 §5；目标必须是本群成员，SIGLA-2345 起按用户名任命、备注必填）。
 * 自建群的角色归群主，运营只读（ADR-0282 §4）。
 */
opsGroupConfigRoutes.all("/groups/:groupId/moderator", userMethodGate("POST"), async (c) => {
  const actor = opsActor(c);
  requireOperatorRole(actor, "lead");
  const groupId = groupIdParam(c);
  const body = await readUserBody(
    c,
    z.strictObject({
      user: z.string().trim().min(1).max(80),
      role: z.enum(["moderator", "member"]),
      note: opsNoteSchema,
    }),
  );
  const userId = (await lookupOpsUser(c, body.user)).user?.userId ?? null;
  if (userId === null) return c.json({ error: "MEMBER_NOT_FOUND" }, 404);
  const outcome = await groupsOf(c)
    .getByName(groupId)
    .opsSetModerator({
      actor: consoleActor(c),
      targetUserId: userId,
      role: body.role,
      note: body.note,
      now: nowIso(c),
      nowMs: c.get("nowMs"),
    });
  if (!outcome.ok) return c.json({ error: outcome.error }, configErrorStatus(outcome.error));
  await audit(c, {
    action: "group.moderator",
    targetKind: "group",
    targetId: groupId,
    reason: body.note,
    detail: { userId, role: body.role },
  });
  return c.json({ ...outcome.value, userId });
});

/** 配置类拒绝码 → HTTP 状态。 */
export function configErrorStatus(error: string): 400 | 403 | 404 | 409 {
  if (error === "FORBIDDEN") return 403;
  if (error === "GROUP_NOT_FOUND" || error === "MEMBER_NOT_FOUND") return 404;
  if (error === "NO_BINDINGS") return 409;
  return 400;
}
