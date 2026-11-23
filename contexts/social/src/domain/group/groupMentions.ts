// 群提及的规则（SIGLA-2293，PRD §D / ADR-0281 §3 §6）：结构化 entity，服务端不解析正文。
// 发送侧：输入框产出 kernel entity，壳按 mention 直接映射成群 wire（`groupMentionsOfEntities`，SIG-249）；
// 群 DO 只校验区间形状与 `@全体` 权限（`normalizeGroupMentions`），再算出要进谁的收件箱
//（`groupMentionRecipients`：回复对被回复者等同一次提及）。单条上限 5 / 新成员 1 属发送规则 R9（SIGLA-2303），不在这里。
import { validEntitiesOf, type Entity } from "@sigla/chat-kernel";

import type { GroupRole } from "../social.types";
import type { GroupMentionKind } from "../value-objects/groupInboxProtocol";
import {
  GROUP_MENTION_ENTITY_LIMIT,
  type GroupMentionEntity,
  type GroupRpcError,
} from "../value-objects/groupProtocol";
import { groupRoleRank } from "./groupRoles";

/** `@全体` 至少要这个角色（ADR-0281 §6：admin 及以上；自动群 / 官方群另由运营身份决定，SIGLA-2282）。 */
const MENTION_ALL_MIN_RANK = groupRoleRank("admin");

/** R9 提及上限（ADR-0282 §2）：单条 @ 用户 ≤ 5 个，新成员档 ≤ 1 个。 */
export const GROUP_MENTION_USER_LIMIT = 5;
export const GROUP_NEW_MEMBER_MENTION_USER_LIMIT = 1;

/** 这一档单条能 @ 多少人（直接决定发送被拒的阈值，也供选人面板展示）。 */
export function groupMentionUserLimitOf(tier: "new" | "standard" | "verified"): number {
  return tier === "new" ? GROUP_NEW_MEMBER_MENTION_USER_LIMIT : GROUP_MENTION_USER_LIMIT;
}

/** R9 计数判定：`@全体` 不算「@ 用户」，只按提及的 userId 数。 */
export function groupMentionDenialOf(
  mentions: readonly GroupMentionEntity[],
  tier: "new" | "standard" | "verified",
  /** 本群的上限（自动群模板 / 单群覆盖可调，SIGLA-2346）；缺省 = ADR 默认值。 */
  limits?: { readonly standard: number; readonly newMember: number },
): "TOO_MANY_MENTIONS" | null {
  const users = mentions.filter((entity) => entity.kind === "user").length;
  const limit =
    limits === undefined
      ? groupMentionUserLimitOf(tier)
      : tier === "new"
        ? limits.newMember
        : limits.standard;
  return users > limit ? "TOO_MANY_MENTIONS" : null;
}

/** 能不能发 `@全体`（自建群：admin 及以上，ADR-0281 §6）。选人面板与群 DO 同一条判据。 */
export function canMentionAll(role: GroupRole | null): boolean {
  return role !== null && groupRoleRank(role) >= MENTION_ALL_MIN_RANK;
}

/**
 * `@全体` 的实际判据（ADR-0282 R9，SIGLA-2312）：
 *  * 自建群：admin 及以上；
 *  * 自动群 / 官方群：只许运营账号（群角色不豁免）。
 */
export function canMentionAllInGroup(
  role: GroupRole | null,
  options: { readonly operator: boolean; readonly restrictedToOperator: boolean },
): boolean {
  return options.restrictedToOperator ? options.operator : canMentionAll(role);
}

/** 选人候选是否匹配 `@` 后已打的字：用户名前缀或展示名包含（不区分大小写）。 */
export function groupMentionCandidateMatches(
  candidate: { readonly username: string; readonly displayName: string | null },
  query: string,
): boolean {
  const needle = query.toLowerCase();
  return (
    candidate.username.toLowerCase().startsWith(needle) ||
    (candidate.displayName ?? "").toLowerCase().includes(needle)
  );
}

/** 选人候选最多几个（v1 没有成员列表接口：取本频道最近发言的人）。 */
export const GROUP_MENTION_CANDIDATE_LIMIT = 8;

/** 本频道最近发言的人（新到旧、去重、排除自己），作选人候选。 */
export function groupMentionCandidateIds(
  items: readonly { readonly senderId: string }[],
  selfId: string,
  limit = GROUP_MENTION_CANDIDATE_LIMIT,
): string[] {
  const candidates = new Set<string>();
  for (let index = items.length - 1; index >= 0 && candidates.size < limit; index -= 1) {
    const senderId = items[index]?.senderId;
    if (senderId !== undefined && senderId !== selfId) candidates.add(senderId);
  }
  return [...candidates];
}

