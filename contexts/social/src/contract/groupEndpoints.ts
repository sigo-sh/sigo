import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import {
  groupRoleSchema,
  GROUPS_API_BASE,
  groupVisibilitySchema,
  idParam,
  timeSchema,
} from "./base";
import {
  EXAMPLE_CHANNEL_ID,
  EXAMPLE_DISCOVERY_ENTRY,
  EXAMPLE_GROUP_ID,
  EXAMPLE_GROUP_MESSAGE,
  EXAMPLE_GROUP_PIN,
  EXAMPLE_GROUP_VIEW,
  EXAMPLE_OTHER_USER_ID,
  EXAMPLE_USER_ID,
  groupDiscoveryEntrySchema,
  groupMessageViewSchema,
  groupPinViewSchema,
  groupViewSchema,
} from "./groupViews";

/**
 * 群面 HTTP（ADR-0279 §3 §7 起，挂在 `/api/social/v1/groups`）。拒绝码恒 `{ error: <GROUP_HTTP_ERRORS 之一> }`，
 * 状态码表在 server 的 `GROUP_STATUS`；私密群对非成员与不存在同答 `GROUP_NOT_FOUND`。
 * 图片字节的上传 / 读取（图标、群图片）不是 JSON 端点，不在这里——回包形状见 `groupMediaUploadResponseSchema`。
 */

/** HTTP 拒绝码。私密群对非成员与「群不存在」同一个回答（`GROUP_NOT_FOUND`），不泄露存在性。 */
export const GROUP_HTTP_ERRORS = [
  "GROUP_NOT_FOUND",
  "CHANNEL_NOT_FOUND",
  "INVALID_GROUP_NAME",
  /** 群简介超 300 字 / 含不可见字符（SIGLA-2329）。 */
  "INVALID_DESCRIPTION",
  /** 群名命中平台保护词（冒充官方，ADR-0284 §5，SIGLA-2304）。 */
  "PROTECTED_GROUP_NAME",
  /** 建群 / 加入须先设用户名（ADR-0278 §4）。 */
  "USERNAME_REQUIRED",
  /** 自建群满 5000 人（ADR-0278 §9）。 */
  "GROUP_FULL",
  /** owner 须先转让才能退群（ADR-0278 §9）。 */
  "OWNER_MUST_TRANSFER",
  "GROUP_ARCHIVED",
  /** 封禁者领票 / 读快照被拒（ADR-0279 §7，SIGLA-2297）。 */
  "BANNED",
  /** 建群前须同意社区规则（ADR-0282 §8，SIGLA-2302）。 */
  "TERMS_REQUIRED",
  /** 平台级社交撤权中（ADR-0282 §8）：可以去读、不能建群 / 加入 / 发言。 */
  "SOCIAL_SUSPENDED",
  /** 审核设置写路径需要 admin 及以上（防突袭开关 moderator 及以上）。 */
  "FORBIDDEN",
  /** 群链接白名单：域名形状不合法。 */
  "INVALID_HOST",
  /** 群链接白名单不能放行平台黑名单（短链 / 邀请链接）。 */
  "PLATFORM_BLOCKED_HOST",
  /** 群链接白名单追加项满 100 条（SIGLA-2329）。 */
  "TOO_MANY_HOSTS",
  /** 群屏蔽词形状不合法（空词 / 全是 `*` / 超长）。 */
  "INVALID_TERM",
  /** 群屏蔽词超过 500 条。 */
  "TOO_MANY_TERMS",
  /** 群内处置（SIGLA-2305）：消息 / 频道 / 权限 / 时长。 */
  "MESSAGE_NOT_FOUND",
  "MESSAGE_ARCHIVED",
  "BAD_REQUEST",
  /** 举报达到每人每天 20 次（SIGLA-2306）。 */
  "REPORT_LIMIT",
  /** 优先级原因的举报只能由运营复核（SIGLA-2306）。 */
  "OPS_REVIEW_REQUIRED",
  /** 申诉（SIGLA-2311）：通知不存在 / 过期 / 已申诉 / 处置已撤销。 */
  "NOTICE_NOT_FOUND",
  "APPEAL_WINDOW_CLOSED",
  "APPEAL_EXISTS",
  "DISPOSITION_REVOKED",
  "APPEAL_CLOSED",
  "APPEAL_REVIEWER_CONFLICT",
  /** 邀请链接不存在 / 已撤销 / 已过期 / 已用完（ADR-0278 §7，SIGLA-2307）。 */
  "INVITE_NOT_FOUND",
  "INVITE_REVOKED",
  "INVITE_EXPIRED",
  "INVITE_EXHAUSTED",
  /** 群邀请被对方的「群邀请策略」拒绝（ADR-0252 §2 / ADR-0278 §7）。 */
  "INVITE_POLICY",
  /** 入群申请 / 群邀请不存在或已处置。 */
  "JOIN_REQUEST_NOT_FOUND",
  "INVITATION_NOT_FOUND",
  /** 已经有一条待审批的入群申请 / 待接受的群邀请（幂等重放不算错，这里只给「等着」。 */
  "JOIN_REQUEST_PENDING",
  "INVITATION_PENDING",
  /** 频道管理（SIGLA-2308）：名称 / 上限 / 默认频道 / 重名 / 目标成员。 */
  "INVALID_CHANNEL_NAME",
  "CHANNEL_LIMIT",
  "CHANNEL_NAME_TAKEN",
  "DEFAULT_CHANNEL_IMMUTABLE",
  "MEMBER_NOT_FOUND",
  /** 对象用户不存在或已注销（替他人取快照 / 定向邀请 / 审批入群申请时 fail closed，SIG-23）。 */
  "USER_NOT_FOUND",
] as const;

