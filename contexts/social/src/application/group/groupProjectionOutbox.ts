// 群 DO → SOCIAL_DB / 收件箱 DO 的投影 topic（ADR-0279 §4 / §5，ADR-0330 §2）：群目录行与「谁在哪个群」行都是可重建的投影，
// 由群 DO 在变更的同一 transactionSync 里经 `@sigla/durable-work` 的 outbox 写一行「目标的最新完整状态」（合并键 = 目标），
// alarm 里 `drainOutbox` 投递。D1 侧按 version 幂等（只接受更新的版本），所以重投、乱序重试都不会把投影写旧。
import { defineTrustedOutboxTopic, enqueue } from "@sigla/durable-work";

import type { ContentReport } from "../../domain/reports/contentReports";
import type { GroupOrigin, GroupRole, GroupVisibility } from "../../domain/social.types";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";

export interface GroupDirectoryProjection {
  readonly kind: "directory";
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
  readonly ownerId: string | null;
  readonly memberCount: number;
  readonly createdAt: string;
  readonly lastActiveAt: string;
  readonly archivedAt: string | null;
  /** 自动群的群键（SIGLA-2298；自建群 null）。升级前排进 outbox 的旧行没有这两个字段：按 null / false 写。 */
  readonly groupKey?: string | null;
  readonly official?: boolean;
  /** 运营台群标识（SIGLA-2313）：诈骗 / 冒充。旧行缺省按 false 写。 */
  readonly scam?: boolean;
  readonly impersonation?: boolean;
  /** 取缔时刻（SIGLA-2313）；NULL = 未被取缔（归档可能来自解散或生命周期）。 */
  readonly bannedAt?: string | null;
  /** 近 24 小时消息数（SIGLA-2301，ADR-0284 §5）：群 DO 小时桶汇总，随 60 秒节流投影写回。 */
  readonly messages24h?: number;
  /** 规范化群名 / 绑定符号（SIGLA-2301）：搜索前缀匹配用，旧行缺省按 "" 写。 */
  readonly nameKey?: string;
  readonly symbolKey?: string;
  readonly version: number;
}

/** `role = null` = 已不是成员（D1 侧删行）。 */
export interface GroupMembershipProjection {
  readonly kind: "membership";
  readonly groupId: string;
  readonly userId: string;
  readonly role: GroupRole | null;
  readonly joinedAt: string | null;
  /** 禁言到期（SIGLA-2329：成员列表显示「Muted · 剩余」）；升级前排进 outbox 的旧行缺省按 null 写。 */
  readonly timedOutUntil?: string | null;
  readonly version: number;
}

/**
 * 成员关系投影的本人收件箱副本（ADR-0281 §3，SIGLA-2290）：收件箱 DO 不读 D1，也不由客户端告知群列表。
 * 加入时带上当时各频道的 head，游标从那里开始；退出 / 被移出带 `role = null`。
 * 群名 / 可见性 / 归档态一并带上，收件箱条目不必回读群 DO 就能渲染。
 */
export interface GroupInboxMembershipProjection {
  readonly kind: "inboxMembership";
  readonly groupId: string;
  readonly userId: string;
  readonly name: string;
  readonly visibility: GroupVisibility;
  readonly role: GroupRole | null;
  readonly joinedAt: string | null;
  readonly archivedAt: string | null;
  readonly heads: readonly { readonly channelId: string; readonly lastSeq: number }[];
  readonly version: number;
}

/**
 * 群消息举报投影（ADR-0282 §5，SIGLA-2306）：群 DO 收票、冻结证据后经 outbox 写 SOCIAL_DB `content_reports`。
 * 举报的同步路径不碰 D1；回执只需群 DO 记下「这人举报过这条」。
 */
export interface GroupReportProjection {
  readonly kind: "report";
  readonly report: ContentReport;
  readonly version: number;
}

/**
 * 邀请 token → 群 ID 的全局索引（ADR-0278 §7，SIGLA-2307）：D1 里只放这一对照，链接的过期 / 次数 / 撤销
 * 仍只住群 DO；Worker 拿到 token 后按索引定位群再问 DO。索引行不需要删（群删除后 DO 回 not found）。
 */
export interface GroupInviteIndexProjection {
  readonly kind: "inviteIndex";
  readonly token: string;
  readonly groupId: string;
  readonly version: number;
}

export type GroupProjection =
  | GroupDirectoryProjection
  | GroupMembershipProjection
  | GroupInboxMembershipProjection
  | GroupReportProjection
  | GroupInviteIndexProjection;

/** 投影的合并目标：同一目标只留最新一版。 */
export function groupProjectionTarget(projection: GroupProjection): string {
  switch (projection.kind) {
    case "directory":
      return "directory";
    case "membership":
      return `membership:${projection.userId}`;
    case "report":
      return `report:${projection.report.reportId}`;
    case "inviteIndex":
      return `invite:${projection.token}`;
    case "inboxMembership":
      return `inbox:${projection.userId}`;
  }
}

export const GROUP_PROJECTION_TOPIC = defineTrustedOutboxTopic<GroupProjection>(
  "group_projection",
  { coalesceKey: groupProjectionTarget },
);

/** 把一份投影写进 outbox（调用方负责包在变更的同一事务里）。同一目标只留最新一版。 */
export function enqueueGroupProjection(
  storage: ChannelStorage,
  projection: GroupProjection,
  nowMs: number,
): void {
  enqueue(storage.sql, GROUP_PROJECTION_TOPIC, projection, { now: nowMs, trace: null });
}
