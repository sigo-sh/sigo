// 群标识与取缔（ADR-0278 §2、ADR-0282 §7、ADR-0283 §5 §7，SIGLA-2313）：运营台平台级动作的纯规则。
//  * 三个标识：官方 / 诈骗 / 冒充。官方与诈骗 / 冒充互斥，诈骗与冒充也互斥——
//    一个群要么是平台背书的官方群，要么是被判定为诈骗 / 冒充的群，不能同时挂。
//  * 取缔 = 归档 + `banned_at`：群只读、退出目录与搜索，自建群归档满 30 天由保留期作业删除（ADR-0278 §9）。
//    `banned_at` 让运营台区分「被取缔」与「owner 主动解散」，撤销取缔时只恢复被取缔的群。
import type { GroupOrigin } from "../../social.types";

export const GROUP_OPS_FLAGS = ["official", "scam", "impersonation"] as const;
export type GroupOpsFlag = (typeof GROUP_OPS_FLAGS)[number];

export interface GroupOpsFlagState {
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
}

export type GroupOpsFlagPatch = Partial<GroupOpsFlagState>;

export type GroupOpsFlagError = "FLAG_CONFLICT";

/** 运营台可挂标识的最低角色：运营主管及以上（ADR-0283 §5）。 */
export const GROUP_OPS_FLAG_MIN_ROLE = "lead" as const;

export function groupOpsFlagsOf(state: GroupOpsFlagState): readonly GroupOpsFlag[] {
  return GROUP_OPS_FLAGS.filter((flag) => state[flag]);
}

/** 诈骗 / 冒充标识里的任意一个 = 群页要红色警示、加入前二次确认。 */
export function groupOpsWarned(state: Pick<GroupOpsFlagState, "scam" | "impersonation">): boolean {
  return state.scam || state.impersonation;
}

/** 标识互斥：官方 × 诈骗 / 冒充、诈骗 × 冒充不能同时为真。 */
export function groupOpsFlagsConflict(state: GroupOpsFlagState): boolean {
  if (state.official && (state.scam || state.impersonation)) return true;
  return state.scam && state.impersonation;
}

/**
 * 合并一次标识变更；冲突时返回 `FLAG_CONFLICT`，不做部分写入。
 * 显式传 `false` 可以摘掉任意标识（含官方），互斥判定只看合并后的状态。
 */
export function applyGroupOpsFlags(
  current: GroupOpsFlagState,
  patch: GroupOpsFlagPatch,
):
  | { readonly ok: true; readonly flags: GroupOpsFlagState }
  | { readonly ok: false; readonly error: GroupOpsFlagError } {
  const next: GroupOpsFlagState = {
    official: patch.official ?? current.official,
    scam: patch.scam ?? current.scam,
    impersonation: patch.impersonation ?? current.impersonation,
  };
  if (groupOpsFlagsConflict(next)) return { ok: false, error: "FLAG_CONFLICT" };
  return { ok: true, flags: next };
}

export interface GroupOpsState extends GroupOpsFlagState {
  readonly archived: boolean;
  readonly bannedAt: string | null;
  readonly bannedReason: string | null;
  readonly bannedBy: string | null;
}

/** 运营台群详情 / 列表的一行（SOCIAL_DB 投影 + 群 DO 审计）。 */
export interface GroupOpsSearchRow {
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: "public" | "private";
  readonly groupKey: string | null;
  /** 群主（自建群 = 用户；官方群 = Sigla 系统身份；自动群 = null）。 */
  readonly ownerId: string | null;
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
  readonly memberCount: number;
  readonly messages24h: number;
  readonly createdAt: string;
  readonly lastActiveAt: string;
  readonly archivedAt: string | null;
  readonly bannedAt: string | null;
}

// ── 运营台群生命周期与取缔状态（ADR-0280 §5、ADR-0282 §4、ADR-0279 §4，SIGLA-2345）──────────────────────────

/** 自建群归档（解散 / 取缔）后的保留期：满 30 天删除（ADR-0278 §9）。 */
export const GROUP_OPS_USER_RETENTION_MS = 30 * 86_400_000;
/** 自动群归档后的保留期：满 1 年删除（ADR-0280 §5）。 */
export const GROUP_OPS_AUTO_RETENTION_MS = 365 * 86_400_000;
/** 群 DO 删除后，墓碑与群治理审计的保留期（ADR-0279 §4：审计保留 1 年）。 */
export const GROUP_OPS_TOMBSTONE_RETENTION_MS = 365 * 86_400_000;

/**
 * 运营台统一的群生命周期（ADR-0280 §5 的四态）：
 *  * virtual = 有资格的自动群、还没人加入（没有 groupId，也没有群 DO）；
 *  * active = 群 DO 在、没归档；
 *  * archived = 只读：自动群无可交易市场满宽限 / 自建群 owner 解散 / 运营取缔；
 *  * deleted = 群 DO 已删，只剩墓碑与审计。
 * 取缔是自建群在 archived 之上的一个状态（见 {@link GroupOpsTakedown}），不是第五态。
 */
export type GroupOpsLifecycle = "virtual" | "active" | "archived" | "deleted";

export function groupOpsLifecycleOf(input: {
  readonly groupId: string | null;
  readonly archivedAt: string | null;
  readonly deletedAt?: string | null;
}): GroupOpsLifecycle {
  if (input.groupId === null) return "virtual";
  if ((input.deletedAt ?? null) !== null) return "deleted";
  return input.archivedAt === null ? "active" : "archived";
}

/** 取缔状态：何时、谁（operatorId）、原因、什么时候删除（归档满 30 天）。 */
export interface GroupOpsTakedown {
  readonly at: string;
  readonly by: string | null;
  readonly reason: string | null;
  readonly deletesAt: string;
}

function plusMs(iso: string, ms: number): string {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? new Date(at + ms).toISOString() : iso;
}

/** 归档的群什么时候被删除：自建群归档满 30 天、自动群满 1 年；没归档 = null。 */
export function groupOpsDeletesAtOf(origin: GroupOrigin, archivedAt: string | null): string | null {
  if (archivedAt === null) return null;
  return plusMs(
    archivedAt,
    origin === "user" ? GROUP_OPS_USER_RETENTION_MS : GROUP_OPS_AUTO_RETENTION_MS,
  );
}

export function groupOpsTakedownOf(input: {
  readonly origin: GroupOrigin;
  readonly archivedAt: string | null;
  readonly bannedAt: string | null;
  readonly bannedBy: string | null;
  readonly bannedReason: string | null;
}): GroupOpsTakedown | null {
  if (input.bannedAt === null) return null;
  return {
    at: input.bannedAt,
    by: input.bannedBy,
    reason: input.bannedReason,
    deletesAt:
      groupOpsDeletesAtOf(input.origin, input.archivedAt ?? input.bannedAt) ??
      plusMs(input.bannedAt, GROUP_OPS_USER_RETENTION_MS),
  };
}

/** 墓碑为什么删：owner 解散 / 运营取缔 / 自动群归档满 1 年。 */
export type GroupDeletedReason = "dissolved" | "taken_down" | "retention";

export function groupDeletedReasonOf(input: {
  readonly origin: GroupOrigin;
  readonly bannedAt: string | null;
}): GroupDeletedReason {
  if (input.origin !== "user") return "retention";
  return input.bannedAt === null ? "dissolved" : "taken_down";
}

// ── 群查询的三种查法（SIGLA-2345）──────────────────────────────────────────────────────────────────────

export type GroupOpsSearchBy = "market" | "key" | "id";
