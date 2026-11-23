// 投递记录载荷与 Expo 消息的组装（纯函数）：意图 → 落库载荷（只含模板参数与不透明 ID）→ 每台设备一条 Expo 消息。
// data 只带路由所需的不透明 ID 与币种；点开后金融数据仍由客户端直连 HL，待签 payload 由 App 向 inbox 拉取。
import type {
  BotPushIntent,
  PushIntent,
  SignPushKind,
  StrategyNoticeKind,
} from "../contract/pushIntents";
import { renderPush, type PushContent } from "./notificationText";
import { isConversationalPushKind, type PushKind } from "./pushKinds";
import type { PushTarget } from "./subscriptions";

/**
 * 推送点开的页面键（与 bot 的 `*_DEEP_LINK_TARGET` 同值，mobile 按它路由；apps/server 的 conformance 测试守同值）。
 */
export const PUSH_OPEN_TARGET = {
  delegation: "delegation",
  connection: "connection",
  desktopApproval: "desktop_approval",
} as const;

/** 投递记录（`push_deliveries` 行）。 */
export interface PushDelivery {
  intent_id: string;
  user_id: string;
  kind: PushKind;
  payload_json: string;
  expires_at: string;
  status: "pending" | "sent" | "expired" | "failed";
  created_at: string;
  attempted_at: string | null;
}

export interface DmPushPayload {
  readonly v: 1;
  readonly kind: "dm" | "dm_request";
  readonly conversationId: string;
  readonly seq: number;
}
export interface GroupPushPayload {
  readonly v: 1;
  readonly kind: "group_mention" | "group_reply";
  readonly groupId: string;
  readonly messageId: string;
}
export interface GroupDigestPushPayload {
  readonly v: 1;
  readonly kind: "group_digest";
  readonly groupId: string;
  readonly messageId: string;
}

/** `payload_json` 的形状：只含模板所需的安全参数与不透明 ID。 */
export type StoredPayload =
  | { v: 1; kind: "fills"; coin: string; occurredAt: string }
  | { v: 1; kind: "bot"; thread: BotPushIntent["thread"]; template: BotPushIntent["template"] }
  | { v: 1; kind: "sign"; requestId: string; signKind: SignPushKind }
  | {
      v: 1;
      kind: "strategy";
      deploymentId: string;
      scriptName: string;
      coin: string;
      notice: StrategyNoticeKind;
    }
  | DmPushPayload
  | GroupPushPayload
  | GroupDigestPushPayload;

export type ConversationPayload = DmPushPayload | GroupPushPayload | GroupDigestPushPayload;

/** 会话型载荷（私信 / 群）：投递前要回查收件箱。 */
export function isConversationPayload(payload: StoredPayload): payload is ConversationPayload {
  return isConversationalPushKind(payload.kind);
}

export function storedPayload(intent: PushIntent): StoredPayload {
  switch (intent.kind) {
    case "fills":
      return { v: 1, kind: "fills", coin: intent.coin, occurredAt: intent.occurredAt };
    case "bot":
      return { v: 1, kind: "bot", thread: intent.thread, template: intent.template };
    case "sign":
      return { v: 1, kind: "sign", requestId: intent.requestId, signKind: intent.signKind };
    case "strategy":
      return {
        v: 1,
        kind: "strategy",
        deploymentId: intent.deploymentId,
        scriptName: intent.scriptName,
        coin: intent.coin,
        notice: intent.notice,
      };
    case "dm":
    case "dm_request":
      // 只存会话与 seq：名字 / 预览在投递那一刻向收件箱与资料现取，正文不落库。
      return { v: 1, kind: intent.kind, conversationId: intent.conversationId, seq: intent.seq };
    case "group_mention":
    case "group_reply":
      // 同私信：只存群与消息 ID，群名 / 发送者 / 预览在投递那一刻现取。
      return { v: 1, kind: intent.kind, groupId: intent.groupId, messageId: intent.messageId };
    case "group_digest":
      return { v: 1, kind: "group_digest", groupId: intent.groupId, messageId: intent.messageId };
  }
}

