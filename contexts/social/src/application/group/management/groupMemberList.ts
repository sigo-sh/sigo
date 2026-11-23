// 群成员列表（SIGLA-2329，handoff「成员列表走 SOCIAL_DB `group_memberships` 投影」）：
// keyset 每页 50、用户名前缀搜索、**不唤醒群 DO**。投影由群 DO 经 outbox 写入，最终一致（刚入群的人可能晚一拍出现）。
//
// 两种翻页：
//  * 浏览：按角色从高到低、加入早到晚、user_id 兜底（D1 索引 `group_memberships_member_list`）；
//  * 搜索：用户名在 USER_DB、成员关系在 SOCIAL_DB，两库不能 join——按用户名前缀在 USER_DB keyset 取候选，
//    再在本群投影里过滤，凑满一页或扫够上限就停（大佬拍板：查询时两库求交，改名即时生效、无冗余）。
// 游标对客户端不透明（base64url JSON），两种模式互不通用。
import { groupActiveTimeoutUntil } from "../../../domain/calculators/groupThreadStatus";
import type { GroupRole, GroupVisibility } from "../../../domain/social.types";
import type { GroupMemberPage, GroupMemberView } from "../../../domain/value-objects/groupProtocol";

export const GROUP_MEMBER_PAGE_SIZE = 50;
/** 搜索时每轮从 USER_DB 取的候选数与最多轮数：一次请求至多扫 500 个用户名。 */
const SEARCH_SCAN_BATCH = 100;
const SEARCH_SCAN_ROUNDS = 5;

export interface GroupMemberRow {
  readonly userId: string;
  readonly role: GroupRole;
  readonly roleRank: number;
  readonly joinedAt: string;
  readonly timedOutUntil: string | null;
}

export interface GroupMemberBrowseCursor {
  readonly roleRank: number;
  readonly joinedAt: string;
  readonly userId: string;
}

export interface GroupMemberListPorts {
  /** 群目录投影（存在性 + 可见性）；未落地 / 不存在 = null。 */
  readonly group: (groupId: string) => Promise<{ readonly visibility: GroupVisibility } | null>;
  readonly roleOf: (groupId: string, userId: string) => Promise<GroupRole | null>;
  readonly page: (
    groupId: string,
    after: GroupMemberBrowseCursor | null,
    limit: number,
  ) => Promise<readonly GroupMemberRow[]>;
  readonly byUserIds: (
    groupId: string,
    userIds: readonly string[],
  ) => Promise<readonly GroupMemberRow[]>;
  readonly staffCount: (groupId: string) => Promise<number>;
  readonly usernamesByPrefix: (
    prefix: string,
    after: string | null,
    limit: number,
  ) => Promise<readonly { readonly userId: string; readonly username: string }[]>;
}

export interface GroupMemberListInput {
  readonly groupId: string;
  readonly actorId: string;
  /** 运营账号（ADR-0283 §6）：不在群里也能看成员列表（处置入口与群 staff 同口径）。 */
  readonly operator: boolean;
  readonly query?: string;
  readonly cursor?: string;
  readonly nowMs: number;
}

export type GroupMemberListResult =
  | { readonly ok: true; readonly value: GroupMemberPage }
  | { readonly ok: false; readonly error: "GROUP_NOT_FOUND" | "FORBIDDEN" | "BAD_REQUEST" };

type Cursor =
  | { readonly mode: "browse"; readonly after: GroupMemberBrowseCursor }
  | { readonly mode: "search"; readonly after: string };

