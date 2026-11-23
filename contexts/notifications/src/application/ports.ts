// notifications 用例的端口（ADR-0330 §1）。仓储由 infrastructure（NOTIFICATION_DB）或 `/testing`（内存）实现；
// users / social / fills 流由 apps/server 壳经各自的门适配——本 context 不 import 任何生产方。
import type { PushKind } from "../domain/pushKinds";
import type { ExpoMessage, PushDelivery } from "../domain/pushMessages";
import type {
  ConversationDevice,
  PushDevice,
  PushSubscription,
  PushTarget,
} from "../domain/subscriptions";

// —— 推送栈的能力开关（壳按绑定与配置算）——

export interface NotificationFeatures {
  /** 推送栈整体：开关开着 + 库 / Queue / users / Expo 凭据齐全。 */
  readonly enabled: boolean;
  /** fills 另需成交数据源（一条共享 WS 的 NotificationStream，只接 testnet）。 */
  readonly fills: boolean;
  /** 私信 / 群推送另需收件箱 DO 与社交库。 */
  readonly conversations: boolean;
}

// —— NOTIFICATION_DB 仓储 ——

/** 开通一条订阅的写入（设备 upsert + 撤同种旧订阅 + 插新订阅，一个事务）。 */
export interface OpenSubscriptionWrite {
  readonly subscriptionId: string;
  readonly userId: string;
  readonly installationId: string;
  readonly token: string;
  readonly platform: "ios" | "android";
  readonly locale: string;
  readonly kind: PushKind;
  readonly managementHash: string;
  readonly loginDeviceId: string | null;
  readonly loginGeneration: number | null;
  /** 新安装还没有设备行时的占位（不会撞上任何设备 ID）。 */
  readonly currentDeviceId: string;
  readonly at: string;
}

/** 容量 / 唯一约束拒绝：整笔回滚，调用方映射成 409。 */
export type SubscriptionWriteOutcome = "ok" | "capacity" | "conflict";

/** 待查回执的 ticket。 */
export interface PendingReceipt {
  intent_id: string;
  device_id: string;
  expo_ticket_id: string;
  attempted_at: string;
}

export interface NotificationStore {
  /** `push_kinds` 登记表。 */
  registeredKinds(): Promise<readonly string[]>;

  // 订阅与设备
  deviceByInstallation(installationId: string): Promise<PushDevice | null>;
  deviceHasActiveSubscription(deviceId: string): Promise<boolean>;
  /**
   * 同一 Expo token 只属于一个安装。别的设备行占着这个 token 时，只有它已被 Expo 判失效、或它上面的活跃订阅全属于发起方本人，
   * 才允许接管（写入时删掉旧行连同订阅）；否则知道别人 token 的人能删掉对方订阅、把自己的推送投到对方手机。
   */
  tokenClaimable(token: string, deviceId: string, userId: string): Promise<boolean>;
  /** 未失效设备上有活跃 fills 订阅的账户数，以及本账户是否在其中。 */
  fillsUsage(userId: string): Promise<{ total: number; mine: boolean }>;
  openSubscription(write: OpenSubscriptionWrite): Promise<SubscriptionWriteOutcome>;
  subscriptionActiveRow(subscriptionId: string): Promise<boolean>;
  subscription(subscriptionId: string): Promise<PushSubscription | null>;
  revokeSubscription(subscriptionId: string, at: string): Promise<void>;
  /** 换 token（接管 + 清停用标记）/ 同步 locale；作用于订阅所在设备。 */
  updateDevice(input: {
    deviceId: string;
    userId: string;
    token?: string;
    locale?: string;
    at: string;
  }): Promise<SubscriptionWriteOutcome>;
  /** 换发管理凭据：旧哈希仍是当前值才换（并发换发只一个成功）。 */
  rotateCredential(subscriptionId: string, oldHash: string, newHash: string): Promise<boolean>;
  /** 远程退出：结束目标安装上该用户 ≤ 该代次的订阅。 */
  revokeInstallationSubscriptions(input: {
    userId: string;
    installationId: string;
    generation: number;
    at: string;
  }): Promise<void>;
  device(deviceId: string): Promise<{ disabled_at: string | null; installation_id: string } | null>;
  /** 本账户在未失效设备上某种类的活跃订阅数。 */
  countActiveSubscriptions(userId: string, kind: PushKind): Promise<number>;
  /** 活跃 fills 订阅的主人与最早开通时间（未失效设备）。 */
  fillOwners(): Promise<readonly { user_id: string; enabled_at: string }[]>;

