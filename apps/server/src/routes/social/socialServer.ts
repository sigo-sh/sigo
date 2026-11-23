/**
 * 社交用例的每请求装配点（SIG-31，SIG-23 决定 7）：一次装好 standing、群入口、群视图、群邀请、群审核、群管理、群内容、
 * 市场自动群、处置记录及其 D1 / DO / R2 / 边缘缓存 adapter。路由只做「解析 → 一次调用 → 错误映射」，不再逐个 `createD1*`。
 * 群 DO 命名空间、D1 会话、R2 桶都按调用现取（未绑定 = 真用到时 503）。
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { newUlid } from "@sigla/shared-kernel/server";
import {
  acceptCommunityTerms,
  createD1AutoGroupBoundMarkets,
  createD1AutoGroupRegistry,
  createD1AutoGroupTemplates,
  createD1BlockRepository,
  createD1ContentReportRepository,
  createD1DirectConversationDirectory,
  createD1DispositionStore,
  createD1FollowRepository,
  createD1GroupInviteIndex,
  createD1GroupMemberList,
  createD1GroupMembershipReader,
  createD1ModerationAppealRepository,
  createD1ReportResultNotifier,
  createD1ReportSignalRepository,
  createD1SocialSettingsRepository,
  createDispositionRecords,
  createGroupContent,
  createGroupEntry,
  createGroupInvites,
  createGroupManagement,
  createGroupModeration,
  createGroupViewPresenter,
  createMarketGroups,
  dmAvailability,
  dmRequestFactsFromStanding,
  hasAcceptedCommunityTerms,
  listDirectConversationIds,
  listMyBlockedUserIds,
  openDirectConversation,
  readGroupAdminIds,
  readGroupMembershipRoles,
  readSocialSettings,
  reportDmAccount,
  reportDmMessage,
  socialSettingsViewOf,
  updateDmSettings,
  type DmEntryDependencies,
  type DmRequestDependencies,
  type SocialSettingsUpdate,
} from "@sigla/social/server";
import { findPublicUserCards } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { applySocialSuspension } from "../ops/socialSuspension";
import { traderNetwork } from "../users/traderSearchRuntime";
import { userRuntime } from "../users/userHttp";
import { createDmEvidenceStore } from "./dmEvidenceStore";
import { createDmReportNotifier } from "./dmReportNotifier";
import { groupDoHost } from "./groupDoHost";
import { cachedGroupMarketUniverse } from "./groupMarketUniverse";
import {
  groupArchiveReader,
  groupImageScan,
  groupObjectStore,
  groupSnapshotCache,
} from "./groupStorage";
import type { SocialDirectConversation } from "./SocialDirectConversation";
import { socialStanding } from "./socialStandingPorts";

export function socialDb(c: Context<ServerEnv>) {
  if (!c.env.SOCIAL_DB) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return c.env.SOCIAL_DB.withSession("first-primary");
}

/** 当前版本自动群模板（按版本缓存，ADR-0280 §6）。 */
export function autoGroupTemplates(c: Context<ServerEnv>) {
  return createD1AutoGroupTemplates(socialDb(c), () => c.get("nowMs"));
}

export function ticketSecret(c: Context<ServerEnv>): string {
  const secret = c.env.SOCIAL_GROUP_TICKET_SECRET;
  if (!secret) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return secret;
}

/** 处置记录与申诉撤销（SIG-42）：群审核与运营台共用；运营台只装配这一份，不拉整棵 `socialServer`。 */
export function dispositionRecords(c: Context<ServerEnv>) {
  return createDispositionRecords({
    store: () => createD1DispositionStore(socialDb(c)),
    authorities: {
      async liftSocialSuspension(userId) {
        await applySocialSuspension(c, { userId, suspended: false, reason: "appeal accepted" });
      },
      async releaseDirectMessage(conversationId, messageId) {
        const conversations = c.env.SOCIAL_DIRECT_CONVERSATION;
        if (!conversations) return false;
        const result = await conversations
          .getByName(conversationId)
          .moderateMessage({ messageId, action: "message_release" });
        return result.ok && result.changed;
      },
      async reverseGroupDisposition(groupId, input) {
        const groups = c.env.SOCIAL_GROUP;
        if (!groups) return false;
        const result = await groups.getByName(groupId).reverseDisposition(input);
        return result.ok ? result.reversed : false;
      },
    },
    newUlid,
    log: (event, fields) => console.error(JSON.stringify({ event, ...fields })),
  });
}

