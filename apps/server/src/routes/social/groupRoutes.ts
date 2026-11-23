/**
 * 群聊入口（ADR-0279 §3 §7，SIGLA-2289 起），挂在 `/api/social/v1/groups`。JSON 端点的路径、入参与响应形状全在
 * `@sigla/social/contract`（ADR-0319），这里经 `mountEndpoint` 挂载：「解析 → 一次服务调用 → 错误映射」。
 * 契约外的只剩字节与升级：图标上传 / 读取、群图片上传 / 读取（签名公开读直读 R2，不经群 DO）、分片 WS 升级。
 *
 * 市场的自动群（SIGLA-2298）挂在 `/api/social/v1/market-groups`，见 `marketGroupRoutes.ts`。
 * 用例全在 `@sigla/social/server`（经 `socialServer(c)` 装配）。
 */
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  appendGroupLinkHostEndpoint,
  connectGroupEndpoint,
  createGroupChannelEndpoint,
  createGroupEndpoint,
  createGroupInviteLinkEndpoint,
  decideGroupAppealEndpoint,
  decideGroupJoinRequestEndpoint,
  deleteGroupChannelEndpoint,
  dissolveGroupEndpoint,
  GROUP_TICKET_WS_PROTOCOL,
  groupAppealsEndpoint,
  groupBansEndpoint,
  groupDirectoryEndpoint,
  groupHistoryEndpoint,
  groupInvitationPrecheckEndpoint,
  groupInviteLinksEndpoint,
  groupInvitePreviewEndpoint,
  groupJoinRequestsEndpoint,
  groupMembersEndpoint,
  groupModerationAuditEndpoint,
  groupModerationSettingsEndpoint,
  groupPinsEndpoint,
  groupReportsEndpoint,
  GROUPS_API_BASE,
  groupSpeakersEndpoint,
  groupViewEndpoint,
  inviteGroupMemberEndpoint,
  joinByInviteEndpoint,
  joinGroupEndpoint,
  leaveGroupEndpoint,
  moderateGroupMemberEndpoint,
  moderateGroupMessageEndpoint,
  removeGroupIconEndpoint,
  removeGroupLinkHostEndpoint,
  replaceGroupBlockedTermsEndpoint,
  reportGroupEndpoint,
  reportGroupMessageEndpoint,
  reportGroupUserEndpoint,
  resolveGroupReportEndpoint,
  respondGroupInvitationEndpoint,
  revokeGroupInviteLinkEndpoint,
  searchGroupsEndpoint,
  setGroupMemberRoleEndpoint,
  setGroupRaidModeEndpoint,
  setGroupSlowModeEndpoint,
  transferGroupOwnerEndpoint,
  updateGroupChannelEndpoint,
  updateGroupEndpoint,
} from "@sigla/social/contract";
import {
  CLIENT_MESSAGE_ID_PATTERN,
  createD1GroupDiscovery,
  DM_IMAGE_MAX_BYTES,
  DM_IMAGE_THUMB_WIDTH,
  GROUP_ICON_CACHE_CONTROL,
  GROUP_INVITE_USE_LIMITS,
  GROUP_SPEAKER_LOOKUP_LIMIT,
  GroupDiscoveryError,
  groupIconObjectKey,
  groupMediaObjectKeyOfRef,
  groupMediaPublicMaxAgeSeconds,
  isGroupChannelId,
  isGroupId,
  isGroupInviteTtl,
  readGroupDirectory,
  searchGroups,
  verifyGroupMediaUrl,
  type GroupHttpError,
  type GroupImageRejection,
  type GroupReportReceipt,
  type GroupRpcError,
} from "@sigla/social/server";
import { hashUserSecret } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { defaultEdgeCache } from "../../platform/cacheStorage";
import { upgradeResponse } from "../users/socketProtocol";
import { userActor, userIp, userMethodGate, userRateLimit, userRuntime } from "../users/userHttp";
import { groupBucket } from "./groupStorage";
import { actorOf, optionalActor, optionalActorOf, requireActor } from "./socialAuth";
import { socialDb, socialServer, ticketSecret } from "./socialServer";

export const groupRoutes = new Hono<ServerEnv>();

const mount = { base: GROUPS_API_BASE } as const;
/** 必须登录的端点：会话门先于读体与解析入参（SIG-226）。 */
const authed = { ...mount, before: requireActor } as const;
/** 访客可读的端点：带了 Bearer 就先验（坏凭据 401 在解析入参之前）。 */
const open = { ...mount, before: optionalActor } as const;

type GroupStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 429 | 503;

/** 群面的拒绝码：线上错误码 + 服务结果联合里的补充码（审核 / 图片字节 / 冷历史 / WS 票据 / 读图）。 */
type GroupFailureCode =
  | GroupHttpError
  | GroupImageRejection
  | "REPORT_NOT_FOUND"
  | "APPEAL_NOT_FOUND"
  | "TICKET_INVALID"
  | "MEDIA_NOT_FOUND"
  | "UPLOAD_EXPIRED";

