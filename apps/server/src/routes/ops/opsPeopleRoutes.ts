/**
 * 运营台「群与用户」（ADR-0283 §5，SIGLA-2313 → 照稿还原 SIGLA-2345）：
 *  * 用户查询：一个输入框精确查（0x + 40 hex = 地址，UUID = userId，其余按用户名）；详情给资料、运营账号标注、
 *    社交撤权状态（谁、何时、从哪条举报、原因）与三类记录（被处置 / 被举报 / 发起的举报）；
 *  * 群查询：群键 / 市场 / 群 ID 三种查法分开选，含虚群（有资格、没人加入过的自动群）与已删除群的墓碑；
 *  * 群详情：三轴 + 统一生命周期（virtual / active / archived / deleted）+ 取缔状态 + 绑定 + staff + 群治理审计；
 *  * 群标识挂 / 摘（官方 / 诈骗 / 冒充，互斥）与取缔 / 撤销取缔（只限自建群）；虚群上的动作先落地（ADR-0280 §4）。
 * 平台级动作只给运营主管及以上；写动作一律必填备注（ADR-0283 §7），动作写群 DO 治理审计 + `ops_audit`。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { newUlid } from "@sigla/shared-kernel/server";
import {
  createD1AutoGroupRegistry,
  createD1ModerationAppealRepository,
  createD1OpsGroupReader,
  createD1OpsUserSocialReader,
  createD1SocialSettingsRepository,
  DM_IMAGE_MAX_BYTES,
  dmImageMimeOf,
  GROUP_SYSTEM_SENDER_ID,
  groupChannelIdOf,
  groupIconObjectKey,
  groupIconPath,
  groupIdOf,
  groupKeyOrigin,
  groupMarketLabelOf,
  groupMarketTradable,
  groupOpsDeletesAtOf,
  groupOpsLifecycleOf,
  groupOpsTakedownOf,
  isGroupId,
  isSocialSuspended,
  observedTrustTier,
  OFFICIAL_GROUP_INITIAL_CHANNEL_LIMIT,
  opsUserSocialSummary,
  readSocialSettings,
  searchOpsGroups,
  sniffDmImage,
  USER_GROUP_MODERATION,
  type GroupMarketUniverse,
  type GroupModerationActor,
  type OpsReportRow,
} from "@sigla/social/server";
import {
  createD1OpsUserDirectory,
  opsUserQueryOf,
  recordOpsAudit,
  requireOperatorRole,
  type OpsUserIdentity,
  type OpsUserMatch,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { csamGate } from "../../platform/csamScan";
import { cachedGroupMarketUniverse } from "../social/groupMarketUniverse";
import { autoGroupTemplates, socialServer } from "../social/socialServer";
import { socialStanding } from "../social/socialStandingPorts";
import { traderNetwork } from "../users/traderSearchRuntime";
import { readUserBody, userIdSchema, userMethodGate } from "../users/userHttp";
import { opsActor, opsDirectory, opsNoteSchema, socialDatabase } from "./opsHttp";
import { opsNamesFor } from "./opsNames";

export const opsPeopleRoutes = new Hono<ServerEnv>();

const LIMIT = 50;

function userDatabase(c: Context<ServerEnv>) {
  if (!c.env.USER_DB) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return c.env.USER_DB.withSession("first-primary");
}

function groupsOf(c: Context<ServerEnv>) {
  const groups = c.env.SOCIAL_GROUP;
  if (!groups) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return groups;
}

/** 运营台发起的群内动作的身份（ADR-0283 §7：审计记 operatorId + via）。 */
function consoleActor(c: Context<ServerEnv>): GroupModerationActor {
  const actor = opsActor(c);
  return {
    kind: "operator",
    userId: actor.operatorId,
    operatorId: actor.operatorId,
    via: "console",
  };
}

// ── 用户 ────────────────────────────────────────────────────────────────────────────────────────────

