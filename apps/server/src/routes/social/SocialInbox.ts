import { DurableObject } from "cloudflare:workers";

import { enqueue, nextOutboxDueAt, runAlarm } from "@sigla/durable-work";
import type { DmReadSyncMessage } from "@sigla/notifications/contract";
import { currentTraceCarrierOrNull } from "@sigla/observability/cloudflare";
import {
  INBOX_DELTA_FRAME,
  INBOX_RPC_RESULT_FRAME,
  inboxClientFrameSchema,
} from "@sigla/social/contract";
import {
  applyGroupDigest,
  applyGroupInvitation,
  applyGroupMembership,
  applyGroupMention,
  applyInboxUpdate,
  consumeDailyQuota,
  createD1BlockRepository,
  DM_PUSH_DELAY_SECONDS,
  DM_REQUEST_QUOTA_COUNTER,
  dmPushStillDue,
  GROUP_MUTE_DURATIONS,
  groupDigestPushTarget,
  GroupInboxActionError,
  groupInboxBadgeCount,
  groupInboxEntries,
  groupMentionPushTarget,
  INBOX_SCHEMA_MIGRATIONS,
  InboxActionError,
  inboxBadgeCount,
  inboxEntries,
  joinedGroupRefs,
  markGroupChannelRead,
  markInboxReadSyncQueued,
  migrateChannelSchema,
  noteInboxRead,
  planDmPush,
  planInboxSync,
  readAdvanced,
  readInboxEntry,
  removeGroupInvitation,
  setGroupMuted,
  setGroupNotify,
  setGroupPinned,
  setInboxHidden,
  setInboxMuted,
  setInboxPinned,
  takeInboxReadSync,
  type ConversationInboxUpdate,
  type DmPushKind,
  type GroupDigestDelivery,
  type GroupInboxEntryFrame,
  type GroupInboxEntryView,
  type GroupInboxInvitation,
  type GroupInboxMembershipUpdate,
  type GroupInboxMentionView,
  type GroupMentionDelivery,
  type GroupMuteDuration,
  type GroupRole,
  type InboxDeltaFrame,
  type InboxEntryView,
  type InboxRpcError,
  type InboxRpcResult,
} from "@sigla/social/server";

import type { Env } from "../../bindings";
import { drainPushOutbox, pushOutboxSinks, SOCIAL_PUSH_TOPIC } from "../../platform/outboxSinks";
import { BEARER_WS_PROTOCOL, closeReplyCode } from "../users/socketProtocol";
import {
  dmPushIntent,
  groupDigestPushIntent,
  groupMentionPushIntent,
  type InboxPushPayload,
} from "./inboxPushIntents";
import { CHANNEL_USER_HEADER, parseClientFrame, sendFrame } from "./socialSocket";

/** 推送延迟：outbox 行的首次到期 = 入表时刻 + 10 秒（到点由 alarm 投进 social 车道）。 */
const DM_PUSH_DELAY_MS = DM_PUSH_DELAY_SECONDS * 1000;
/** alarm 兜底间隔：投 outbox 抛错时一分钟后重来（ADR-0330 §2「先排后干」）。 */
const INBOX_ALARM_FALLBACK_MS = 60_000;

/**
 * 客户端帧按契约（`@sigla/social/contract` 的 `inboxClientFrameSchema`）严格解析：方法外 / 入参形状不对 → 带得出请求号就回
 * `BAD_REQUEST`，否则丢掉。业务校验（长度、时限、权限）仍在 DO 的用例里。
 */
function conversationIdOf(params: unknown): string | null {
  if (typeof params !== "object" || params === null) return null;
  const conversationId = (params as { conversationId?: unknown }).conversationId;
  return typeof conversationId === "string" &&
    conversationId.length > 0 &&
    conversationId.length <= 128
    ? conversationId
    : null;
}

function groupIdOf(params: unknown): string | null {
  if (typeof params !== "object" || params === null) return null;
  const groupId = (params as { groupId?: unknown }).groupId;
  return typeof groupId === "string" && groupId.length > 0 && groupId.length <= 128
    ? groupId
    : null;
}

/**
 * 每用户一个的会话列表投影（ADR-0252 §14，SIGLA-2134）：DO 名 = user_id。
 *
 * 会话 DO 经 outbox 投来行快照（`applyConversationUpdate`，按 (会话, version) 幂等），这里维护每会话一行与按用户有序的
 * 事件日志（rev），推给在线的收件箱 WS。客户端带 rev 游标续传；超出保留即全量重建。行都可由会话 DO 重建，权威不在这里。
 */