/** 群面端点共用的入参片段（拆分后的几份端点文件共用）。 */
export const groupEndpointParts = {
  errors: GROUP_HTTP_ERRORS,
  groupId: idParam,
  channelId: idParam,
  pathSeq: z.coerce.number().int().min(1),
  listLimit: z.exactOptional(z.coerce.number().int().min(1).max(100)),
} as const;

const { errors, groupId, channelId } = groupEndpointParts;
const G = GROUPS_API_BASE;

// ── 发现 ──

/** 群搜索的最小查询长度（ADR-0284 §4；与 domain `GROUP_SEARCH_MIN_QUERY_LENGTH` 同值，conformance 测试守）。 */
export const GROUP_SEARCH_MIN_QUERY_LENGTH = 2;

/** 已落地公开群搜索（ADR-0284 §4）；带会话时 `joined` 可信。 */
export const searchGroupsEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/search`,
  request: z.strictObject({ q: z.string().min(GROUP_SEARCH_MIN_QUERY_LENGTH).max(80) }),
  response: z.object({ items: z.array(groupDiscoveryEntrySchema) }),
  errors: [],
  examples: [
    { name: "one hit", request: { q: "btc" }, response: { items: [EXAMPLE_DISCOVERY_ENTRY] } },
  ],
});

/** 群目录三个服务端分区（「我的市场」由壳调批量市场群接口）。 */
export const groupDirectoryEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/directory`,
  request: z.strictObject({}),
  response: z.object({
    official: z.array(groupDiscoveryEntrySchema),
    hot: z.array(groupDiscoveryEntrySchema),
    community: z.array(groupDiscoveryEntrySchema),
  }),
  errors: [],
  examples: [
    {
      name: "official only",
      request: {},
      response: { official: [EXAMPLE_DISCOVERY_ENTRY], hot: [], community: [] },
    },
  ],
});

// ── 入口 ──

/** 建自建群（公开直接加入；私密只能经邀请链接，可要求审批）。 */
export const createGroupEndpoint = defineEndpoint({
  method: "POST",
  path: G,
  request: z.strictObject({
    name: z.string(),
    visibility: z.exactOptional(groupVisibilitySchema),
    approvalRequired: z.exactOptional(z.boolean()),
  }),
  response: z.object({ groupId: z.string(), defaultChannelId: z.string() }),
  status: 201,
  errors,
  examples: [
    {
      name: "public group",
      request: { name: "Sigla Traders" },
      response: { groupId: EXAMPLE_GROUP_ID, defaultChannelId: EXAMPLE_CHANNEL_ID },
    },
  ],
});

/** 群资料 + 我的角色 + 我能看到的频道（公开群访客可读）。 */
export const groupViewEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId`,
  request: z.strictObject({ groupId }),
  response: groupViewSchema,
  errors,
  examples: [
    { name: "owner", request: { groupId: EXAMPLE_GROUP_ID }, response: EXAMPLE_GROUP_VIEW },
  ],
});

/** 改群名 / 简介 / 可见性 / 审批开关（admin 及以上；至少一项）；回最新群视图。 */
export const updateGroupEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${G}/:groupId`,
  request: z
    .strictObject({
      groupId,
      name: z.exactOptional(z.string()),
      approvalRequired: z.exactOptional(z.boolean()),
      // 长度与字符由 domain 判（≤ 300 字，INVALID_DESCRIPTION）；这里只挡超大请求体。
      description: z.exactOptional(z.string().max(1200).nullable()),
      visibility: z.exactOptional(groupVisibilitySchema),
    })
    .refine(
      (value) =>
        value.name !== undefined ||
        value.approvalRequired !== undefined ||
        value.description !== undefined ||
        value.visibility !== undefined,
      { message: "at least one field required" },
    ),
  response: groupViewSchema,
  errors,
  examples: [
    {
      name: "rename",
      request: { groupId: EXAMPLE_GROUP_ID, name: "Sigla Traders" },
      response: EXAMPLE_GROUP_VIEW,
    },
  ],
});