/** 到点仍该发的私信推送：标题用的发送者名、正文预览（预览开关关了 = null）。 */
export interface DmPushContent {
  readonly senderName: string;
  readonly preview: string | null;
  /** 对方 user_id（不透明 ID）：点开直接进这条私信。 */
  readonly peerId: string | null;
}
/** 到点仍该发的群推送：群名、发送者名与预览，以及点开定位用的频道与 seq。 */
export interface GroupPushContent {
  readonly groupName: string;
  readonly senderName: string;
  readonly preview: string | null;
  readonly channelId: string;
  readonly seq: number;
}
/** 私密群 `all` 摘要：群名、合并条数与最后一条预览。 */
export interface GroupDigestPushContent {
  readonly groupName: string;
  readonly count: number;
  readonly preview: string | null;
  readonly channelId: string;
  readonly seq: number;
}

/**
 * Expo Push 消息（https://docs.expo.dev/push-notifications/sending-notifications/）。未写的字段按默认：
 * `priority: "high"`、`sound: null`（成交 / bot / 待签静音出现）；私信放行 `sound` 并带角标与每会话折叠键。
 */
export interface ExpoMessage {
  to: string;
  /** badge-only（iOS 只改角标）不带 data。 */
  data?: Record<string, unknown>;
  ttl: number;
  title?: string;
  body?: string;
  channelId?: string;
  collapseId?: string;
  tag?: string;
  /** iOS 通知分组（只分组，不替换）。 */
  threadId?: string;
  /** iOS `aps.badge` 绝对值；0 = 清掉角标。 */
  badge?: number;
  sound?: "default" | null;
  priority?: "default" | "normal" | "high";
  /** iOS 后台推送（`content-available: 1`）；不带 title / body = 静默。 */
  contentAvailable?: boolean;
  /** iOS 打扰级别：`passive` 不响铃不亮屏、只进通知中心。 */
  interruptionLevel?: "active" | "passive" | "time-sensitive";
}

type Badged<T> = T & { readonly badge: number | null };

/** 投递时回查得到的会话型内容。 */
export type ConversationContent =
  | { readonly kind: "dm"; readonly content: DmPushContent }
  | { readonly kind: "group"; readonly content: GroupPushContent }
  | { readonly kind: "digest"; readonly content: GroupDigestPushContent };

/** 回查内容 + 这台设备的角标（非会话型恒 null）。 */
export type ResolvedConversation =
  | { readonly kind: "dm"; readonly content: Badged<DmPushContent> }
  | { readonly kind: "group"; readonly content: Badged<GroupPushContent> }
  | { readonly kind: "digest"; readonly content: Badged<GroupDigestPushContent> };

export function withBadge(
  conversation: ConversationContent,
  badge: number | null,
): ResolvedConversation {
  switch (conversation.kind) {
    case "dm":
      return { kind: "dm", content: { ...conversation.content, badge } };
    case "group":
      return { kind: "group", content: { ...conversation.content, badge } };
    case "digest":
      return { kind: "digest", content: { ...conversation.content, badge } };
  }
}

/** 距 `expiresAt` 还剩的整秒（Expo `ttl`），已过期 = 0。 */
function secondsUntil(expiresAt: number, now: number): number {
  const ms = expiresAt - now;
  return ms <= 0 ? 0 : (ms - (ms % 1000)) / 1000;
}

function ttlOf(delivery: PushDelivery, now: number): number {
  return secondsUntil(Date.parse(delivery.expires_at), now);
}

/** 一条投递记录 × 一台设备 → Expo 消息。会话型种类必须带回查结果（回查失败的不会走到这里）。 */
export function pushMessageFor(
  delivery: PushDelivery,
  payload: StoredPayload,
  target: PushTarget,
  now: number,
  resolved: ResolvedConversation | null,
): ExpoMessage {
  switch (payload.kind) {
    case "dm":
    case "dm_request":
      return dmExpoMessage(
        delivery,
        payload,
        target,
        now,
        resolved?.kind === "dm" ? resolved.content : null,
      );
    case "group_mention":
    case "group_reply":
      if (resolved?.kind !== "group")
        throw new Error("group push rendered without resolved content");
      return groupExpoMessage(delivery, payload, target, now, resolved.content);
    case "group_digest":
      if (resolved?.kind !== "digest")
        throw new Error("group digest rendered without resolved content");
      return groupDigestExpoMessage(delivery, payload, target, now, resolved.content);
    default:
      return plainExpoMessage(delivery, payload, target, now);
  }
}

