/**
 * 运营审计与个人数据访问日志查询（ADR-0283 §7，SIGLA-2310 → 照稿还原 SIGLA-2347）：三个角色都只读，
 * 按人 / 按目标 / 按时间筛，时间倒序 keyset 翻页。
 *  * 目标是一个查询词：原样匹配目标 ID 与请求 ID；像用户的（@用户名 / 地址 / userId）再换成 userId；
 *  * 目标是群键时，结果并入该群键下各群的群治理审计（social `readOpsGroupKeyAudit`：活着的群现读群 DO，
 *    已删除的读 D1 墓碑），两个来源按同一排序键 `createdAt|id` 归并翻页（users `mergeOpsLogPage`）；
 *  * 访问日志的「About」（举报 / 申诉的对象）由条目现查出来（social `createD1OpsAccessSubjects`），不是日志列。
 */
import { Hono, type Context } from "hono";
import { z } from "zod";

import {
  createD1OpsAccessSubjects,
  createD1OpsGroupReader,
  groupKeyOrigin,
  isGroupId,
  readOpsGroupKeyAudit,
  type OpsGroupKeyAuditItem,
} from "@sigla/social/server";
import {
  mergeOpsLogPage,
  normalizeOpsLogInstant,
  opsUserQueryOf,
  parseOpsLogCursor,
  searchOpsAccessLog,
  searchOpsAudit,
  type OpsAuditEntry,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { userMethodGate } from "../users/userHttp";
import { opsDirectory, socialDatabase } from "./opsHttp";
import { opsNamesFor } from "./opsNames";
import { lookupOpsUser } from "./opsPeopleRoutes";

export const opsLogRoutes = new Hono<ServerEnv>();

/** 时间窗边界规范成存储格式再比较（`…T00:00:00Z` 与存储的 `…T00:00:00.000Z` 字典序不同）。 */
const instantSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => normalizeOpsLogInstant(value) ?? value);

const logQuerySchema = z.strictObject({
  operatorId: z.string().min(1).max(64).optional(),
  targetId: z.string().trim().min(1).max(128).optional(),
  since: instantSchema.optional(),
  until: instantSchema.optional(),
  before: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** 按用户名找资源时，每类最多带多少条 ID 进访问日志查询（json_each 一个绑定参数，不受 D1 100 参数限制）。 */
const SUBJECT_RESOURCE_LIMIT = 500;

/** 查询词像用户（@用户名 / 0x 地址 / userId / 合法用户名形状）才换成 userId 一起匹配。 */
async function userIdFor(c: Context<ServerEnv>, raw: string): Promise<string | null> {
  if (opsUserQueryOf(raw) === null) return null;
  return (await lookupOpsUser(c, raw)).user?.userId ?? null;
}

type OpsAuditItem = OpsAuditEntry & { readonly source: "ops" };

opsLogRoutes.all("/audit", userMethodGate("GET"), async (c) => {
  const query = logQuerySchema.parse(c.req.query());
  const raw = query.targetId;
  const targets: string[] = [];
  let group: Awaited<ReturnType<typeof readOpsGroupKeyAudit>> | null = null;
  if (raw !== undefined) {
    targets.push(raw);
    if (groupKeyOrigin(raw) !== null) {
      const cursor = parseOpsLogCursor(query.before);
      const groups = c.env.SOCIAL_GROUP;
      group = await readOpsGroupKeyAudit(
        {
          reader: createD1OpsGroupReader(socialDatabase(c)),
          groupAudit: async (groupId, window) =>
            groups === undefined ? [] : groups.getByName(groupId).opsAudit(window),
        },
        raw,
        {
          since: query.since,
          until: query.until,
          before: cursor === null ? undefined : { createdAt: cursor.createdAt, auditId: cursor.id },
          operatorId: query.operatorId,
          limit: query.limit,
        },
      );
      targets.push(...group.groupIds);
    } else if (!isGroupId(raw)) {
      const userId = await userIdFor(c, raw);
      if (userId !== null && userId !== raw) targets.push(userId);
    }
  }
  const page = await searchOpsAudit(opsDirectory(c).directory, {
    operatorId: query.operatorId,
    targets,
    requestId: raw,
    since: query.since,
    until: query.until,
    before: query.before,
    limit: query.limit,
  });
  const { items, nextBefore } = mergeOpsLogPage<OpsAuditItem | OpsGroupKeyAuditItem>(
    [page.items.map((entry) => ({ ...entry, source: "ops" as const })), group?.items ?? []],
    (item) => ({ createdAt: item.createdAt, id: item.auditId }),
    query.limit,
    page.nextBefore !== null,
  );
  const names = await opsNamesFor(c, {
    userIds: items.flatMap((item) =>
      item.source === "group"
        ? [item.actorId, item.targetUserId]
        : item.targetKind === "user"
          ? [item.targetId]
          : [],
    ),
    groupIds: items.flatMap((item) =>
      item.source === "ops" && item.targetKind === "group" ? [item.targetId] : [],
    ),
    operatorIds: items.flatMap((item) =>
      item.source === "group"
        ? [item.operatorId]
        : [item.operatorId, item.targetKind === "operator" ? item.targetId : null],
    ),
  });
  return c.json({
    items,
    nextBefore,
    names,
    group:
      group === null || raw === undefined
        ? null
        : {
            groupKey: raw,
            groupId: group.landedGroupId,
            groups: group.groupIds.length,
          },
  });
});

opsLogRoutes.all("/access-log", userMethodGate("GET"), async (c) => {
  const query = logQuerySchema.parse(c.req.query());
  const raw = query.targetId;
  const subjects = createD1OpsAccessSubjects(socialDatabase(c));
  const targets: string[] = [];
  if (raw !== undefined) {
    targets.push(raw);
    const userId = await userIdFor(c, raw);
    if (userId !== null)
      targets.push(...(await subjects.resourcesAbout(userId, SUBJECT_RESOURCE_LIMIT)));
  }
  const page = await searchOpsAccessLog(opsDirectory(c).directory, {
    operatorId: query.operatorId,
    targets,
    since: query.since,
    until: query.until,
    before: query.before,
    limit: query.limit,
  });
  const about = await subjects.aboutOf(
    page.items.filter((item) => item.resourceKind === "report").map((item) => item.resourceId),
    page.items.filter((item) => item.resourceKind === "appeal").map((item) => item.resourceId),
  );
  const items = page.items.map((item) => ({
    ...item,
    about: about.get(`${item.resourceKind}:${item.resourceId}`) ?? null,
  }));
  const abouts = items.flatMap((item) => (item.about === null ? [] : [item.about]));
  const names = await opsNamesFor(c, {
    userIds: abouts.flatMap((entry) =>
      entry.kind === "report" ? [entry.targetUserId, entry.groupOwnerId] : [entry.appellantId],
    ),
    groupIds: abouts.map((entry) =>
      entry.kind === "report" ? entry.targetGroupId : entry.groupId,
    ),
    operatorIds: [],
  });
  return c.json({ items, nextBefore: page.nextBefore, names });
});
