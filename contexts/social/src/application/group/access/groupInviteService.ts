// 群邀请的 Worker 侧编排（SIG-32，从 groupRoutes 搬来）：链接预览 / 凭链接加入 / 建撤链接 / 入群申请 / 定向邀请。
// 群内状态（链接、申请、邀请行）由群 DO 判（同目录 `groupInvites.ts` 的同步用例）；这里只管 DO 之前的跨用户事实：
// 是否设了用户名、对方的群邀请策略与关注关系、公开资料摘要、token → 群 ID 的全局索引、成员快照。
import { groupInvitePolicyAllows, type GroupInviteTtl } from "../../../domain/group/groupInvites";
import type {
  GroupInvitationPrecheck,
  GroupInvitationView,
  GroupInviteJoinResponse,
  GroupInviteLinkView,
  GroupInvitePreview,
  GroupJoinRequestView,
  GroupPersonCard,
} from "../../../domain/value-objects/groupProtocol";
import { readSocialSettings, type SocialSettingsStore } from "../../settings/socialSettings";
import type { UsernameState } from "../../standing/socialStanding";
import type { GroupHost } from "../entry/groupEntry";
import type { GroupMemberSnapshotInput } from "../groupAuthority";
import { fail, isoOf, ok, type GroupOutcome } from "../groupOutcome";

/**
 * 邀请 token → 群 ID 的全局索引（ADR-0279 §4：`group_invite_index` 投影，群 DO 经 outbox 写）。
 * 建链接后 Worker 立即再写一份（幂等），复制出来的链接马上打开就能定位到群 DO。
 */
export interface GroupInviteIndex {
  record(token: string, groupId: string): Promise<void>;
  groupIdOf(token: string): Promise<string | null>;
}

/** 公开资料摘要的读端：查不到的不出现；已注销的带 `deactivated: true`。 */
export interface GroupInviteUserCard extends GroupPersonCard {
  readonly userId: string;
  readonly deactivated: boolean;
}

export interface GroupInvitesDependencies {
  readonly host: Pick<
    GroupHost,
    | "invitePreview"
    | "joinByInvite"
    | "inviteLinks"
    | "createInviteLink"
    | "revokeInviteLink"
    | "joinRequests"
    | "decideJoinRequest"
    | "invitationPrecheck"
    | "inviteMember"
    | "respondInvitation"
  >;
  readonly inviteIndex: GroupInviteIndex;
  readonly users: {
    /** 用户名事实（ADR-0278 §4）：已注销 / 不存在 = `"missing"`（替他人判时 fail closed）。 */
    usernameStateOf(userId: string): Promise<UsernameState>;
    publicCardsOf(userIds: readonly string[]): Promise<readonly GroupInviteUserCard[]>;
    /** `followerId` 是否关注了 `followeeId`。 */
    follows(followerId: string, followeeId: string): Promise<boolean>;
  };
  readonly settings: Pick<SocialSettingsStore, "load">;
  /** 成员快照（ADR-0282 §3 §8）：与群入口同一份（`GroupEntryService.snapshotOf`）。 */
  readonly snapshotOf: (
    userId: string,
    nowMs: number,
  ) => Promise<GroupOutcome<GroupMemberSnapshotInput>>;
}

