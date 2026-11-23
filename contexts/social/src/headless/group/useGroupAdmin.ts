// 群管理面板（ADR-0278 §5 §6 §9，SIGLA-2308）：改群名、频道增删改、成员任免 / 转让 / 解散、审核设置。
// 全部走群 HTTP 端口；权限由服务端按当前成员行现场判，壳只按角色显示入口。写成功后重拉群视图与成员列表。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { DmImageUploadInput } from "../../application/ports/dmTransport";
import { GroupHttpFailure, type GroupProfilePatch } from "../../application/ports/groupTransport";
import type { GroupModerationReason } from "../../domain/group/groupModeration";
import {
  GROUP_HTTP_ERRORS,
  type GroupBanView,
  type GroupChannelCreateRequest,
  type GroupChannelUpdateRequest,
  type GroupChannelView,
  type GroupHttpError,
  type GroupMemberRoleRequest,
  type GroupMemberView,
  type GroupModerationMemberRequest,
  type GroupModerationMessageRequest,
  type GroupModerationSettingsView,
} from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import { groupViewKey, type GroupActionError } from "./useGroupConversation";

export function groupMembersKey(groupId: string) {
  return ["group-members", groupId] as const;
}

export function groupModerationSettingsKey(groupId: string) {
  return ["group-moderation-settings", groupId] as const;
}

export function groupBansKey(groupId: string) {
  return ["group-bans", groupId] as const;
}

function errorCodeOf(error: unknown): GroupActionError {
  return error instanceof GroupHttpFailure &&
    (GROUP_HTTP_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as GroupHttpError)
    : "INTERNAL_ERROR";
}

export interface GroupAdmin {
  readonly members: readonly GroupMemberView[];
  readonly settings: GroupModerationSettingsView | null;
  readonly isLoading: boolean;
  /** 写成功后成员列表 / 审核设置由 hook 重拉；失败回拒绝码。 */
  readonly rename: (name: string) => Promise<GroupActionError | null>;
  /** 群资料（SIGLA-2329）：简介 / 公开 ↔ 私密（私密转公开自动批准待审申请、作废全部邀请链接）。 */
  readonly updateProfile: (patch: GroupProfilePatch) => Promise<GroupActionError | null>;
  /** 换群图标（壳已裁成方图）/ 清回默认图标。 */
  readonly uploadIcon: (input: DmImageUploadInput) => Promise<GroupActionError | null>;
  readonly removeIcon: () => Promise<GroupActionError | null>;
  readonly createChannel: (input: GroupChannelCreateRequest) => Promise<GroupActionError | null>;
  readonly updateChannel: (
    channelId: string,
    input: GroupChannelUpdateRequest,
  ) => Promise<GroupActionError | null>;
  readonly deleteChannel: (channelId: string) => Promise<GroupActionError | null>;
  readonly setRole: (
    userId: string,
    role: GroupMemberRoleRequest["role"],
  ) => Promise<GroupActionError | null>;
  readonly transferOwner: (userId: string) => Promise<GroupActionError | null>;
  readonly dissolve: () => Promise<GroupActionError | null>;
  readonly setRaidMode: (active: boolean) => Promise<GroupActionError | null>;
  readonly addLinkHost: (host: string) => Promise<GroupActionError | null>;
  /** 移除一条群白名单域名（SIGLA-2329）。 */
  readonly removeLinkHost: (host: string) => Promise<GroupActionError | null>;
  readonly replaceBlockedTerms: (terms: readonly string[]) => Promise<GroupActionError | null>;
  /** 频道慢速档位（SIGLA-2333 Moderation 分区；档位见 `GROUP_SLOW_MODE_TIERS`）。 */
  readonly setSlowMode: (channelId: string, seconds: number) => Promise<GroupActionError | null>;
  /** 面板里的成员处置（禁言 / 移出 / 封禁 / 解封）：成功后成员列表与封禁名单一起重拉。 */
  readonly moderateMember: (
    userId: string,
    action: GroupModerationMemberRequest["action"],
    options: {
      readonly reason: GroupModerationReason;
      readonly durationSeconds?: number;
      /** 选「Something else」时的补充说明（≤ 500 字，服务端校验）。 */
      readonly detail?: string;
    },
  ) => Promise<GroupActionError | null>;
  /** 举报卡上的消息处置（删 / 标待审 / 解除待审），按举报证据里的频道与序号。 */
  readonly moderateMessage: (
    channelId: string,
    seq: number,
    action: GroupModerationMessageRequest["action"],
    reason: GroupModerationReason,
  ) => Promise<GroupActionError | null>;
}

/**
 * 管理面板的数据与写路径。`enabled` = 有角色且打开面板时才拉成员 / 审核设置；
 * 非 staff 打开也只会看到服务端 403，壳按角色不给入口。
 */