/**
 * 群面唯一的拒绝码 → HTTP 状态表（SIG-23）：入口 / 邀请 / 管理 / 审核 / 内容 / 市场自动群与路由参数校验都经它。
 * 已知码穷举（漏一个即类型错误）；群图片上传透传的群 DO 发送拒绝码（`GroupRpcError`）未列的按 400。
 */
const GROUP_STATUS: Readonly<Record<GroupFailureCode, GroupStatus>> &
  Readonly<Partial<Record<GroupRpcError, GroupStatus>>> = {
  GROUP_NOT_FOUND: 404,
  CHANNEL_NOT_FOUND: 404,
  INVALID_GROUP_NAME: 400,
  INVALID_DESCRIPTION: 400,
  PROTECTED_GROUP_NAME: 400,
  INVALID_CHANNEL_NAME: 400,
  CHANNEL_LIMIT: 409,
  CHANNEL_NAME_TAKEN: 409,
  DEFAULT_CHANNEL_IMMUTABLE: 409,
  MEMBER_NOT_FOUND: 404,
  USERNAME_REQUIRED: 403,
  GROUP_FULL: 409,
  OWNER_MUST_TRANSFER: 409,
  GROUP_ARCHIVED: 409,
  BANNED: 403,
  TERMS_REQUIRED: 403,
  SOCIAL_SUSPENDED: 403,
  FORBIDDEN: 403,
  INVALID_HOST: 400,
  PLATFORM_BLOCKED_HOST: 400,
  TOO_MANY_HOSTS: 400,
  INVALID_TERM: 400,
  TOO_MANY_TERMS: 400,
  MESSAGE_NOT_FOUND: 404,
  MESSAGE_ARCHIVED: 409,
  BAD_REQUEST: 400,
  REPORT_LIMIT: 429,
  OPS_REVIEW_REQUIRED: 409,
  INVITE_NOT_FOUND: 404,
  INVITE_REVOKED: 410,
  INVITE_EXPIRED: 410,
  INVITE_EXHAUSTED: 410,
  INVITE_POLICY: 403,
  JOIN_REQUEST_NOT_FOUND: 404,
  INVITATION_NOT_FOUND: 404,
  JOIN_REQUEST_PENDING: 409,
  INVITATION_PENDING: 409,
  NOTICE_NOT_FOUND: 404,
  APPEAL_WINDOW_CLOSED: 409,
  APPEAL_EXISTS: 409,
  DISPOSITION_REVOKED: 409,
  APPEAL_CLOSED: 409,
  APPEAL_REVIEWER_CONFLICT: 409,
  USER_NOT_FOUND: 404,
  REPORT_NOT_FOUND: 404,
  APPEAL_NOT_FOUND: 404,
  UNSUPPORTED_IMAGE_TYPE: 415,
  PAYLOAD_TOO_LARGE: 413,
  IMAGE_REJECTED: 422,
  CSAM_SCAN_UNAVAILABLE: 503,
  SERVICE_UNAVAILABLE: 503,
  TICKET_INVALID: 401,
  MEDIA_NOT_FOUND: 404,
  UPLOAD_EXPIRED: 410,
  NOT_MEMBER: 403,
  CHANNEL_READ_ONLY: 403,
  TIMED_OUT: 403,
  MEDIA_NOT_ALLOWED: 403,
};

/** 服务结果联合的拒绝 → `{ error }` + 状态。 */
export function groupFailure(c: Context<ServerEnv>, error: GroupFailureCode | GroupRpcError) {
  return c.json({ error }, GROUP_STATUS[error] ?? 400);
}

/** 群面的拒绝（路由参数形状不对、服务结果联合的拒绝）：与服务拒绝同一张表，由挂载方的 onError 映射。 */
class GroupRejection extends Error {
  readonly code: GroupFailureCode | GroupRpcError;

  constructor(code: GroupFailureCode | GroupRpcError) {
    super(code);
    this.name = "GroupRejection";
    this.code = code;
  }
}

/** 服务结果联合 → 值；拒绝抛 `GroupRejection`（契约挂载的 handler 只回响应体）。 */
export function groupValue<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: GroupFailureCode | GroupRpcError },
): T {
  if (!result.ok) throw new GroupRejection(result.error);
  return result.value;
}

/** 由挂载方（socialRoutes.onError）调用：群面拒绝与发现搜索的入参错误映射成 `{ error }`。 */
export function groupErrorResponse(error: Error, c: Context<ServerEnv>): Response | null {
  if (error instanceof GroupDiscoveryError) return c.json({ error: error.code }, 400);
  if (error instanceof GroupRejection) return groupFailure(c, error.code);
  return null;
}

/** 🔒 先验 ID 形状再 getByName：畸形名字不能让 Worker 为任意名字实例化 DO。 */
function checkedGroupId(groupId: string): string {
  if (!isGroupId(groupId)) throw new GroupRejection("GROUP_NOT_FOUND");
  return groupId;
}