function opsUsers(c: Context<ServerEnv>) {
  return createD1OpsUserDirectory(userDatabase(c));
}

/**
 * 按一个查询词精确找用户（地址 / userId / 用户名，含注销用户）。用户查询页、绑定运营账号、审计按目标筛选、
 * 任命 moderator 共用（SIGLA-2347）。不是合法用户名形状的词不查库。
 */
export async function lookupOpsUser(
  c: Context<ServerEnv>,
  raw: string,
): Promise<{ readonly matchedBy: OpsUserMatch; readonly user: OpsUserIdentity | null }> {
  const query = opsUserQueryOf(raw);
  if (query === null) return { matchedBy: "username", user: null };
  return { matchedBy: query.by, user: await opsUsers(c).find(query) };
}

/** 用户查询：只做精确匹配（一个地址至多一个用户）；含注销用户，运营要能定位。 */
opsPeopleRoutes.all("/users", userMethodGate("GET"), async (c) => {
  const q = z.string().trim().min(1).max(80).parse(c.req.query("q"));
  const { matchedBy, user } = await lookupOpsUser(c, q);
  return c.json({ matchedBy, users: user === null ? [] : [user] });
});

/**
 * 信任档（ADR-0282 §3）：与领票同一判据，但走观测语义——HL 读不到 / 未配置 = null（页面显示未知，不猜）。
 * 按查到的身份（含注销用户）的钱包地址问 HL，注册时刻取运营目录里的 `createdAt`。
 */
async function trustOf(c: Context<ServerEnv>, user: OpsUserIdentity) {
  const trading = await socialStanding(c).tradingAt(user.walletAddress);
  const tier = observedTrustTier({
    registeredAtMs: Date.parse(user.createdAt),
    trading,
    nowMs: c.get("nowMs"),
  });
  return tier === "unknown" ? null : { tier, hasTraded: trading === "traded" };
}

function reportWire(row: OpsReportRow) {
  return {
    reportId: row.reportId,
    reporterId: row.reporterId,
    targetKind: row.targetKind,
    targetUserId: row.targetUserId,
    targetGroupId: row.targetGroupId,
    targetChannelId: row.targetChannelId,
    targetMessageId: row.targetMessageId,
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  };
}

