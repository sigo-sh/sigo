import { DESKTOP_APPROVAL_DEEP_LINK_TARGET } from "@sigla/execution-target/shell";
import { isNotificationCoin } from "@sigla/shared-kernel";
import { isGroupChannelId, isGroupId } from "@sigla/social/shell";
import {
  CONNECTION_DEEP_LINK_TARGET,
  DELEGATION_DEEP_LINK_TARGET,
} from "@sigla/trade-execution/shell";

import type { PushSubscriptionRecord } from "./installation";

export interface FillNotice {
  coin: string;
  notificationId: string;
  userId: string;
  expiresAt: number;
}

/**
 * 成交提醒 payload 的白名单投影。只认本机仍持有 fills 订阅、且属于**当前活跃账户**的提醒：
 * 其他本人账户的提醒照常到达系统通知栏，但不在当前账户界面上弹 toast / 跳转，避免串账户。
 */
export function readFillNotice(
  raw: unknown,
  subscriptions: readonly PushSubscriptionRecord[],
  activeWallet: string | undefined,
  now: number,
): FillNotice | null {
  if (activeWallet === undefined || typeof raw !== "object" || raw === null) return null;
  if (
    !("kind" in raw) ||
    raw.kind !== "fills" ||
    !("v" in raw) ||
    raw.v !== 1 ||
    !("u" in raw) ||
    typeof raw.u !== "string" ||
    !("intentId" in raw) ||
    typeof raw.intentId !== "string" ||
    !/^[A-Za-z0-9:_-]{1,128}$/.test(raw.intentId) ||
    !("coin" in raw) ||
    !isNotificationCoin(raw.coin) ||
    !("expiresAt" in raw) ||
    typeof raw.expiresAt !== "number" ||
    !Number.isSafeInteger(raw.expiresAt) ||
    raw.expiresAt <= now ||
    raw.expiresAt > now + 300_000
  )
    return null;
  const userId = raw.u;
  const wallet = activeWallet.toLowerCase();
  if (
    !subscriptions.some(
      (item) => item.kind === "fills" && item.userId === userId && item.walletAddress === wallet,
    )
  )
    return null;
  // 白名单投影：即使 payload 混入价格、数量、方向，也绝不带到页面或 toast。
  return { coin: raw.coin, notificationId: raw.intentId, userId, expiresAt: raw.expiresAt };
}

export interface BotNotice {
  notificationId: string;
  userId: string;
  /** 所有者级系统通知（凭证失效 / 休眠 / purge 预告）没有线程目标：两者同为 null。 */
  botId: string | null;
  messageId: string | null;
  /** 所有者级页面目标：`delegation` = 委托授权将到期，点开进授权卡（SIGLA-1829）；其它值一律不认。 */
  to: typeof DELEGATION_DEEP_LINK_TARGET | null;
  /** 桌面节点动作确认（SIGLA-2253）：点开进手机批准卡的 `requestId`；其它推送为 null。 */
  desktopApproval: string | null;
  /** 连接待重新授权（SIGLA-2393）：点开进该连接详情的连接 id；其它推送为 null。 */
  connection: string | null;
}

const OPAQUE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * bot 推送 payload 的白名单投影（SIGLA-1663）：只取路由要的不透明 ID。属于哪个本机账户、要不要切换由 Bot tab 的
 * 深链处理判（`botDeepLink`），这里不看当前账户——别的账户的推送点开正是要切过去。
 */
export function readBotNotice(raw: unknown): BotNotice | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (
    !("kind" in raw) ||
    raw.kind !== "bot" ||
    !("v" in raw) ||
    raw.v !== 1 ||
    !("u" in raw) ||
    typeof raw.u !== "string" ||
    !OPAQUE_ID.test(raw.u) ||
    !("intentId" in raw) ||
    typeof raw.intentId !== "string" ||
    !/^[A-Za-z0-9:_-]{1,128}$/.test(raw.intentId)
  )
    return null;
  const bot = "bot" in raw ? raw.bot : undefined;
  const m = "m" in raw ? raw.m : undefined;
  const thread =
    typeof bot === "string" && OPAQUE_ID.test(bot) && typeof m === "string" && OPAQUE_ID.test(m);
  if (!thread && (bot !== undefined || m !== undefined)) return null;
  const to =
    "to" in raw && raw.to === DELEGATION_DEEP_LINK_TARGET ? DELEGATION_DEEP_LINK_TARGET : null;
  const r = "r" in raw ? raw.r : undefined;
  const desktopApproval =
    "to" in raw &&
    raw.to === DESKTOP_APPROVAL_DEEP_LINK_TARGET &&
    typeof r === "string" &&
    OPAQUE_ID.test(r)
      ? r
      : null;
  const c = "c" in raw ? raw.c : undefined;
  const connection =
    "to" in raw &&
    raw.to === CONNECTION_DEEP_LINK_TARGET &&
    typeof c === "string" &&
    /^[0-9a-f-]{36}$/.test(c)
      ? c
      : null;
  return {
    notificationId: raw.intentId,
    userId: raw.u,
    botId: thread ? bot : null,
    messageId: thread ? m : null,
    to,
    desktopApproval,
    connection,
  };
}

