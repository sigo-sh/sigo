import { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

/** 社交 API 的路径前缀（ADR-0319 §3：`/api/<ctx>/v1`）。 */
export const SOCIAL_API_BASE = "/api/social/v1";
/** 群面的挂载前缀（server 的 `groupRoutes` 挂在这里）。 */
export const GROUPS_API_BASE = `${SOCIAL_API_BASE}/groups`;
/** 市场自动群的挂载前缀。 */
export const MARKET_GROUPS_API_BASE = `${SOCIAL_API_BASE}/market-groups`;
/** Sigla 系统通知通道的挂载前缀。 */
export const SOCIAL_NOTIFICATIONS_API_BASE = `${SOCIAL_API_BASE}/notifications`;
/** 用户侧申诉的挂载前缀。 */
export const APPEALS_API_BASE = `${SOCIAL_API_BASE}/appeals`;

// ── 封闭枚举（契约不能 import domain：与 domain 同名常量各存一份，`contractConformance.test.ts` 守两边同值）──

export const GROUP_ROLE_VALUES = ["owner", "admin", "moderator", "member"] as const;
export const GROUP_ORIGIN_VALUES = ["asset", "outcome", "user"] as const;
export const CHANNEL_AUDIENCE_VALUES = ["members", "staff"] as const;
export const CHANNEL_POST_POLICY_VALUES = ["everyone", "staff"] as const;
export const GROUP_VISIBILITY_VALUES = ["public", "private"] as const;
export const GROUP_NOTIFY_LEVEL_VALUES = ["all", "mentions", "none"] as const;
export const CHANNEL_KIND_VALUES = ["dm", "group"] as const;
export const MESSAGE_KIND_VALUES = ["text", "card", "system"] as const;
export const CARD_KIND_VALUES = ["position", "order", "bot_run", "strategy", "market"] as const;
export const ATTACHMENT_KIND_VALUES = ["image", "file"] as const;
export const REPORT_TARGET_KIND_VALUES = ["dm_message", "group_message", "user", "group"] as const;
export const REPORT_REASON_VALUES = [
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
] as const;
export const REPORT_STATUS_VALUES = ["open", "resolved", "dismissed"] as const;
export const DM_ENTRY_MODE_VALUES = ["direct", "request", "denied"] as const;
export const DM_POLICY_VALUES = ["everyone", "following", "nobody"] as const;
export const GROUP_INVITE_POLICY_VALUES = ["everyone", "following", "nobody"] as const;
export const CONVERSATION_FOLDER_VALUES = ["primary", "requests", "spam"] as const;
export const DM_REQUEST_SPAM_SIGNAL_VALUES = ["reported", "link", "new_account"] as const;
export const DM_IMAGE_MIME_VALUES = ["image/jpeg", "image/png", "image/webp"] as const;
export const DISPOSITION_KIND_VALUES = [
  "message_remove",
  "message_hold",
  "member_timeout",
  "member_kick",
  "member_ban",
  "social_suspend",
] as const;

export const groupRoleSchema = z.enum(GROUP_ROLE_VALUES);
export const groupOriginSchema = z.enum(GROUP_ORIGIN_VALUES);
export const channelAudienceSchema = z.enum(CHANNEL_AUDIENCE_VALUES);
export const channelPostPolicySchema = z.enum(CHANNEL_POST_POLICY_VALUES);
export const groupVisibilitySchema = z.enum(GROUP_VISIBILITY_VALUES);
export const groupNotifyLevelSchema = z.enum(GROUP_NOTIFY_LEVEL_VALUES);
export const reportReasonSchema = z.enum(REPORT_REASON_VALUES);
export const reportStatusSchema = z.enum(REPORT_STATUS_VALUES);

/** 客户端传的 ID（用户 / 群 / 频道 / 会话 / 邀请等）：形状细判在服务端用例里（畸形与不存在同答）。 */
export const idParam = z.string().min(1).max(128);
/** 用户 ID 入参（与 users 的 `userIdSchema` 同口径的长度上限）。 */
export const userIdParam = z.string().min(1).max(64);
/** 时刻字段：服务端出 ISO 串；宽进，不按格式拒（跨版本更稳）。 */
export const timeSchema = z.string();

/** 不认识的服务端帧：只认 `type`（客户端丢掉）。放在各服务端帧联合的末位兜底。 */
export const unknownServerFrameSchema = z.object({ type: z.string() });

/**
 * 线上形状的读模型类型：schema 解析后的形状，深只读（领域里一律 `readonly`）。domain 的协议类型由它从契约派生，
 * 不再手写第二份。
 */
export type Wire<S extends z.ZodType> = DeepReadonly<z.output<S>>;

/** 端点响应的读模型类型（`Wire` 的端点版）。 */
export type EndpointWire<D extends { readonly response: z.ZodType }> = Wire<D["response"]>;

/** 端点请求的调用方形状（深只读的 `z.input`）：domain / 客户端端口的入参类型从它取，去掉路径参数用 `Omit`。 */
export type RequestWire<D extends { readonly request: z.ZodType }> = DeepReadonly<
  z.input<D["request"]>
>;