/** 加入公开群（幂等，已是成员原样回角色）。 */
export const joinGroupEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/join`,
  request: z.strictObject({ groupId }),
  response: z.object({ role: groupRoleSchema }),
  errors,
  examples: [
    { name: "joined", request: { groupId: EXAMPLE_GROUP_ID }, response: { role: "member" } },
  ],
});

/** 退群（幂等；owner 须先转让）。`left = false` = 本来就不是成员。 */
export const leaveGroupEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/leave`,
  request: z.strictObject({ groupId }),
  response: z.object({ left: z.boolean() }),
  errors,
  examples: [{ name: "left", request: { groupId: EXAMPLE_GROUP_ID }, response: { left: true } }],
});

/**
 * 领 60 秒分片票据，连 `GET …/groups/:groupId/socket`（子协议 `sigla.group-ticket`）。
 * `mode = poll` = 访客降级（分片满载）：不连 WS，每 5 秒拉最新一页；此时 `ticket` 为空串。
 */
export const connectGroupEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/connect`,
  request: z.strictObject({ groupId }),
  response: z.object({
    ticket: z.string(),
    shard: z.number().int(),
    expiresAt: timeSchema,
    mode: z.enum(["live", "poll"]),
  }),
  errors,
  examples: [
    {
      name: "live",
      request: { groupId: EXAMPLE_GROUP_ID },
      response: {
        ticket: "eyJnIjoiMDFKRDgifQ.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ",
        shard: 0,
        expiresAt: "2026-11-20T08:01:00.000Z",
        mode: "live",
      },
    },
  ],
});

// ── 内容 ──

/** 历史一页（keyset：`before` 之前不含，至多 `limit` 条，按 seq 正序；更早的直读 R2 归档段）。访客可读。 */
export const groupHistoryEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/channels/:channelId/messages`,
  request: z.strictObject({
    groupId,
    channelId,
    before: z.exactOptional(z.coerce.number().int().min(1)),
    limit: z.exactOptional(z.coerce.number().int().min(1).max(50)),
  }),
  response: z.object({ messages: z.array(groupMessageViewSchema), hasOlder: z.boolean() }),
  errors,
  examples: [
    {
      name: "latest page",
      request: { groupId: EXAMPLE_GROUP_ID, channelId: EXAMPLE_CHANNEL_ID, limit: 50 },
      response: { messages: [EXAMPLE_GROUP_MESSAGE], hasOlder: true },
    },
  ],
});

/** 置顶列表（每频道 ≤ 50，按置顶时刻倒序；归档群照常可读）。 */
export const groupPinsEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/channels/:channelId/pins`,
  request: z.strictObject({ groupId, channelId }),
  response: z.object({ pins: z.array(groupPinViewSchema) }),
  errors,
  examples: [
    {
      name: "one pin",
      request: { groupId: EXAMPLE_GROUP_ID, channelId: EXAMPLE_CHANNEL_ID },
      response: { pins: [EXAMPLE_GROUP_PIN] },
    },
  ],
});

/** 发言者视图（SIGLA-2295）：`ids` = 逗号分隔，去重后 1–50 个，按入参顺序回。 */
export const groupSpeakersEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/speakers`,
  request: z.strictObject({
    groupId,
    ids: z
      .string()
      .min(1)
      .max(50 * 129),
  }),
  response: z.object({
    speakers: z.array(
      z.object({
        userId: z.string(),
        address: z.exactOptional(z.string()),
        role: z.exactOptional(groupRoleSchema.nullable()),
        operator: z.exactOptional(z.boolean()),
      }),
    ),
  }),
  errors,
  examples: [
    {
      name: "one public trader",
      request: { groupId: EXAMPLE_GROUP_ID, ids: `${EXAMPLE_USER_ID},${EXAMPLE_OTHER_USER_ID}` },
      response: {
        speakers: [
          {
            userId: EXAMPLE_USER_ID,
            address: "0xabababababababababababababababababababab",
            role: "member",
            operator: false,
          },
          { userId: EXAMPLE_OTHER_USER_ID, role: null },
        ],
      },
    },
  ],
});

/** 群图片上传（`POST …/channels/:channelId/media?width=&height=`，body = 字节）的回包：一次性票据，10 分钟内随消息发送。 */
export const groupMediaUploadResponseSchema = z.object({
  token: z.string(),
  expiresAt: z.number(),
});

/** 群图标上传（`POST …/groups/:groupId/icon`，body = 字节；admin 及以上）的回包：按版本寻址的读路径。 */
export const groupIconUploadResponseSchema = z.object({ iconUrl: z.string() });

/** 移除群图标（admin 及以上）。 */
export const removeGroupIconEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${G}/:groupId/icon`,
  request: z.strictObject({ groupId }),
  response: z.object({ iconUrl: z.null() }),
  errors,
  examples: [
    { name: "cleared", request: { groupId: EXAMPLE_GROUP_ID }, response: { iconUrl: null } },
  ],
});
