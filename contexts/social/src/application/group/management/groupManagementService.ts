// 群管理的 Worker 侧编排（SIG-42，从 groupRoutes 搬来；ADR-0278 §5 §6 §9，SIGLA-2308 / 2329）：
// 改群资料（可见性 / 简介 / 群名 / 审批开关）、群图标、成员列表、封禁名单、频道增删改、任免、转让、解散。
// 权限与不变量在群 DO 里判（同目录 `groupManagement` 的同步用例）；这里只管 DO 之外的事实：官方账号身份（改名 / 频道
// 名保护词豁免）、运营账号身份（成员列表）、图标字节的嗅探 / CSAM 扫描 / R2 读写、改完回最新群视图。
// 拒绝一律用结果联合，HTTP 状态映射留在壳。
import { DM_IMAGE_MAX_BYTES, dmImageMimeOf, sniffDmImage } from "../../../domain/dm/dmMedia";
import { groupIconObjectKey, groupIconPath } from "../../../domain/group/groupIdentity";
import type {
  ChannelAudience,
  ChannelPostPolicy,
  GroupRole,
  GroupVisibility,
} from "../../../domain/social.types";
import type {
  GroupBanView,
  GroupChannelView,
  GroupHttpError,
  GroupMemberPage,
  GroupView,
} from "../../../domain/value-objects/groupProtocol";
import type {
  GroupImageRejection,
  GroupImageScan,
  GroupObjectStore,
} from "../../ports/groupImageStorage";
import type { SocialStandingService } from "../../standing/socialStanding";
import type { GroupVisibilityChange } from "../access/groupVisibility";
import type { GroupHost } from "../entry/groupEntry";
import type { GroupViewPresenter } from "../entry/groupViewPresenter";
import { isoOf, type GroupOutcome } from "../groupOutcome";
import { listGroupMemberPage, type GroupMemberListPorts } from "./groupMemberList";

