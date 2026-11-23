/**
 * 群 DO 的 RPC adapter（SIG-31，从 groupRoutes 的 `groupHost` 搬来）：DO stub 是壳的 binding，所以 adapter 留壳，
 * 装成 `@sigla/social/server` 的群 host 端口（入口 / 邀请 / 审核 / 管理 / 内容）交给用例服务。
 * 命名空间按调用现取（SIG-42）：运营台等只用到处置 / 撤销的调用方不因群 DO 未绑定而整体 503。
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  createD1GroupConfig,
  type GroupContentHost,
  type GroupHost,
  type GroupManagementHost,
  type GroupModerationHost,
} from "@sigla/social/server";

import type { ServerEnv } from "../../bindings";
import type { GroupConnection } from "./SocialGroupFanout";
import { GROUP_CONNECTION_HEADER, groupFanoutName } from "./socialSocket";

/** 群 DO 与扇出分片 DO 两个命名空间；任一未绑定 = 503。 */
function groupNamespaces(c: Context<ServerEnv>) {
  const groups = c.env.SOCIAL_GROUP;
  const fanout = c.env.SOCIAL_GROUP_FANOUT;
  if (!groups || !fanout) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return { groups, fanout };
}

/**
 * 平台词表 / 白名单注入（SIGLA-2314）：连接时读 D1 最新版本写进群 DO，发送路径同步读。
 * 已在线连接要重连才识别新版本（与绑定 / 运营身份同一套「连接时快照」语义）。
 */
async function configureGroupPlatformConfig(
  c: Context<ServerEnv>,
  db: () => D1DatabaseSession,
  groupId: string,
): Promise<void> {
  const store = createD1GroupConfig(db(), () => c.get("nowMs"));
  const [terms, links] = await Promise.all([
    store.platformBlockedTerms(),
    store.platformLinkAllowlist(),
  ]);
  await groupNamespaces(c)
    .groups.getByName(groupId)
    .configurePlatform({
      blockedTermsJson: JSON.stringify(terms.entries),
      linkHostsJson: JSON.stringify(links.hosts),
      version: terms.version * 1_000_000 + links.version,
      now: new Date(c.get("nowMs")).toISOString(),
    });
}

