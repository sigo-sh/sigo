// 投递状态机（ADR-0330 §1）：意图受理（按 `intentId` 去重落库）→ 逐设备占位 → 外部提交（Expo）→ 回执。
// 私信 / 群推送到点回查收件箱、现取名字与预览（正文不进 Queue、不落库）；已读同步给其他设备发 badge-only + 静默推送。
import {
  DmReadSyncMessageSchema,
  PushIntentSchema,
  type DmReadSyncMessage,
  type PushIntent,
} from "../contract/pushIntents";
import {
  isConversationalPushKind,
  isoAt,
  pushKindRegistry,
  type PushKindRegistry,
} from "../domain/pushKinds";
import {
  isConversationPayload,
  pushMessageFor,
  readSyncMessages,
  storedPayload,
  withBadge,
  type ConversationContent,
  type ConversationPayload,
  type PushDelivery,
  type StoredPayload,
} from "../domain/pushMessages";
import type { PushTarget } from "../domain/subscriptions";
import type {
  ConversationPushSource,
  ExpoPushGateway,
  FillStreamControl,
  NotificationFeatures,
  NotificationStore,
  NotificationUsers,
} from "./ports";
import type { Subscriptions } from "./subscriptions";

const RESUME_AFTER_MS = 60_000;
const RECEIPT_AFTER_MS = 15 * 60_000;
const RECEIPT_RETENTION_MS = 86_400_000;
const DELIVERY_RETENTION_MS = 7 * 86_400_000;
const DISABLED_DEVICE_RETENTION_MS = 30 * 86_400_000;

/** 发送者已注销 / 资料读不到时的名字：产品名不翻译。 */
const FALLBACK_SENDER = "Sigla";

export interface DeliveryDeps {
  readonly features: NotificationFeatures;
  readonly store: () => NotificationStore;
  readonly users: NotificationUsers;
  /** 收件箱 / 社交库没绑 = null：会话型推送一律回查失败（不发）。 */
  readonly conversations: ConversationPushSource | null;
  readonly expo: ExpoPushGateway;
  readonly subscriptions: Subscriptions;
  readonly fillStream: FillStreamControl | null;
  readonly log: (event: string, fields?: Record<string, unknown>) => void;
}

export type DeliveryOutcome = "ack" | "retry";

/**
 * Queue 消费端拆信封（ADR-0330 §2）：生产方一律经 DO outbox 投 `{ id, topic, payload, trace }`，意图在 payload 里；
 * 不是信封 → 丢弃（SIG-131 起新车道不再收裸意图）。壳传 `@sigla/durable-work` 的 `parseOutboxEnvelope`；过渡期的旧单队列
 * 由壳换成「信封或整条当载荷」的解析（SIG-52 review #3）。
 */
export type EnvelopeParser = (body: unknown) => { readonly payload: unknown } | null;

/** 一次消费失败（ADR-0317 §5）：只有种类、错误类与投递次数，不带意图正文、不带错误消息。 */
export interface ConsumerFailure {
  readonly event: "push_consumer_failed" | "dm_read_sync_failed";
  /** 推送意图的种类；已读同步没有种类。 */
  readonly kind: string | null;
  readonly errorClass: string;
  /** 这条 Queue 消息的第几次投递（`message.attempts`，从 1 起）。 */
  readonly attempts: number;
}

export interface BatchHooks {
  /** 消费失败时回调（壳据投递次数决定要不要上报，如第 5 次起上报 Sentry）。 */
  readonly onConsumerFailure?: (failure: ConsumerFailure) => void;
}

function errorClassOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