/** 用户详情：资料 + 运营账号标注 + 社交撤权 + 被处置 / 被举报 / 发起的举报（名字字典一并给出）。 */
opsPeopleRoutes.all("/users/:userId", userMethodGate("GET"), async (c) => {
  const userId = userIdSchema.parse(c.req.param("userId"));
  const user = await opsUsers(c).find({ by: "userId", value: userId.toLowerCase() });
  if (user === null) return c.json({ error: "USER_NOT_FOUND" }, 404);
  const social = socialDatabase(c);
  const [settings, summary, operator, trust] = await Promise.all([
    readSocialSettings(createD1SocialSettingsRepository(social), userId),
    opsUserSocialSummary(
      {
        reader: createD1OpsUserSocialReader(social),
        appeals: createD1ModerationAppealRepository(social),
      },
      userId,
      LIMIT,
    ),
    opsDirectory(c).directory.findByPersonaUserId(userId),
    trustOf(c, user),
  ]);
  const { dispositions: records, appealOf, reported, filed, groups } = summary;
  const active = isSocialSuspended(settings, c.get("nowMs"));
  const suspendedAt = settings.socialSuspendedAt;
  // 当前撤权对应的处置：撤权起点之后最新一条未撤销的社交撤权（运营台直接撤权与举报处置都记一条）。
  const current =
    !active || suspendedAt === null
      ? null
      : (records.find(
          (record) =>
            record.kind === "social_suspend" &&
            record.revokedAt === null &&
            record.createdAt >= suspendedAt,
        ) ?? null);
  const suspender =
    current === null ? null : await opsDirectory(c).directory.findById(current.actorId);
  const names = await opsNamesFor(c, {
    userIds: [
      ...records.map((record) => record.actorId),
      ...reported.map((row) => row.reporterId),
      ...filed.map((row) => row.targetUserId),
    ],
    groupIds: [
      ...records.map((record) => record.targetGroupId),
      ...reported.map((row) => row.targetGroupId),
      ...filed.map((row) => row.targetGroupId),
    ],
    operatorIds: records.flatMap((record) => [record.actorId, record.revokedBy]),
  });
  return c.json({
    user,
    operator:
      operator === null
        ? null
        : {
            operatorId: operator.operatorId,
            displayName: operator.displayName,
            role: operator.role,
            status: operator.status,
          },
    facts: {
      trustTier: trust?.tier ?? null,
      hasTraded: trust?.hasTraded ?? null,
      groupsJoined: groups.joined,
      groupsOwned: groups.owned,
      communityTermsVersion: settings.communityTermsVersion,
      communityTermsAcceptedAt: settings.communityTermsAcceptedAt,
    },
    suspension: {
      active,
      suspendedAt: active ? suspendedAt : null,
      until: active ? settings.socialSuspendedUntil : null,
      dispositionId: current?.dispositionId ?? null,
      reportId: current?.reportId ?? null,
      by: current?.actorId ?? null,
      /** 撤权人此刻的运营角色（不是运营 = null）。 */
      byRole: suspender?.role ?? null,
      reason: current?.reason ?? null,
      note: current?.detail ?? null,
    },
    dispositions: records.map((record) => ({
      ...record,
      appealStatus: appealOf.get(record.dispositionId)?.status ?? null,
    })),
    reported: reported.map(reportWire),
    filed: filed.map(reportWire),
    names,
  });
});

// ── 群 ──────────────────────────────────────────────────────────────────────────────────────────────

const reasonCategorySchema = z.enum([
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
]);

/** HL 市场快照（绑定可交易性、虚群资料）；读不到 = null，由调用方降级。 */
export async function opsMarketUniverse(
  c: Context<ServerEnv>,
): Promise<GroupMarketUniverse | null> {
  try {
    return await cachedGroupMarketUniverse(traderNetwork(c.env), c.get("nowMs"));
  } catch {
    return null;
  }
}

/** 群查询的依赖：HL 读不到时市场查法 503，群键查法不出虚群。绑定页（SIGLA-2346）共用。 */
export function opsGroupSearchDeps(c: Context<ServerEnv>) {
  const social = socialDatabase(c);
  return {
    reader: createD1OpsGroupReader(social),
    registry: createD1AutoGroupRegistry(social),
    universe: async () => {
      const universe = await opsMarketUniverse(c);
      if (universe === null) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
      return universe;
    },
  };
}

/**
 * 按码点限长（与 social 域 `normalizeGroupName` / 群简介、运营台弹窗计数同一口径）：
 * zod 的 `.max` 按 UTF-16 码元计，带 emoji 的群名前端放行、这里会误拒。
 */
const codePointText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .refine((value) => {
      const length = [...value].length;
      return length >= min && length <= max;
    });

const officialChannelSchema = z.strictObject({
  name: codePointText(1, 40),
  audience: z.enum(["members", "staff"]),
  postPolicy: z.enum(["everyone", "staff"]),
});

const createOfficialGroupSchema = z.strictObject({
  name: codePointText(1, 40),
  description: codePointText(0, 300).nullable(),
  visibility: z.enum(["public", "private"]),
  approvalRequired: z.boolean(),
  defaultChannelName: codePointText(1, 40),
  channels: z.array(officialChannelSchema).max(OFFICIAL_GROUP_INITIAL_CHANNEL_LIMIT),
  reason: opsNoteSchema,
});