/**
 * 私信入口 / 设置 / 屏蔽 / 举报账户的每请求装配（SIG-130）：D1 / DO / users 端口一次装好，
 * `dmRoutes` 只做「解析 → 一次调用 → 错误映射」。目录与会话 DO 命名空间按调用现取（未绑定 = 真用到时 503）。
 */
export function dmServer(c: Context<ServerEnv>) {
  const standing = socialStanding(c);
  const db = () => socialDb(c);
  const settingsStore = () => createD1SocialSettingsRepository(db());
  const blocks = () => createD1BlockRepository(db());
  const conversations = () => {
    const namespace = c.env.SOCIAL_DIRECT_CONVERSATION;
    if (!namespace) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
    return namespace;
  };
  const entryDeps = (): DmEntryDependencies => ({
    // 已命名且未注销：读不到 = 已注销或不存在。
    isNamed: async (userId) => (await userRuntime(c).repository.findUser(userId))?.username != null,
    // 注销是公开卡的墓碑标记（users 定义）；有了它才能把「已注销的历史会话」和「从未存在的人」分开。
    isDeactivated: async (userId) =>
      (await findPublicUserCards(userRuntime(c).repository, [userId]))[0]?.deactivated ?? false,
    // 关注图与私信策略同在 SOCIAL_DB（SIGLA-1933），判定不跨库。
    isFollowing: (followerId, followeeId) =>
      createD1FollowRepository(db()).has(followerId, followeeId),
    sharesGroup: createD1GroupMembershipReader(db()).sharesGroup,
    blocks: blocks(),
    settings: settingsStore(),
  });
  const conversationDeps = () => ({
    directory: createD1DirectConversationDirectory(db()),
    host: {
      peerAccepted: (conversationId: string, viewerId: string) =>
        conversations().getByName(conversationId).peerAccepted(viewerId),
      open: (
        conversationId: string,
        input: Parameters<SocialDirectConversation["openDirect"]>[0],
      ) => conversations().getByName(conversationId).openDirect(input),
    },
  });
  /** 发请求的跨用户事实（ADR-0252 §4）：年龄 / 成交来自 standing，举报数来自 SOCIAL_DB，日额度记在发送者的 SocialInbox DO。 */
  const requestDeps = (): DmRequestDependencies => {
    const inboxes = c.env.SOCIAL_INBOX;
    if (!inboxes) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
    const reports = createD1ReportSignalRepository(db());
    return {
      ...dmRequestFactsFromStanding(standing),
      openReportsAgainst: (userId) => reports.openReportsAgainstUser(userId),
      consumeRequestQuota: ({ userId, day, limit }) =>
        inboxes.getByName(userId).consumeRequestQuota({ day, limit }),
    };
  };
  return {
    standing,
    availability: (actor: string, peer: string) =>
      dmAvailability({ ...entryDeps(), ...conversationDeps() }, actor, peer),
    open: (actor: string, peer: string) =>
      openDirectConversation(
        { ...entryDeps(), ...conversationDeps(), request: requestDeps() },
        actor,
        peer,
        c.get("nowMs"),
      ),
    readSettings: async (actor: string) =>
      socialSettingsViewOf(await readSocialSettings(settingsStore(), actor)),
    updateSettings: async (actor: string, patch: SocialSettingsUpdate) =>
      socialSettingsViewOf(
        await updateDmSettings(
          {
            store: settingsStore(),
            conversationIdsOf: (userId) => listDirectConversationIds(db(), userId),
            // 未绑定会话 DO（本地低配）= 不推，设置照存。
            ...(c.env.SOCIAL_DIRECT_CONVERSATION === undefined
              ? {}
              : {
                  pushReadReceipts: (conversationId: string, userId: string, enabled: boolean) =>
                    conversations().getByName(conversationId).setReadReceipts(userId, enabled),
                }),
          },
          actor,
          patch,
          c.get("nowMs"),
        ),
      ),
    /** 社区规则同意（App Store 1.2）：`accept` 为 true 时先落同意再回状态。 */
    terms: async (actor: string, accept: boolean) => {
      const store = settingsStore();
      const settings = accept
        ? await acceptCommunityTerms(store, actor, c.get("nowMs"))
        : await readSocialSettings(store, actor);
      return {
        accepted: hasAcceptedCommunityTerms(settings),
        acceptedAt: settings.communityTermsAcceptedAt,
      };
    },
    /** 举报一条私信：会话 DO 出消息快照，证据（含图片副本）冻结进 DM_MEDIA，对方撤回也不影响复核。 */
    reportMessage: (input: Parameters<typeof reportDmMessage>[1]) =>
      reportDmMessage(
        {
          host: {
            snapshotMessage: (id, viewerId, targetId) =>
              Promise.resolve(conversations().getByName(id).messageSnapshot(viewerId, targetId)),
          },
          evidence: createDmEvidenceStore(c.env.DM_MEDIA),
          reports: createD1ContentReportRepository(db()),
          notifier: createDmReportNotifier(c.env),
          log: (event, fields) => console.error(JSON.stringify({ event, ...fields })),
        },
        input,
      ),
    blockedUserIds: (actor: string) => listMyBlockedUserIds(blocks(), actor),
    reportAccount: (input: Parameters<typeof reportDmAccount>[1]) =>
      reportDmAccount(
        {
          reports: createD1ContentReportRepository(db()),
          notifier: createDmReportNotifier(c.env),
          log: (event, fields) => console.error(JSON.stringify({ event, ...fields })),
          isNamed: async (userId) =>
            (await userRuntime(c).repository.findUser(userId))?.username != null,
        },
        input,
      ),
    /** WS 握手要的已读回执开关（SOCIAL_DB 未绑定 = 只能用默认值；私信本身在无库时也不可用）。 */
    readReceiptsEnabled: async (userId: string): Promise<boolean> =>
      c.env.SOCIAL_DB === undefined
        ? true
        : (await readSocialSettings(settingsStore(), userId)).readReceipts,
  };
}

