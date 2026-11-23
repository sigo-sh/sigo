import { z } from "zod";

// 推送意图的 Published Language（ADR-0330 §1，SIG-126）：生产方（bot / strategy / social / users 的待签 / fills 流）
// 只经 `@sigla/notifications/contract` 组意图，不再各自定义推送形状；notifications 是 Supplier。
//
// 🔒 隐私：意图里只有模板键 + 安全参数（事件类型、币种、用户自起的脚本名 / bot 名）+ 不透明 ID。金额 / 价格 / 方向 /
// 地址 / 模型文本一律不进——锁屏文字由投递方按设备 locale 渲染模板生成。
//
// 解析宽进（ADR-0319 §4）：一律 `z.object`（未知字段剥掉不拒）；新增字段必须可缺省。契约前后兼容：改形状先发 server（消费方）
// 再发生产方。
//
// 本门只 import zod（ADR-0319 §1）。下面几份形状闸与生产方的常量同值（币种形状 = shared-kernel 的
// `NOTIFICATION_COIN_PATTERN`、群 / 消息 ID = social 的 `GROUP_ID_PATTERN` / `CLIENT_MESSAGE_ID_PATTERN`、待签种类 = users 的
// `SIGN_REQUEST_KINDS`、条件事件 = bot 的 `ConditionKind`、bot 名上限 = bot 的 `BOT_NAME_MAX_LENGTH`、通知种类 = strategy 的部署通知）：
// notifications 是这些锁屏形状的 owner，生产方 conform；两边同值由 apps/server 的 `pushContractConformance.test.ts` 与生产方的类型断言守。

const ULID_BODY = "[0-9A-HJKMNP-TV-Z]{26}";

/** 幂等键：生产方确定性派生（bot `run_id` + 序号、strategy 部署 + 种类 + 时刻、fills 窗口 ID），Queue 重投撞同一个键。 */
export const PushIntentIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9:_-]+$/);