  // 投递
  /** 意图落库即去重：同 `intentId` 第二次进来什么都不改。 */
  acceptDelivery(row: Omit<PushDelivery, "status" | "attempted_at">): Promise<void>;
  pendingDelivery(intentId: string): Promise<PushDelivery | null>;
  /** 只改仍是 pending 的那条（并发消费只有一个能终结它）。 */
  finishDelivery(
    intentId: string,
    status: "sent" | "expired" | "failed",
    at: string,
  ): Promise<void>;
  touchDelivery(intentId: string, at: string): Promise<void>;
  /** 该账户本种类的投递目标；`occurredAt` 给了就只要在它之前开通的订阅（fills 不补开通前的成交）。 */
  subscriptionTargets(
    userId: string,
    kind: PushKind,
    occurredAt: string | null,
  ): Promise<readonly PushTarget[]>;
  /** 这些登录设备在本账户名下的推送订阅（任意种类），新代次在前。 */
  loginDeviceTargets(
    userId: string,
    loginDevices: readonly string[],
  ): Promise<readonly PushTarget[]>;
  /** 逐设备占位：占到才可调 Expo（重复投递 / 并发消费只有一个能占到）。 */
  claimTicket(intentId: string, deviceId: string): Promise<boolean>;
  recordTicket(intentId: string, deviceId: string, ticket: string): Promise<void>;
  releaseTicket(intentId: string, deviceId: string): Promise<void>;
  failTicket(intentId: string, deviceId: string, reason: string, at: string): Promise<void>;
  /** Expo 判失效：只停用仍是这个 token 的设备（换过 token 的不受影响）。 */
  disableDeviceToken(deviceId: string, token: string, at: string): Promise<void>;
  pendingReceipts(attemptedBefore: string, limit: number): Promise<readonly PendingReceipt[]>;
  recordReceipt(
    intentId: string,
    deviceId: string,
    error: string | null,
    at: string,
  ): Promise<void>;
  /** 回执说失效：发送之后换过 token（`updated_at` 晚于发送）的设备不停用。 */
  disableDeviceSince(deviceId: string, attemptedAt: string, at: string): Promise<void>;
  stuckDeliveries(createdBefore: string, limit: number): Promise<readonly string[]>;
  purge(input: {
    deliveriesBefore: string;
    revokedBefore: string;
    disabledBefore: string;
  }): Promise<void>;

  // 会话型推送
  /** 这台设备上有 dm / 群提及订阅的账户（角标求和用）。 */
  conversationBadgeUsers(deviceId: string): Promise<readonly string[]>;
  /** 该用户有效 dm 订阅所在的未失效设备。 */
  dmDevices(userId: string): Promise<readonly ConversationDevice[]>;
}

// —— users（Conformist：壳经 `@sigla/users/server` 适配，禁 USER_DB SQL）——

export interface InstallationLogin {
  device_id: string;
  installation_id: string;
  generation: number;
}

export interface PushUserCard {
  readonly displayName: string | null;
  readonly username: string | null;
  readonly deactivated: boolean;
}

export interface NotificationUsers {
  /** 验 users 会话（Bearer）：有效回 `userId` 与会话 id。 */
  verifySession(
    bearer: string,
    now: number,
  ): Promise<{ userId: string; sessionId: string | null } | null>;
  /** 会话所在的登录设备（会话已结束 / 登录设备被撤 = null）。 */
  sessionLogin(userId: string, sessionId: string): Promise<InstallationLogin | null>;
  /** 这台安装上该用户的登录是否仍是开通时那一代（远程退出后失效）。 */
  loginCurrent(
    userId: string,
    installationId: string,
    deviceId: string | null,
    generation: number | null,
  ): Promise<boolean>;
  /** 这些会话（未结束、登录设备未撤）所在的登录设备。 */
  sessionLoginDevices(userId: string, sessionIds: readonly string[]): Promise<readonly string[]>;
  /** 主钱包地址（已删号 = null）。 */
  walletOf(userId: string): Promise<string | null>;
  /** 推送标题要的公开名（已删号 / 读不到 = null）。 */
  publicCard(userId: string): Promise<PushUserCard | null>;
}

// —— social（壳经 `@sigla/social/server` + 收件箱 DO 适配）——

export interface DmPushTarget {
  readonly peerId: string | null;
  readonly preview: string | null;
}
export interface GroupPushTarget {
  readonly groupName: string;
  readonly mention: {
    readonly senderId: string;
    readonly preview: string | null;
    readonly channelId: string;
    readonly seq: number;
  };
}
export interface GroupDigestPushTarget {
  readonly groupName: string;
  readonly digest: {
    readonly count: number;
    readonly preview: string | null;
    readonly channelId: string;
    readonly seq: number;
  };
}

/** 推送文案要的会话数据：到点回查收件箱（读过 / 静音 / 有更新的消息 = null，不发），名字 / 预览那一刻现取。 */
export interface ConversationPushSource {
  dmPushTarget(
    userId: string,
    input: { conversationId: string; seq: number; kind: "dm" | "dm_request" },
  ): Promise<DmPushTarget | null>;
  groupPushTarget(
    userId: string,
    input: { groupId: string; messageId: string },
  ): Promise<GroupPushTarget | null>;
  groupDigestPushTarget(
    userId: string,
    input: { groupId: string; messageId: string },
  ): Promise<GroupDigestPushTarget | null>;
  /** 本人的 App 角标（私信未读 + 群 @ 数）。 */
  badgeCount(userId: string): Promise<number>;
  /** 取走待同步的已读会话（取一次就没了）。 */
  takeReadSync(userId: string): Promise<readonly unknown[]>;
  /** 收件人的「推送预览」开关（没设 = 开）。 */
  pushPreviewEnabled(userId: string): Promise<boolean>;
}

// —— Expo ——

export interface ExpoReceipt {
  status: "ok" | "error";
  id?: string | undefined;
  details?: { error: string } | undefined;
}
export type ExpoSendResult =
  { kind: "accepted"; ticket: string } | { kind: "retry" | "invalid-token" | "failed" | "unknown" };

/** Expo Push 网关：投递用例只经它提交与查回执（`/testing` 有假实现）。 */
export interface ExpoPushGateway {
  send(message: ExpoMessage): Promise<ExpoSendResult>;
  receipts(ids: readonly string[]): Promise<Record<string, ExpoReceipt>>;
}

// —— fills 数据源（NotificationStream DO）——

export interface FillStreamControl {
  /** 订阅集合变了：让数据源重新对齐。 */
  sync(): Promise<void>;
  status(): Promise<{ connection: string; error: string | null }>;
}

export interface NotificationLog {
  warn(event: string, fields?: Record<string, unknown>): void;
}