/** 拒绝一律走结果联合（SIG-23），HTTP 状态映射留在壳。 */
export interface GroupInvitesService {
  /** 邀请链接落地页预览：失效链接仍回群名与拒绝码；未知 token = INVITE_NOT_FOUND。 */
  preview(token: string, nowMs: number): Promise<GroupOutcome<GroupInvitePreview>>;
  /** 凭链接进群：须已设用户名、撤权中不能加入；开了审批回 `requested`。 */
  joinByLink(
    actorId: string,
    token: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupInviteJoinResponse>>;
  links(
    actorId: string,
    groupId: string,
    nowMs: number,
  ): Promise<GroupOutcome<readonly GroupInviteLinkView[]>>;
  createLink(
    actorId: string,
    groupId: string,
    input: { readonly ttl: GroupInviteTtl; readonly maxUses: number | null },
    nowMs: number,
  ): Promise<GroupOutcome<GroupInviteLinkView>>;
  revokeLink(
    actorId: string,
    groupId: string,
    token: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupInviteLinkView>>;
  /** 待审批申请，随行带申请人公开资料（已注销 / 查不到 = 不带）。 */
  joinRequests(
    actorId: string,
    groupId: string,
  ): Promise<GroupOutcome<readonly GroupJoinRequestView[]>>;
  decideJoinRequest(
    actorId: string,
    groupId: string,
    requestId: string,
    action: "approve" | "reject",
    nowMs: number,
  ): Promise<GroupOutcome<{ readonly joined: boolean }>>;
  precheckInvitation(
    actorId: string,
    groupId: string,
    inviteeId: string,
  ): Promise<GroupOutcome<GroupInvitationPrecheck>>;
  invite(
    actorId: string,
    groupId: string,
    inviteeId: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupInvitationView>>;
  respondInvitation(
    actorId: string,
    groupId: string,
    invitationId: string,
    accept: boolean,
    nowMs: number,
  ): Promise<GroupOutcome<{ readonly joined: boolean }>>;
}

/** 群邀请服务（SIG-32）。 */
export function createGroupInvites(deps: GroupInvitesDependencies): GroupInvitesService {
  /** 入群前的门（凭链接 / 接受邀请）：须已设用户名；撤权中不能加入（ADR-0282 §8）；快照随入群写进成员行。 */
  async function admissibleSnapshot(
    userId: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupMemberSnapshotInput>> {
    const username = await deps.users.usernameStateOf(userId);
    if (username === "missing") return fail("USER_NOT_FOUND");
    if (username === "unnamed") return fail("USERNAME_REQUIRED");
    const snapshot = await deps.snapshotOf(userId, nowMs);
    if (snapshot.ok && snapshot.value.suspended) return fail("SOCIAL_SUSPENDED");
    return snapshot;
  }

  async function groupIdOf(token: string): Promise<GroupOutcome<string>> {
    const groupId = await deps.inviteIndex.groupIdOf(token);
    return groupId === null ? fail("INVITE_NOT_FOUND") : ok(groupId);
  }

  /** 公开资料摘要（用户名 + 公开昵称）；已注销 / 查不到的不出现。 */
  async function personCardsOf(userIds: readonly string[]): Promise<Map<string, GroupPersonCard>> {
    const cards = await deps.users.publicCardsOf(userIds);
    return new Map(
      cards
        .filter((card) => !card.deactivated)
        .map((card) => [card.userId, { username: card.username, displayName: card.displayName }]),
    );
  }

  /**
   * 对方能不能被我邀请（ADR-0252 §2）：已注销 / 不存在 = USER_NOT_FOUND（不当成「没设用户名」的活人）；
   * 没设用户名 / 策略不允许 = INVITE_POLICY；可以 = null。
   */
  async function inviteeRejection(
    inviteeId: string,
    actorId: string,
  ): Promise<"USER_NOT_FOUND" | "INVITE_POLICY" | null> {
    const username = await deps.users.usernameStateOf(inviteeId);
    if (username === "missing") return "USER_NOT_FOUND";
    if (username === "unnamed") return "INVITE_POLICY";
    const settings = await readSocialSettings(deps.settings, inviteeId);
    const following =
      settings.groupInvitePolicy === "following"
        ? await deps.users.follows(inviteeId, actorId)
        : false;
    return groupInvitePolicyAllows(settings.groupInvitePolicy, { following })
      ? null
      : "INVITE_POLICY";
  }

  return {
    async preview(token, nowMs) {
      const groupId = await groupIdOf(token);
      if (!groupId.ok) return groupId;
      const preview = await deps.host.invitePreview(groupId.value, token, nowMs);
      return preview === null ? fail("INVITE_NOT_FOUND") : ok(preview);
    },

    async joinByLink(actorId, token, nowMs) {
      // 先查索引：无效 token 直接回 INVITE_NOT_FOUND，不白读用户名与快照（SIG-42）。
      const groupId = await groupIdOf(token);
      if (!groupId.ok) return groupId;
      const snapshot = await admissibleSnapshot(actorId, nowMs);
      if (!snapshot.ok) return snapshot;
      return deps.host.joinByInvite(groupId.value, {
        token,
        userId: actorId,
        now: isoOf(nowMs),
        nowMs,
        snapshot: snapshot.value,
      });
    },

    async links(actorId, groupId, nowMs) {
      return deps.host.inviteLinks(groupId, { actorId, nowMs });
    },

    async createLink(actorId, groupId, input, nowMs) {
      const link = await deps.host.createInviteLink(groupId, {
        actorId,
        ttl: input.ttl,
        maxUses: input.maxUses,
        now: isoOf(nowMs),
        nowMs,
      });
      // 索引立即写一份（outbox 也会写，幂等）：复制出来的链接马上打开就能定位到群 DO，不等下一轮 alarm。
      if (link.ok) await deps.inviteIndex.record(link.value.token, groupId);
      return link;
    },

    async revokeLink(actorId, groupId, token, nowMs) {
      return deps.host.revokeInviteLink(groupId, { actorId, token, now: isoOf(nowMs), nowMs });
    },

    async joinRequests(actorId, groupId) {
      const requests = await deps.host.joinRequests(groupId, actorId);
      if (!requests.ok) return requests;
      const cards = await personCardsOf(requests.value.map((request) => request.userId));
      return ok(
        requests.value.map((request) => {
          const applicant = cards.get(request.userId);
          return applicant === undefined ? request : { ...request, applicant };
        }),
      );
    },

    async decideJoinRequest(actorId, groupId, requestId, action, nowMs) {
      // 先按审批人权限列出申请（非 staff 在这里就被拒），拿到申请人再读他的成员快照。
      const requests = await deps.host.joinRequests(groupId, actorId);
      if (!requests.ok) return requests;
      const request = requests.value.find((item) => item.requestId === requestId);
      if (request === undefined) return fail("JOIN_REQUEST_NOT_FOUND");
      const base = { actorId, requestId: request.requestId, action, now: isoOf(nowMs), nowMs };
      // 拒绝不入群，不读申请人快照（已注销的申请也能被清掉）；批准时申请人已注销 = USER_NOT_FOUND（fail closed）。
      if (action === "reject") return deps.host.decideJoinRequest(groupId, base);
      const snapshot = await deps.snapshotOf(request.userId, nowMs);
      if (!snapshot.ok) return snapshot;
      return deps.host.decideJoinRequest(groupId, { ...base, snapshot: snapshot.value });
    },

    async precheckInvitation(actorId, groupId, inviteeId) {
      const local = await deps.host.invitationPrecheck(groupId, { actorId, inviteeId });
      // 非成员不该从预检里看出群在不在（私密群与「不存在」同答），直接按群入口错误回。
      if (local === "GROUP_NOT_FOUND" || local === "FORBIDDEN") return fail(local);
      if (local !== null) return ok({ allowed: false, reason: local });
      const rejection = await inviteeRejection(inviteeId, actorId);
      if (rejection === "USER_NOT_FOUND") return fail(rejection);
      return ok({ allowed: rejection === null, reason: rejection });
    },

    async invite(actorId, groupId, inviteeId, nowMs) {
      if (inviteeId === actorId) return fail("BAD_REQUEST");
      const rejection = await inviteeRejection(inviteeId, actorId);
      if (rejection !== null) return fail(rejection);
      const inviter = (await personCardsOf([actorId])).get(actorId);
      return deps.host.inviteMember(groupId, {
        actorId,
        inviteeId,
        inviterName: inviter?.displayName ?? inviter?.username ?? null,
        now: isoOf(nowMs),
        nowMs,
      });
    },

    async respondInvitation(actorId, groupId, invitationId, accept, nowMs) {
      const base = { userId: actorId, invitationId, accept, now: isoOf(nowMs), nowMs };
      if (!accept) return deps.host.respondInvitation(groupId, base);
      // 接受即入群：与凭链接加入同一道门（须有用户名、撤权中不能加入）。
      const snapshot = await admissibleSnapshot(actorId, nowMs);
      if (!snapshot.ok) return snapshot;
      return deps.host.respondInvitation(groupId, { ...base, snapshot: snapshot.value });
    },
  };
}
