// 会话列表群行与群邀请行的展示派生（SIGLA-2332，稿 `web-sidebar` / `mobile-bot`）：未读口径、静音 / 归档标记、
// 通知级别可选档、邀请人展示名。两壳只照它出样式与文案。
import type { GroupVisibility } from "../social.types";
import type {
  GroupHeadView,
  GroupInboxEntryView,
  GroupNotifyLevel,
} from "../value-objects/groupInboxProtocol";
import { groupEffectiveNotify, groupMentionCount, groupUnreadCount } from "./groupInboxView";

export interface GroupListRowState {
  /** 此刻生效的通知级别（限时静音中 = none）。 */
  readonly notify: GroupNotifyLevel;
  /** 行上挂静音图标：生效级别是 none。 */
  readonly quiet: boolean;
  /** 行上挂 Archived：收件箱条目或群头任一说归档（ADR-0280 §5：只读、不计新未读）。 */
  readonly archived: boolean;
  readonly unreadCount: number;
  readonly mentionCount: number;
}

/**
 * 群行状态。`viewing` = 正开着这个群（已读回写到收件箱前的那一瞬不算未读）。
 * 归档以条目与群头两处的并集为准，计数随之归零——不会出现「Archived + 未读角标」。
 */
export function groupListRowStateOf(
  entry: GroupInboxEntryView,
  head: GroupHeadView | null | undefined,
  nowMs: number,
  viewing = false,
): GroupListRowState {
  const notify = groupEffectiveNotify(entry, nowMs);
  const archived = entry.archivedAt !== null || head?.archived === true;
  const counted = !viewing && !archived;
  return {
    notify,
    quiet: notify === "none",
    archived,
    unreadCount: counted ? groupUnreadCount(entry, head) : 0,
    mentionCount: counted ? groupMentionCount(entry) : 0,
  };
}

/** 通知级别可选档（ADR-0281 §6）：公开群只有 mentions / none，私密群多 all。顺序即菜单顺序。 */
export function groupNotifyLevelsFor(visibility: GroupVisibility): readonly GroupNotifyLevel[] {
  return visibility === "private" ? ["all", "mentions", "none"] : ["mentions", "none"];
}

/**
 * 邀请人资料要不要现取：邀请快照里已有展示名就不取（返回空串 = 关掉公开资料请求）；
 * 旧邀请行没有快照时按 `invitedBy` 现取。
 */
export function groupInviterLookupId(
  entry: Pick<GroupInboxEntryView, "inviteInviterName" | "invitedBy">,
): string {
  return entry.inviteInviterName == null ? (entry.invitedBy ?? "") : "";
}

/** 邀请人展示名：快照优先，回落现取的名字；都没有（含资料未到 / 临时错误的空名）→ null，不画「Invited by」行。 */
export function groupInviterNameOf(
  entry: Pick<GroupInboxEntryView, "inviteInviterName">,
  fetchedName: string,
): string | null {
  const name = entry.inviteInviterName ?? fetchedName;
  return name === "" ? null : name;
}