/** 频道 ID 形状校验：畸形 ID 与不存在同答 404，不拿它进群 DO。 */
function checkedChannelId(channelId: string): string {
  if (!isGroupChannelId(channelId)) throw new GroupRejection("CHANNEL_NOT_FOUND");
  return channelId;
}

const INVITE_TOKEN_PATTERN = /^[A-Z0-9]{26}$/;

/** 邀请 token 是 ULID；畸形 token 与不存在同答，不拿它查索引 / 实例化 DO。 */
function checkedInviteToken(token: string): string {
  if (!INVITE_TOKEN_PATTERN.test(token)) throw new GroupRejection("INVITE_NOT_FOUND");
  return token;
}

function groupIdParam(c: Context<ServerEnv>): string {
  return checkedGroupId(c.req.param("groupId") ?? "");
}

function groupChannelIdParam(c: Context<ServerEnv>): string {
  return checkedChannelId(c.req.param("channelId") ?? "");
}

/** 发现类公开读接口按 IP 限流（ADR-0284；带会话再按会话一个桶，防「带 token 绕过 IP 桶」）。 */
async function limitDiscovery(c: Context<ServerEnv>, bucket: string): Promise<void> {
  await userRateLimit(c.env.USER_LIMIT_30, `${bucket}-ip:${userIp(c.req.raw.headers)}`);
  const authorization = c.req.header("Authorization");
  if (authorization !== undefined)
    await userRateLimit(
      c.env.USER_LIMIT_30,
      `${bucket}-session:${await hashUserSecret(authorization)}`,
    );
}

function groupDiscoveryDeps(c: Context<ServerEnv>) {
  return { repository: createD1GroupDiscovery(socialDb(c)) };
}

/** 举报回执：新举报与重复举报都回 201（契约固定成功码），重复的带 `duplicate = true`。 */
function receiptOf(receipt: GroupReportReceipt) {
  return { reportId: receipt.reportId, status: receipt.status, duplicate: receipt.duplicate };
}

/** 消息序号路径参数（契约已转成正整数）：与旧口径一样只认安全整数。 */
function checkedSeq(seq: number): number {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new GroupRejection("BAD_REQUEST");
  return seq;
}

// ── 发现 ──

mountEndpoint(
  groupRoutes,
  searchGroupsEndpoint,
  async ({ q }, c) => {
    await limitDiscovery(c, "group-search");
    const viewerId = optionalActorOf(c);
    return searchGroups(groupDiscoveryDeps(c), { query: q, viewerId, nowMs: c.get("nowMs") });
  },
  open,
);

mountEndpoint(
  groupRoutes,
  groupDirectoryEndpoint,
  async (_input, c) => {
    await limitDiscovery(c, "group-directory");
    const viewerId = optionalActorOf(c);
    return readGroupDirectory(groupDiscoveryDeps(c), { viewerId, nowMs: c.get("nowMs") });
  },
  open,
);

// ── 入口 ──

mountEndpoint(
  groupRoutes,
  createGroupEndpoint,
  async ({ name, visibility, approvalRequired }, c) => {
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupEntry.create(actor, name, c.get("nowMs"), {
        ...(visibility === undefined ? {} : { visibility }),
        ...(approvalRequired === undefined ? {} : { approvalRequired }),
      }),
    );
  },
  authed,
);

/**
 * 邀请链接落地页预览（ADR-0278 §7，SIGLA-2307）：非成员 / 未登录也能看群名与是否要审批。
 * 失效的链接仍回群名与拒绝码（已被分享出去的链接不额外泄露成员 / 频道）。
 */
mountEndpoint(
  groupRoutes,
  groupInvitePreviewEndpoint,
  async ({ token }, c) => {
    await limitDiscovery(c, "group-invite-preview");
    return groupValue(
      await socialServer(c).groupInvites.preview(checkedInviteToken(token), c.get("nowMs")),
    );
  },
  mount,
);

/** 经邀请链接进群：需要已设用户名；撤权中不能加入（ADR-0282 §8）。开了审批就回 `requested`。 */
mountEndpoint(
  groupRoutes,
  joinByInviteEndpoint,
  async ({ token }, c) => {
    const checked = checkedInviteToken(token);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupInvites.joinByLink(actor, checked, c.get("nowMs")),
    );
  },
  authed,
);

