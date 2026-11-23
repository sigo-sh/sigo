// 群入口用例（Worker 侧，SIGLA-2289）：建群、加入、退出、领票。跨用户事实（是否设了用户名）与群 DO 都经端口注入，
// apps/server 只装配。成员与群资料的不变量在群 DO 里判（`groupAuthority`），这里只做 DO 之前的门与编排。
import { isProtectedIdentityName } from "@sigla/users/server";

import {
  groupChannelIdOf,
  groupIdOf,
  normalizeGroupName,
} from "../../../domain/group/groupIdentity";
import type { GroupInviteTtl } from "../../../domain/group/groupInvites";
import type { GroupRole } from "../../../domain/social.types";
import { memberSnapshotFrom } from "../../../domain/standing/socialStanding";
import type {
  GroupConnectMode,
  GroupConnectResponse,
  GroupCreateResponse,
  GroupInvitationPrecheckReason,
  GroupInvitationView,
  GroupInviteJoinResponse,
  GroupInviteLinkView,
  GroupInvitePreview,
  GroupJoinRequestView,
  GroupJoinResponse,
  GroupLeaveResponse,
  GroupView,
} from "../../../domain/value-objects/groupProtocol";
import {
  GROUP_TICKET_TTL_MS,
  signGroupTicket,
  type GroupTicketClaims,
} from "../../../infrastructure/ticket/groupTicket";
import type { SocialStandingService } from "../../standing/socialStanding";
import type {
  CreateUserGroupInput,
  GroupAuthorityView,
  GroupMemberSnapshotInput,
  GroupPreview,
  MaterializeAutoGroupInput,
} from "../groupAuthority";
import { fail, isoOf, ok, type GroupOutcome } from "../groupOutcome";
import type { GroupViewPresenter } from "./groupViewPresenter";

