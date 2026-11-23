// 群审核的 Worker 侧编排（SIG-33，从 groupRoutes 搬来；ADR-0282 §4 §5，ADR-0283 §6）：
// 举报（消息 / 用户 / 群）、本群举报队列与处理、申诉列表与复核、审核设置、防突袭、链接白名单、屏蔽词、
// 消息 / 成员处置、慢速模式、审计读。
// 群内权限与状态由群 DO 判（同目录 `groupGovernance` / `groupReports` 与 `groupModerationSettings` 的同步用例）；
// 这里只管 DO 之外的跨存储事实：staff 角色（取群 DO 视图）、运营账号身份（standing）、举报 / 申诉 / 处置记录（D1）、
// 申诉复核权（本群 admin 名册）。结果用联合类型，HTTP 状态映射留在壳。
import { groupReportViewOf, groupReportViewsOf } from "../../../domain/calculators/groupReportView";
import type { GroupModerationReason } from "../../../domain/group/groupModeration";
import { isGroupStaff } from "../../../domain/group/groupRoles";
import { groupReportHandledSince } from "../../../domain/group/moderation/groupReportQueue";
import {
  groupAppealReviewAccess,
  type AppealStatus,
  type ContentAppeal,
  type ContentDisposition,
  type DispositionKind,
} from "../../../domain/reports/dispositions";
import type { GroupRole, ReportReason, ReportStatus } from "../../../domain/social.types";
import type {
  GroupMessageView,
  GroupModerationSettingsView,
  GroupNoticeView,
  GroupReportView,
} from "../../../domain/value-objects/groupProtocol";
import type { ModerationAppealRepository } from "../../../infrastructure/d1/d1ModerationAppeals";
import { resolveAppeal, type ResolveAppealError } from "../../moderation/appeals";
import {
  reportGroup,
  reportUser,
  resolveContentReport,
  type ContentReportRepository,
  type ReportResultNotifier,
} from "../../moderation/contentReports";
import type { DmReportNotifier } from "../../moderation/dmModeration";
import type { SocialStandingService } from "../../standing/socialStanding";
import type { GroupHost } from "../entry/groupEntry";
import type { GroupModerationWriteResult } from "../groupModerationSettings";
import { fail, ok, type GroupOutcome } from "../groupOutcome";
import type {
  GroupGovernanceError,
  GroupModerationActorInput,
  ModerateMemberOutcome,
  SetGroupSlowModeOutcome,
} from "./groupGovernance";
import type { GroupGovernanceAuditView } from "./groupGovernanceStore";
import type { GroupReportError } from "./groupReports";