export function socialServer(c: Context<ServerEnv>) {
  const standing = socialStanding(c);
  const groupView = createGroupViewPresenter({
    templates: (kind) => autoGroupTemplates(c)(kind),
    boundMarkets: (groupId) => createD1AutoGroupBoundMarkets(socialDb(c))(groupId),
    appeals: {
      findAppealsByDispositions: (ids) =>
        createD1ModerationAppealRepository(socialDb(c)).findAppealsByDispositions(ids),
    },
    standing,
  });
  // 没设用户名的不能建群 / 加入（ADR-0278 §4）。从 standing 按请求合并过的身份读推出，不再单独 findUser。
  const isNamed = async (userId: string) => (await standing.usernameStateOf(userId)) === "named";
  const host = groupDoHost(c, () => socialDb(c));
  const groupEntry = createGroupEntry({
    users: { isNamed },
    host,
    standing,
    newUlid,
    ticketSecret: () => ticketSecret(c),
    presenter: groupView,
  });
  const groupInvites = createGroupInvites({
    host,
    inviteIndex: {
      record: (token, groupId) => createD1GroupInviteIndex(socialDb(c)).record(token, groupId),
      groupIdOf: (token) => createD1GroupInviteIndex(socialDb(c)).groupIdOf(token),
    },
    users: {
      usernameStateOf: (userId) => standing.usernameStateOf(userId),
      publicCardsOf: (userIds) => findPublicUserCards(userRuntime(c).repository, userIds),
      follows: (followerId, followeeId) =>
        createD1FollowRepository(socialDb(c)).has(followerId, followeeId),
    },
    settings: {
      load: (userId) => createD1SocialSettingsRepository(socialDb(c)).load(userId),
    },
    snapshotOf: (userId, nowMs) => groupEntry.snapshotOf(userId, nowMs),
  });
  // D1 仓储按调用现取（SOCIAL_DB 未绑定 = 503 的时机与搬迁前一致：先过鉴权 / staff 判定）。
  const reports = () => createD1ContentReportRepository(socialDb(c));
  const appeals = () => createD1ModerationAppealRepository(socialDb(c));
  const dispositions = dispositionRecords(c);
  const groupModeration = createGroupModeration({
    host,
    standing,
    reports: {
      findUserReport: (...args) => reports().findUserReport(...args),
      findGroupReport: (...args) => reports().findGroupReport(...args),
      insert: (report) => reports().insert(report),
      countForReporterSince: (...args) => reports().countForReporterSince(...args),
      find: (reportId) => reports().find(reportId),
      resolve: (...args) => reports().resolve(...args),
      markGroupHandled: (...args) => reports().markGroupHandled(...args),
      listForGroup: (...args) => reports().listForGroup(...args),
    },
    reportNotifier: createDmReportNotifier(c.env),
    resultNotifier: {
      notify: (report) => createD1ReportResultNotifier(socialDb(c)).notify(report),
    },
    appeals: {
      listGroupAppeals: (...args) => appeals().listGroupAppeals(...args),
      findAppeal: (appealId) => appeals().findAppeal(appealId),
      findDisposition: (dispositionId) => appeals().findDisposition(dispositionId),
      resolveAppeal: (input) => appeals().resolveAppeal(input),
      markDispositionRevoked: (input) => appeals().markDispositionRevoked(input),
      notifyAppealResult: (appeal) => appeals().notifyAppealResult(appeal),
    },
    adminIds: (groupId) => readGroupAdminIds(socialDb(c), groupId),
    users: { findUser: (userId) => userRuntime(c).repository.findUser(userId) },
    dispositions,
    revoke: (disposition, reviewerId) =>
      dispositions.revoke(disposition, { kind: "group_member", id: reviewerId }, c.get("nowMs")),
    log: (event, fields) => console.error(JSON.stringify({ event, ...fields })),
  });
  const objects = groupObjectStore(c);
  const scanImage = groupImageScan(c);
  const groupManagement = createGroupManagement({
    host,
    standing,
    presenter: groupView,
    memberList: () =>
      createD1GroupMemberList(socialDb(c), (prefix, after, limit) =>
        userRuntime(c).repository.listUsernamesByPrefix(prefix, after, limit),
      ),
    objects,
    scanImage,
    newUlid,
  });
  const groupContent = createGroupContent({
    host,
    standing,
    users: { findUser: (userId) => userRuntime(c).repository.findUser(userId) },
    roles: (groupId, userIds) => readGroupMembershipRoles(socialDb(c), groupId, userIds),
    archive: () => groupArchiveReader(c),
    snapshotCache: groupSnapshotCache(),
    objects,
    scanImage,
    newUlid,
    newGuestId: () => `guest_${crypto.randomUUID()}`,
    ticketSecret: () => ticketSecret(c),
  });
  const marketGroups = createMarketGroups({
    users: { isNamed },
    host,
    snapshotOf: (userId, nowMs) => groupEntry.snapshotOf(userId, nowMs),
    newUlid,
    registry: () => createD1AutoGroupRegistry(socialDb(c)),
    template: (kind) => autoGroupTemplates(c)(kind),
    universe: () =>
      cachedGroupMarketUniverse(traderNetwork(c.env), c.get("nowMs")).catch(() => {
        // HL 元数据读不到：不猜资格（不把读失败当「没有群」），整体 503 让客户端重试。
        throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
      }),
  });
  return {
    standing,
    groupEntry,
    groupView,
    groupInvites,
    groupModeration,
    groupManagement,
    groupContent,
    marketGroups,
    dispositions,
  };
}