export function createDelivery(deps: DeliveryDeps) {
  const { features, users, expo } = deps;

  /** 意图落库即去重：同 `intentId` 第二次进来什么都不改（Queue 重投 / 生产方重试撞同一个键）。 */
  async function accept(intent: PushIntent, now: number): Promise<void> {
    await deps.store().acceptDelivery({
      intent_id: intent.intentId,
      user_id: intent.userId,
      kind: intent.kind,
      payload_json: JSON.stringify(storedPayload(intent)),
      expires_at: isoAt(Date.parse(intent.expiresAt)),
      created_at: isoAt(now),
    });
  }

  function loginActive(
    userId: string,
    target: Pick<PushTarget, "installation_id" | "login_device_id" | "login_generation">,
  ): Promise<boolean> {
    return users.loginCurrent(
      userId,
      target.installation_id,
      target.login_device_id,
      target.login_generation,
    );
  }

  /** 推送标题的发送者名：展示名 > @用户名（同两壳列表）；已注销 / 读不到 = 产品名。 */
  async function senderName(userId: string | null): Promise<string> {
    const card = userId === null ? null : await users.publicCard(userId);
    if (card === null || card.deactivated) return FALLBACK_SENDER;
    return card.displayName ?? (card.username === null ? FALLBACK_SENDER : `@${card.username}`);
  }

  /**
   * 回查收件箱：读过 / 静音 / 隐藏 / 有更新的消息 / 分区变了 → null（取消，不发）。消息请求恒不带预览（陌生人的正文不上锁屏）；
   * 其余按收件人的「推送预览」设置。
   */
  async function resolveConversation(
    userId: string,
    payload: ConversationPayload,
  ): Promise<ConversationContent | null> {
    const source = deps.conversations;
    if (source === null) return null;
    switch (payload.kind) {
      case "dm":
      case "dm_request": {
        const target = await source.dmPushTarget(userId, {
          conversationId: payload.conversationId,
          seq: payload.seq,
          kind: payload.kind,
        });
        if (target === null) return null;
        const name = await senderName(target.peerId);
        const showPreview = payload.kind === "dm" && (await source.pushPreviewEnabled(userId));
        return {
          kind: "dm",
          content: {
            senderName: name,
            preview: showPreview ? target.preview : null,
            peerId: target.peerId,
          },
        };
      }
      case "group_mention":
      case "group_reply": {
        const target = await source.groupPushTarget(userId, {
          groupId: payload.groupId,
          messageId: payload.messageId,
        });
        if (target === null) return null;
        const name = await senderName(target.mention.senderId);
        const showPreview = await source.pushPreviewEnabled(userId);
        return {
          kind: "group",
          content: {
            groupName: target.groupName,
            senderName: name,
            preview: showPreview ? target.mention.preview : null,
            channelId: target.mention.channelId,
            seq: target.mention.seq,
          },
        };
      }
      case "group_digest": {
        const target = await source.groupDigestPushTarget(userId, {
          groupId: payload.groupId,
          messageId: payload.messageId,
        });
        if (target === null) return null;
        const showPreview = await source.pushPreviewEnabled(userId);
        return {
          kind: "digest",
          content: {
            groupName: target.groupName,
            count: target.digest.count,
            preview: showPreview ? target.digest.preview : null,
            channelId: target.digest.channelId,
            seq: target.digest.seq,
          },
        };
      }
    }
  }

  /**
   * 一台设备的 App 角标 = 这台设备上有 dm / 群提及订阅的各账户的角标之和（多账户求和，SIGLA-2143）。`cache` 是本批次内的按用户缓存。
   */
  async function deviceBadge(
    deviceId: string,
    cache: Map<string, Promise<number>>,
  ): Promise<number> {
    const source = deps.conversations;
    if (source === null) return 0;
    let total = 0;
    for (const userId of await deps.store().conversationBadgeUsers(deviceId)) {
      let count = cache.get(userId);
      if (count === undefined) {
        count = source.badgeCount(userId).catch(() => 0);
        cache.set(userId, count);
      }
      total += await count;
    }
    return total;
  }

  /**
   * 桌面节点动作确认的定向投递（SIGLA-2261）：只投这台电脑的审批手机——按会话找登录设备，再找这些登录设备在本账户名下的推送订阅
   *（任意种类，不看 Bot 通知开关）。一台手机可能开了多种推送：每台推送设备只投一次（取最新登录代次那条订阅）。
   */
  async function approvalTargets(
    userId: string,
    sessions: readonly string[],
  ): Promise<PushTarget[]> {
    if (sessions.length === 0) return [];
    const loginDevices = await users.sessionLoginDevices(userId, sessions);
    if (loginDevices.length === 0) return [];
    const byDevice = new Map<string, PushTarget>();
    for (const row of await deps.store().loginDeviceTargets(userId, loginDevices))
      if (!byDevice.has(row.device_id)) byDevice.set(row.device_id, row);
    return [...byDevice.values()];
  }

  /**
   * 给该账户本种类的每台活跃设备逐台发一次。每台设备先占 ticket 再调 Expo：重复投递 / 并发消费只有一个能占到；
   * 崩溃或结果不明的那台不重发（宁缺不重）。并发消费同一意图时，一台都没占到的那份不收尾（不记 `failed`），
   * 由占到 ticket 的那份记终态——否则先收尾的空手消费会把投递记成失败、挡住另一份的重试（SIG-131）。占完全部设备后崩溃
   * 留下的 pending 由 cron 补投到 `expiresAt` 记 `expired`。
   */
  async function deliver(intentId: string, now: number): Promise<DeliveryOutcome> {
    if (!features.enabled) return "ack";
    const store = deps.store();
    const delivery = await store.pendingDelivery(intentId);
    if (!delivery) return "ack";
    const at = isoAt(now);
    if (delivery.expires_at <= at) {
      await store.finishDelivery(intentId, "expired", at);
      return "ack";
    }
    const payload = JSON.parse(delivery.payload_json) as StoredPayload;
    const conversational = isConversationPayload(payload);
    // 会话型到点回查：期间任一设备读过 / 静音 / 有更新的消息 → 取消（记 expired：不再相关，与过期同一终态）。
    let resolved: ConversationContent | null = null;
    if (isConversationPayload(payload)) {
      resolved = await resolveConversation(delivery.user_id, payload);
      if (resolved === null) {
        await store.finishDelivery(intentId, "expired", at);
        return "ack";
      }
    }
    const badges = new Map<string, Promise<number>>();
    const occurredAt = payload.kind === "fills" ? payload.occurredAt : null;
    // 动作确认带了审批手机会话（SIGLA-2261）：只投这些手机；老意图没带就按 Bot 通知订阅投（灰度期）。
    const approverSessions =
      payload.kind === "bot" && payload.template.key === "desktop_confirmation"
        ? (payload.template.sessions ?? null)
        : null;
    const targets =
      approverSessions !== null
        ? await approvalTargets(delivery.user_id, approverSessions)
        : // fills 不补开通之前的成交；其余意图发给投递时仍有效的订阅。
          await store.subscriptionTargets(delivery.user_id, delivery.kind, occurredAt);
    let retry = false;
    let accepted = targets.length === 0;
    let claimed = false;
    let contended = false;
    for (const target of targets) {
      if (!(await loginActive(delivery.user_id, target))) continue;
      if (!(await store.claimTicket(intentId, target.device_id))) {
        contended = true;
        continue;
      }
      claimed = true;
      const badge = conversational ? await deviceBadge(target.device_id, badges) : null;
      const result = await expo.send(
        pushMessageFor(
          delivery,
          payload,
          target,
          now,
          resolved === null ? null : withBadge(resolved, badge),
        ),
      );
      if (result.kind === "accepted") {
        accepted = true;
        await store.recordTicket(intentId, target.device_id, result.ticket);
      } else if (result.kind === "retry") {
        retry = true;
        await store.releaseTicket(intentId, target.device_id);
      } else {
        const reason = result.kind === "invalid-token" ? "DeviceNotRegistered" : result.kind;
        await store.failTicket(intentId, target.device_id, reason, at);
        if (result.kind === "invalid-token")
          await store.disableDeviceToken(target.device_id, target.expo_token, at);
        deps.log("push_send", { intentId, result: result.kind });
      }
    }
    if (retry) {
      await store.touchDelivery(intentId, at);
      return "retry";
    }
    if (contended && !claimed) return "ack";
    await store.finishDelivery(intentId, accepted ? "sent" : "failed", at);
    return "ack";
  }

  /** Expo 回执：ticket 受理 ≠ 送达，回执才说明 APNs / FCM 的结论；`DeviceNotRegistered` 停用该设备。 */
  async function collectReceipts(now: number): Promise<void> {
    const store = deps.store();
    const rows = await store.pendingReceipts(isoAt(now - RECEIPT_AFTER_MS), 300);
    if (rows.length === 0) return;
    const receipts = await expo.receipts(rows.map((row) => row.expo_ticket_id));
    const at = isoAt(now);
    for (const row of rows) {
      const receipt = receipts[row.expo_ticket_id];
      // Expo 回执保留 24 小时；超过一天仍没有就不再查。
      if (!receipt && Date.parse(row.attempted_at) > now - RECEIPT_RETENTION_MS) continue;
      const error =
        receipt?.status === "ok" ? null : (receipt?.details?.error ?? "receipt_missing");
      await store.recordReceipt(row.intent_id, row.device_id, error, at);
      if (error === "DeviceNotRegistered")
        // 发送之后换过 token 的设备不受旧回执影响。
        await store.disableDeviceSince(row.device_id, row.attempted_at, at);
      if (error !== null) deps.log("push_receipt", { intentId: row.intent_id, error });
    }
  }

  /**
   * cron 维护：补投卡住的意图（消费者在投递途中崩溃或 Queue 重试用尽；已占设备不重发）、查回执、按保留期清理。
   * 调用方只在推送栈开关开着且库已绑定时调。
   */
  async function maintain(now: number): Promise<void> {
    const store = deps.store();
    try {
      if (features.fills) await deps.fillStream?.sync();
      if (features.enabled) {
        for (const intentId of await store.stuckDeliveries(isoAt(now - RESUME_AFTER_MS), 100))
          await deliver(intentId, now);
        // 回执查询失败不挡清理；下一轮再查。
        await collectReceipts(now).catch(() => {
          deps.log("push_receipts_failed");
        });
      }
    } finally {
      await store.purge({
        deliveriesBefore: isoAt(now - DELIVERY_RETENTION_MS),
        revokedBefore: isoAt(now - DELIVERY_RETENTION_MS),
        disabledBefore: isoAt(now - DISABLED_DEVICE_RETENTION_MS),
      });
    }
  }

  /**
   * 已读同步到点（每用户 30 秒尾部合并）：取走读过的会话，给每台有 dm 订阅的设备发 badge-only + 静默 data-only。
   * 尽力而为（APNs 限流 / 强杀丢弃），App 回前台再全量对账。不落投递记录、不查回执。
   */
  async function deliverReadSync(message: DmReadSyncMessage): Promise<void> {
    const source = deps.conversations;
    if (!features.conversations || source === null) return;
    const read = await source.takeReadSync(message.userId);
    if (read.length === 0) return;
    const badges = new Map<string, Promise<number>>();
    for (const device of await deps.store().dmDevices(message.userId)) {
      if (!(await loginActive(message.userId, device))) continue;
      const badge = await deviceBadge(device.device_id, badges);
      for (const expoMessage of readSyncMessages(device, message.userId, read, badge)) {
        const result = await expo.send(expoMessage);
        if (result.kind !== "accepted") deps.log("dm_read_sync_send", { result: result.kind });
      }
    }
  }

  /** 一个 Queue 批次一份上下文：`push_kinds` 每批只读一次，且只在推送栈开着时读。 */
  function batch(parseEnvelope: EnvelopeParser, hooks: BatchHooks = {}) {
    const kinds: PushKindRegistry | null = features.enabled
      ? pushKindRegistry(() => deps.store().registeredKinds())
      : null;
    /** 一条 Queue 消息 → ack / retry（壳把 retry 映射成带退避的 `message.retry`）。 */
    return async function handle(
      body: unknown,
      now: () => number,
      attempts = 1,
    ): Promise<DeliveryOutcome> {
      const envelope = parseEnvelope(body);
      if (envelope === null) {
        deps.log("push_intent_rejected");
        return "ack";
      }
      const readSync = DmReadSyncMessageSchema.safeParse(envelope.payload);
      if (readSync.success) {
        try {
          await deliverReadSync(readSync.data);
        } catch (error) {
          // 尽力而为：不重试（待同步行已被取走，重试也没有内容），App 回前台再对账。
          const failure: ConsumerFailure = {
            event: "dm_read_sync_failed",
            kind: null,
            errorClass: errorClassOf(error),
            attempts,
          };
          deps.log(failure.event, { errorClass: failure.errorClass, attempts });
          hooks.onConsumerFailure?.(failure);
        }
        return "ack";
      }
      const parsed = PushIntentSchema.safeParse(envelope.payload);
      if (!parsed.success) {
        deps.log("push_intent_rejected");
        return "ack";
      }
      const intent = parsed.data;
      if (!kinds) return "ack";
      try {
        // 库里没登记的种类（迁移未到位）丢弃：重试也落不了库，只会白占 Queue。
        if (!(await kinds.has(intent.kind))) {
          deps.log("push_kind_unregistered", { kind: intent.kind });
          return "ack";
        }
        const at = now();
        // 会话型：没有任何设备开着这个种类就不落库（每条私信都会排意图，绝大多数收件人可能不在手机上订阅）。
        if (
          isConversationalPushKind(intent.kind) &&
          !(await deps.subscriptions.hasConversationSubscription(intent.userId, intent.kind))
        )
          return "ack";
        await accept(intent, at);
        return await deliver(intent.intentId, at);
      } catch (error) {
        // 已占设备的外部提交结果不明时不会重发；其余设备留给重试 / scheduled 补投。
        const failure: ConsumerFailure = {
          event: "push_consumer_failed",
          kind: intent.kind,
          errorClass: errorClassOf(error),
          attempts,
        };
        deps.log(failure.event, {
          errorClass: failure.errorClass,
          intentId: intent.intentId,
          attempts,
        });
        hooks.onConsumerFailure?.(failure);
        return "retry";
      }
    };
  }

  return { accept, deliver, collectReceipts, maintain, deliverReadSync, batch };
}
export type Delivery = ReturnType<typeof createDelivery>;

export type { PushDelivery };