function encodeCursor(cursor: Cursor): string {
  return btoa(JSON.stringify(cursor)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(raw: string): Cursor | null {
  try {
    const value: unknown = JSON.parse(atob(raw.replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    if (record["mode"] === "search" && typeof record["after"] === "string")
      return { mode: "search", after: record["after"] };
    const after = record["after"] as Record<string, unknown> | undefined;
    if (
      record["mode"] === "browse" &&
      typeof after === "object" &&
      after !== null &&
      typeof after["roleRank"] === "number" &&
      typeof after["joinedAt"] === "string" &&
      typeof after["userId"] === "string"
    )
      return {
        mode: "browse",
        after: {
          roleRank: after["roleRank"],
          joinedAt: after["joinedAt"],
          userId: after["userId"],
        },
      };
    return null;
  } catch {
    return null;
  }
}

/** 搜索词 → 用户名前缀：去掉前导 `@`、小写；用户名只含 `[a-z0-9]`，其余形状一律搜不到。 */
export function groupMemberSearchPrefix(query: string): string | null {
  const prefix = query.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9]{1,20}$/.test(prefix) ? prefix : null;
}

function viewOf(row: GroupMemberRow, nowMs: number, username?: string): GroupMemberView {
  return {
    userId: row.userId,
    role: row.role,
    joinedAt: row.joinedAt,
    // 禁言态派生在 domain（与群页输入区锁同一判据）：过期 / 坏值 = 没禁言。
    timedOutUntil: groupActiveTimeoutUntil(row.timedOutUntil, nowMs),
    ...(username === undefined ? {} : { username }),
  };
}

export async function listGroupMemberPage(
  ports: GroupMemberListPorts,
  input: GroupMemberListInput,
): Promise<GroupMemberListResult> {
  const group = await ports.group(input.groupId);
  if (group === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  if (!input.operator && (await ports.roleOf(input.groupId, input.actorId)) === null)
    // 访客看不到成员列表（ADR-0278 §3）；私密群对非成员同「不存在」，不泄露存在性。
    return { ok: false, error: group.visibility === "private" ? "GROUP_NOT_FOUND" : "FORBIDDEN" };
  const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor);
  if (input.cursor !== undefined && cursor === null) return { ok: false, error: "BAD_REQUEST" };

  const query = input.query?.trim() ?? "";
  if (query === "") {
    if (cursor !== null && cursor.mode !== "browse") return { ok: false, error: "BAD_REQUEST" };
    const rows = await ports.page(input.groupId, cursor?.after ?? null, GROUP_MEMBER_PAGE_SIZE + 1);
    const page = rows.slice(0, GROUP_MEMBER_PAGE_SIZE);
    const last = page.at(-1);
    return {
      ok: true,
      value: {
        members: page.map((row) => viewOf(row, input.nowMs)),
        nextCursor:
          rows.length > GROUP_MEMBER_PAGE_SIZE && last !== undefined
            ? encodeCursor({
                mode: "browse",
                after: { roleRank: last.roleRank, joinedAt: last.joinedAt, userId: last.userId },
              })
            : null,
        // 首页带上 staff 人数（设计稿分区标题「Staff · n」）；翻页不再重复算。
        ...(cursor === null ? { staffCount: await ports.staffCount(input.groupId) } : {}),
      },
    };
  }

  if (cursor !== null && cursor.mode !== "search") return { ok: false, error: "BAD_REQUEST" };
  const prefix = groupMemberSearchPrefix(query);
  if (prefix === null) return { ok: true, value: { members: [], nextCursor: null } };
  const members: GroupMemberView[] = [];
  let after = cursor?.after ?? null;
  let exhausted = false;
  for (
    let round = 0;
    round < SEARCH_SCAN_ROUNDS && members.length < GROUP_MEMBER_PAGE_SIZE;
    round++
  ) {
    const candidates = await ports.usernamesByPrefix(prefix, after, SEARCH_SCAN_BATCH);
    if (candidates.length < SEARCH_SCAN_BATCH) exhausted = true;
    if (candidates.length === 0) break;
    const rows = new Map(
      (
        await ports.byUserIds(
          input.groupId,
          candidates.map((candidate) => candidate.userId),
        )
      ).map((row) => [row.userId, row]),
    );
    for (const candidate of candidates) {
      after = candidate.username;
      const row = rows.get(candidate.userId);
      if (row === undefined) continue;
      members.push(viewOf(row, input.nowMs, candidate.username));
      if (members.length === GROUP_MEMBER_PAGE_SIZE) {
        exhausted = exhausted && candidate === candidates.at(-1);
        break;
      }
    }
    if (exhausted) break;
  }
  return {
    ok: true,
    value: {
      members,
      nextCursor: exhausted || after === null ? null : encodeCursor({ mode: "search", after }),
    },
  };
}