/** 邀请链接列表 / 新建（admin 及以上）。 */
mountEndpoint(
  groupRoutes,
  groupInviteLinksEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(await socialServer(c).groupInvites.links(actor, checked, c.get("nowMs")));
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  createGroupInviteLinkEndpoint,
  async ({ groupId, ttl, maxUses }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    const uses = maxUses ?? null;
    if (
      !isGroupInviteTtl(ttl) ||
      (uses !== null && !(GROUP_INVITE_USE_LIMITS as readonly number[]).includes(uses))
    )
      throw new GroupRejection("BAD_REQUEST");
    return groupValue(
      await socialServer(c).groupInvites.createLink(
        actor,
        checked,
        { ttl, maxUses: uses },
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

/**
 * 撤销邀请链接（admin 及以上，幂等）。先鉴权再验 token：畸形 token 与预览 / 加入同口径答 404 INVITE_NOT_FOUND，
 * 不拿它进群 DO。
 */
mountEndpoint(
  groupRoutes,
  revokeGroupInviteLinkEndpoint,
  async ({ groupId, token }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupInvites.revokeLink(
        actor,
        checked,
        checkedInviteToken(token),
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

/** 待审批的入群申请（moderator 及以上）：随行带申请人的用户名 / 公开昵称与链接创建者（SIGLA-2329）。 */
mountEndpoint(
  groupRoutes,
  groupJoinRequestsEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(await socialServer(c).groupInvites.joinRequests(actor, checked));
  },
  authed,
);

/** 邀请指定用户前的预检（SIGLA-2329）：先问群 DO 的群内状态，再判对方策略；不落任何状态。 */
mountEndpoint(
  groupRoutes,
  groupInvitationPrecheckEndpoint,
  async ({ groupId, userId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupInvites.precheckInvitation(actor, checked, userId),
    );
  },
  authed,
);

/** 审批 / 拒绝入群申请（moderator 及以上）：通过后申请人进群（人数 / 封禁由群 DO 判）。 */
mountEndpoint(
  groupRoutes,
  decideGroupJoinRequestEndpoint,
  async ({ groupId, requestId, action }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupInvites.decideJoinRequest(
        actor,
        checked,
        requestId,
        action,
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

/**
 * 成员邀请指定用户（ADR-0278 §7）：先按对方的「群邀请策略」判能不能被邀请（ADR-0252 §2），
 * 通过才让群 DO 落邀请并投进对方 Requests 分区。
 */
mountEndpoint(
  groupRoutes,
  inviteGroupMemberEndpoint,
  async ({ groupId, userId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupInvites.invite(actor, checked, userId, c.get("nowMs")),
    );
  },
  authed,
);

/** 接受 / 拒绝发给我的群邀请（Requests 分区；接受即入群，人数 / 封禁由群 DO 判）。 */
mountEndpoint(
  groupRoutes,
  respondGroupInvitationEndpoint,
  async ({ groupId, invitationId, accept }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupInvites.respondInvitation(
        actor,
        checked,
        invitationId,
        accept,
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  groupViewEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = optionalActorOf(c);
    return groupValue(await socialServer(c).groupEntry.view(checked, actor, c.get("nowMs")));
  },
  open,
);

/**
 * 改群名（SIGLA-2308）、私密群「需要审批」开关、简介与公开 / 私密切换（SIGLA-2329；admin 及以上）；
 * 成功后回最新群视图。可见性先于审批开关生效（一次请求「转私密 + 开审批」）。
 */
mountEndpoint(
  groupRoutes,
  updateGroupEndpoint,
  async ({ groupId, ...patch }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.updateProfile(actor, checked, patch, c.get("nowMs")),
    );
  },
  authed,
);

/** 图标上传体上限与群图片同口径（≤ 2 MB）：超大请求体在读进内存前就 413。 */
groupRoutes.use(
  "/:groupId/icon",
  bodyLimit({
    maxSize: DM_IMAGE_MAX_BYTES,
    onError: (c) => c.json({ error: "PAYLOAD_TOO_LARGE" }, 413),
  }),
);

/**
 * 群图标上传（SIGLA-2329；admin 及以上、自建群）：body = 图片字节（不是 JSON，不进契约挂载；回包形状是契约的
 * `groupIconUploadResponseSchema`），嗅探 + CSAM 扫描后写 R2，换图标版本 ID。先于删除端点注册：同一路径的方法门由后者建。
 */
groupRoutes.post("/:groupId/icon", async (c) => {
  const groupId = groupIdParam(c);
  const actor = await userActor(c, userRuntime(c));
  // 先问权限再收字节：无权限的人不该触发 CSAM 扫描与 R2 写（字节由服务在权限之后读）。
  const result = await socialServer(c).groupManagement.uploadIcon(
    actor,
    groupId,
    async () => new Uint8Array(await c.req.arrayBuffer()),
    c.get("nowMs"),
  );
  return result.ok ? c.json(result.value, 201) : groupFailure(c, result.error);
});

mountEndpoint(
  groupRoutes,
  removeGroupIconEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.clearIcon(actor, checked, c.get("nowMs")),
    );
  },
  authed,
);

/**
 * 读群图标（SIGLA-2329）：免登录、直读 R2、不唤醒群 DO。ID 是 ULID（不可枚举），私密群的图标也只在
 * 拿到群视图 / 邀请快照的人手里。有 Images binding 时缩成 480 宽 WebP。
 */
groupRoutes.all("/:groupId/icon/:iconId", userMethodGate("GET"), async (c) => {
  const groupId = groupIdParam(c);
  const iconId = c.req.param("iconId");
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(iconId)) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
  const object = await groupBucket(c).get(groupIconObjectKey(groupId, iconId));
  if (object === null) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
  return mediaResponse(
    c,
    object,
    object.httpMetadata?.contentType ?? "application/octet-stream",
    true,
    GROUP_ICON_CACHE_CONTROL,
  );
});

// ── 管理 ──

/**
 * 群成员列表（成员与运营账号可读，访客不可；SIGLA-2329）：走 SOCIAL_DB `group_memberships` 投影，每页 50，
 * **不唤醒群 DO**。`?q=` = 用户名前缀搜索，`?cursor=` = 上一页的 `nextCursor`。
 */
mountEndpoint(
  groupRoutes,
  groupMembersEndpoint,
  async ({ groupId, ...query }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.members(actor, checked, query, c.get("nowMs")),
    );
  },
  authed,
);

/** 封禁名单（admin 及以上，SIGLA-2329）。 */
mountEndpoint(
  groupRoutes,
  groupBansEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return { bans: groupValue(await socialServer(c).groupManagement.bans(actor, checked)) };
  },
  authed,
);

/** 新建频道（admin 及以上）：受众 members / staff、发言权 everyone / staff。 */
mountEndpoint(
  groupRoutes,
  createGroupChannelEndpoint,
  async ({ groupId, ...body }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.createChannel(actor, checked, body, c.get("nowMs")),
    );
  },
  authed,
);

/** 改频道名 / 受众 / 发言权（admin 及以上）；默认频道不可改受众。 */
mountEndpoint(
  groupRoutes,
  updateGroupChannelEndpoint,
  async ({ groupId, channelId, ...body }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.updateChannel(
        actor,
        checked,
        channel,
        body,
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  deleteGroupChannelEndpoint,
  async ({ groupId, channelId }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.deleteChannel(actor, checked, channel, c.get("nowMs")),
    );
  },
  authed,
);

/** 任免 moderator / admin（高一级才能动低一级；SIGLA-2308）。 */
mountEndpoint(
  groupRoutes,
  setGroupMemberRoleEndpoint,
  async ({ groupId, userId, role }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.setMemberRole(
        actor,
        checked,
        userId,
        role,
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

/** owner 转让（自建群）：原 owner 降为 admin。 */
mountEndpoint(
  groupRoutes,
  transferGroupOwnerEndpoint,
  async ({ groupId, userId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.transferOwner(actor, checked, userId, c.get("nowMs")),
    );
  },
  authed,
);

/** 解散（自建群 owner）：归档只读、退出发现，30 天后删除；回最新群视图。 */
mountEndpoint(
  groupRoutes,
  dissolveGroupEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupManagement.dissolve(actor, checked, c.get("nowMs")),
    );
  },
  authed,
);

/** 发言者视图（PRD §C，SIGLA-2295）：`?ids=a,b,c`，去重后 1–50 个，按入参顺序回。 */
mountEndpoint(
  groupRoutes,
  groupSpeakersEndpoint,
  async ({ groupId, ids: raw }, c) => {
    const checked = checkedGroupId(groupId);
    const ids = [...new Set(raw.split(",").map((value) => value.trim()))].filter(
      (value) => value !== "",
    );
    if (ids.length === 0 || ids.length > GROUP_SPEAKER_LOOKUP_LIMIT)
      throw new HTTPException(400, { message: "BAD_REQUEST" });
    const actor = optionalActorOf(c);
    return {
      speakers: groupValue(await socialServer(c).groupContent.speakers(actor, checked, ids)),
    };
  },
  open,
);

mountEndpoint(
  groupRoutes,
  joinGroupEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(await socialServer(c).groupEntry.join(actor, checked, c.get("nowMs")));
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  leaveGroupEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(await socialServer(c).groupEntry.leave(actor, checked, c.get("nowMs")));
  },
  authed,
);

// ── 举报 / 申诉复核 ──

/** 举报一条群消息（SIGLA-2306）：群 DO 冻结证据、幂等收票、经 outbox 写队列；第三人举报自动待审。 */
mountEndpoint(
  groupRoutes,
  reportGroupMessageEndpoint,
  async ({ groupId, channelId, seq, reason, detail }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = actorOf(c);
    return receiptOf(
      groupValue(
        await socialServer(c).groupModeration.reportMessage(
          actor,
          checked,
          { channelId: channel, seq: checkedSeq(seq), reason, detail: detail ?? null },
          c.get("nowMs"),
        ),
      ),
    );
  },
  authed,
);

/** 举报群内一个用户（SIGLA-2306）：目标带群上下文，自建群 staff 能在本群面板处理。 */
mountEndpoint(
  groupRoutes,
  reportGroupUserEndpoint,
  async ({ groupId, userId, reason, detail }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return receiptOf(
      groupValue(
        await socialServer(c).groupModeration.reportUser(
          actor,
          checked,
          userId,
          { reason, detail: detail ?? null },
          c.get("nowMs"),
        ),
      ),
    );
  },
  authed,
);

/** 举报一个群（SIGLA-2306）：只到运营队列，自建群 staff 看不到群举报。 */
mountEndpoint(
  groupRoutes,
  reportGroupEndpoint,
  async ({ groupId, reason, detail }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return receiptOf(
      groupValue(
        await socialServer(c).groupModeration.reportGroup(
          actor,
          checked,
          { reason, detail: detail ?? null },
          c.get("nowMs"),
        ),
      ),
    );
  },
  authed,
);

/** 本群举报队列（moderator 及以上）：群消息 + 在本群举报的用户；群举报只到运营。Handled = 近 30 天处理过的。 */
mountEndpoint(
  groupRoutes,
  groupReportsEndpoint,
  async ({ groupId, status, limit }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    const reports = groupValue(
      await socialServer(c).groupModeration.reports(
        actor,
        checked,
        () => ({ status: status ?? "open", limit: limit ?? 50 }),
        c.get("nowMs"),
      ),
    );
    return { reports };
  },
  authed,
);

/** 处置本群举报（moderator 及以上）：优先级原因（scam / impersonation / illegal）留给运营复核。 */
mountEndpoint(
  groupRoutes,
  resolveGroupReportEndpoint,
  async ({ groupId, reportId, status }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    const report = groupValue(
      await socialServer(c).groupModeration.resolveReport(
        actor,
        checked,
        reportId,
        () => Promise.resolve(status),
        c.get("nowMs"),
      ),
    );
    return { report };
  },
  authed,
);

/** 自建群 admin 的申诉队列（SIGLA-2311）：只列本群 staff 处置、scope=group 的申诉。 */
mountEndpoint(
  groupRoutes,
  groupAppealsEndpoint,
  async ({ groupId, status, limit }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    const appeals = groupValue(
      await socialServer(c).groupModeration.appeals(actor, checked, () => ({
        status: status ?? "open",
        limit: limit ?? 50,
      })),
    );
    return { appeals };
  },
  authed,
);

/** 自建群 admin 复核本群 staff 处置的申诉（不能是原处置人）。 */
mountEndpoint(
  groupRoutes,
  decideGroupAppealEndpoint,
  async ({ groupId, appealId, decision, reason }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupModeration.resolveAppeal(
        actor,
        checked,
        appealId,
        () => Promise.resolve({ decision, reason }),
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

// ── 审核设置与处置 ──

mountEndpoint(
  groupRoutes,
  groupModerationSettingsEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupModeration.settings(actor, checked, c.get("nowMs")),
    );
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  setGroupRaidModeEndpoint,
  async ({ groupId, active, durationSeconds }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupModeration.setRaidMode(
        actor,
        checked,
        { active, ...(durationSeconds === undefined ? {} : { durationSeconds }) },
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  appendGroupLinkHostEndpoint,
  async ({ groupId, host }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupModeration.appendLinkHost(actor, checked, host, c.get("nowMs")),
    );
  },
  authed,
);

/** 移除一条群白名单域名（admin 及以上，SIGLA-2329；幂等）。 */
mountEndpoint(
  groupRoutes,
  removeGroupLinkHostEndpoint,
  async ({ groupId, host }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupModeration.removeLinkHost(actor, checked, host, c.get("nowMs")),
    );
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  replaceGroupBlockedTermsEndpoint,
  async ({ groupId, terms }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    return groupValue(
      await socialServer(c).groupModeration.replaceBlockedTerms(
        actor,
        checked,
        terms,
        c.get("nowMs"),
      ),
    );
  },
  authed,
);

/** 群内处置（SIGLA-2305）：原因枚举与 ADR-0282 §5 的举报原因一致，外加 AutoMod。 */
mountEndpoint(
  groupRoutes,
  moderateGroupMessageEndpoint,
  async ({ groupId, channelId, seq, action, reason, detail }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = actorOf(c);
    const message = groupValue(
      await socialServer(c).groupModeration.moderateMessage(
        actor,
        checked,
        { channelId: channel, seq: checkedSeq(seq), action, reason, detail: detail ?? null },
        c.get("nowMs"),
      ),
    );
    return { message };
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  moderateGroupMemberEndpoint,
  async ({ groupId, userId, action, reason, detail, durationSeconds }, c) => {
    const checked = checkedGroupId(groupId);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) throw new GroupRejection("BAD_REQUEST");
    const actor = actorOf(c);
    const notice = groupValue(
      await socialServer(c).groupModeration.moderateMember(
        actor,
        checked,
        userId,
        {
          action,
          reason,
          detail: detail ?? null,
          ...(durationSeconds === undefined ? {} : { durationSeconds }),
        },
        c.get("nowMs"),
      ),
    );
    return { notice };
  },
  authed,
);

mountEndpoint(
  groupRoutes,
  setGroupSlowModeEndpoint,
  async ({ groupId, channelId, seconds }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = actorOf(c);
    const applied = groupValue(
      await socialServer(c).groupModeration.setSlowMode(
        actor,
        checked,
        channel,
        seconds,
        c.get("nowMs"),
      ),
    );
    return { seconds: applied };
  },
  authed,
);

/** 群治理审计（moderator 及以上的管理面板 / 运营复核；非 staff 回 403，不泄露内容）。 */
mountEndpoint(
  groupRoutes,
  groupModerationAuditEndpoint,
  async ({ groupId, limit }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = actorOf(c);
    const audit = groupValue(
      await socialServer(c).groupModeration.audit(actor, checked, limit ?? 50),
    );
    return { audit };
  },
  authed,
);

// ── 分片票据 / WS / 内容 ──

mountEndpoint(
  groupRoutes,
  connectGroupEndpoint,
  async ({ groupId }, c) => {
    const checked = checkedGroupId(groupId);
    const actor = optionalActorOf(c);
    if (actor === null) await limitGuestTicket(c);
    return groupValue(await socialServer(c).groupEntry.claimTicket(actor, checked, c.get("nowMs")));
  },
  open,
);

/** 匿名访客领票按 IP 限流（ADR-0279 §7）：登录用户走 `userActor` 的按人限流。 */
async function limitGuestTicket(c: Context<ServerEnv>): Promise<void> {
  await userRateLimit(c.env.USER_LIMIT_30, `group-ticket:${userIp(c.req.raw.headers)}`);
}

/** `Sec-WebSocket-Protocol: sigla.group-ticket, <ticket>`：票据不进 URL（会落日志）。 */
function offeredTicket(headers: Headers): string | null {
  const offered = (headers.get("Sec-WebSocket-Protocol") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  if (offered.length !== 2 || offered[0] !== GROUP_TICKET_WS_PROTOCOL) return null;
  const ticket = offered[1] ?? "";
  return /^[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{43}$/.test(ticket) ? ticket : null;
}

/** 分片 WS 升级（帧与 RPC 的形状见契约 `groupChannelSocket`）。 */
groupRoutes.all("/:groupId/socket", userMethodGate("GET"), async (c) => {
  const groupId = groupIdParam(c);
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    throw new HTTPException(426, { message: "UPGRADE_REQUIRED" });
  const result = await socialServer(c).groupContent.connect(
    groupId,
    offeredTicket(c.req.raw.headers),
    c.req.raw,
    c.get("nowMs"),
  );
  return result.ok ? upgradeResponse(result.value) : groupFailure(c, result.error);
});

/**
 * 历史一页（ADR-0279 §7）：群 DO 给热窗口部分；更早的已归档段由服务直读 R2 补齐（正文不经群 DO）。
 * 访客读最新一页走 2 秒边缘快照（`x-sigla-group-snapshot: HIT|MISS`），按人不同的封禁判定在缓存之前。
 */
mountEndpoint(
  groupRoutes,
  groupHistoryEndpoint,
  async ({ groupId, channelId, before, limit }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = optionalActorOf(c);
    const page = groupValue(
      await socialServer(c).groupContent.history(actor, checked, channel, {
        ...(before === undefined ? {} : { before }),
        ...(limit === undefined ? {} : { limit }),
      }),
    );
    if (page.snapshot !== null) c.header("x-sigla-group-snapshot", page.snapshot);
    return page.body;
  },
  open,
);

/** 置顶列表（SIGLA-2292）：归档群照常可读；读不到这个频道与不存在同答 404。访客可读（SIGLA-2297）。 */
mountEndpoint(
  groupRoutes,
  groupPinsEndpoint,
  async ({ groupId, channelId }, c) => {
    const checked = checkedGroupId(groupId);
    const channel = checkedChannelId(channelId);
    const actor = optionalActorOf(c);
    return { pins: groupValue(await socialServer(c).groupContent.pins(actor, checked, channel)) };
  },
  open,
);

// ── 群图片（SIGLA-2294，PRD §E）──

function dimensionQuery(value: string | undefined): number | null {
  if (value === undefined || !/^\d{1,5}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed > 0 && parsed <= 10_000 ? parsed : null;
}

/** 上传体上限：单张编码后 ≤ 2 MB（客户端已压缩；服务端按魔数二次校验）。 */
groupRoutes.use(
  "/:groupId/channels/:channelId/media",
  bodyLimit({
    maxSize: DM_IMAGE_MAX_BYTES,
    onError: (c) => c.json({ error: "PAYLOAD_TOO_LARGE" }, 413),
  }),
);

/**
 * 上传一张群图片：验身份 → 魔数 → CSAM（生产 fail closed）→ 向群 DO 领一次性票据（现场判成员 / 发言权 / 归档，
 * key 只住服务端）→ 写私有 R2 → 标完成。客户端拿 token 随消息发送；返回体不含对象 key / URL。
 */
groupRoutes.all("/:groupId/channels/:channelId/media", userMethodGate("POST"), async (c) => {
  const groupId = groupIdParam(c);
  const channelId = groupChannelIdParam(c);
  const actor = await userActor(c, userRuntime(c));
  const result = await socialServer(c).groupContent.uploadMedia(actor, groupId, channelId, {
    bytes: new Uint8Array(await c.req.arrayBuffer()),
    width: dimensionQuery(c.req.query("width")),
    height: dimensionQuery(c.req.query("height")),
  });
  if (!result.ok) return groupFailure(c, result.error);
  return c.json(result.value);
});

const PRIVATE_MEDIA_CACHE_CONTROL = "private, max-age=3600";

/** R2 对象 → 图片响应；`thumb` 走 Images binding（与私信同参数：宽 480、WebP q80），失败退原图。 */
async function mediaResponse(
  c: Context<ServerEnv>,
  object: R2ObjectBody,
  mime: string,
  thumb: boolean,
  cacheControl: string,
): Promise<Response> {
  // 社交路由默认 no-store（外层中间件写在 c.header 上，会盖过返回体的头）：这里显式覆盖。
  c.header("Cache-Control", cacheControl);
  let source = object;
  if (thumb && c.env.IMAGES) {
    try {
      const result = await c.env.IMAGES.input(object.body as ReadableStream<Uint8Array>)
        .transform({ width: DM_IMAGE_THUMB_WIDTH, fit: "scale-down" })
        .output({ format: "image/webp", quality: 80 });
      return new Response(result.response().body, {
        status: 200,
        headers: { "Content-Type": result.contentType(), "Cache-Control": cacheControl },
      });
    } catch {
      // 本地低配 Images 不支持的参数：退回原图（body 已被读，重新取一次）。
      const again = await groupBucket(c).get(object.key);
      if (again === null) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
      source = again;
    }
  }
  return new Response(source.body, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(source.size),
      "Cache-Control": cacheControl,
    },
  });
}

/**
 * 读一张群图片：
 *  * 带签名（`?r=&e=&s=`，公开群全体成员频道）：只验签名与过期，直读 R2，不唤醒群 DO、不看会话，Cache API 公开缓存；
 *    签名不对 / 过期 → 403（客户端回落会话读）。
 *  * 不带签名：users 会话 + 群 DO 校验读者、受众与审核状态，private 缓存；读不到与不存在同答 404。
 */
groupRoutes.all("/:groupId/media/:messageId/:position", userMethodGate("GET"), async (c) => {
  const groupId = groupIdParam(c);
  const messageId = c.req.param("messageId");
  const position = Number(c.req.param("position"));
  if (!CLIENT_MESSAGE_ID_PATTERN.test(messageId) || !/^[0-3]$/.test(c.req.param("position")))
    return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
  const thumb = c.req.query("variant") === "thumb";
  const signature = c.req.query("s");
  if (signature !== undefined) {
    const ref = c.req.query("r") ?? "";
    const objectKey = groupMediaObjectKeyOfRef(groupId, ref);
    const valid =
      objectKey !== null &&
      (await verifyGroupMediaUrl(ticketSecret(c), {
        groupId,
        messageId,
        position,
        ref,
        expiresAt: c.req.query("e") ?? "",
        signature,
        nowMs: c.get("nowMs"),
      }));
    if (!valid || objectKey === null) return c.json({ error: "MEDIA_URL_INVALID" }, 403);
    // 公开缓存不超过签名剩余期（PRD §E：public, 1 小时）：删除后旧图的尾巴不比签名更长。
    const publicCacheControl = `public, max-age=${groupMediaPublicMaxAgeSeconds(Number(c.req.query("e")), c.get("nowMs"))}`;
    const cache = defaultEdgeCache();
    const cacheKey = c.req.url;
    const hit = await cache?.match(cacheKey);
    if (hit !== undefined) {
      c.header("Cache-Control", publicCacheControl);
      return hit;
    }
    const object = await groupBucket(c).get(objectKey);
    if (object === null) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
    const response = await mediaResponse(
      c,
      object,
      object.httpMetadata?.contentType ?? "application/octet-stream",
      thumb,
      publicCacheControl,
    );
    // 同步写缓存（单张 ≤ 2 MB）：测试宿主没有 executionCtx，写失败不影响这次响应。
    if (cache !== undefined && response.status === 200)
      await cache.put(cacheKey, response.clone()).catch(() => undefined);
    return response;
  }
  const actor = await userActor(c, userRuntime(c));
  const attachment = await socialServer(c).groupContent.mediaObject(
    actor,
    groupId,
    messageId,
    position,
  );
  if (!attachment.ok) return groupFailure(c, attachment.error);
  const object = await groupBucket(c).get(attachment.value.objectKey);
  if (object === null) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
  return mediaResponse(c, object, attachment.value.mime, thumb, PRIVATE_MEDIA_CACHE_CONTROL);
});