/**
 * 群查询（GET：`by` = market / key / id 分开选、精确匹配；虚群与已删除群也在结果里）
 * 与建官方群（POST，ADR-0278 §2 §6：origin = user + official，owner = 系统身份；SIGLA-2346 起带简介 / 可见性 /
 * 初始频道，群名不过保护词，ADR-0284 §5；图标建完另走 `PUT /groups/:groupId/icon`）。
 */
opsPeopleRoutes.all("/groups", userMethodGate("GET", "POST"), async (c) => {
  if (c.req.method === "GET") {
    const { by, q } = z
      .object({
        by: z.enum(["market", "key", "id"]),
        q: z.string().trim().min(1).max(120),
      })
      .parse(c.req.query());
    return c.json({ groups: await searchOpsGroups(opsGroupSearchDeps(c), by, q) });
  }
  const actor = opsActor(c);
  requireOperatorRole(actor, "lead");
  const body = await readUserBody(c, createOfficialGroupSchema);
  const groupId = groupIdOf(newUlid());
  const outcome = await groupsOf(c)
    .getByName(groupId)
    .opsCreateOfficialGroup({
      groupId,
      defaultChannelId: groupChannelIdOf(newUlid()),
      defaultChannelName: body.defaultChannelName,
      channels: body.channels.map((channel) => ({
        ...channel,
        channelId: groupChannelIdOf(newUlid()),
      })),
      name: body.name,
      description: body.description,
      visibility: body.visibility,
      approvalRequired: body.approvalRequired,
      // 官方群不挂模板（「Template: None · own settings」）：审核配置用自建群默认值，之后按群设置改。
      moderation: USER_GROUP_MODERATION,
      actor: consoleActor(c),
      now: new Date(c.get("nowMs")).toISOString(),
      nowMs: c.get("nowMs"),
    });
  if (!outcome.ok)
    return c.json({ error: outcome.error }, outcome.error === "FORBIDDEN" ? 403 : 400);
  await recordOpsAudit(opsDirectory(c), actor, {
    action: "group.official.create",
    targetKind: "group",
    targetId: outcome.value.groupId,
    reason: body.reason,
    detail: {
      name: body.name,
      visibility: body.visibility,
      channels: [body.defaultChannelName, ...body.channels.map((channel) => channel.name)],
    },
  });
  return c.json(
    {
      groupId: outcome.value.groupId,
      defaultChannelId: outcome.value.defaultChannelId,
    },
    201,
  );
});

/** 绑定 → 线格式（带显示名与此刻是否可交易；HL 读不到 = null）。 */
function bindingWire(
  binding: {
    readonly marketRef: string;
    readonly source: "auto" | "operator";
    readonly boundAt: string;
  },
  universe: GroupMarketUniverse | null,
) {
  return {
    marketRef: binding.marketRef,
    label: universe === null ? binding.marketRef : groupMarketLabelOf(binding.marketRef, universe),
    source: binding.source,
    boundAt: binding.boundAt,
    tradable: universe === null ? null : groupMarketTradable(universe, binding.marketRef),
  };
}

function auditIds(
  audit: readonly {
    readonly actorId: string;
    readonly operatorId: string | null;
    readonly targetUserId: string | null;
  }[],
) {
  return {
    userIds: audit.flatMap((entry) => [entry.actorId, entry.targetUserId]),
    operatorIds: audit.map((entry) => entry.operatorId),
  };
}