export class SocialInbox extends DurableObject<Env> {
  /**
   * 每会话最近一次排推送的时刻（10 秒节流窗口）。只在内存：DO 被驱逐后丢了 = 最多多排一条，
   * 同会话的可见推送靠 collapseId / tag 替换，不会叠出两条。
   */
  private readonly pushPlannedAt = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    migrateChannelSchema(ctx.storage, INBOX_SCHEMA_MIGRATIONS, () => new Date());
  }

  /**
   * 会话 DO 的投递入口（经 fan-out outbox）。返回是否真的改了行（重复 / 乱序 = false，仍算投递成功）。
   *
   * 推送决策也从这里出（ADR-0252 §13 / §14，SIGLA-2143）：对方的新消息的推送意图与落行同一事务入 outbox（ADR-0330 §3，
   * SIG-131），首次到期 = 10 秒后——更新没生效（重复 / 乱序）就不入队，不会「已落库未推送」也不会「推了没落库」。
   * 每会话 10 秒内只排一条：到点推的是当时最新的那条（取最新预览，见 dmPushStillDue）。
   * 已读位置前进则排一次跨设备同步（撤其他设备上的通知 + 校准角标）。
   */
  async applyConversationUpdate(
    update: ConversationInboxUpdate,
  ): Promise<{ readonly applied: boolean }> {
    const nowMs = Date.now();
    const ownerId = this.ctx.id.name;
    const previous = readInboxEntry(this.ctx.storage, update.conversationId);
    const push = ownerId === undefined ? null : planDmPush(previous, update, ownerId, nowMs);
    const lastPlanned = this.pushPlannedAt.get(update.conversationId);
    const throttled = lastPlanned !== undefined && nowMs - lastPlanned < DM_PUSH_DELAY_MS;
    const intent =
      push !== null && ownerId !== undefined && !throttled && this.pushEnabled()
        ? dmPushIntent(ownerId, update.conversationId, push, nowMs)
        : null;
    const applied = this.ctx.storage.transactionSync(() => {
      const result = applyInboxUpdate(this.ctx.storage, update, nowMs);
      if (result !== null && intent !== null) this.enqueuePush(intent, nowMs, DM_PUSH_DELAY_MS);
      return result;
    });
    if (applied === null) return { applied: false };
    if (intent !== null) {
      this.pushPlannedAt.set(update.conversationId, nowMs);
      await this.armOutbox();
    }
    // 主行与因待处理上限被折进垃圾格的行都推给在线连接（SIGLA-2138）。
    for (const entry of [applied.entry, ...applied.folded]) this.broadcast(entry);
    if (readAdvanced(previous, update)) await this.scheduleReadSync(update.conversationId, nowMs);
    return { applied: true };
  }

  /**
   * Queue 到点消费私信推送时回查（SIGLA-2143）：仍该发 → 对方 ID 与最新预览（预览开关由调用方按社交设置决定用不用）；
   * 读过 / 静音 / 隐藏 / 有更新的消息 / 分区变了 → null（取消）。
   */
  dmPushTarget(input: {
    readonly conversationId: string;
    readonly seq: number;
    readonly kind: DmPushKind;
  }): { readonly peerId: string | null; readonly preview: string | null } | null {
    const entry = readInboxEntry(this.ctx.storage, input.conversationId);
    if (!dmPushStillDue(entry, input, Date.now())) return null;
    return { peerId: entry.peerId, preview: entry.preview };
  }

  /**
   * 群 DO 的成员关系投递入口（ADR-0281 §3）：加入 / 退出 / 移出 / 角色变更都经 outbox 来到这里，
   * 按 (groupId, version) 幂等。加入时带各频道当时的 head，游标从那里开始。
   */
  applyGroupMembership(update: GroupInboxMembershipUpdate): { readonly applied: boolean } {
    const result = applyGroupMembership(this.ctx.storage, update, Date.now());
    if (result.status === "ignored") return { applied: false };
    if (result.status === "removed") {
      this.broadcastGroups([{ groupId: update.groupId, entry: null, rev: result.rev }]);
      return { applied: true };
    }
    this.broadcastGroups([
      { groupId: result.entry.groupId, entry: result.entry, rev: result.entry.rev },
    ]);
    return { applied: true };
  }

  /**
   * 群 DO 的提及投递入口（ADR-0281 §3，SIGLA-2293，经群 DO 的提及 outbox）：按 (groupId, messageId) 幂等。
   * 推送决策在这里（PRD §F）：本人屏蔽了发送者 → 丢弃（不落库、不计数、不推送）；落库后按通知级别 / 限时静音 / 归档 /
   * 游标判该不该推，该推就把推送意图与落库同一事务入 outbox（首次到期 = 10 秒后，ADR-0330 §3），再广播条目。
   */
  async applyGroupMention(delivery: GroupMentionDelivery): Promise<{ readonly applied: boolean }> {
    const ownerId = this.ctx.id.name;
    if (ownerId === undefined || delivery.senderId === ownerId) return { applied: false };
    if (await this.blocked(ownerId, delivery.senderId)) return { applied: false };
    const nowMs = Date.now();
    const intent = groupMentionPushIntent(ownerId, delivery, nowMs);
    const result = this.ctx.storage.transactionSync(() => {
      const applied = applyGroupMention(this.ctx.storage, delivery, nowMs);
      if (applied.status !== "ignored" && applied.push && this.pushEnabled())
        this.enqueuePush(intent, nowMs, DM_PUSH_DELAY_MS);
      return applied;
    });
    if (result.status === "ignored") return { applied: false };
    if (result.push) await this.armOutbox();
    this.broadcastGroups([
      { groupId: result.entry.groupId, entry: result.entry, rev: result.entry.rev },
    ]);
    return { applied: true };
  }

  /**
   * 群 DO 的邀请投递入口（ADR-0281 §2，SIGLA-2307）：在 Requests 分区建 / 更新一行「群邀请」。
   * 不计未读、不推送；接受后由成员关系投影转成正常群条目。
   */
  applyGroupInvitation(invitation: GroupInboxInvitation): { readonly applied: boolean } {
    const result = applyGroupInvitation(this.ctx.storage, invitation, Date.now());
    if (result.status === "ignored") return { applied: false };
    this.broadcastGroups([
      { groupId: result.entry.groupId, entry: result.entry, rev: result.entry.rev },
    ]);
    return { applied: true };
  }

  /** 拒绝 / 撤回后删掉 Requests 里的邀请行（幂等）。 */
  removeGroupInvitation(groupId: string): { readonly removed: boolean } {
    const result = removeGroupInvitation(this.ctx.storage, groupId, Date.now());
    if (result.removed && result.rev !== null)
      this.broadcastGroups([{ groupId, entry: null, rev: result.rev }]);
    return { removed: result.removed };
  }

  /**
   * 私密群 `all` 摘要到达（ADR-0281 §6，SIGLA-2307）：落行 + 广播条目变更；该推就把推送意图与落行同一事务入 outbox，
   * 首次到期 = 10 秒后（投递时回查，读过 / 静音 / 改档就取消）。
   */
  async applyGroupDigest(delivery: GroupDigestDelivery): Promise<{ readonly applied: boolean }> {
    const ownerId = this.ctx.id.name;
    const nowMs = Date.now();
    const intent = ownerId === undefined ? null : groupDigestPushIntent(ownerId, delivery, nowMs);
    const result = this.ctx.storage.transactionSync(() => {
      const applied = applyGroupDigest(this.ctx.storage, delivery, nowMs);
      if (applied.status !== "ignored" && applied.push && intent !== null && this.pushEnabled())
        this.enqueuePush(intent, nowMs, DM_PUSH_DELAY_MS);
      return applied;
    });
    if (result.status === "ignored") return { applied: false };
    if (result.push) await this.armOutbox();
    this.broadcastGroups([
      { groupId: result.entry.groupId, entry: result.entry, rev: result.entry.rev },
    ]);
    return { applied: true };
  }

  /** Queue 到点回查摘要：仍该发 → 群名与条数 / 预览；读过 / 静音 / 改档 / 归档 / 退群 → null。 */
  groupDigestPushTarget(input: { readonly groupId: string; readonly messageId: string }): {
    readonly groupName: string;
    readonly digest: {
      readonly channelId: string;
      readonly seq: number;
      readonly count: number;
      readonly preview: string | null;
    };
  } | null {
    return groupDigestPushTarget(this.ctx.storage, input, Date.now());
  }

  /**
   * Queue 到点消费群推送时回查（PRD §F）：仍该发 → 群名与这条提及（发送者、预览由调用方按推送预览设置决定用不用）；
   * 读过 / 静音 / none / 归档 / 已退群 → null（取消）。
   */
  groupPushTarget(input: { readonly groupId: string; readonly messageId: string }): {
    readonly groupName: string;
    readonly mention: GroupInboxMentionView;
  } | null {
    return groupMentionPushTarget(this.ctx.storage, input, Date.now());
  }

  /** 已加入的群与角色（`GET /inbox/group-heads` 先问它，不信客户端给的群列表，ADR-0281 §5）。 */
  joinedGroups(): readonly { readonly groupId: string; readonly role: GroupRole }[] {
    return joinedGroupRefs(this.ctx.storage);
  }

  /** 当前全部群条目（运维 / 测试读）。 */
  groupEntries(): readonly GroupInboxEntryView[] {
    return groupInboxEntries(this.ctx.storage);
  }

  /**
   * 本账户计入 App 角标的数：私信未读（primary、未静音、未隐藏）+ 群的 @ 数（生效级别不是 none，ADR-0281 §6）。
   * 设备角标 = 设备上各账户之和，由调用方加总。
   */
  badgeCount(): number {
    const nowMs = Date.now();
    return (
      inboxBadgeCount(inboxEntries(this.ctx.storage), nowMs) +
      groupInboxBadgeCount(groupInboxEntries(this.ctx.storage), nowMs)
    );
  }

  /** 已读同步的 Queue 消息到点：取走自上次同步以来读过的会话（取完清空，下一次已读重新排）。 */
  takeReadSync(): readonly string[] {
    return takeInboxReadSync(this.ctx.storage, Date.now());
  }

  /** 取一格当天的请求额度（ADR-0252 §4 / §14，SIGLA-2138）。到上限返回 allowed = false。 */
  consumeRequestQuota(input: { readonly day: string; readonly limit: number }): {
    readonly allowed: boolean;
    readonly used: number;
  } {
    return consumeDailyQuota(this.ctx.storage, {
      day: input.day,
      counter: DM_REQUEST_QUOTA_COUNTER,
      limit: input.limit,
    });
  }

  /**
   * 屏蔽联动（SIGLA-2141）：把会话从本人列表里隐藏 / 恢复（Worker 在社交库提交后调用）。
   * 行还不存在就什么都不做——新消息到达时会正常出现，不会凭一次屏蔽凭空建行。
   */
  setHidden(conversationId: string, hidden: boolean): { readonly changed: boolean } {
    const entry = setInboxHidden(this.ctx.storage, {
      conversationId,
      hidden,
      nowMs: Date.now(),
    });
    if (entry !== null) this.broadcast(entry);
    return { changed: entry !== null };
  }

  /** 当前全部行（运维 / 测试读）。 */
  entries(): readonly InboxEntryView[] {
    return inboxEntries(this.ctx.storage);
  }

  /**
   * 收件箱 WS（`?rev=` 游标）。先订阅（接受连接、登记到广播集）再快照再回放：DO 单线程且存储同步，
   * 接受与出同步帧之间不会插进别的投递，之后的变更一律走增量帧。
   */
  override fetch(request: Request): Response {
    const userId = request.headers.get(CHANNEL_USER_HEADER);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket" || !userId)
      return Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 });
    if (userId !== this.ctx.id.name) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    const pair = new WebSocketPair();
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    const raw = new URL(request.url).searchParams.get("rev");
    const since = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
    server.send(JSON.stringify(planInboxSync(this.ctx.storage, since)));
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": BEARER_WS_PROTOCOL },
    });
  }

  /**
   * 列表操作（SIGLA-2140）：置顶上限 / 静音时长都在这里判定；清空记录转给会话 DO（清空游标是会话权威）。
   * 结果帧原样带回请求号；改成功的那一行同时广播给本用户所有在线连接（多端一致）。
   */
  override async webSocketMessage(_ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== "string" || data.length > 4_096) return;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const checked = parseClientFrame(inboxClientFrameSchema, raw, {});
    if (!checked.ok) {
      if (checked.id !== null)
        sendFrame(_ws, {
          type: INBOX_RPC_RESULT_FRAME,
          id: checked.id,
          ok: false,
          error: checked.error,
        });
      return;
    }
    const frame = checked.frame;
    const reply = (result: InboxRpcResult) => {
      try {
        _ws.send(JSON.stringify(result));
      } catch {
        // 连接已断：客户端重连后按事件日志补状态。
      }
    };
    const ok = (result: unknown) =>
      reply({ type: INBOX_RPC_RESULT_FRAME, id: frame.id, ok: true, result });
    const fail = (error: InboxRpcError) =>
      reply({ type: INBOX_RPC_RESULT_FRAME, id: frame.id, ok: false, error });
    try {
      if (frame.method === "markGroupRead") {
        const params = (frame.params ?? {}) as {
          groupId?: unknown;
          channelId?: unknown;
          seq?: unknown;
        };
        const groupId = groupIdOf(params);
        const channelId = typeof params.channelId === "string" ? params.channelId : null;
        const seq =
          typeof params.seq === "number" && Number.isInteger(params.seq) ? params.seq : null;
        if (groupId === null || channelId === null || seq === null) return fail("BAD_REQUEST");
        const entry = markGroupChannelRead(
          this.ctx.storage,
          { groupId, channelId, seq },
          Date.now(),
        );
        this.broadcastGroups([{ groupId, entry, rev: entry.rev }]);
        return ok({ entry });
      }
      if (frame.method === "pinGroup" || frame.method === "unpinGroup") {
        const groupId = groupIdOf(frame.params);
        if (groupId === null) return fail("BAD_REQUEST");
        const entry = setGroupPinned(this.ctx.storage, {
          groupId,
          pinned: frame.method === "pinGroup",
          now: new Date().toISOString(),
          nowMs: Date.now(),
        });
        this.broadcastGroups([{ groupId, entry, rev: entry.rev }]);
        return ok({ entry });
      }
      if (frame.method === "groupNotify") {
        const params = (frame.params ?? {}) as { groupId?: unknown; notify?: unknown };
        const groupId = groupIdOf(params);
        const notify = params.notify;
        if (groupId === null || (notify !== "all" && notify !== "mentions" && notify !== "none"))
          return fail("BAD_REQUEST");
        const entry = setGroupNotify(this.ctx.storage, {
          groupId,
          notify,
          nowMs: Date.now(),
        });
        // 「all」订阅镜像是群 DO 按人算 60 秒摘要的前提（ADR-0281 §6）：收件箱是权威，每次设置都写回一次。
        const groups = this.env.SOCIAL_GROUP;
        if (groups !== undefined)
          await groups.getByName(groupId).setAllSubscription({
            userId: this.ctx.id.name ?? "",
            subscribed: notify === "all",
            now: new Date().toISOString(),
          });
        this.broadcastGroups([{ groupId, entry, rev: entry.rev }]);
        return ok({ entry });
      }
      if (frame.method === "muteGroup") {
        const params = (frame.params ?? {}) as { groupId?: unknown; duration?: unknown };
        const groupId = groupIdOf(params);
        const duration = params.duration;
        if (
          groupId === null ||
          (duration !== null && !GROUP_MUTE_DURATIONS.includes(duration as GroupMuteDuration))
        )
          return fail("BAD_REQUEST");
        const entry = setGroupMuted(this.ctx.storage, {
          groupId,
          duration: duration as GroupMuteDuration | null,
          nowMs: Date.now(),
        });
        this.broadcastGroups([{ groupId, entry, rev: entry.rev }]);
        return ok({ entry });
      }
      if (frame.method === "pin" || frame.method === "unpin") {
        const conversationId = conversationIdOf(frame.params);
        if (conversationId === null) return fail("BAD_REQUEST");
        const entry = setInboxPinned(this.ctx.storage, {
          conversationId,
          pinned: frame.method === "pin",
          now: new Date().toISOString(),
          nowMs: Date.now(),
        });
        this.broadcast(entry);
        return ok({ entry });
      }
      if (frame.method === "mute") {
        const params = (frame.params ?? {}) as { conversationId?: unknown; duration?: unknown };
        const conversationId = conversationIdOf(params);
        const duration = params.duration;
        if (
          conversationId === null ||
          (duration !== null && duration !== "1h" && duration !== "8h" && duration !== "forever")
        )
          return fail("BAD_REQUEST");
        const entry = setInboxMuted(this.ctx.storage, {
          conversationId,
          duration,
          nowMs: Date.now(),
        });
        this.broadcast(entry);
        return ok({ entry });
      }
      const conversationId = conversationIdOf(frame.params);
      const conversations = this.env.SOCIAL_DIRECT_CONVERSATION;
      const userId = this.ctx.id.name;
      if (conversationId === null || conversations === undefined || userId === undefined)
        return fail("BAD_REQUEST");
      const cleared = await conversations.getByName(conversationId).clearHistory(userId);
      return ok({ cleared });
    } catch (error) {
      if (error instanceof InboxActionError) return fail(error.code);
      if (error instanceof GroupInboxActionError) return fail(error.code);
      console.error(JSON.stringify({ event: "inbox_rpc_failed", method: frame.method }));
      return fail("INTERNAL_ERROR");
    }
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    ws.close(closeReplyCode(code), "closed");
  }

  /** 本人屏蔽了对方（SOCIAL_DB `user_blocks`）：只在提及到达时读一次，提及本就稀疏。 */
  private async blocked(ownerId: string, senderId: string): Promise<boolean> {
    const db = this.env.SOCIAL_DB;
    if (!db) return false;
    return createD1BlockRepository(db.withSession("first-unconstrained")).has(ownerId, senderId);
  }

  /** 已读同步：记行、记在途、入 outbox 同一事务（首次到期 = 尾部合并窗口到点），alarm 投进 social 车道。 */
  private async scheduleReadSync(conversationId: string, nowMs: number): Promise<void> {
    const userId = this.ctx.id.name;
    if (!this.pushEnabled() || userId === undefined) return;
    const message: DmReadSyncMessage = { v: 1, kind: "dm_read", userId };
    const queued = this.ctx.storage.transactionSync(() => {
      const delaySeconds = noteInboxRead(this.ctx.storage, conversationId, nowMs);
      if (delaySeconds === null) return false;
      markInboxReadSyncQueued(this.ctx.storage, nowMs);
      this.enqueuePush(message, nowMs, delaySeconds * 1000);
      return true;
    });
    if (queued) await this.armOutbox();
  }

  /** social 车道没绑（本地摆设 / 推送关着的 env）就不排推送意图，行为同旧的「Queue 没绑不投」。 */
  private pushEnabled(): boolean {
    return this.env.PUSH_SOCIAL_QUEUE !== undefined;
  }

  /** 🔒 只在收件箱变更的同一 `transactionSync` 里调（ADR-0330 §3）。 */
  private enqueuePush(payload: InboxPushPayload, nowMs: number, delayMs: number): void {
    enqueue(this.ctx.storage.sql, SOCIAL_PUSH_TOPIC, payload, {
      now: nowMs,
      dueAt: nowMs + delayMs,
      trace: currentTraceCarrierOrNull(),
    });
  }

  /** alarm 拨到 outbox 最早到期（只往前拨，不推迟已有的更早一拍）。 */
  private async armOutbox(): Promise<void> {
    const due = nextOutboxDueAt(this.ctx.storage.sql);
    if (due === null) return;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || due < current) await this.ctx.storage.setAlarm(due);
  }

  /** 投推送 outbox：成功删行、失败退避；拨到下一行的到期时刻，没有就撤 alarm。 */
  override async alarm(): Promise<void> {
    await runAlarm(this.ctx.storage, {
      fallbackMs: INBOX_ALARM_FALLBACK_MS,
      tasks: [
        {
          name: "push_outbox",
          run: () => drainPushOutbox(this.ctx.storage.sql, pushOutboxSinks(this.env)),
        },
      ],
    });
  }

  private broadcast(entry: InboxEntryView): void {
    const frame: InboxDeltaFrame = { type: INBOX_DELTA_FRAME, rev: entry.rev, entries: [entry] };
    const payload = JSON.stringify(frame);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {
        // 断开的连接重连时按 rev 续传。
      }
    }
  }

  /** 群条目变更 / 删除帧（ADR-0281 §3）：同一份 rev 日志，多设备经收件箱 WS 同步已读与置顶。 */
  private broadcastGroups(groups: readonly GroupInboxEntryFrame[]): void {
    const rev = Math.max(0, ...groups.map((group) => group.rev));
    const frame: InboxDeltaFrame = { type: INBOX_DELTA_FRAME, rev, entries: [], groups };
    const payload = JSON.stringify(frame);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {
        // 断开的连接重连时按 rev 续传。
      }
    }
  }
}
