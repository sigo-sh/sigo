// 群页进入前后的门、群标识与申诉摘要（SIGLA-2335 照 `*-group-gates` / `*-group-guest` / `*-group-appeal` 稿）。
// 两壳只渲染与本地化：
//  * 门：被本群封禁 / 被移出私密群 = 只留群头（无频道栏、置顶、在线数、头部动作），整页一句处置 + 申诉；
//    不存在（含私密群对非成员）连群名也不给；社区规则门不在这里（只换输入区，消息照常可读）。
//  * 群标识（ADR-0282 §7）：运营挂的诈骗 / 冒充，所有人看到红色警示，加入前二次确认。两个都挂时按诈骗。
//  * 申诉摘要（ADR-0282 §5）：处置 / 原因类别 / 时间 / 谁来复核。自建群 staff 的处置由该群 admin 复核，
//    AutoMod、社交撤权、自动群与官方群的处置由 Sigla 复核。
//  * 系统通知横幅：举报结果 / 申诉成立走 Sigla 系统通知通道，同群未读的在群页挂一条可关的横幅；
//    申诉驳回已由处置通知横幅说（Appeal denied），这里不重复。
import type {
  GroupNoticeView,
  GroupView,
  SocialSystemNotificationView,
} from "../value-objects/groupProtocol";
import type { GroupNoticeBanner } from "./groupThreadStatus";

export type GroupFlag = "scam" | "impersonation";

/** 运营挂的群标识；没挂 = null。 */
export function groupFlagOf(
  view: Pick<GroupView, "scam" | "impersonation"> | null,
): GroupFlag | null {
  if (view?.scam === true) return "scam";
  if (view?.impersonation === true) return "impersonation";
  return null;
}

/**
 * 群页的门：
 *  * `open` = 正常群页（成员 / 公开群访客 / 被移出公开群的人，读得到消息）；
 *  * `sanctioned` = 被本群封禁，或被移出私密群（服务端只给群名与处置通知）：只留群头 + 处置面板；
 *  * `not-found` = 群不存在 / 私密群对非成员（同答，不可探测）：标题也不给群名。
 * `banner` 是面板上那条处置的通知横幅（带申诉状态）；旧服务端没下发通知 = null。
 */
export type GroupPageGate =
  | { readonly kind: "open" }
  | { readonly kind: "not-found" }
  | {
      readonly kind: "sanctioned";
      readonly sanction: "ban" | "kick";
      readonly banner: GroupNoticeBanner | null;
    };

export function groupPageGateOf(input: {
  readonly status: "loading" | "ready" | "not-found" | "error";
  readonly view: Pick<GroupView, "banned" | "myRole" | "visibility"> | null;
  /** `groupThreadStatusOf(...).notices`：挂着的处置通知（新 → 旧）。 */
  readonly notices: readonly GroupNoticeBanner[];
}): GroupPageGate {
  if (input.status === "not-found") return { kind: "not-found" };
  const view = input.view;
  if (view === null) return { kind: "open" };
  if (view.banned === true) return sanctioned("ban", input.notices);
  if (view.myRole === null && view.visibility === "private")
    return sanctioned("kick", input.notices);
  return { kind: "open" };
}

function sanctioned(
  sanction: "ban" | "kick",
  notices: readonly GroupNoticeBanner[],
): GroupPageGate {
  return {
    kind: "sanctioned",
    sanction,
    banner: notices.find((banner) => banner.notice.kind === sanction) ?? null,
  };
}

/** 门是否只留群头：被处置 / 不存在时不渲染频道栏、置顶、在线数与头部动作。 */
export function groupPageIsBare(gate: GroupPageGate): boolean {
  return gate.kind !== "open";
}

/** 申诉摘要里的「处置」：壳按种类本地化（禁言带时长或到期时刻）。 */
export type GroupAppealDecision =
  | { readonly kind: "muted-for"; readonly minutes: number }
  | { readonly kind: "muted-until"; readonly until: string }
  | { readonly kind: "muted" }
  | { readonly kind: "message_removed" }
  | { readonly kind: "message_held" }
  | { readonly kind: "kick" }
  | { readonly kind: "ban" }
  | { readonly kind: "social_suspended" };

export interface GroupAppealSummary {
  readonly decision: GroupAppealDecision;
  /** 原因类别码（服务端下发，壳翻文案）。 */
  readonly reason: string;
  /** 处置时刻（ISO）。 */
  readonly at: string;
  /** 谁来复核：本群 admin / Sigla。 */
  readonly reviewer: "group-admins" | "sigla";
}

export function groupAppealSummaryOf(
  group: Pick<GroupView, "origin" | "official">,
  notice: GroupNoticeView,
  mutedMinutes: number | null,
): GroupAppealSummary {
  const automod = notice.reason === "automod";
  const byAdmins =
    group.origin === "user" &&
    group.official !== true &&
    !automod &&
    notice.kind !== "social_suspended";
  return {
    decision: decisionOf(notice, automod, mutedMinutes),
    reason: notice.reason,
    at: notice.createdAt,
    reviewer: byAdmins ? "group-admins" : "sigla",
  };
}

function decisionOf(
  notice: GroupNoticeView,
  automod: boolean,
  mutedMinutes: number | null,
): GroupAppealDecision {
  if (notice.kind !== "timeout") return { kind: notice.kind };
  if (automod && mutedMinutes !== null) return { kind: "muted-for", minutes: mutedMinutes };
  if (notice.expiresAt !== null && Number.isFinite(Date.parse(notice.expiresAt)))
    return { kind: "muted-until", until: notice.expiresAt };
  return { kind: "muted" };
}

/** 群页上的系统通知横幅（照 `*-group-notices` 稿 report-actioned / report-no-violation / appeal-upheld）。 */
export interface GroupSystemBanner {
  readonly notificationId: string;
  readonly kind: "report-actioned" | "report-no-violation" | "appeal-upheld";
}

/** 本群未读的举报结果 / 申诉成立通知 → 横幅（新 → 旧，至多 2 条）。 */
export function groupSystemBannersOf(
  notifications: readonly SocialSystemNotificationView[],
  groupId: string,
): readonly GroupSystemBanner[] {
  const banners: GroupSystemBanner[] = [];
  for (const notification of notifications) {
    if (banners.length >= 2) break;
    if (notification.readAt !== null || notification.groupId !== groupId) continue;
    const kind = systemBannerKindOf(notification);
    if (kind !== null) banners.push({ notificationId: notification.notificationId, kind });
  }
  return banners;
}

function systemBannerKindOf(
  notification: SocialSystemNotificationView,
): GroupSystemBanner["kind"] | null {
  if (notification.kind === "report_result")
    return notification.outcome === "actioned"
      ? "report-actioned"
      : notification.outcome === "no_violation"
        ? "report-no-violation"
        : null;
  return notification.outcome === "accepted" ? "appeal-upheld" : null;
}