/** 群 DO 的 RPC 面（按群 ID 寻址）。 */
export interface GroupHost {
  create(
    groupId: string,
    input: CreateUserGroupInput,
  ): Promise<GroupOutcome<{ readonly defaultChannelId: string }>>;
  join(
    groupId: string,
    input: {
      readonly userId: string;
      readonly now: string;
      readonly nowMs: number;
      readonly snapshot?: GroupMemberSnapshotInput;
    },
  ): Promise<GroupOutcome<{ readonly role: GroupRole; readonly joined: boolean }>>;
  leave(
    groupId: string,
    input: { readonly userId: string; readonly nowMs: number },
  ): Promise<GroupOutcome<{ readonly left: boolean }>>;
  /** 自动群落地（幂等，SIGLA-2298）。 */
  materialize(
    groupId: string,
    input: MaterializeAutoGroupInput,
  ): Promise<GroupOutcome<{ readonly materialized: boolean }>>;
  /** 群 DO 视图（私密群非成员 / 不存在 = null）。 */
  view(groupId: string, userId: string | null): Promise<GroupAuthorityView | null>;
  /**
   * 嵌入预览（ADR-0284 §1，SIGLA-2299）：默认频道最新 3 条 + head + 在线数。
   * 与身份无关（群 DO 只读存储与扇出名册），market 预览的边缘缓存在 Worker 侧。
   */
  preview(groupId: string): Promise<GroupPreview | null>;
  /**
   * 领票判定：身份（成员角色 / 访客）、分片与读法；null = 群对他不存在（私密群非成员 / 不存在）。
   * `banned` = 被封禁（群页照常打开，但领不到票）。
   */
  connect(groupId: string, userId: string | null): Promise<GroupAdmitDecision | null>;
  /**
   * 领票时刷新成员行的信任档 / 合规快照（ADR-0282 §3 §8，SIGLA-2302）。
   * 只对成员调用；信任档 24 小时有效，撤权与社区规则同意每次覆盖。
   */
  refreshMemberSnapshot(
    groupId: string,
    input: {
      readonly userId: string;
      readonly trustTier: GroupMemberSnapshotInput["trustTier"];
      readonly snapshotAtMs: number;
      readonly suspended: boolean;
      readonly suspendedUntil?: string | null;
      readonly termsAccepted: boolean;
    },
  ): Promise<void>;
  /** 邀请链接落地页预览（非成员也能读）；群不存在 = null。 */
  invitePreview(groupId: string, token: string, nowMs: number): Promise<GroupInvitePreview | null>;
  /** 经邀请链接进群 / 生成入群申请（ADR-0278 §7）。 */
  joinByInvite(
    groupId: string,
    input: {
      readonly token: string;
      readonly userId: string;
      readonly now: string;
      readonly nowMs: number;
      readonly snapshot?: GroupMemberSnapshotInput;
    },
  ): Promise<GroupOutcome<GroupInviteJoinResponse>>;
  inviteLinks(
    groupId: string,
    input: { readonly actorId: string; readonly nowMs: number },
  ): Promise<GroupOutcome<readonly GroupInviteLinkView[]>>;
  createInviteLink(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly ttl: GroupInviteTtl;
      readonly maxUses: number | null;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<GroupInviteLinkView>>;
  revokeInviteLink(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly token: string;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<GroupInviteLinkView>>;
  /** 待审批的入群申请（moderator 及以上）。 */
  joinRequests(
    groupId: string,
    actorId: string,
  ): Promise<GroupOutcome<readonly GroupJoinRequestView[]>>;
  decideJoinRequest(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly requestId: string;
      readonly action: "approve" | "reject";
      readonly now: string;
      readonly nowMs: number;
      readonly snapshot?: GroupMemberSnapshotInput;
    },
  ): Promise<GroupOutcome<{ readonly joined: boolean }>>;
  /** 定向邀请的群内预检（只读）：null = 群内状态允许。 */
  invitationPrecheck(
    groupId: string,
    input: { readonly actorId: string; readonly inviteeId: string },
  ): Promise<GroupInvitationPrecheckReason | null>;
  /** 成员邀请指定用户（对方策略由调用方先判）；邀请行投进对方收件箱。 */
  inviteMember(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly inviteeId: string;
      readonly inviterName?: string | null;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<GroupInvitationView>>;
  /** 被邀请人接受 / 拒绝群邀请。 */
  respondInvitation(
    groupId: string,
    input: {
      readonly userId: string;
      readonly invitationId: string;
      readonly accept: boolean;
      readonly now: string;
      readonly nowMs: number;
      readonly snapshot?: GroupMemberSnapshotInput;
    },
  ): Promise<GroupOutcome<{ readonly joined: boolean }>>;
}

/** 群 DO 的领票判定结果（ADR-0279 §3 §7）。 */
export type GroupAdmitDecision =
  | {
      readonly kind: "admit";
      readonly role: GroupRole | null;
      readonly shard: number;
      readonly mode: GroupConnectMode;
    }
  | { readonly kind: "banned" };

export interface GroupEntryServiceDependencies {
  /** 是否已设用户名（findUser 对未注销用户才有结果；ADR-0278 §4）。 */
  readonly users: { isNamed(userId: string): Promise<boolean> };
  readonly host: GroupHost;
  readonly standing: Pick<SocialStandingService, "standingOf" | "tradingOf">;
  /** ULID 生成（测试可钉）。 */
  readonly newUlid: () => string;
  /** 领票 HMAC 密钥；按需取（缺配置由壳在真用到时 503，不连累建群 / 加入）。 */
  readonly ticketSecret: () => string;
  readonly presenter: GroupViewPresenter;
}

/** 入口用例的拒绝一律走结果联合（SIG-23），HTTP 状态映射留在壳。 */
export interface GroupEntryService {
  /** 成员快照（ADR-0282 §3 §8）：社交身份 + HL 成交事实，`memberSnapshotFrom` 产出；无用户 = USER_NOT_FOUND。 */
  snapshotOf(userId: string, nowMs: number): Promise<GroupOutcome<GroupMemberSnapshotInput>>;
  create(
    actorId: string,
    rawName: unknown,
    nowMs: number,
    options?: { readonly visibility?: "public" | "private"; readonly approvalRequired?: boolean },
  ): Promise<GroupOutcome<GroupCreateResponse>>;
  join(actorId: string, groupId: string, nowMs: number): Promise<GroupOutcome<GroupJoinResponse>>;
  leave(actorId: string, groupId: string, nowMs: number): Promise<GroupOutcome<GroupLeaveResponse>>;
  claimTicket(
    actorId: string | null,
    groupId: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupConnectResponse>>;
  /** 群视图（私密群非成员 / 不存在 = GROUP_NOT_FOUND）。 */
  view(groupId: string, viewerId: string | null, nowMs: number): Promise<GroupOutcome<GroupView>>;
}

/** 群入口服务（SIG-31）：建群 / 加入 / 退出 / 领票 / 群视图；成员快照由 standing 产出，壳不再拼。 */
export function createGroupEntry(deps: GroupEntryServiceDependencies): GroupEntryService {
  /** 无用户行（不存在 / 已注销）fail closed：不能按「注册时刻未知的新用户」放进群（SIG-23）。 */
  async function snapshotOf(
    userId: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupMemberSnapshotInput>> {
    const [profile, trading] = await Promise.all([
      deps.standing.standingOf(userId),
      deps.standing.tradingOf(userId),
    ]);
    if (profile.registeredAtMs === null) return fail("USER_NOT_FOUND");
    return ok(memberSnapshotFrom(profile, trading, nowMs));
  }

  return {
    snapshotOf,

    /** 建自建群（ADR-0278 §4：须已设用户名）。群 ID 与默认频道 ID 在这里生成，DO 按它们幂等初始化。 */
    async create(actorId, rawName, nowMs, options = {}) {
      const name = normalizeGroupName(rawName);
      const visibility = options.visibility === "private" ? "private" : "public";
      if (name === null) return fail("INVALID_GROUP_NAME");
      if (!(await deps.users.isNamed(actorId))) return fail("USERNAME_REQUIRED");
      // 首次建群前须同意社区规则（ADR-0282 §8）；撤权中不能建新群。
      const snapshot = await snapshotOf(actorId, nowMs);
      if (!snapshot.ok) return snapshot;
      if (snapshot.value.suspended) return fail("SOCIAL_SUSPENDED");
      if (!snapshot.value.termsAccepted) return fail("TERMS_REQUIRED");
      // 群名保护词（ADR-0284 §5）：目录与搜索里防冒充的第一道闸；运营建的群不受限。
      if (snapshot.value.operator !== true && isProtectedIdentityName(name))
        return fail("PROTECTED_GROUP_NAME");
      const groupId = groupIdOf(deps.newUlid());
      const created = await deps.host.create(groupId, {
        groupId,
        defaultChannelId: groupChannelIdOf(deps.newUlid()),
        name,
        ownerId: actorId,
        now: isoOf(nowMs),
        nowMs,
        visibility,
        approvalRequired: visibility === "private" && options.approvalRequired === true,
        ownerSnapshot: snapshot.value,
      });
      if (!created.ok) return created;
      return ok({ groupId, defaultChannelId: created.value.defaultChannelId });
    },

    async join(actorId, groupId, nowMs) {
      if (!(await deps.users.isNamed(actorId))) return fail("USERNAME_REQUIRED");
      // 撤权中不能加入新群（ADR-0282 §8）；社区规则同意随快照写进成员行（首次发言时判）。
      const snapshot = await snapshotOf(actorId, nowMs);
      if (!snapshot.ok) return snapshot;
      if (snapshot.value.suspended) return fail("SOCIAL_SUSPENDED");
      const joined = await deps.host.join(groupId, {
        userId: actorId,
        now: isoOf(nowMs),
        nowMs,
        snapshot: snapshot.value,
      });
      return joined.ok ? ok({ role: joined.value.role }) : joined;
    },

    async leave(actorId, groupId, nowMs) {
      return deps.host.leave(groupId, { userId: actorId, nowMs });
    },

    /** 领票（ADR-0279 §3）：群 DO 判身份与分片 → HMAC 签 60 秒票据。私密群非成员与不存在同答 GROUP_NOT_FOUND。 */
    async claimTicket(actorId, groupId, nowMs) {
      const decision = await deps.host.connect(groupId, actorId);
      if (decision === null) return fail("GROUP_NOT_FOUND");
      if (decision.kind === "banned") return fail("BANNED");
      // 成员：领票时刷新快照（ADR-0282 §3）。访客没有成员行，不读跨用户事实。
      if (actorId !== null && decision.role !== null) {
        const snapshot = await snapshotOf(actorId, nowMs);
        if (!snapshot.ok) return snapshot;
        await deps.host.refreshMemberSnapshot(groupId, { userId: actorId, ...snapshot.value });
      }
      const claims: GroupTicketClaims = {
        groupId,
        shard: decision.shard,
        userId: actorId,
        role: decision.role,
        expiresAt: nowMs + GROUP_TICKET_TTL_MS,
      };
      return ok({
        // 访客降级为轮询时不发可用票据：客户端不连 WS，只每 5 秒拉快照（ADR-0279 §7）。
        ticket: decision.mode === "live" ? await signGroupTicket(deps.ticketSecret(), claims) : "",
        shard: decision.shard,
        expiresAt: isoOf(claims.expiresAt),
        mode: decision.mode,
      });
    },

    async view(groupId, viewerId, nowMs) {
      const view = await deps.host.view(groupId, viewerId);
      if (view === null) return fail("GROUP_NOT_FOUND");
      return ok(await deps.presenter.presentFor(view, viewerId, nowMs));
    },
  };
}