function plainExpoMessage(
  delivery: PushDelivery,
  payload: Extract<StoredPayload, { kind: "fills" | "bot" | "sign" | "strategy" }>,
  target: PushTarget,
  now: number,
): ExpoMessage {
  const expiresAt = Date.parse(delivery.expires_at);
  let content: PushContent;
  let data: Record<string, unknown>;
  switch (payload.kind) {
    case "fills":
      content = { kind: "fills", coin: payload.coin };
      data = {
        v: 1,
        kind: "fills",
        u: delivery.user_id,
        intentId: delivery.intent_id,
        coin: payload.coin,
        expiresAt,
      };
      break;
    case "bot":
      content = {
        kind: "bot",
        botName: payload.thread?.botName ?? null,
        template: payload.template,
      };
      data = {
        v: 1,
        kind: "bot",
        u: delivery.user_id,
        // 所有者级系统通知没有线程目标：点开只进该账户的 Bot tab；委托授权将到期的直接进授权卡（SIGLA-1829）。
        ...(payload.thread === null
          ? {}
          : { bot: payload.thread.botId, m: payload.thread.messageId }),
        ...(payload.template.key === "delegation_expiring"
          ? { to: PUSH_OPEN_TARGET.delegation }
          : {}),
        // 连接待重新授权（SIGLA-2393）/ 自加 MCP server 清单变了（SIGLA-2406）/ 外部 Channel 开始对话（SIGLA-2472）：
        // 点开进该连接的详情，只带不透明连接 id。
        ...(payload.template.key === "connection_needs_reauth" ||
        payload.template.key === "mcp_server_changed" ||
        payload.template.key === "channel_started"
          ? { to: PUSH_OPEN_TARGET.connection, c: payload.template.connectionId }
          : {}),
        // 桌面节点动作确认（SIGLA-2253）：点开进手机批准卡，只带不透明 requestId。
        ...(payload.template.key === "desktop_confirmation"
          ? { to: PUSH_OPEN_TARGET.desktopApproval, r: payload.template.requestId }
          : {}),
        intentId: delivery.intent_id,
      };
      break;
    case "sign":
      content = { kind: "sign", signKind: payload.signKind };
      data = {
        v: 1,
        kind: "sign",
        u: delivery.user_id,
        requestId: payload.requestId,
        intentId: delivery.intent_id,
        expiresAt,
      };
      break;
    case "strategy":
      content = {
        kind: "strategy",
        scriptName: payload.scriptName,
        coin: payload.coin,
        notice: payload.notice,
      };
      // 点开进该部署（SIGLA-1879）：只带部署 id。
      data = {
        v: 1,
        kind: "strategy",
        u: delivery.user_id,
        deployment: payload.deploymentId,
        intentId: delivery.intent_id,
      };
      break;
  }
  return {
    to: target.expo_token,
    ...renderPush(target.locale, content),
    ttl: secondsUntil(expiresAt, now),
    ...(payload.kind === "fills" ? { channelId: "fills-silent" } : {}),
    // APNs collapse id 上限 64 字节；更长的意图键不折叠，靠客户端按 intentId 去重。
    ...(delivery.intent_id.length <= 64
      ? { collapseId: delivery.intent_id, tag: delivery.intent_id }
      : {}),
    data,
  };
}

/**
 * 私信可见推送（spike FINDINGS §4.1）：每会话压一条——iOS `collapseId` / Android `tag` 替换已显示的、`threadId` 分组；
 * `badge` = 本设备各账户私信未读之和；出声。消息请求走被动打扰（iOS `passive` + Android 低重要性 channel）。
 */