/** 推送里可出现的 HL 协议 coin 形状：perp（含 HIP-3 `dex:COIN`）/ spot `@n` 与 `PURR/USDC` / outcome `#n`。只挡路径注入。 */
export const PUSH_COIN_MAX_LENGTH = 100;
export const PUSH_COIN_PATTERN =
  /^(?:PURR\/USDC|@[0-9]+|#[0-9]+|[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?)$/;
export const PushCoinSchema = z.string().max(PUSH_COIN_MAX_LENGTH).regex(PUSH_COIN_PATTERN);

export const PUSH_GROUP_ID_PATTERN = new RegExp(`^grp_${ULID_BODY}$`);
export const PUSH_MESSAGE_ID_PATTERN = new RegExp(`^${ULID_BODY}$`);

const expiresAt = z.iso.datetime();
const userId = z.uuid();

// —— bot（SIGLA-1622 / 1662）——

/** 条件 Routine 命中时锁屏可点名的事件类型（与 bot 的 `ConditionKind` 同集合，bot 侧类型断言守）。 */
export const PUSH_CONDITION_EVENTS = [
  "price_cross",
  "liquidation_distance",
  "margin_ratio",
  "funding_rate",
  "position_change",
  "calendar_upcoming",
  "email_received",
] as const;
export type PushConditionEvent = (typeof PUSH_CONDITION_EVENTS)[number];

/** bot 名上限（标题 = bot 名，与 bot 的 `BOT_NAME_MAX_LENGTH` 同值）。 */
export const PUSH_BOT_NAME_MAX_LENGTH = 32;

/**
 * Routine 来源的审批推送的原因（锁屏文案按它分）：下单转人审三种（SIGLA-1835；跑在自定义端点上 SIGLA-1997）+ 提议改模拟部署
 *（SIGLA-1880）+ 往外部服务写（SIGLA-2394）。
 */
export const ROUTINE_APPROVAL_PUSH_REASONS = [
  "needs_review",
  "budget_exhausted",
  "custom_endpoint",
  "deployment_change",
  "external_write",
] as const;
export type RoutineApprovalPushReason = (typeof ROUTINE_APPROVAL_PUSH_REASONS)[number];

/** 凭证失效通知的范围：用到这把 key 的模型槽。 */
const CredentialNoticeScopeSchema = z.enum(["chat", "check", "both"]);

/** webhook Run 的结局（ADR-0305 §8，SIGLA-2446）：锁屏只按它选模板句。 */
export const WEBHOOK_RUN_OUTCOMES = ["executed", "not_executed", "done", "failed"] as const;
export type WebhookRunOutcome = (typeof WEBHOOK_RUN_OUTCOMES)[number];

/** 一次动作确认最多投几部审批手机。 */
export const DESKTOP_APPROVER_PUSH_MAX = 10;

/** 续期提醒里注明的实盘部署数上限（SIGLA-2152）：推送只是提醒，再多也只写到这个数。 */
export const PUSH_LIVE_DEPLOYMENTS_MAX = 99;

/** 推送模板：每个键对应投递方一份按设备 locale 渲染的文案。各键的产品语义见生产方（bot `PushService`）。 */
export const BotPushTemplateSchema = z.discriminatedUnion("key", [
  /** 条件 Routine 命中：只带命中的事件类型与币种（账户级条件如保证金率无币种）。 */
  z.object({
    key: z.literal("routine_hit"),
    event: z.enum(PUSH_CONDITION_EVENTS),
    coin: PushCoinSchema.nullable(),
  }),
  /** 一把 key 失效：点名服务商（名字不是模型文本）和被暂停的范围（ADR-0241 §2）。 */
  z.object({
    key: z.literal("credential_invalid"),
    provider: z.string().min(1).max(64),
    scope: CredentialNoticeScopeSchema,
  }),
  z.object({
    key: z.literal("credential_out_of_credit"),
    provider: z.string().min(1).max(64),
    scope: CredentialNoticeScopeSchema,
  }),
  z.object({ key: z.literal("owner_dormant") }),
  z.object({ key: z.literal("push_quota_exhausted") }),
  z.object({ key: z.literal("purge_notice") }),
  /** 所有者存储越过硬上限（ADR-0328 §4）：新消息 / Routine / 命令 / 上传暂停，腾出空间后自动恢复。 */
  z.object({ key: z.literal("owner_storage_full") }),
  /** HL 委托授权 7 天内到期（SIGLA-1829）；`liveDeployments` = 依赖这把 key 的实盘部署数（SIGLA-2152），没有就不带。 */
  z.object({
    key: z.literal("delegation_expiring"),
    liveDeployments: z.number().int().min(1).max(PUSH_LIVE_DEPLOYMENTS_MAX).optional(),
  }),
  /** 托管模式下 Routine 当日花费到了上限（ADR-0239 §5，SIGLA-1949）。 */
  z.object({ key: z.literal("routine_allowance_paused") }),
  /** Routine 的写意图转了人审（ADR-0218 §5，SIGLA-1835）：金额 / 币种 / 方向都不上锁屏。 */
  z.object({
    key: z.literal("routine_approval"),
    reason: z.enum(ROUTINE_APPROVAL_PUSH_REASONS),
  }),
  /** Telegram 发起的那一轮建了资金写的审批，推到手机（ADR-0306 §7，SIGLA-2471）。 */
  z.object({ key: z.literal("channel_approval") }),
  /** 桌面节点的动作确认推到审批手机（SIGLA-2253）：点开进手机批准卡。 */
  z.object({
    key: z.literal("desktop_confirmation"),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    /** 这台电脑审批手机的会话（SIGLA-2261）：只投这些手机。可选只为灰度——老意图按 Bot 通知订阅投。 */
    sessions: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
      .min(1)
      .max(DESKTOP_APPROVER_PUSH_MAX)
      .optional(),
  }),
  /** Routine 撞上待重新授权的连接（ADR-0289 §7，SIGLA-2393）：锁屏只带 connector 品牌名。 */
  z.object({
    key: z.literal("connection_needs_reauth"),
    connectionId: z.uuid(),
    connector: z.string().min(1).max(64),
  }),
  /** 自加 MCP server 的 tool 清单变了（ADR-0293 §4，SIGLA-2406）：锁屏不带 server 名。 */
  z.object({
    key: z.literal("mcp_server_changed"),
    connectionId: z.uuid(),
  }),
  /** 平台自动停用了一份 skill（ADR-0307 §5.5 / §7.6，SIGLA-2486）。 */
  z.object({
    key: z.literal("skill_auto_disabled"),
    reason: z.enum(["scan_rejected", "untrusted_without_catalog_description"]),
  }),
  /** 一条 Routine 因引用的 skill 不可解析而不再运行（ADR-0307 §9.4，SIGLA-2492）。 */
  z.object({ key: z.literal("routine_skill_unavailable") }),
  /** 后台命令结束、bot 被唤起回报（ADR-0277 §6，SIGLA-2256）。 */
  z.object({
    key: z.literal("desktop_command_finished"),
    state: z.enum(["exited", "killed"]),
  }),
  /** webhook 来件唤起的 Run 结束（ADR-0305 §8，SIGLA-2446）。 */
  z.object({
    key: z.literal("routine_webhook"),
    outcome: z.enum(WEBHOOK_RUN_OUTCOMES),
  }),
  /** webhook Routine 当日接受量顶满（ADR-0305 §8）。 */
  z.object({ key: z.literal("webhook_daily_limit") }),
  /** 绑定后外部 Channel 发来第一条消息（ADR-0306 §12，SIGLA-2472）。 */
  z.object({
    key: z.literal("channel_started"),
    channel: z.enum(["telegram"]),
    connectionId: z.uuid(),
  }),
  /** 外部 Channel 发起的那一轮回复没能送达（ADR-0306 §5，SIGLA-2472）。 */
  z.object({
    key: z.literal("channel_reply_undelivered"),
    channel: z.enum(["telegram"]),
  }),
]);
export type BotPushTemplate = z.infer<typeof BotPushTemplateSchema>;
export type BotPushTemplateKey = BotPushTemplate["key"];
export type CredentialNoticeTemplate = Extract<
  BotPushTemplate,
  { key: "credential_invalid" | "credential_out_of_credit" }
>;

/** 推送点开要定位的线程消息（深链只带不透明 ID）。 */
export const PushThreadTargetSchema = z.object({
  botId: z.string().min(1).max(64),
  /** 推送标题 = bot 名（用户自己起的名字，不是模型文本）。 */
  botName: z.string().min(1).max(PUSH_BOT_NAME_MAX_LENGTH),
  messageId: z.string().min(1).max(64),
});
export type PushThreadTarget = z.infer<typeof PushThreadTargetSchema>;

/** 所有者级系统通知：不属于某个 bot / 某条消息，点开只进该账户的 Bot tab。 */
const OWNER_TEMPLATE_KEYS: ReadonlySet<BotPushTemplateKey> = new Set<BotPushTemplateKey>([
  "credential_invalid",
  "credential_out_of_credit",
  "owner_dormant",
  "purge_notice",
  "owner_storage_full",
  "delegation_expiring",
  "routine_allowance_paused",
  "desktop_confirmation",
  "connection_needs_reauth",
  "mcp_server_changed",
  "skill_auto_disabled",
  "routine_skill_unavailable",
  "webhook_daily_limit",
  "channel_started",
]);

export const BotPushIntentSchema = z
  .object({
    v: z.literal(1),
    kind: z.literal("bot"),
    intentId: PushIntentIdSchema,
    /** 所有者（users 的 `user_id`）：投递方按它查本账户的活跃 `bot` 订阅。 */
    userId,
    /** 线程消息投递必带；所有者级系统通知为 null（标题给通用名）。 */
    thread: PushThreadTargetSchema.nullable(),
    template: BotPushTemplateSchema,
    /** 过期即丢弃、标 `expired`（ISO 8601 UTC）。 */
    expiresAt,
  })
  .refine((intent) => (intent.thread === null) === OWNER_TEMPLATE_KEYS.has(intent.template.key), {
    message: "owner-level templates carry no thread; thread templates require one",
    path: ["thread"],
  });
export type BotPushIntent = z.infer<typeof BotPushIntentSchema>;

// —— strategy（SIGLA-1879）——

/** 部署通知种类（锁屏文案按它分）；哪些事件推哪种由 strategy 判。 */
export const STRATEGY_NOTICE_KINDS = [
  "live_opened",
  "live_closed",
  // 加仓 / 部分减仓（SIG-205）：不再推成开仓 / 平仓
  "live_added",
  "live_reduced",
  "partial_fill",
  "rejected_signal",
  "live_deferred",
  "rule_notification",
  "paused_drift",
  "paused_rejections",
  "paused_unknown",
  "paused_delegation_expiring",
  "paused_delegation_revoked",
  "paused_kill_switch",
  "live_liquidated",
  "opened",
  "closed",
  "added",
  "reduced",
  "error",
  "paused_errors",
  "paused_dormant",
  "stopped_drawdown",
  "stopped_liquidated",
] as const;
export type StrategyNoticeKind = (typeof STRATEGY_NOTICE_KINDS)[number];

export const StrategyPushIntentSchema = z.object({
  v: z.literal(1),
  kind: z.literal("strategy"),
  /** 幂等键：部署 + 通知种类 + 事件时刻。 */
  intentId: PushIntentIdSchema,
  userId,
  deploymentId: z.uuid(),
  /** 标题 = 脚本名（用户自己起的名字）。 */
  scriptName: z.string().min(1).max(80),
  coin: PushCoinSchema,
  notice: z.enum(STRATEGY_NOTICE_KINDS),
  expiresAt,
});
export type StrategyPushIntent = z.infer<typeof StrategyPushIntentSchema>;

// —— fills（NotificationStream 合并窗口到期后投出，ADR-0174）——

export const FillPushIntentSchema = z.object({
  v: z.literal(1),
  kind: z.literal("fills"),
  intentId: PushIntentIdSchema,
  userId,
  coin: PushCoinSchema,
  /** 窗口里最晚一笔成交的时间：开通晚于它的订阅不补发（首次开启不补历史）。 */
  occurredAt: z.iso.datetime(),
  expiresAt,
});
export type FillPushIntent = z.infer<typeof FillPushIntentSchema>;

// —— 手机待签（ADR-0207 §2）——

/** 待签动作种类（与 users 的 `SIGN_REQUEST_KINDS` 同集合）：锁屏只带它，不带 payload。 */
export const SIGN_PUSH_KINDS = [
  "enableTrading",
  "withdraw",
  "transfer",
  "renew",
  "revokeDevice",
  "revokeAgent",
  "botDelegation",
] as const;
export type SignPushKind = (typeof SIGN_PUSH_KINDS)[number];

export const SignPushIntentSchema = z.object({
  v: z.literal(1),
  kind: z.literal("sign"),
  intentId: PushIntentIdSchema,
  userId,
  requestId: z.uuid(),
  signKind: z.enum(SIGN_PUSH_KINDS),
  expiresAt,
});
export type SignPushIntent = z.infer<typeof SignPushIntentSchema>;

// —— social：私信 / 群（SIGLA-2143 / 2293 / 2307）——

/**
 * 收件箱判定「对方发来新私信」后延迟约 10 秒投出的意图。只带不透明 ID 与 seq：消费时回查收件箱（读过 / 静音 / 有更新的消息
 * 就不发），名字与预览也在那一刻现取——正文不进 Queue、不落库。
 */
export const DmPushIntentSchema = z.object({
  v: z.literal(1),
  kind: z.enum(["dm", "dm_request"]),
  intentId: PushIntentIdSchema,
  userId,
  conversationId: z.string().regex(/^dm_[a-z2-7]{1,60}$/),
  seq: z.number().int().positive(),
  expiresAt,
});
export type DmPushIntent = z.infer<typeof DmPushIntentSchema>;

/** 群提及 / 回复的意图（PRD §F）：只带不透明 ID，群名 / 发送者 / 预览在投递那一刻现取。 */
export const GroupPushIntentSchema = z.object({
  v: z.literal(1),
  kind: z.enum(["group_mention", "group_reply"]),
  intentId: PushIntentIdSchema,
  userId,
  groupId: z.string().regex(PUSH_GROUP_ID_PATTERN),
  messageId: z.string().regex(PUSH_MESSAGE_ID_PATTERN),
  expiresAt,
});
export type GroupPushIntent = z.infer<typeof GroupPushIntentSchema>;

/** 私密群 `all` 摘要的意图（ADR-0281 §6）：只带群与消息 ID，群名 / 条数 / 预览在投递那一刻回查。 */
export const GroupDigestPushIntentSchema = z.object({
  v: z.literal(1),
  kind: z.literal("group_digest"),
  intentId: PushIntentIdSchema,
  userId,
  groupId: z.string().regex(PUSH_GROUP_ID_PATTERN),
  messageId: z.string().regex(PUSH_MESSAGE_ID_PATTERN),
  expiresAt,
});
export type GroupDigestPushIntent = z.infer<typeof GroupDigestPushIntentSchema>;

/**
 * 已读后的跨设备同步：收件箱按用户 30 秒尾部合并后投来，消费时向收件箱取走待同步的会话，给该用户每台有 dm 订阅的设备
 * 发 iOS badge-only + 静默 data-only。不是可订阅的种类，不落投递记录。
 */
export const DmReadSyncMessageSchema = z.object({
  v: z.literal(1),
  kind: z.literal("dm_read"),
  userId,
});
export type DmReadSyncMessage = z.infer<typeof DmReadSyncMessageSchema>;

/** 推送意图信封：按 `kind` 判别。 */
export const PushIntentSchema = z.discriminatedUnion("kind", [
  BotPushIntentSchema,
  StrategyPushIntentSchema,
  FillPushIntentSchema,
  SignPushIntentSchema,
  DmPushIntentSchema,
  GroupPushIntentSchema,
  GroupDigestPushIntentSchema,
]);
export type PushIntent = z.infer<typeof PushIntentSchema>;