/** `db` = SOCIAL_DB 会话（领票前读平台词表用）。 */
export function groupDoHost(
  c: Context<ServerEnv>,
  db: () => D1DatabaseSession,
): GroupHost & GroupModerationHost & GroupManagementHost & GroupContentHost {
  const groups = {
    getByName: (groupId: string) => groupNamespaces(c).groups.getByName(groupId),
  };
  return {
    create: (groupId, input) => groups.getByName(groupId).create(input),
    join: (groupId, input) => groups.getByName(groupId).join(input),
    leave: (groupId, input) => groups.getByName(groupId).leave(input),
    materialize: (groupId, input) => groups.getByName(groupId).materialize(input),
    view: (groupId, userId) => groups.getByName(groupId).view(userId),
    preview: (groupId) => groups.getByName(groupId).preview(),
    connect: async (groupId, userId) => {
      await configureGroupPlatformConfig(c, db, groupId);
      return groups.getByName(groupId).admit(userId);
    },
    refreshMemberSnapshot: async (groupId, input) => {
      await groups.getByName(groupId).refreshMemberSnapshot(input);
    },
    // DO RPC 是异步的：漏 await 会把 Promise 交出去当值（SIGLA-2329 测出），这里一律直接返回 RPC 的 Promise。
    invitePreview: (groupId, token, nowMs) => groups.getByName(groupId).invitePreview(token, nowMs),
    joinByInvite: (groupId, input) => groups.getByName(groupId).joinByInvite(input),
    inviteLinks: (groupId, input) => groups.getByName(groupId).inviteLinks(input),
    createInviteLink: (groupId, input) => groups.getByName(groupId).createInviteLink(input),
    revokeInviteLink: (groupId, input) => groups.getByName(groupId).revokeInviteLink(input),
    joinRequests: (groupId, actorId) => groups.getByName(groupId).joinRequests(actorId),
    decideJoinRequest: (groupId, input) => groups.getByName(groupId).decideJoinRequest(input),
    invitationPrecheck: (groupId, input) => groups.getByName(groupId).invitationPrecheck(input),
    inviteMember: (groupId, input) => groups.getByName(groupId).inviteMember(input),
    respondInvitation: (groupId, input) => groups.getByName(groupId).respondInvitation(input),
    // 审核面（SIG-33）。
    reportMessage: (groupId, input) => groups.getByName(groupId).reportMessage(input),
    moderationSettings: (groupId, userId, nowMs) =>
      groups.getByName(groupId).moderationSettings(userId, nowMs),
    setRaidMode: (groupId, input) => groups.getByName(groupId).setRaidMode(input),
    appendLinkHost: (groupId, input) => groups.getByName(groupId).appendLinkHost(input),
    removeLinkHost: (groupId, input) => groups.getByName(groupId).removeLinkHost(input),
    replaceBlockedTerms: (groupId, input) => groups.getByName(groupId).replaceBlockedTerms(input),
    moderateMessage: (groupId, input) => groups.getByName(groupId).moderateMessage(input),
    moderateMember: (groupId, input) => groups.getByName(groupId).moderateMember(input),
    setSlowMode: (groupId, input) => groups.getByName(groupId).setSlowMode(input),
    governanceAudit: (groupId, userId, limit) =>
      groups.getByName(groupId).governanceAudit(userId, limit),
    // 管理面（SIG-42）。
    setVisibility: (groupId, input) => groups.getByName(groupId).setVisibility(input),
    setDescription: (groupId, input) => groups.getByName(groupId).setDescription(input),
    rename: (groupId, input) => groups.getByName(groupId).rename(input),
    setApprovalRequired: (groupId, input) => groups.getByName(groupId).setApprovalRequired(input),
    canSetIcon: (groupId, actorId) => groups.getByName(groupId).canSetIcon(actorId),
    setIcon: (groupId, input) => groups.getByName(groupId).setIcon(input),
    bans: (groupId, actorId) => groups.getByName(groupId).bans(actorId),
    createChannel: (groupId, input) => groups.getByName(groupId).createChannel(input),
    updateChannel: (groupId, input) => groups.getByName(groupId).updateChannel(input),
    deleteChannel: (groupId, input) => groups.getByName(groupId).deleteChannel(input),
    setMemberRole: (groupId, input) => groups.getByName(groupId).setMemberRole(input),
    transferOwner: (groupId, input) => groups.getByName(groupId).transferOwner(input),
    dissolve: (groupId, input) => groups.getByName(groupId).dissolve(input),
    // 内容面（SIG-42）。
    access: (groupId, userId, channelId) => groups.getByName(groupId).access(userId, channelId),
    history: (groupId, input) => groups.getByName(groupId).history(input),
    pins: (groupId, userId, channelId) => groups.getByName(groupId).pins(userId, channelId),
    createMediaUpload: (groupId, input) => groups.getByName(groupId).createMediaUpload(input),
    completeMediaUpload: (groupId, input) => groups.getByName(groupId).completeMediaUpload(input),
    discardMediaUpload: (groupId, userId, token) =>
      groups.getByName(groupId).discardMediaUpload(userId, token),
    mediaObjectFor: (groupId, userId, messageId, position) =>
      groups.getByName(groupId).mediaObjectFor(userId, messageId, position),
    async openFanout(groupId, shard, connection, upgrade) {
      const headers = new Headers(upgrade.headers);
      headers.set(
        GROUP_CONNECTION_HEADER,
        JSON.stringify({
          groupId: connection.groupId,
          userId: connection.userId,
          role: connection.role,
          operatorCandidate: connection.operatorCandidate,
        } satisfies GroupConnection),
      );
      const shardStub = groupNamespaces(c).fanout.getByName(groupFanoutName(groupId, shard));
      return shardStub.fetch(new Request(upgrade, { headers }));
    },
  };
}