function dmExpoMessage(
  delivery: PushDelivery,
  payload: DmPushPayload,
  target: PushTarget,
  now: number,
  dm: Badged<DmPushContent> | null,
): ExpoMessage {
  const request = payload.kind === "dm_request";
  return {
    to: target.expo_token,
    ...renderPush(target.locale, {
      kind: request ? "dm_request" : "dm",
      senderName: dm?.senderName ?? "Sigla",
      preview: dm?.preview ?? null,
    }),
    ttl: ttlOf(delivery, now),
    channelId: request ? "dm_request" : "dm",
    collapseId: payload.conversationId,
    tag: payload.conversationId,
    threadId: payload.conversationId,
    // 角标只随已接受会话的新消息校准；请求不计角标，也不借它改角标（spike §4.1）。
    ...(request || dm?.badge == null ? {} : { badge: dm.badge }),
    sound: request ? null : "default",
    priority: request ? "normal" : "high",
    ...(request ? { interruptionLevel: "passive" as const } : {}),
    data: {
      v: 1,
      kind: payload.kind,
      u: delivery.user_id,
      conversationId: payload.conversationId,
      ...(dm?.peerId == null ? {} : { peer: dm.peerId }),
      intentId: delivery.intent_id,
    },
  };
}

/**
 * 群提及 / 回复（PRD §F）：标题 = 群名，正文 = 谁 + 预览；每条提及一条通知（`collapseId` = 消息 ID），`threadId` 按群分组；
 * 与私信同一个 Android channel、出声、带角标。点开直达群里那个频道与那条消息。
 */
function groupExpoMessage(
  delivery: PushDelivery,
  payload: GroupPushPayload,
  target: PushTarget,
  now: number,
  group: Badged<GroupPushContent>,
): ExpoMessage {
  return {
    to: target.expo_token,
    ...renderPush(target.locale, {
      kind: payload.kind,
      groupName: group.groupName,
      senderName: group.senderName,
      preview: group.preview,
    }),
    ttl: ttlOf(delivery, now),
    channelId: "dm",
    collapseId: payload.messageId,
    tag: payload.messageId,
    threadId: payload.groupId,
    ...(group.badge === null ? {} : { badge: group.badge }),
    sound: "default",
    priority: "high",
    data: {
      v: 1,
      kind: payload.kind,
      u: delivery.user_id,
      groupId: payload.groupId,
      channelId: group.channelId,
      seq: group.seq,
      intentId: delivery.intent_id,
    },
  };
}

/** 私密群 `all` 摘要（ADR-0281 §6）：每群压一条，标题 = 群名，正文 = 「N 条新消息 + 最后一条预览」。 */
function groupDigestExpoMessage(
  delivery: PushDelivery,
  payload: GroupDigestPushPayload,
  target: PushTarget,
  now: number,
  digest: Badged<GroupDigestPushContent>,
): ExpoMessage {
  return {
    to: target.expo_token,
    ...renderPush(target.locale, {
      kind: "group_digest",
      groupName: digest.groupName,
      count: digest.count,
      preview: digest.preview,
    }),
    ttl: ttlOf(delivery, now),
    channelId: "dm",
    collapseId: payload.groupId,
    tag: payload.groupId,
    threadId: payload.groupId,
    ...(digest.badge === null ? {} : { badge: digest.badge }),
    sound: "default",
    priority: "high",
    data: {
      v: 1,
      kind: payload.kind,
      u: delivery.user_id,
      groupId: payload.groupId,
      channelId: digest.channelId,
      seq: digest.seq,
      intentId: delivery.intent_id,
    },
  };
}

/**
 * 已读同步的两条消息（每台设备）：iOS badge-only（系统直接改角标、不出通知）+ 静默 data-only（App 后台 task 按会话撤
 * 已显示的通知并设角标）。
 */
export function readSyncMessages(
  device: { device_id: string; expo_token: string; platform: "ios" | "android" },
  userId: string,
  read: unknown,
  badge: number,
): ExpoMessage[] {
  return [
    ...(device.platform === "ios"
      ? [{ to: device.expo_token, badge, ttl: 60, collapseId: `badge:${device.device_id}` }]
      : []),
    {
      to: device.expo_token,
      contentAvailable: true,
      priority: "normal",
      ttl: 60,
      data: { v: 1, kind: "dm_read", u: userId, c: read, badge },
    },
  ];
}