/** 群 DO 的审核 RPC 面（`SocialGroup` 实现；测试用 `@sigla/social/testing` 的 `createFakeGroupHost`）。 */
export interface GroupModerationHost {
  /** 群 DO 视图：判 staff 角色、判举报人能否读到这个群（私密群非成员 / 不存在 = null）。 */
  view: GroupHost["view"];
  /** 举报一条群消息：群 DO 冻结证据、幂等收票、经 outbox 写队列；第三人举报自动待审。 */
  reportMessage(
    groupId: string,
    input: {
      readonly reporterId: string;
      readonly channelId: string;
      readonly seq: number;
      readonly reason: ReportReason;
      readonly detail: string | null;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<
    | { readonly ok: true; readonly reportId: string; readonly duplicate: boolean }
    | { readonly ok: false; readonly error: GroupReportError }
  >;
  /** 审核设置快照；非成员 = null。 */
  moderationSettings(
    groupId: string,
    userId: string,
    nowMs: number,
  ): Promise<GroupModerationSettingsView | null>;
  setRaidMode(
    groupId: string,
    input: {
      readonly userId: string;
      readonly active: boolean;
      readonly durationSeconds?: number;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupModerationWriteResult>;
  appendLinkHost(
    groupId: string,
    input: {
      readonly userId: string;
      readonly host: string;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupModerationWriteResult>;
  removeLinkHost(
    groupId: string,
    input: { readonly userId: string; readonly host: string; readonly now: string },
  ): Promise<GroupModerationWriteResult>;
  replaceBlockedTerms(
    groupId: string,
    input: {
      readonly userId: string;
      readonly terms: readonly string[];
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupModerationWriteResult>;
  moderateMessage(
    groupId: string,
    input: GroupModerationActorInput & {
      readonly channelId: string;
      readonly seq: number;
      readonly action: "message_remove" | "message_hold" | "message_release";
      readonly reason: GroupModerationReason;
      readonly detail: string | null;
      readonly now: string;
    },
  ): Promise<
    | {
        readonly ok: true;
        readonly message: GroupMessageView | null;
        readonly notice: GroupNoticeView | null;
      }
    | { readonly ok: false; readonly error: GroupGovernanceError }
  >;
  moderateMember(
    groupId: string,
    input: GroupModerationActorInput & {
      readonly targetUserId: string;
      readonly action:
        "member_timeout" | "member_untimeout" | "member_kick" | "member_ban" | "member_unban";
      readonly reason: GroupModerationReason;
      readonly detail: string | null;
      readonly durationSeconds?: number;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<ModerateMemberOutcome>;
  setSlowMode(
    groupId: string,
    input: GroupModerationActorInput & {
      readonly channelId: string;
      readonly seconds: number;
      readonly reason: GroupModerationReason;
      readonly detail: string | null;
      readonly now: string;
    },
  ): Promise<SetGroupSlowModeOutcome>;
  /** 群治理审计；非 staff = null。 */
  governanceAudit(
    groupId: string,
    userId: string,
    limit: number,
  ): Promise<readonly GroupGovernanceAuditView[] | null>;
}

/** 群 staff 处置落一条 `content_dispositions`（`dispositionRecords.record`：写失败只记日志，不回滚原动作）。 */
export interface GroupStaffDispositionInput {
  readonly dispositionId: string;
  readonly reportId: null;
  readonly source: "group_staff";
  readonly reviewScope: "ops" | "group";
  readonly kind: DispositionKind;
  readonly targetUserId: string | null;
  readonly targetGroupId: string;
  readonly targetChannelId: string | null;
  readonly targetSeq: number | null;
  readonly targetMessageId: string | null;
  readonly actorId: string;
  readonly actorRole: GroupRole;
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly expiresAt: string | null;
  readonly evidenceJson: string | null;
  readonly now: string;
}

export interface GroupModerationDependencies {
  readonly host: GroupModerationHost;
  readonly standing: Pick<SocialStandingService, "operatorIdOf">;
  readonly reports: Pick<
    ContentReportRepository,
    | "findUserReport"
    | "findGroupReport"
    | "insert"
    | "countForReporterSince"
    | "find"
    | "resolve"
    | "markGroupHandled"
    | "listForGroup"
  >;
  /** 新举报进运营队列的通知（与私信举报同一个）。 */
  readonly reportNotifier: DmReportNotifier;
  /** 举报处理结果通知举报人。 */
  readonly resultNotifier: ReportResultNotifier;
  readonly appeals: Pick<
    ModerationAppealRepository,
    | "listGroupAppeals"
    | "findAppeal"
    | "findDisposition"
    | "resolveAppeal"
    | "markDispositionRevoked"
    | "notifyAppealResult"
  >;
  /** 本群 admin / owner 名册（SOCIAL_DB 成员投影）：申诉复核判「除处置人外还有没有 admin」。 */
  readonly adminIds: (groupId: string) => Promise<readonly string[]>;
  readonly users: {
    /** 未注销用户才有结果；没设用户名的不能被举报。 */
    findUser(userId: string): Promise<{ readonly username: string | null } | null>;
  };
  readonly dispositions: {
    /** 自建群（origin=user）归本群 admin 复核，其余归运营。 */
    reviewScopeOf(groupId: string): Promise<"ops" | "group">;
    record(input: GroupStaffDispositionInput): Promise<unknown>;
  };
  /** 申诉成立时撤销原处置（群 DO / 社交撤权）；返回是否真的回滚了原动作。 */
  readonly revoke: (disposition: ContentDisposition, reviewerId: string) => Promise<boolean>;
  readonly log: (event: string, fields: Record<string, unknown>) => void;
}

type StaffAccessError = "GROUP_NOT_FOUND" | "FORBIDDEN";

/**
 * staff 面的入参在 staff 判定**之后**才读（壳里是 zod 解析 / 读 body）：非成员 / 非 staff 先拿到 404 / 403，
 * 不先因坏入参回 400——与搬迁前的拒绝顺序一致，也不向非 staff 暴露端点的入参形状。
 */
export type StaffInput<T> = () => T | Promise<T>;

export interface GroupReportReceipt {
  readonly reportId: string;
  readonly status: ReportStatus;
  /** 重复举报：返回首次那条（壳回 200 而不是 201）。 */
  readonly duplicate: boolean;
}

/** 本群申诉队列的一条：申诉 + 原处置 + 是否「复议自己的处置」（ADR-0282 §5）。 */
export interface GroupAppealEntry extends ContentAppeal {
  readonly disposition: ContentDisposition;
  readonly reconsider: boolean;
}

export type GroupModerationWriteError = Extract<GroupModerationWriteResult, { ok: false }>["error"];

export interface GroupModerationService {
  /** 举报一条群消息（SIGLA-2306）。 */
  reportMessage(
    actorId: string,
    groupId: string,
    input: {
      readonly channelId: string;
      readonly seq: number;
      readonly reason: ReportReason;
      readonly detail: string | null;
    },
    nowMs: number,
  ): Promise<GroupOutcome<GroupReportReceipt, GroupReportError>>;
  /** 举报群内一个用户：已登录未加入的访客也能举报（能读到这个群、没被封禁即可，SIGLA-2329）。 */
  reportUser(
    actorId: string,
    groupId: string,
    targetUserId: string,
    input: { readonly reason: ReportReason; readonly detail: string | null },
    nowMs: number,
  ): Promise<GroupOutcome<GroupReportReceipt, "GROUP_NOT_FOUND" | "USER_NOT_FOUND">>;
  /** 举报一个群：只到运营队列。 */
  reportGroup(
    actorId: string,
    groupId: string,
    input: { readonly reason: ReportReason; readonly detail: string | null },
    nowMs: number,
  ): Promise<GroupOutcome<GroupReportReceipt, "GROUP_NOT_FOUND">>;
  /** 本群举报队列（moderator 及以上）；Handled 只看近 30 天。 */
  reports(
    actorId: string,
    groupId: string,
    query: StaffInput<{
      readonly status: ReportStatus | "handled";
      readonly limit: number;
    }>,
    nowMs: number,
  ): Promise<GroupOutcome<readonly GroupReportView[], StaffAccessError>>;
  /** 处理本群举报（moderator 及以上）：优先级原因只记群内结论，留给运营结案。 */
  resolveReport(
    actorId: string,
    groupId: string,
    reportId: string,
    status: StaffInput<"resolved" | "dismissed">,
    nowMs: number,
  ): Promise<GroupOutcome<GroupReportView, StaffAccessError | "REPORT_NOT_FOUND">>;
  /** 本群申诉队列（admin / owner）：处置人看不到自己的处置被申诉，owner 无其他 admin 时复议。 */
  appeals(
    actorId: string,
    groupId: string,
    query: StaffInput<{ readonly status: AppealStatus; readonly limit: number }>,
  ): Promise<GroupOutcome<readonly GroupAppealEntry[], StaffAccessError>>;
  /** 复核本群申诉（admin / owner）。 */
  resolveAppeal(
    actorId: string,
    groupId: string,
    appealId: string,
    input: StaffInput<{ readonly decision: "accepted" | "rejected"; readonly reason: string }>,
    nowMs: number,
  ): Promise<
    GroupOutcome<
      { readonly appeal: ContentAppeal; readonly revoked: boolean },
      StaffAccessError | ResolveAppealError
    >
  >;
  settings(
    actorId: string,
    groupId: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupModerationSettingsView, "GROUP_NOT_FOUND">>;
  setRaidMode(
    actorId: string,
    groupId: string,
    input: { readonly active: boolean; readonly durationSeconds?: number },
    nowMs: number,
  ): Promise<GroupOutcome<GroupModerationSettingsView, GroupModerationWriteError>>;
  appendLinkHost(
    actorId: string,
    groupId: string,
    host: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupModerationSettingsView, GroupModerationWriteError>>;
  removeLinkHost(
    actorId: string,
    groupId: string,
    host: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupModerationSettingsView, GroupModerationWriteError>>;
  replaceBlockedTerms(
    actorId: string,
    groupId: string,
    terms: readonly string[],
    nowMs: number,
  ): Promise<GroupOutcome<GroupModerationSettingsView, GroupModerationWriteError>>;
  /** 删 / 标待审 / 解除一条群消息；运营账号以运营身份处置（ADR-0283 §6）；staff 处置落处置记录。 */
  moderateMessage(
    actorId: string,
    groupId: string,
    input: {
      readonly channelId: string;
      readonly seq: number;
      readonly action: "remove" | "hold" | "release";
      readonly reason: GroupModerationReason;
      readonly detail: string | null;
    },
    nowMs: number,
  ): Promise<GroupOutcome<GroupMessageView | null, GroupGovernanceError>>;
  /** 禁言 / 解除禁言 / 移出 / 封禁 / 解封；运营账号以运营身份处置；staff 处置落处置记录。 */
  moderateMember(
    actorId: string,
    groupId: string,
    targetUserId: string,
    input: {
      readonly action: "timeout" | "untimeout" | "kick" | "ban" | "unban";
      readonly reason: GroupModerationReason;
      readonly detail: string | null;
      readonly durationSeconds?: number;
    },
    nowMs: number,
  ): Promise<GroupOutcome<GroupNoticeView | null, GroupGovernanceError>>;
  setSlowMode(
    actorId: string,
    groupId: string,
    channelId: string,
    seconds: number,
    nowMs: number,
  ): Promise<GroupOutcome<number, GroupGovernanceError>>;
  /** 群治理审计（moderator 及以上；非 staff 不泄露内容）。 */
  audit(
    actorId: string,
    groupId: string,
    limit: number,
  ): Promise<GroupOutcome<readonly GroupGovernanceAuditView[], "FORBIDDEN">>;
}

const MESSAGE_ACTIONS = {
  remove: "message_remove",
  hold: "message_hold",
  release: "message_release",
} as const;

const MEMBER_ACTIONS = {
  timeout: "member_timeout",
  untimeout: "member_untimeout",
  kick: "member_kick",
  ban: "member_ban",
  unban: "member_unban",
} as const;

export function createGroupModeration(deps: GroupModerationDependencies): GroupModerationService {
  /** staff 的群视图；不是成员 = GROUP_NOT_FOUND，成员但不是 staff = FORBIDDEN。 */
  async function staffRoleOf(
    groupId: string,
    userId: string,
  ): Promise<GroupOutcome<GroupRole, StaffAccessError>> {
    const view = await deps.host.view(groupId, userId);
    if (view === null) return fail("GROUP_NOT_FOUND");
    if (view.myRole === null || !isGroupStaff(view.myRole)) return fail("FORBIDDEN");
    return ok(view.myRole);
  }

  /** 申诉复核只给 admin / owner（moderator = FORBIDDEN）。 */
  async function appealReviewerRoleOf(
    groupId: string,
    userId: string,
  ): Promise<GroupOutcome<"owner" | "admin", StaffAccessError>> {
    const role = await staffRoleOf(groupId, userId);
    if (!role.ok) return role;
    if (role.value !== "admin" && role.value !== "owner") return fail("FORBIDDEN");
    return ok(role.value);
  }

  /** 自建群申诉复核资格（ADR-0282 §5，SIGLA-2329）：按本群 admin 名册判「除处置人外还有没有 admin」。 */
  async function appealAccessResolver(groupId: string) {
    const admins = await deps.adminIds(groupId);
    return (input: {
      readonly originalActorId: string;
      readonly reviewerId: string;
      readonly reviewerRole: "owner" | "admin";
    }) =>
      groupAppealReviewAccess({
        ...input,
        otherAdminExists: admins.some((id) => id !== input.originalActorId),
      });
  }

  /** 运营账号（ADR-0283 §6）以运营身份处置：带 operatorId + via persona；普通成员只带 userId。 */
  async function actorInputOf(actorId: string): Promise<GroupModerationActorInput> {
    const operatorId = await deps.standing.operatorIdOf(actorId);
    return operatorId === null
      ? { userId: actorId }
      : { userId: actorId, operatorId, via: "persona" };
  }

  /** 群 DO 的设置写结果 → 服务结果。 */
  function settingsResult(
    result: GroupModerationWriteResult,
  ): GroupOutcome<GroupModerationSettingsView, GroupModerationWriteError> {
    return result.ok ? ok(result.settings) : fail(result.error);
  }

  /**
   * 处置记录的复核范围。与落记录同一个容错口径：处置已在群 DO 生效，读群目录投影失败（如 SOCIAL_DB 未绑定）
   * 不能把已生效的处置变成 5xx——退回运营复核（`"ops"`，搬迁前的兜底语义）并记日志。
   */
  async function reviewScopeOrOps(groupId: string): Promise<"ops" | "group"> {
    try {
      return await deps.dispositions.reviewScopeOf(groupId);
    } catch (error) {
      deps.log("content_disposition_scope_failed", {
        groupId,
        error: error instanceof Error ? error.message : "unknown",
      });
      return "ops";
    }
  }

  /**
   * staff 处置成功后落处置记录（SIGLA-2311）：只有本群 staff 落（运营账号不是成员时不落），actorRole = 处置时角色。
   */
  async function recordStaffDisposition(
    groupId: string,
    actorId: string,
    disposition: Pick<
      GroupStaffDispositionInput,
      | "dispositionId"
      | "kind"
      | "targetUserId"
      | "targetChannelId"
      | "targetSeq"
      | "targetMessageId"
      | "reason"
      | "detail"
      | "expiresAt"
      | "evidenceJson"
      | "now"
    >,
  ): Promise<void> {
    const role = await staffRoleOf(groupId, actorId);
    if (!role.ok) return;
    await deps.dispositions.record({
      ...disposition,
      reportId: null,
      source: "group_staff",
      reviewScope: await reviewScopeOrOps(groupId),
      targetGroupId: groupId,
      actorId,
      actorRole: role.value,
    });
  }

  const reportDeps = {
    reports: deps.reports,
    notifier: deps.reportNotifier,
    log: deps.log,
  };

  return {
    async reportMessage(actorId, groupId, input, nowMs) {
      const result = await deps.host.reportMessage(groupId, {
        reporterId: actorId,
        channelId: input.channelId,
        seq: input.seq,
        reason: input.reason,
        detail: input.detail,
        now: new Date(nowMs).toISOString(),
        nowMs,
      });
      if (!result.ok) return fail(result.error);
      return ok({ reportId: result.reportId, status: "open", duplicate: result.duplicate });
    },

    async reportUser(actorId, groupId, targetUserId, input, nowMs) {
      const view = await deps.host.view(groupId, actorId);
      if (view === null || view.banned) return fail("GROUP_NOT_FOUND");
      const target = await deps.users.findUser(targetUserId);
      if (targetUserId === actorId || target === null || target.username === null)
        return fail("USER_NOT_FOUND");
      const result = await reportUser(reportDeps, {
        reporterId: actorId,
        targetUserId,
        targetGroupId: groupId,
        reason: input.reason,
        detail: input.detail,
        now: new Date(nowMs).toISOString(),
      });
      return ok({
        reportId: result.report.reportId,
        status: result.report.status,
        duplicate: result.duplicate,
      });
    },

    async reportGroup(actorId, groupId, input, nowMs) {
      const view = await deps.host.view(groupId, actorId);
      if (view === null || view.banned) return fail("GROUP_NOT_FOUND");
      const result = await reportGroup(reportDeps, {
        reporterId: actorId,
        targetGroupId: groupId,
        reason: input.reason,
        detail: input.detail,
        now: new Date(nowMs).toISOString(),
      });
      return ok({
        reportId: result.report.reportId,
        status: result.report.status,
        duplicate: result.duplicate,
      });
    },

    async reports(actorId, groupId, readQuery, nowMs) {
      const role = await staffRoleOf(groupId, actorId);
      if (!role.ok) return role;
      const query = await readQuery();
      const reports = await deps.reports.listForGroup(
        groupId,
        query.status,
        query.limit,
        groupReportHandledSince(nowMs),
      );
      return ok(groupReportViewsOf(reports));
    },

    async resolveReport(actorId, groupId, reportId, readStatus, nowMs) {
      const role = await staffRoleOf(groupId, actorId);
      if (!role.ok) return role;
      const status = await readStatus();
      const report = await resolveContentReport(
        { reports: deps.reports, notifier: deps.resultNotifier, log: deps.log },
        reportId,
        status,
        `group:${groupId}:${actorId}`,
        new Date(nowMs).toISOString(),
        { staffOfGroupId: groupId },
      );
      if (report === null) return fail("REPORT_NOT_FOUND");
      return ok(groupReportViewOf(report));
    },

    async appeals(actorId, groupId, readQuery) {
      const role = await appealReviewerRoleOf(groupId, actorId);
      if (!role.ok) return role;
      const query = await readQuery();
      const entries = await deps.appeals.listGroupAppeals(groupId, query.status, query.limit);
      const accessOf = await appealAccessResolver(groupId);
      return ok(
        entries.flatMap((entry): GroupAppealEntry[] => {
          const access = accessOf({
            originalActorId: entry.appeal.originalActorId,
            reviewerId: actorId,
            reviewerRole: role.value,
          });
          return access === "none"
            ? []
            : [
                {
                  ...entry.appeal,
                  disposition: entry.disposition,
                  reconsider: access === "reconsider",
                },
              ];
        }),
      );
    },

    async resolveAppeal(actorId, groupId, appealId, readInput, nowMs) {
      const role = await appealReviewerRoleOf(groupId, actorId);
      if (!role.ok) return role;
      const input = await readInput();
      const appeal = await deps.appeals.findAppeal(appealId);
      if (appeal === null || appeal.groupId !== groupId || appeal.reviewScope !== "group")
        return fail("APPEAL_NOT_FOUND");
      const disposition = await deps.appeals.findDisposition(appeal.dispositionId);
      if (disposition === null) return fail("APPEAL_NOT_FOUND");
      const groupAccess = (await appealAccessResolver(groupId))({
        originalActorId: appeal.originalActorId,
        reviewerId: actorId,
        reviewerRole: role.value,
      });
      const result = await resolveAppeal(
        {
          appeals: deps.appeals,
          revoke: (target) => deps.revoke(target, actorId),
        },
        {
          appealId: appeal.appealId,
          decision: input.decision,
          reviewerId: actorId,
          reason: input.reason,
          now: new Date(nowMs).toISOString(),
          disposition,
          groupAccess,
        },
      );
      return "error" in result ? fail(result.error) : ok(result);
    },

    async settings(actorId, groupId, nowMs) {
      const settings = await deps.host.moderationSettings(groupId, actorId, nowMs);
      return settings === null ? fail("GROUP_NOT_FOUND") : ok(settings);
    },

    async setRaidMode(actorId, groupId, input, nowMs) {
      return settingsResult(
        await deps.host.setRaidMode(groupId, {
          userId: actorId,
          active: input.active,
          ...(input.durationSeconds === undefined
            ? {}
            : { durationSeconds: input.durationSeconds }),
          now: new Date(nowMs).toISOString(),
          nowMs,
        }),
      );
    },

    async appendLinkHost(actorId, groupId, host, nowMs) {
      return settingsResult(
        await deps.host.appendLinkHost(groupId, {
          userId: actorId,
          host,
          now: new Date(nowMs).toISOString(),
          nowMs,
        }),
      );
    },

    async removeLinkHost(actorId, groupId, host, nowMs) {
      return settingsResult(
        await deps.host.removeLinkHost(groupId, {
          userId: actorId,
          host,
          now: new Date(nowMs).toISOString(),
        }),
      );
    },

    async replaceBlockedTerms(actorId, groupId, terms, nowMs) {
      return settingsResult(
        await deps.host.replaceBlockedTerms(groupId, {
          userId: actorId,
          terms,
          now: new Date(nowMs).toISOString(),
          nowMs,
        }),
      );
    },

    async moderateMessage(actorId, groupId, input, nowMs) {
      const now = new Date(nowMs).toISOString();
      const result = await deps.host.moderateMessage(groupId, {
        ...(await actorInputOf(actorId)),
        channelId: input.channelId,
        seq: input.seq,
        action: MESSAGE_ACTIONS[input.action],
        reason: input.reason,
        detail: input.detail,
        now,
      });
      if (!result.ok) return fail(result.error);
      if (input.action !== "release" && result.notice !== null)
        await recordStaffDisposition(groupId, actorId, {
          dispositionId: result.notice.noticeId,
          kind: MESSAGE_ACTIONS[input.action],
          targetUserId: result.message?.senderId ?? null,
          targetChannelId: input.channelId,
          targetSeq: input.seq,
          targetMessageId: result.message?.id ?? null,
          reason: input.reason,
          detail: input.detail,
          expiresAt: null,
          evidenceJson: result.message === null ? null : JSON.stringify(result.message),
          now,
        });
      return ok(result.message);
    },

    async moderateMember(actorId, groupId, targetUserId, input, nowMs) {
      const now = new Date(nowMs).toISOString();
      const result = await deps.host.moderateMember(groupId, {
        ...(await actorInputOf(actorId)),
        targetUserId,
        action: MEMBER_ACTIONS[input.action],
        reason: input.reason,
        detail: input.detail,
        ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
        now,
        nowMs,
      });
      if (!result.ok) return fail(result.error);
      if (input.action !== "unban" && input.action !== "untimeout" && result.notice !== null)
        await recordStaffDisposition(groupId, actorId, {
          dispositionId: result.notice.noticeId,
          kind: MEMBER_ACTIONS[input.action],
          targetUserId,
          targetChannelId: null,
          targetSeq: null,
          targetMessageId: null,
          reason: input.reason,
          detail: input.detail,
          expiresAt: result.notice.expiresAt,
          evidenceJson: null,
          now,
        });
      return ok(result.notice);
    },

    async setSlowMode(actorId, groupId, channelId, seconds, nowMs) {
      const result = await deps.host.setSlowMode(groupId, {
        ...(await actorInputOf(actorId)),
        channelId,
        seconds,
        reason: "other",
        detail: null,
        now: new Date(nowMs).toISOString(),
      });
      return result.ok ? ok(result.seconds) : fail(result.error);
    },

    async audit(actorId, groupId, limit) {
      const audit = await deps.host.governanceAudit(groupId, actorId, limit);
      return audit === null ? fail("FORBIDDEN") : ok(audit);
    },
  };
}