/** 群详情：活着的群读群 DO + 目录行；已删除的群读墓碑（只读，Overview + Audit）。 */
opsPeopleRoutes.all("/groups/:groupId", userMethodGate("GET"), async (c) => {
  const groupId = c.req.param("groupId");
  if (!isGroupId(groupId)) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const reader = createD1OpsGroupReader(socialDatabase(c));
  const row = await reader.find(groupId);
  const detail = row === null ? null : await groupsOf(c).getByName(groupId).opsDetail();
  if (row === null || detail === null) {
    const tombstone = await reader.tombstone(groupId);
    if (tombstone === null) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
    const ids = auditIds(tombstone.audit);
    const names = await opsNamesFor(c, {
      userIds: [...ids.userIds, tombstone.ownerId],
      groupIds: [],
      operatorIds: [...ids.operatorIds, tombstone.bannedBy],
    });
    return c.json({
      group: {
        groupId: tombstone.groupId,
        groupKey: tombstone.groupKey,
        name: tombstone.name,
        origin: tombstone.origin,
        visibility: tombstone.visibility,
        official: tombstone.official,
        scam: tombstone.scam,
        impersonation: tombstone.impersonation,
        lifecycle: "deleted",
        officialGroup: tombstone.origin === "user" && tombstone.ownerId === GROUP_SYSTEM_SENDER_ID,
        ownerId: tombstone.ownerId,
        memberCount: 0,
        messages24h: 0,
        createdAt: tombstone.createdAt,
        archivedAt: tombstone.archivedAt,
        untradableSince: null,
        deletedAt: tombstone.deletedAt,
        deletedReason: tombstone.deletedReason,
        deletesAt: null,
        takedown: null,
        templateKind: null,
        templateVersion: null,
        overriddenFields: 0,
        redirectGroupId: null,
        redirectName: null,
        channels: [],
      },
      bindings: [],
      staff: [],
      audit: tombstone.audit,
      names,
    });
  }
  const { profile, state, staff, audit } = detail;
  const [bindings, universe, template] = await Promise.all([
    profile.groupKey === null ? [] : reader.activeBindings(profile.groupKey),
    profile.groupKey === null ? null : opsMarketUniverse(c),
    profile.templateKind === null ? null : autoGroupTemplates(c)(profile.templateKind),
  ]);
  const ids = auditIds(audit);
  const names = await opsNamesFor(c, {
    userIds: [...ids.userIds, ...staff.map((entry) => entry.userId), profile.ownerId],
    groupIds: [profile.redirectGroupId],
    operatorIds: [
      ...ids.operatorIds,
      ...staff.map((entry) => entry.appointedBy?.operatorId),
      state.bannedBy,
    ],
  });
  return c.json({
    group: {
      groupId: profile.groupId,
      groupKey: profile.groupKey,
      name: profile.name,
      origin: profile.origin,
      visibility: profile.visibility,
      official: state.official,
      scam: state.scam,
      impersonation: state.impersonation,
      lifecycle: groupOpsLifecycleOf({
        groupId: profile.groupId,
        archivedAt: profile.archivedAt,
      }),
      officialGroup: profile.officialGroup,
      ownerId: profile.ownerId,
      memberCount: profile.memberCount,
      messages24h: row.messages24h,
      createdAt: profile.createdAt,
      archivedAt: profile.archivedAt,
      untradableSince: profile.untradableSince,
      deletedAt: null,
      deletedReason: null,
      deletesAt: groupOpsDeletesAtOf(profile.origin, profile.archivedAt),
      takedown: groupOpsTakedownOf({
        origin: profile.origin,
        archivedAt: profile.archivedAt,
        bannedAt: state.bannedAt,
        bannedBy: state.bannedBy,
        bannedReason: state.bannedReason,
      }),
      templateKind: profile.templateKind,
      templateVersion: template?.version ?? null,
      overriddenFields: profile.overriddenFields,
      redirectGroupId: profile.redirectGroupId,
      redirectName: profile.redirectName,
      channels: profile.channels,
    },
    bindings: bindings.map((binding) => bindingWire(binding, universe)),
    staff,
    audit,
    names,
  });
});