/** `@全体` 能力（admin 及以上；自动群 / 官方群按服务端下发）。 */
export function groupCanMentionAll(input: {
  readonly role: GroupRole | null;
  readonly allowAll?: boolean | undefined;
}): boolean {
  return input.allowAll ?? canMentionAll(input.role);
}

function entityOf(raw: unknown): GroupMentionEntity | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, start, end, userId } = raw as Record<string, unknown>;
  if (typeof start !== "number" || typeof end !== "number") return null;
  if (kind === "all") return { kind: "all", start, end };
  if (kind === "user" && typeof userId === "string" && userId.length > 0 && userId.length <= 128)
    return { kind: "user", start, end, userId };
  return null;
}

/**
 * 校验客户端给的提及：区间在正文内、以 `@` 起头、互不重叠，总数不超过协议上限；`@全体` 只有 admin 及以上。
 * 合法 → 按起点排序后的 entity；形状不对 → `BAD_REQUEST`。
 * 区间与重叠交给 kernel 的 `validEntitiesOf`，这里只校验提及语法与 `@全体` 权限。
 */
export function normalizeGroupMentions(
  body: string,
  raw: unknown,
  role: GroupRole,
  permission: { readonly operator: boolean; readonly restrictedToOperator: boolean } = {
    operator: false,
    restrictedToOperator: false,
  },
):
  | { readonly ok: true; readonly mentions: readonly GroupMentionEntity[] }
  | { readonly ok: false; readonly error: GroupRpcError } {
  if (raw === undefined || raw === null) return { ok: true, mentions: [] };
  if (!Array.isArray(raw) || raw.length > GROUP_MENTION_ENTITY_LIMIT)
    return { ok: false, error: "BAD_REQUEST" };
  const candidates: Entity[] = [];
  for (const item of raw) {
    const entity = entityOf(item);
    if (entity === null) return { ok: false, error: "BAD_REQUEST" };
    candidates.push(
      entity.kind === "all"
        ? { kind: "mention", start: entity.start, end: entity.end, target: { kind: "all" } }
        : {
            kind: "mention",
            start: entity.start,
            end: entity.end,
            target: { kind: "user", id: entity.userId },
          },
    );
  }
  const valid = validEntitiesOf(body, candidates);
  if (valid.length !== candidates.length) return { ok: false, error: "BAD_REQUEST" };
  const mentions: GroupMentionEntity[] = [];
  for (const entity of valid) {
    if (entity.kind !== "mention") return { ok: false, error: "BAD_REQUEST" };
    if (body[entity.start] !== "@") return { ok: false, error: "BAD_REQUEST" };
    mentions.push(
      entity.target.kind === "all"
        ? { kind: "all", start: entity.start, end: entity.end }
        : { kind: "user", start: entity.start, end: entity.end, userId: entity.target.id },
    );
  }
  if (mentions.some((entity) => entity.kind === "all") && !canMentionAllInGroup(role, permission))
    return { ok: false, error: "MENTION_ALL_FORBIDDEN" };
  return { ok: true, mentions };
}

/**
 * 一条新消息要进谁的收件箱（ADR-0281 §3）：被 @ 的成员 + 被回复者（等同一次提及）。去重、排除发送者自己；
 * 同一人既被回复又被 @ 只算一次、记为回复（推送文案更具体）。`@全体` 不按人计数（ADR-0279 §2）。回复者排在最前。
 */
export function groupMentionRecipients(input: {
  readonly senderId: string;
  readonly mentions: readonly GroupMentionEntity[];
  readonly replyToSenderId: string | null;
}): { readonly userId: string; readonly kind: GroupMentionKind }[] {
  const recipients = new Map<string, GroupMentionKind>();
  if (input.replyToSenderId !== null && input.replyToSenderId !== input.senderId)
    recipients.set(input.replyToSenderId, "reply");
  for (const entity of input.mentions)
    if (
      entity.kind === "user" &&
      entity.userId !== input.senderId &&
      !recipients.has(entity.userId)
    )
      recipients.set(entity.userId, "mention");
  return [...recipients].map(([userId, kind]) => ({ userId, kind }));
}

/**
 * 输入框的 kernel entity → 群 wire 的提及（SIG-249）：只取 mention，`@全体` 与人都按区间原样带过去；
 * cashtag / skill / link 群 wire 还没有对应字段，先当普通文字（SIG-251 再接）。
 */
export function groupMentionsOfEntities(entities: readonly Entity[]): GroupMentionEntity[] {
  const mentions: GroupMentionEntity[] = [];
  for (const entity of entities) {
    if (entity.kind !== "mention") continue;
    if (entity.target.kind === "all")
      mentions.push({ kind: "all", start: entity.start, end: entity.end });
    else if (entity.target.kind === "user")
      mentions.push({
        kind: "user",
        start: entity.start,
        end: entity.end,
        userId: entity.target.id,
      });
  }
  return mentions;
}