export interface SignNotice {
  notificationId: string;
  userId: string;
  requestId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 手机待签请求推送（ADR-0207 §2）的白名单投影：只取不透明 ID。点开落到收件箱（按当前账户的会话拉取），
 * 不在这里判账户——别的账户的请求在收件箱里拉不到，切过去再看即可。
 */
export function readSignNotice(raw: unknown): SignNotice | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (
    !("kind" in raw) ||
    raw.kind !== "sign" ||
    !("v" in raw) ||
    raw.v !== 1 ||
    !("u" in raw) ||
    typeof raw.u !== "string" ||
    !OPAQUE_ID.test(raw.u) ||
    !("requestId" in raw) ||
    typeof raw.requestId !== "string" ||
    !UUID.test(raw.requestId) ||
    !("intentId" in raw) ||
    typeof raw.intentId !== "string" ||
    !/^[A-Za-z0-9:_-]{1,128}$/.test(raw.intentId)
  )
    return null;
  return { notificationId: raw.intentId, userId: raw.u, requestId: raw.requestId };
}

export interface DmNotice {
  kind: "dm" | "dm_request";
  notificationId: string;
  userId: string;
  conversationId: string;
  /** 对方 user_id：点开直接进这条私信（`/messages/[userId]`）。 */
  peerId: string | null;
}

/** 私信会话 ID 的形状（`dm_` + base32 小写）：别的值一律不认。 */
const CONVERSATION_ID = /^dm_[a-z2-7]{1,60}$/;

/**
 * 私信推送（SIGLA-2143）payload 的白名单投影：只取路由用的不透明 ID。正文只在系统通知的 title / body 里，
 * data 里从不带；属于哪个本机账户由点击处理判（别的账户的私信点开先切账户）。
 */
export function readDmNotice(raw: unknown): DmNotice | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (
    !("kind" in raw) ||
    (raw.kind !== "dm" && raw.kind !== "dm_request") ||
    !("v" in raw) ||
    raw.v !== 1 ||
    !("u" in raw) ||
    typeof raw.u !== "string" ||
    !OPAQUE_ID.test(raw.u) ||
    !("conversationId" in raw) ||
    typeof raw.conversationId !== "string" ||
    !CONVERSATION_ID.test(raw.conversationId) ||
    !("intentId" in raw) ||
    typeof raw.intentId !== "string" ||
    !/^[A-Za-z0-9:_-]{1,128}$/.test(raw.intentId)
  )
    return null;
  const peer = "peer" in raw && typeof raw.peer === "string" && OPAQUE_ID.test(raw.peer);
  return {
    kind: raw.kind,
    notificationId: raw.intentId,
    userId: raw.u,
    conversationId: raw.conversationId,
    peerId: peer ? (raw as { peer: string }).peer : null,
  };
}

export interface GroupNotice {
  kind: "group_mention" | "group_reply" | "group_digest";
  notificationId: string;
  userId: string;
  groupId: string;
  channelId: string;
  /** 被 @ / 被回复的那条消息的序号：点开直达它。 */
  seq: number;
}

/**
 * 群提及 / 回复推送（SIGLA-2293，PRD §F）payload 的白名单投影：只取路由用的不透明 ID 与 seq。
 * 正文只在系统通知的 title / body 里，data 里从不带。
 */
export function readGroupNotice(raw: unknown): GroupNotice | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (
    (value["kind"] !== "group_mention" &&
      value["kind"] !== "group_reply" &&
      value["kind"] !== "group_digest") ||
    value["v"] !== 1 ||
    typeof value["u"] !== "string" ||
    !OPAQUE_ID.test(value["u"]) ||
    typeof value["groupId"] !== "string" ||
    !isGroupId(value["groupId"]) ||
    typeof value["channelId"] !== "string" ||
    !isGroupChannelId(value["channelId"]) ||
    typeof value["seq"] !== "number" ||
    !Number.isSafeInteger(value["seq"]) ||
    value["seq"] < 1 ||
    typeof value["intentId"] !== "string" ||
    !/^[A-Za-z0-9:_-]{1,128}$/.test(value["intentId"])
  )
    return null;
  return {
    kind: value["kind"],
    notificationId: value["intentId"],
    userId: value["u"],
    groupId: value["groupId"],
    channelId: value["channelId"],
    seq: value["seq"],
  };
}

export interface DmReadSync {
  userId: string;
  /** 已在别的设备读过的会话：撤掉它们在本机已显示的通知。 */
  conversationIds: readonly string[];
  /** 服务端算的私信角标（本设备各账户之和）。 */
  badge: number;
}

/** 已读同步（静默推送）的白名单投影：会话 ID 逐个校验形状，最多 30 个。 */
export function readDmReadSync(raw: unknown): DmReadSync | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (
    !("kind" in raw) ||
    raw.kind !== "dm_read" ||
    !("v" in raw) ||
    raw.v !== 1 ||
    !("u" in raw) ||
    typeof raw.u !== "string" ||
    !OPAQUE_ID.test(raw.u) ||
    !("c" in raw) ||
    !Array.isArray(raw.c) ||
    raw.c.length > 30 ||
    !raw.c.every((item) => typeof item === "string" && CONVERSATION_ID.test(item)) ||
    !("badge" in raw) ||
    typeof raw.badge !== "number" ||
    !Number.isSafeInteger(raw.badge) ||
    raw.badge < 0
  )
    return null;
  return { userId: raw.u, conversationIds: raw.c as string[], badge: raw.badge };
}