/** 虚群详情（还没有 groupId）：群键 + 现算资料 + 此刻会自动绑定的市场；已落地的群键给出 groupId 供跳转。 */
opsPeopleRoutes.all("/group-keys/:groupKey", userMethodGate("GET"), async (c) => {
  const groupKey = c.req.param("groupKey");
  if (groupKeyOrigin(groupKey) === null) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const deps = opsGroupSearchDeps(c);
  const landed = await deps.registry.groupIdOf(groupKey);
  if (landed !== null) return c.json({ groupId: landed, virtual: null });
  const virtual = (await searchOpsGroups(deps, "key", groupKey)).find(
    (row) => row.lifecycle === "virtual",
  );
  if (virtual === undefined) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const template = await autoGroupTemplates(c)(virtual.origin === "outcome" ? "outcome" : "asset");
  return c.json({
    groupId: null,
    virtual: {
      ...virtual,
      templateKind: template.kind,
      templateVersion: template.version,
    },
  });
});

const labelSchema = z
  .strictObject({
    label: z.enum(["official", "scam", "impersonation"]),
    on: z.boolean(),
    /** 处置类（挂 scam / impersonation）必选原因类别；其余写操作只要备注（ADR-0283 §7）。 */
    reason: reasonCategorySchema.optional(),
    note: opsNoteSchema,
  })
  .refine((body) => !(body.on && body.label !== "official" && body.reason === undefined), {
    message: "REASON_REQUIRED",
  });

type LabelBody = z.infer<typeof labelSchema>;

async function applyLabel(
  c: Context<ServerEnv>,
  groupId: string,
  body: LabelBody,
): Promise<
  | { readonly ok: true; readonly value: Record<string, boolean> }
  | { readonly ok: false; readonly error: string }
> {
  const outcome = await groupsOf(c)
    .getByName(groupId)
    .opsFlags({
      actor: consoleActor(c),
      patch: { [body.label]: body.on },
      reason: body.reason ?? "other",
      detail: body.note,
      now: new Date(c.get("nowMs")).toISOString(),
      nowMs: c.get("nowMs"),
    });
  if (!outcome.ok) return outcome;
  await recordOpsAudit(opsDirectory(c), opsActor(c), {
    action: body.on ? "group.label.add" : "group.label.remove",
    targetKind: "group",
    targetId: groupId,
    reason: body.note,
    detail: { label: body.label, category: body.reason ?? null },
  });
  return { ok: true, value: { ...outcome.value } };
}

/** 挂 / 摘一个标识（运营主管）；冲突整次不写（409 FLAG_CONFLICT）。 */
opsPeopleRoutes.all("/groups/:groupId/flags", userMethodGate("PUT"), async (c) => {
  requireOperatorRole(opsActor(c), "lead");
  const body = await readUserBody(c, labelSchema);
  return groupOutcome(c, await applyLabel(c, c.req.param("groupId"), body));
});

/** 虚群上挂 / 摘标识：先落地（不加任何成员），再按落地后的 groupId 执行（ADR-0280 §4）。 */
opsPeopleRoutes.all("/group-keys/:groupKey/flags", userMethodGate("PUT"), async (c) => {
  requireOperatorRole(opsActor(c), "lead");
  const body = await readUserBody(c, labelSchema);
  const groupKey = c.req.param("groupKey");
  if (groupKeyOrigin(groupKey) === null) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const landed = await socialServer(c).marketGroups.materializeByKey(groupKey, c.get("nowMs"));
  if (!landed.ok) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const { groupId } = landed.value;
  const outcome = await applyLabel(c, groupId, body);
  if (!outcome.ok) return groupOutcome(c, outcome);
  return c.json({ ...outcome.value, groupId });
});

