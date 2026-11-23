// `@sigla/social/testing`：群 DO RPC 面（`GroupHost`）的内存实现（SIG-31）。每个群一份 `node:sqlite` 存储、跑真 schema 与
// `groupAuthority` 的纯判定；只有扇出是假的：在线名册恒空（领票恒分片 0、live），没有 projection / 推送。
// 记录每次 RPC 的入参，供断言「快照透传给 host」这类编排。
// 邀请面（SIG-32）跑真 `groupInvites` 同步用例，返回形状照 `SocialGroup` 的 RPC 收窄；收件箱投递与 outbox 不模拟。
// 审核面（SIG-33）跑真 `groupGovernance` / `groupReports` / `groupModerationSettings` 同步用例，处置者身份与 DO 同一个
// `groupModerationActorOf`；举报证据不复制图片（`evidenceKey` 恒 null），抹除后的分片推送与 R2 回收不模拟。
// 管理面 / 内容面（SIG-42）跑真 `groupManagement` / `groupVisibility` / `groupArchive` / `groupMedia` 同步用例；
// 历史不补签图片 URL，`openFanout` 不连真分片：回一个带连接身份的 JSON 响应供断言。
import {
  createGroupInviteLink,
  decideGroupJoinRequest,
  groupInvitationPrecheck,
  groupInviteLinksOf,
  groupInvitePreview,
  groupJoinRequestsOf,
  inviteGroupMember,
  joinGroupViaInvite,
  respondGroupInvitation,
  revokeGroupInviteLink,
} from "../application/group/access/groupInvites";
import {
  setGroupApprovalRequired,
  setGroupVisibility,
} from "../application/group/access/groupVisibility";
import type { GroupContentHost } from "../application/group/content/groupContentService";
import type { GroupAdmitDecision, GroupHost } from "../application/group/entry/groupEntry";
import { groupHistoryFor } from "../application/group/groupArchive";
import {
  createUserGroup,
  groupChannelAccess,
  groupIsBanned,
  groupMemberRole,
  groupPreviewSnapshot,
  groupReaderOf,
  groupViewFor,
  joinGroupMember,
  leaveGroupMember,
  materializeAutoGroup,
} from "../application/group/groupAuthority";
import {
  completeGroupMediaUpload,
  createGroupMediaUpload,
  discardGroupMediaUpload,
  groupMediaObjectFor,
} from "../application/group/groupMedia";
import { groupPinsFor } from "../application/group/groupMessageActions";
import {
  appendGroupLinkHostForGroup,
  groupModerationSettingsView,
  removeGroupLinkHostForGroup,
  replaceGroupBlockedTermsForGroup,
  setGroupRaidMode,
} from "../application/group/groupModerationSettings";
import { refreshGroupMemberSnapshot } from "../application/group/groupSendState";
import {
  canSetGroupIcon,
  createGroupChannel,
  deleteGroupChannel,
  dissolveGroup,
  listGroupBans,
  renameGroup,
  setGroupDescription,
  setGroupIcon,
  setGroupMemberRole,
  transferGroupOwnership,
  updateGroupChannel,
} from "../application/group/management/groupManagement";
import type { GroupManagementHost } from "../application/group/management/groupManagementService";
import {
  groupModerationActorOf,
  moderateGroupMember,
  moderateGroupMessage,
  setGroupSlowMode,
} from "../application/group/moderation/groupGovernance";
import { readGroupGovernanceAudit } from "../application/group/moderation/groupGovernanceStore";
import type { GroupModerationHost } from "../application/group/moderation/groupModerationService";
import {
  commitGroupMessageReport,
  planGroupMessageReport,
} from "../application/group/moderation/groupReports";
import { isGroupStaff } from "../domain/group/groupRoles";
import { GROUP_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/group/groupMigrations";
import { migrateChannelSchema } from "../infrastructure/sqlite/migrate";
import type { ChannelStorage } from "../infrastructure/sqlite/sqlStorage";
import { createNodeSqliteStorage } from "./nodeSqliteStorage";

type FullGroupHost = GroupHost & GroupModerationHost & GroupManagementHost & GroupContentHost;
type HostMethod = keyof FullGroupHost;

/** 领票判定（同 `SocialGroup.admit`，但在线名册恒空：恒分片 0、live）。 */
function admit(storage: ChannelStorage, userId: string | null): GroupAdmitDecision | null {
  if (userId !== null && groupIsBanned(storage, userId)) return { kind: "banned" };
  const reader = groupReaderOf(storage, userId);
  if (reader === null) return null;
  return {
    kind: "admit",
    role: reader.kind === "member" ? reader.role : null,
    shard: 0,
    mode: "live",
  };
}

export interface FakeGroupHostCall {
  readonly method: HostMethod;
  readonly groupId: string;
  readonly input: unknown;
}

export interface FakeGroupHost {
  readonly host: FullGroupHost;
  /** 按调用顺序记录的 RPC。 */
  readonly calls: FakeGroupHostCall[];
  /** 某个群的存储（不存在就建空库并迁移）；测试可直接摆数据。 */
  storageOf(groupId: string): ChannelStorage;
}

export function createFakeGroupHost(options: { readonly nowMs?: number } = {}): FakeGroupHost {
  const clock = () => options.nowMs ?? Date.now();
  const storages = new Map<string, ChannelStorage>();
  const calls: FakeGroupHostCall[] = [];

  function storageOf(groupId: string): ChannelStorage {
    let storage = storages.get(groupId);
    if (storage === undefined) {
      storage = createNodeSqliteStorage();
      migrateChannelSchema(storage, GROUP_SCHEMA_MIGRATIONS, () => new Date(clock()));
      storages.set(groupId, storage);
    }
    return storage;
  }

  function record(method: HostMethod, groupId: string, input: unknown): ChannelStorage {
    calls.push({ method, groupId, input });
    return storageOf(groupId);
  }

  const host: FullGroupHost = {
    create: (groupId, input) =>
      Promise.resolve(createUserGroup(record("create", groupId, input), input)),
    join: (groupId, input) =>
      Promise.resolve(joinGroupMember(record("join", groupId, input), input)),
    leave: (groupId, input) =>
      Promise.resolve(leaveGroupMember(record("leave", groupId, input), input)),
    materialize: (groupId, input) =>
      Promise.resolve(materializeAutoGroup(record("materialize", groupId, input), input)),
    view: (groupId, userId) =>
      Promise.resolve(groupViewFor(record("view", groupId, userId), userId, clock())),
    preview: (groupId) => {
      const snapshot = groupPreviewSnapshot(record("preview", groupId, null));
      return Promise.resolve(snapshot === null ? null : { ...snapshot, onlineCount: 0 });
    },
    connect: (groupId, userId) =>
      Promise.resolve(admit(record("connect", groupId, userId), userId)),
    refreshMemberSnapshot: (groupId, input) => {
      refreshGroupMemberSnapshot(record("refreshMemberSnapshot", groupId, input), input);
      return Promise.resolve();
    },
    invitePreview: (groupId, token, nowMs) =>
      Promise.resolve(
        groupInvitePreview(record("invitePreview", groupId, { token, nowMs }), { token, nowMs }),
      ),
    joinByInvite: (groupId, input) =>
      Promise.resolve(joinGroupViaInvite(record("joinByInvite", groupId, input), input)),
    inviteLinks: (groupId, input) =>
      Promise.resolve(groupInviteLinksOf(record("inviteLinks", groupId, input), input)),
    createInviteLink: (groupId, input) =>
      Promise.resolve(createGroupInviteLink(record("createInviteLink", groupId, input), input)),
    revokeInviteLink: (groupId, input) =>
      Promise.resolve(revokeGroupInviteLink(record("revokeInviteLink", groupId, input), input)),
    joinRequests: (groupId, actorId) =>
      Promise.resolve(groupJoinRequestsOf(record("joinRequests", groupId, actorId), { actorId })),
    decideJoinRequest: (groupId, input) => {
      const outcome = decideGroupJoinRequest(record("decideJoinRequest", groupId, input), input);
      return Promise.resolve(
        outcome.ok ? { ok: true, value: { joined: outcome.value.joined } } : outcome,
      );
    },
    invitationPrecheck: (groupId, input) =>
      Promise.resolve(groupInvitationPrecheck(record("invitationPrecheck", groupId, input), input)),
    inviteMember: (groupId, input) => {
      const outcome = inviteGroupMember(record("inviteMember", groupId, input), input);
      return Promise.resolve(outcome.ok ? { ok: true, value: outcome.value.view } : outcome);
    },
    respondInvitation: (groupId, input) => {
      const outcome = respondGroupInvitation(record("respondInvitation", groupId, input), input);
      return Promise.resolve(
        outcome.ok ? { ok: true, value: { joined: outcome.value.joined } } : outcome,
      );
    },
    reportMessage: (groupId, input) => {
      const storage = record("reportMessage", groupId, input);
      const plan = planGroupMessageReport(storage, input);
      if ("error" in plan) return Promise.resolve({ ok: false, error: plan.error });
      if (plan.duplicate || plan.message === null)
        return Promise.resolve({ ok: true, reportId: plan.reportId, duplicate: true });
      const message = plan.message;
      commitGroupMessageReport(storage, {
        ...input,
        reportId: plan.reportId,
        evidence: {
          messageId: message.id,
          seq: message.seq,
          senderId: message.senderId,
          kind: message.kind,
          body: message.body,
          cardKind: message.cardKind,
          cardRef: null,
          cardPayloadJson: message.card === null ? null : JSON.stringify(message.card),
          replyToSeq: message.replyTo?.seq ?? null,
          createdAt: message.createdAt,
          editedAt: message.editedAt,
          attachments: plan.attachments.map((attachment) => ({
            position: attachment.position,
            mime: attachment.mime,
            size: attachment.size,
            width: attachment.width,
            height: attachment.height,
            evidenceKey: null,
          })),
          reportedAt: input.now,
        },
      });
      return Promise.resolve({ ok: true, reportId: plan.reportId, duplicate: false });
    },
    moderationSettings: (groupId, userId, nowMs) => {
      const storage = record("moderationSettings", groupId, { userId, nowMs });
      return Promise.resolve(
        groupMemberRole(storage, userId) === null
          ? null
          : groupModerationSettingsView(storage, nowMs),
      );
    },
    setRaidMode: (groupId, input) =>
      Promise.resolve(setGroupRaidMode(record("setRaidMode", groupId, input), input)),
    appendLinkHost: (groupId, input) =>
      Promise.resolve(appendGroupLinkHostForGroup(record("appendLinkHost", groupId, input), input)),
    removeLinkHost: (groupId, input) =>
      Promise.resolve(removeGroupLinkHostForGroup(record("removeLinkHost", groupId, input), input)),
    replaceBlockedTerms: (groupId, input) =>
      Promise.resolve(
        replaceGroupBlockedTermsForGroup(record("replaceBlockedTerms", groupId, input), input),
      ),
    moderateMessage: (groupId, input) => {
      const storage = record("moderateMessage", groupId, input);
      const actor = groupModerationActorOf(storage, input);
      if (actor === null) return Promise.resolve({ ok: false, error: "FORBIDDEN" });
      return Promise.resolve(moderateGroupMessage(storage, { ...input, actor }));
    },
    moderateMember: (groupId, input) => {
      const storage = record("moderateMember", groupId, input);
      const actor = groupModerationActorOf(storage, input);
      if (actor === null) return Promise.resolve({ ok: false, error: "FORBIDDEN" });
      return Promise.resolve(moderateGroupMember(storage, { ...input, actor }));
    },
    setSlowMode: (groupId, input) => {
      const storage = record("setSlowMode", groupId, input);
      const actor = groupModerationActorOf(storage, input);
      if (actor === null) return Promise.resolve({ ok: false, error: "FORBIDDEN" });
      return Promise.resolve(setGroupSlowMode(storage, { ...input, actor }));
    },
    governanceAudit: (groupId, userId, limit) => {
      const storage = record("governanceAudit", groupId, { userId, limit });
      const role = groupMemberRole(storage, userId);
      return Promise.resolve(
        role === null || !isGroupStaff(role) ? null : readGroupGovernanceAudit(storage, limit),
      );
    },
    // 管理面（SIG-42）。
    setVisibility: (groupId, input) =>
      Promise.resolve(setGroupVisibility(record("setVisibility", groupId, input), input)),
    setDescription: (groupId, input) =>
      Promise.resolve(setGroupDescription(record("setDescription", groupId, input), input)),
    rename: (groupId, input) =>
      Promise.resolve(renameGroup(record("rename", groupId, input), input)),
    setApprovalRequired: (groupId, input) =>
      Promise.resolve(
        setGroupApprovalRequired(record("setApprovalRequired", groupId, input), input),
      ),
    canSetIcon: (groupId, actorId) =>
      Promise.resolve(canSetGroupIcon(record("canSetIcon", groupId, actorId), actorId)),
    setIcon: (groupId, input) =>
      Promise.resolve(setGroupIcon(record("setIcon", groupId, input), input)),
    bans: (groupId, actorId) =>
      Promise.resolve(listGroupBans(record("bans", groupId, actorId), { actorId })),
    createChannel: (groupId, input) =>
      Promise.resolve(createGroupChannel(record("createChannel", groupId, input), input)),
    updateChannel: (groupId, input) =>
      Promise.resolve(updateGroupChannel(record("updateChannel", groupId, input), input)),
    deleteChannel: (groupId, input) =>
      Promise.resolve(deleteGroupChannel(record("deleteChannel", groupId, input), input)),
    setMemberRole: (groupId, input) =>
      Promise.resolve(setGroupMemberRole(record("setMemberRole", groupId, input), input)),
    transferOwner: (groupId, input) =>
      Promise.resolve(transferGroupOwnership(record("transferOwner", groupId, input), input)),
    dissolve: (groupId, input) =>
      Promise.resolve(dissolveGroup(record("dissolve", groupId, input), input)),
    // 内容面（SIG-42）。
    access: (groupId, userId, channelId) =>
      Promise.resolve(
        groupChannelAccess(record("access", groupId, { userId, channelId }), userId, channelId),
      ),
    history: (groupId, input) => {
      const storage = record("history", groupId, input);
      if (input.userId !== null && groupIsBanned(storage, input.userId))
        return Promise.resolve("BANNED" as const);
      return Promise.resolve(groupHistoryFor(storage, input));
    },
    pins: (groupId, userId, channelId) =>
      Promise.resolve(
        groupPinsFor(record("pins", groupId, { userId, channelId }), { userId, channelId }),
      ),
    createMediaUpload: (groupId, input) => {
      const nowMs = clock();
      return Promise.resolve(
        createGroupMediaUpload(record("createMediaUpload", groupId, input), {
          ...input,
          now: new Date(nowMs).toISOString(),
          nowMs,
        }),
      );
    },
    completeMediaUpload: (groupId, input) => {
      const nowMs = clock();
      return Promise.resolve(
        completeGroupMediaUpload(record("completeMediaUpload", groupId, input), {
          ...input,
          now: new Date(nowMs).toISOString(),
          nowMs,
        }),
      );
    },
    discardMediaUpload: (groupId, userId, token) => {
      discardGroupMediaUpload(record("discardMediaUpload", groupId, { userId, token }), {
        userId,
        token,
      });
      return Promise.resolve();
    },
    mediaObjectFor: (groupId, userId, messageId, position) =>
      Promise.resolve(
        groupMediaObjectFor(record("mediaObjectFor", groupId, { userId, messageId, position }), {
          userId,
          messageId,
          position,
        }),
      ),
    openFanout: (groupId, shard, connection) => {
      record("openFanout", groupId, { shard, connection });
      return Promise.resolve(Response.json({ shard, connection }));
    },
  };

  return { host, calls, storageOf };
}