/** 群 DO 的管理 RPC 面（`SocialGroup` 实现；测试用 `@sigla/social/testing` 的 `createFakeGroupHost`）。 */
export interface GroupManagementHost {
  view: GroupHost["view"];
  setVisibility(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly visibility: GroupVisibility;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<GroupVisibilityChange>>;
  setDescription(
    groupId: string,
    input: { readonly actorId: string; readonly description: unknown; readonly nowMs: number },
  ): Promise<GroupOutcome<{ readonly description: string | null }>>;
  rename(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly name: unknown;
      readonly operator?: boolean;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<{ readonly name: string }>>;
  setApprovalRequired(
    groupId: string,
    input: { readonly actorId: string; readonly approvalRequired: boolean; readonly nowMs: number },
  ): Promise<GroupOutcome<{ readonly approvalRequired: boolean }>>;
  /** 先问权限再收字节：无权限的人不该触发 CSAM 扫描与 R2 写。 */
  canSetIcon(groupId: string, actorId: string): Promise<GroupOutcome<null>>;
  /** 换 / 清图标版本 ID；回旧 ID 供删旧对象。 */
  setIcon(
    groupId: string,
    input: { readonly actorId: string; readonly iconId: string | null; readonly nowMs: number },
  ): Promise<
    GroupOutcome<{ readonly iconId: string | null; readonly previousIconId: string | null }>
  >;
  bans(groupId: string, actorId: string): Promise<GroupOutcome<readonly GroupBanView[]>>;
  createChannel(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly name: unknown;
      readonly audience: ChannelAudience;
      readonly postPolicy: ChannelPostPolicy;
      readonly operator?: boolean;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<GroupChannelView>>;
  updateChannel(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly channelId: string;
      readonly name?: unknown;
      readonly audience?: ChannelAudience;
      readonly postPolicy?: ChannelPostPolicy;
      readonly operator?: boolean;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<GroupChannelView>>;
  deleteChannel(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly channelId: string;
      readonly now: string;
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<{ readonly channelId: string }>>;
  setMemberRole(
    groupId: string,
    input: {
      readonly actorId: string;
      readonly targetUserId: string;
      readonly role: "admin" | "moderator" | "member";
      readonly nowMs: number;
    },
  ): Promise<GroupOutcome<{ readonly role: GroupRole }>>;
  transferOwner(
    groupId: string,
    input: { readonly actorId: string; readonly targetUserId: string; readonly nowMs: number },
  ): Promise<GroupOutcome<{ readonly ownerId: string; readonly myRole: GroupRole }>>;
  dissolve(
    groupId: string,
    input: { readonly actorId: string; readonly now: string; readonly nowMs: number },
  ): Promise<GroupOutcome<{ readonly archivedAt: string }>>;
}

export interface GroupManagementDependencies {
  readonly host: GroupManagementHost;
  readonly standing: Pick<SocialStandingService, "standingOf" | "operatorIdOf">;
  readonly presenter: GroupViewPresenter;
  /** 成员列表的 D1 投影端口；按调用现取（SOCIAL_DB 未绑定时由壳在真用到时失败）。 */
  readonly memberList: () => GroupMemberListPorts;
  readonly objects: GroupObjectStore;
  readonly scanImage: GroupImageScan;
  readonly newUlid: () => string;
}

/** 群资料补丁：至少一项（壳的 schema 守）。 */
export interface GroupProfilePatch {
  readonly visibility?: GroupVisibility | undefined;
  readonly description?: string | null | undefined;
  readonly name?: string | undefined;
  readonly approvalRequired?: boolean | undefined;
}

export interface GroupManagementService {
  /** 改群资料（admin 及以上）；成功回最新群视图。可见性先于审批开关生效（一次请求「转私密 + 开审批」）。 */
  updateProfile(
    actorId: string,
    groupId: string,
    patch: GroupProfilePatch,
    nowMs: number,
  ): Promise<GroupOutcome<GroupView>>;
  /** 上传群图标（admin 及以上、自建群）：权限 → 收字节 → 嗅探 → CSAM → 写 R2 → 换版本 ID → 删旧对象。 */
  uploadIcon(
    actorId: string,
    groupId: string,
    bytes: () => Promise<Uint8Array>,
    nowMs: number,
  ): Promise<
    GroupOutcome<{ readonly iconUrl: string | null }, GroupHttpError | GroupImageRejection>
  >;
  clearIcon(
    actorId: string,
    groupId: string,
    nowMs: number,
  ): Promise<GroupOutcome<{ readonly iconUrl: null }>>;
  /** 成员列表（成员与运营账号可读，访客不可）：D1 投影，不唤醒群 DO。 */
  members(
    actorId: string,
    groupId: string,
    query: { readonly q?: string | undefined; readonly cursor?: string | undefined },
    nowMs: number,
  ): Promise<GroupOutcome<GroupMemberPage, "GROUP_NOT_FOUND" | "FORBIDDEN" | "BAD_REQUEST">>;
  /** 封禁名单（admin 及以上）。 */
  bans(actorId: string, groupId: string): Promise<GroupOutcome<readonly GroupBanView[]>>;
  createChannel(
    actorId: string,
    groupId: string,
    input: {
      readonly name: string;
      readonly audience: ChannelAudience;
      readonly postPolicy: ChannelPostPolicy;
    },
    nowMs: number,
  ): Promise<GroupOutcome<GroupChannelView>>;
  updateChannel(
    actorId: string,
    groupId: string,
    channelId: string,
    patch: {
      readonly name?: string | undefined;
      readonly audience?: ChannelAudience | undefined;
      readonly postPolicy?: ChannelPostPolicy | undefined;
    },
    nowMs: number,
  ): Promise<GroupOutcome<GroupChannelView>>;
  deleteChannel(
    actorId: string,
    groupId: string,
    channelId: string,
    nowMs: number,
  ): Promise<GroupOutcome<{ readonly channelId: string }>>;
  setMemberRole(
    actorId: string,
    groupId: string,
    targetUserId: string,
    role: "admin" | "moderator" | "member",
    nowMs: number,
  ): Promise<GroupOutcome<{ readonly role: GroupRole }>>;
  transferOwner(
    actorId: string,
    groupId: string,
    targetUserId: string,
    nowMs: number,
  ): Promise<GroupOutcome<{ readonly ownerId: string; readonly myRole: GroupRole }>>;
  /** 解散（自建群 owner）：归档只读、退出发现，30 天后删除；成功回最新群视图。 */
  dissolve(actorId: string, groupId: string, nowMs: number): Promise<GroupOutcome<GroupView>>;
}

/** 图标对象按版本 ID 寻址、内容不变：公开永久缓存。 */
export const GROUP_ICON_CACHE_CONTROL = "public, max-age=31536000, immutable";

export function createGroupManagement(deps: GroupManagementDependencies): GroupManagementService {
  /** 官方账号（badge）免群名 / 频道名保护词——与成员快照的 `operator` 同一口径，不是运营人员目录。 */
  async function officialAccount(userId: string): Promise<boolean> {
    return (await deps.standing.standingOf(userId)).officialAccount;
  }

  async function viewOf(
    groupId: string,
    actorId: string,
    nowMs: number,
  ): Promise<GroupOutcome<GroupView>> {
    const view = await deps.host.view(groupId, actorId);
    if (view === null) return { ok: false, error: "GROUP_NOT_FOUND" };
    return { ok: true, value: await deps.presenter.presentFor(view, actorId, nowMs) };
  }

  /** 删旧对象：失败不影响结果（孤儿对象只占空间，不可寻址）。 */
  async function dropObject(objectKey: string): Promise<void> {
    await deps.objects.delete(objectKey).catch(() => undefined);
  }

  return {
    async updateProfile(actorId, groupId, patch, nowMs) {
      if (patch.visibility !== undefined) {
        const changed = await deps.host.setVisibility(groupId, {
          actorId,
          visibility: patch.visibility,
          now: isoOf(nowMs),
          nowMs,
        });
        if (!changed.ok) return changed;
      }
      if (patch.description !== undefined) {
        const described = await deps.host.setDescription(groupId, {
          actorId,
          description: patch.description,
          nowMs,
        });
        if (!described.ok) return described;
      }
      if (patch.name !== undefined) {
        const renamed = await deps.host.rename(groupId, {
          actorId,
          name: patch.name,
          operator: await officialAccount(actorId),
          nowMs,
        });
        if (!renamed.ok) return renamed;
      }
      if (patch.approvalRequired !== undefined) {
        const result = await deps.host.setApprovalRequired(groupId, {
          actorId,
          approvalRequired: patch.approvalRequired,
          nowMs,
        });
        if (!result.ok) return result;
      }
      return viewOf(groupId, actorId, nowMs);
    },

    async uploadIcon(actorId, groupId, readBytes, nowMs) {
      const allowed = await deps.host.canSetIcon(groupId, actorId);
      if (!allowed.ok) return allowed;
      const bytes = await readBytes();
      if (bytes.byteLength === 0) return { ok: false, error: "UNSUPPORTED_IMAGE_TYPE" };
      if (bytes.byteLength > DM_IMAGE_MAX_BYTES) return { ok: false, error: "PAYLOAD_TOO_LARGE" };
      const type = sniffDmImage(bytes);
      if (type === null) return { ok: false, error: "UNSUPPORTED_IMAGE_TYPE" };
      const mime = dmImageMimeOf(type);
      const scanned = await deps.scanImage(bytes, mime, {
        groupId,
        channelId: null,
        userId: actorId,
      });
      if (!scanned.ok) return scanned;
      const iconId = deps.newUlid();
      const objectKey = groupIconObjectKey(groupId, iconId);
      try {
        await deps.objects.put(objectKey, bytes, mime, GROUP_ICON_CACHE_CONTROL);
      } catch {
        return { ok: false, error: "SERVICE_UNAVAILABLE" };
      }
      const set = await deps.host.setIcon(groupId, { actorId, iconId, nowMs });
      if (!set.ok) {
        await dropObject(objectKey);
        return set;
      }
      if (set.value.previousIconId !== null)
        await dropObject(groupIconObjectKey(groupId, set.value.previousIconId));
      return { ok: true, value: { iconUrl: groupIconPath(groupId, iconId) } };
    },

    async clearIcon(actorId, groupId, nowMs) {
      const cleared = await deps.host.setIcon(groupId, { actorId, iconId: null, nowMs });
      if (!cleared.ok) return cleared;
      if (cleared.value.previousIconId !== null)
        await dropObject(groupIconObjectKey(groupId, cleared.value.previousIconId));
      return { ok: true, value: { iconUrl: null } };
    },

    async members(actorId, groupId, query, nowMs) {
      return listGroupMemberPage(deps.memberList(), {
        groupId,
        actorId,
        // 运营账号（ADR-0283 §6）：不在群里也能看成员列表。
        operator: (await deps.standing.operatorIdOf(actorId)) !== null,
        ...(query.q === undefined ? {} : { query: query.q }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        nowMs,
      });
    },

    bans: (actorId, groupId) => deps.host.bans(groupId, actorId),

    async createChannel(actorId, groupId, input, nowMs) {
      return deps.host.createChannel(groupId, {
        actorId,
        name: input.name,
        audience: input.audience,
        postPolicy: input.postPolicy,
        operator: await officialAccount(actorId),
        now: isoOf(nowMs),
        nowMs,
      });
    },

    async updateChannel(actorId, groupId, channelId, patch, nowMs) {
      return deps.host.updateChannel(groupId, {
        actorId,
        channelId,
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.audience === undefined ? {} : { audience: patch.audience }),
        ...(patch.postPolicy === undefined ? {} : { postPolicy: patch.postPolicy }),
        operator: await officialAccount(actorId),
        nowMs,
      });
    },

    deleteChannel: (actorId, groupId, channelId, nowMs) =>
      deps.host.deleteChannel(groupId, { actorId, channelId, now: isoOf(nowMs), nowMs }),

    setMemberRole: (actorId, groupId, targetUserId, role, nowMs) =>
      deps.host.setMemberRole(groupId, { actorId, targetUserId, role, nowMs }),

    transferOwner: (actorId, groupId, targetUserId, nowMs) =>
      deps.host.transferOwner(groupId, { actorId, targetUserId, nowMs }),

    async dissolve(actorId, groupId, nowMs) {
      const result = await deps.host.dissolve(groupId, { actorId, now: isoOf(nowMs), nowMs });
      if (!result.ok) return result;
      return viewOf(groupId, actorId, nowMs);
    },
  };
}