/** 取缔（POST，原因类别 + 备注）/ 撤销取缔（DELETE，备注）自建群（运营主管）。 */
opsPeopleRoutes.all("/groups/:groupId/ban", userMethodGate("POST", "DELETE"), async (c) => {
  const actor = opsActor(c);
  requireOperatorRole(actor, "lead");
  const banned = c.req.method === "POST";
  const body = banned
    ? await readUserBody(c, z.strictObject({ reason: reasonCategorySchema, note: opsNoteSchema }))
    : {
        reason: "other" as const,
        ...(await readUserBody(c, z.strictObject({ note: opsNoteSchema }))),
      };
  const groupId = c.req.param("groupId");
  const outcome = await groupsOf(c)
    .getByName(groupId)
    .opsBan({
      actor: consoleActor(c),
      banned,
      reason: body.reason,
      detail: body.note,
      now: new Date(c.get("nowMs")).toISOString(),
      nowMs: c.get("nowMs"),
    });
  if (!outcome.ok) return groupOutcome(c, outcome);
  await recordOpsAudit(opsDirectory(c), actor, {
    action: banned ? "group.takedown" : "group.takedown.undo",
    targetKind: "group",
    targetId: groupId,
    reason: body.note,
    detail: { category: banned ? body.reason : null },
  });
  return c.json(outcome.value);
});

/**
 * 官方群图标（SIGLA-2346，建群弹窗的 Upload…）：与自建群设图标同一条管线——嗅类型、CSAM 扫描、写 R2 后再改群 DO；
 * 只限官方群（自建群的图标归群主）。正文是图片字节。
 */
opsPeopleRoutes.all("/groups/:groupId/icon", userMethodGate("PUT"), async (c) => {
  const actor = opsActor(c);
  requireOperatorRole(actor, "lead");
  const groupId = c.req.param("groupId");
  if (!isGroupId(groupId)) return c.json({ error: "GROUP_NOT_FOUND" }, 404);
  const bucket = c.env.SOCIAL_GROUP_BUCKET;
  if (!bucket) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength === 0) return c.json({ error: "UNSUPPORTED_IMAGE_TYPE" }, 415);
  if (bytes.byteLength > DM_IMAGE_MAX_BYTES) return c.json({ error: "PAYLOAD_TOO_LARGE" }, 413);
  const type = sniffDmImage(bytes);
  if (type === null) return c.json({ error: "UNSUPPORTED_IMAGE_TYPE" }, 415);
  const mime = dmImageMimeOf(type);
  const csam = await csamGate(c.env, bytes, mime, {
    event: "group_csam_match",
    groupId,
    channelId: null,
    userId: actor.operatorId,
  });
  if (!csam.ok) return c.json({ error: csam.error }, csam.status);
  const iconId = newUlid();
  const objectKey = groupIconObjectKey(groupId, iconId);
  await bucket.put(objectKey, bytes, {
    httpMetadata: { contentType: mime, cacheControl: "public, max-age=31536000, immutable" },
  });
  const outcome = await groupsOf(c)
    .getByName(groupId)
    .opsSetOfficialGroupIcon({ actor: consoleActor(c), iconId, nowMs: c.get("nowMs") });
  if (!outcome.ok) {
    await bucket.delete(objectKey).catch(() => undefined);
    return groupOutcome(c, outcome);
  }
  if (outcome.value.previousIconId !== null)
    await bucket
      .delete(groupIconObjectKey(groupId, outcome.value.previousIconId))
      .catch(() => undefined);
  await recordOpsAudit(opsDirectory(c), actor, {
    action: "group.official.icon",
    targetKind: "group",
    targetId: groupId,
    reason: "Official group icon",
  });
  return c.json({ iconUrl: groupIconPath(groupId, iconId) }, 201);
});

const GROUP_ERROR_STATUS: Record<string, 400 | 403 | 404 | 409> = {
  BAD_REQUEST: 400,
  FORBIDDEN: 403,
  GROUP_NOT_FOUND: 404,
  NOT_USER_GROUP: 400,
  FLAG_CONFLICT: 409,
};

function groupOutcome(
  c: Context<ServerEnv>,
  outcome:
    { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string },
) {
  if (!outcome.ok)
    return c.json({ error: outcome.error }, GROUP_ERROR_STATUS[outcome.error] ?? 400);
  return c.json(outcome.value);
}