export function useGroupAdmin(
  userId: string | null,
  groupId: string,
  enabled: boolean,
): GroupAdmin {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const members = useQuery({
    queryKey: groupMembersKey(groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.members(groupId);
    },
    enabled: groups !== null && enabled && groupId !== "",
    retry: false,
  });
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 同上：runtime 实例不进 key。
  const settings = useQuery({
    queryKey: groupModerationSettingsKey(groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.moderationSettings(groupId);
    },
    enabled: groups !== null && enabled && groupId !== "",
    retry: false,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: groupViewKey(userId, groupId) });
    void client.invalidateQueries({ queryKey: groupMembersKey(groupId) });
    void client.invalidateQueries({ queryKey: groupModerationSettingsKey(groupId) });
    void client.invalidateQueries({ queryKey: groupBansKey(groupId) });
  };
  const run = async (action: () => Promise<unknown>): Promise<GroupActionError | null> => {
    try {
      await action();
      refresh();
      return null;
    } catch (error) {
      return errorCodeOf(error);
    }
  };
  const profile = useMutation({
    mutationFn: (patch: GroupProfilePatch) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.updateGroupProfile(groupId, patch);
    },
  });
  const icon = useMutation({
    mutationFn: (
      input: DmImageUploadInput | null,
    ): Promise<{ readonly iconUrl: string | null }> => {
      if (groups === null) throw new Error("group client missing");
      return input === null
        ? groups.http.removeGroupIcon(groupId)
        : groups.media.uploadIcon(groupId, input);
    },
  });
  const rename = useMutation({
    mutationFn: (name: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.renameGroup(groupId, name);
    },
  });
  const createChannel = useMutation({
    mutationFn: (input: GroupChannelCreateRequest) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.createChannel(groupId, input);
    },
  });
  const updateChannel = useMutation({
    mutationFn: (input: { channelId: string; update: GroupChannelUpdateRequest }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.updateChannel(groupId, input.channelId, input.update);
    },
  });
  const deleteChannel = useMutation({
    mutationFn: (channelId: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.deleteChannel(groupId, channelId);
    },
  });
  const setRole = useMutation({
    mutationFn: (input: { userId: string; role: GroupMemberRoleRequest["role"] }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.setMemberRole(groupId, input.userId, { role: input.role });
    },
  });
  const transfer = useMutation({
    mutationFn: (targetUserId: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.transferOwner(groupId, targetUserId);
    },
  });
  const dissolve = useMutation({
    mutationFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.dissolveGroup(groupId);
    },
  });
  const raid = useMutation({
    mutationFn: (active: boolean) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.setRaidMode(groupId, { active });
    },
  });
  const linkHost = useMutation({
    mutationFn: (host: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.appendLinkHost(groupId, host);
    },
  });
  const removeLinkHost = useMutation({
    mutationFn: (host: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.removeLinkHost(groupId, host);
    },
  });
  const blockedTerms = useMutation({
    mutationFn: (terms: readonly string[]) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.replaceBlockedTerms(groupId, terms);
    },
  });
  return {
    members: members.data?.members ?? [],
    settings: settings.data ?? null,
    isLoading: members.isLoading || settings.isLoading,
    rename: (name) => run(() => rename.mutateAsync(name)),
    updateProfile: (patch) => run(() => profile.mutateAsync(patch)),
    uploadIcon: (input) => run(() => icon.mutateAsync(input)),
    removeIcon: () => run(() => icon.mutateAsync(null)),
    createChannel: (input) => run(() => createChannel.mutateAsync(input)),
    updateChannel: (channelId, update) =>
      run(() => updateChannel.mutateAsync({ channelId, update })),
    deleteChannel: (channelId) => run(() => deleteChannel.mutateAsync(channelId)),
    setRole: (targetUserId, role) => run(() => setRole.mutateAsync({ userId: targetUserId, role })),
    transferOwner: (targetUserId) => run(() => transfer.mutateAsync(targetUserId)),
    dissolve: () => run(() => dissolve.mutateAsync()),
    setRaidMode: (active) => run(() => raid.mutateAsync(active)),
    addLinkHost: (host) => run(() => linkHost.mutateAsync(host)),
    removeLinkHost: (host) => run(() => removeLinkHost.mutateAsync(host)),
    replaceBlockedTerms: (terms) => run(() => blockedTerms.mutateAsync(terms)),
    setSlowMode: (channelId, seconds) =>
      run(() => {
        if (groups === null) throw new Error("group client missing");
        return groups.http.setSlowMode(groupId, channelId, { seconds });
      }),
    moderateMember: (targetUserId, action, options) =>
      run(() => {
        if (groups === null) throw new Error("group client missing");
        return groups.http.moderateMember(groupId, targetUserId, {
          action,
          reason: options.reason,
          ...(options.detail === undefined || options.detail.trim() === ""
            ? {}
            : { detail: options.detail.trim() }),
          ...(options.durationSeconds === undefined
            ? {}
            : { durationSeconds: options.durationSeconds }),
        });
      }),
    moderateMessage: (channelId, seq, action, reason) =>
      run(() => {
        if (groups === null) throw new Error("group client missing");
        return groups.http.moderateMessage(groupId, channelId, seq, { action, reason });
      }),
  };
}

/** 被本群封禁的人（admin 及以上；Members 分区「Banned · n」）。`enabled=false` 不发请求。 */
export function useGroupBans(groupId: string, enabled: boolean): readonly GroupBanView[] {
  const groups = useSocialRuntime().groups;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const bans = useQuery({
    queryKey: groupBansKey(groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.bans(groupId);
    },
    enabled: groups !== null && enabled && groupId !== "",
    retry: false,
  });
  return bans.data?.bans ?? [];
}

export type { GroupChannelView };
