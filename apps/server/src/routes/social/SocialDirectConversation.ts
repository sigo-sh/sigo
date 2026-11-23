import { DurableObject } from "cloudflare:workers";

import { drainOutbox, outboxStats, runAlarm } from "@sigla/durable-work";
import {
  CHANNEL_DELTA_FRAME,
  DM_MEMBERS_FRAME,
  DM_READ_FRAME,
  DM_RPC_RESULT_FRAME,
  DM_TYPING_FRAME,
  dmClientFrameSchema,
} from "@sigla/social/contract";
import {
  acceptDirectRequest,
  CHANNEL_PAGE_SIZE,
  CHANNEL_SCHEMA_MIGRATIONS,
  clearDirectHistory,
  completeDmMediaUpload,
  createDmMediaUpload,
  currentChannelSchemaVersion,
  deleteDirectRequest,
  directMemberOf,
  directMembersViewOf,
  discardDmMediaUpload,
  DM_FANOUT_TOPIC,
  DM_TYPING_TTL_MS,
  DmError,
  editDirectMessage,
  findChannelMessageAttachment,
  foldDmMessageForViewer,
  foldDmMessagesForViewer,
  fullTokenBucket,
  isDirectPeerAccepted,
  liveMediaObjectKeys,
  loadOlderChannelMessages,
  markDirectRead,
  markMediaSwept,
  mediaSweepDue,
  messageAttachmentObjectKeys,
  messageContextForOps,
  messageSnapshotForReport,
  migrateChannelSchema,
  moderateDirectMessageForOps,
  nextMediaSweepAt,
  openDirectConversationMember,
  peerReadStateOf,
  perEnvelopeSink,
  planChannelSync,
  reactToDirectMessage,
  readChannelHead,
  releaseAttachmentsBothCleared,
  sendDirectMessage,
  setMemberBlocked,
  setMemberReadReceipts,
  setMemberSuspended,
  SOCIAL_PROJECTION_MAX_ATTEMPTS,
  takeToken,
  unsendDirectMessage,
  type ChannelCursor,
  type ChannelDeltaFrame,
  type ChannelHead,
  type ChannelMessageView,
  type ConversationInboxUpdate,
  type DirectPair,
  type DmCardInput,
  type DmEntryMode,
  type DmEphemeralFrame,
  type DmFanoutPayload,
  type DmMembersFrame,
  type DmOpsMessageAction,
  type DmReadFrame,
  type DmRequestSpamSignal,
  type DmRpcError,
  type DmRpcResult,
  type DmSendMode,
  type DmTypingFrame,
  type TokenBucket,
} from "@sigla/social/server";

import type { Env } from "../../bindings";
import { recordDmFanout, recordDmOutbox, recordDmSend } from "../../platform/socialMetrics";
import { BEARER_WS_PROTOCOL, closeReplyCode } from "../users/socketProtocol";
import {
  CHANNEL_READ_RECEIPTS_HEADER,
  CHANNEL_USER_HEADER,
  parseClientFrame,
  sendFrame,
} from "./socialSocket";

export interface DirectConversationHealth {
  readonly schemaVersion: number;
  readonly head: ChannelHead;
}

/** alarm 的兜底间隔：投递段抛错时一分钟后重来（ADR-0330 §2「先排后干」）。 */
const DM_ALARM_FALLBACK_MS = 60_000;
/** 被屏蔽方的在线连接被服务端主动断开时回的自定义关闭码（对端只会重连并撞上 BLOCKED）。 */
const DM_BLOCKED_CLOSE_CODE = 4403;
/** 运营撤权时断开该用户连接的自定义关闭码。 */
const DM_SUSPENDED_CLOSE_CODE = 4403;

/** 每条连接的休眠 attachment：身份 + 令牌桶（DO 休眠醒来照样续算）+ 正在输入的有效期（不落库）。 */
interface ConnectionAttachment {
  readonly userId: string;
  readonly bucket: TokenBucket;
  readonly typingUntil: number | null;
}

/** 投递一行投影到某成员的收件箱 DO（测试经 `runInDurableObject` 替换以注入故障）。 */
export type InboxDeliverer = (
  recipientId: string,
  update: ConversationInboxUpdate,
) => Promise<void>;

/** `?since=<lastMessageId>.<version>`：客户端本地副本的增量游标（ADR-0235 握手）。 */
function parseSince(raw: string | null): ChannelCursor | null {
  const match = /^([0-9A-HJKMNP-TV-Z]{26})\.(\d{1,15})$/.exec(raw ?? "");
  return match?.[1] && match[2] ? { lastMessageId: match[1], version: Number(match[2]) } : null;
}

/**
 * 客户端帧按契约（`@sigla/social/contract` 的 `dmClientFrameSchema`）严格解析：方法外 / 入参形状不对 → 带得出请求号就回
 * `BAD_REQUEST`，否则丢掉。业务校验（长度、时限、权限）仍在 DO 的用例里。
 */
/**
 * 每会话一个的消息存储（ADR-0235 / ADR-0252）：DO 名 = 会话 ID（私信 = `dm_` + base32(sha256(lo:hi))），只服务私信（ADR-0281 §7：原名 SocialChannel，经 Wrangler `renamed_classes` 改名，存量数据原样保留；群频道走群 DO，不进这个类）。
 *
 * 私信不变量的唯一权威（ADR-0252 §12）：消息、成员状态、已读游标都在这里；发送路径零 D1 读。每次变更与 fan-out outbox
 * 同一 `transactionSync` 写入，alarm 投递到双方的 SocialInbox DO，失败指数退避（§13）。WS 用 Hibernation，每连接令牌桶限流。
 *
 * 迁移在构造函数里同步跑完（同 apps/strategy 的 StrategyOwner）：构造结束前 DO 不接请求；失败即抛，本次不服务。
 */
export class SocialDirectConversation extends DurableObject<Env> {
  protected deliver: InboxDeliverer = async (recipientId, update) => {
    if (!this.env.SOCIAL_INBOX) throw new Error("SOCIAL_INBOX binding missing");
    await this.env.SOCIAL_INBOX.getByName(recipientId).applyConversationUpdate(update);
  };
  /** 每连接令牌桶的时钟（只管桶的回填）：集成测按实例冻结它，验突发额度不随发送快慢变（SIGLA-2321）。 */
  protected bucketNow: () => number = () => Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    migrateChannelSchema(ctx.storage, CHANNEL_SCHEMA_MIGRATIONS, () => new Date());
  }

  health(): DirectConversationHealth {
    return {
      schemaVersion: currentChannelSchemaVersion(this.ctx.storage),
      head: readChannelHead(this.ctx.storage),
    };
  }

  /** 只读：对方是否已接受 viewer（availability 判断已接受的旧会话；不建任何东西）。 */
  peerAccepted(viewerId: string): boolean {
    return isDirectPeerAccepted(this.ctx.storage, viewerId);
  }

  /**
   * 建图片上传票据（SIGLA-2144）：Worker 校验完资源类型后调用，拿 key 写私有 R2。
   * 非成员 / 会话不可写 → null。
   */
  createMediaUpload(input: {
    readonly userId: string;
    readonly mime: "image/jpeg" | "image/png" | "image/webp";
    readonly size: number;
    readonly width: number | null;
    readonly height: number | null;
    readonly now: string;
    readonly nowMs: number;
  }): { readonly token: string; readonly objectKey: string; readonly expiresAt: number } | null {
    try {
      const upload = createDmMediaUpload(this.ctx.storage, {
        conversationId: this.name(),
        ...input,
      });
      // 上传是自然的清扫时机：顺手回收过期票据 / 双方已清空的图片（每小时最多一次）。
      this.ctx.waitUntil(this.sweepOrphanMedia());
      return upload;
    } catch (error) {
      if (error instanceof DmError) return null;
      throw error;
    }
  }

  /** 字节已写进 R2：把票据标完成。返回 false = 票据不属于该成员 / 已过期。 */
  completeMediaUpload(input: {
    readonly userId: string;
    readonly token: string;
    readonly size: number;
    readonly now: string;
    readonly nowMs: number;
  }): boolean {
    return completeDmMediaUpload(this.ctx.storage, input);
  }

  /** 写 R2 失败：清掉票据。 */
  discardMediaUpload(userId: string, token: string): void {
    discardDmMediaUpload(this.ctx.storage, { userId, token });
  }

  /** 媒体读授权（SIGLA-2144）：成员 + 消息上确实有这一张 → 对象坐标；否则 null（Worker 回 404）。 */
  mediaObjectFor(
    userId: string,
    messageId: string,
    position: number,
  ): { readonly objectKey: string; readonly mime: string } | null {
    if (directMemberOf(this.ctx.storage, userId) === null) return null;
    if (!Number.isSafeInteger(position) || position < 0) return null;
    return findChannelMessageAttachment(this.ctx.storage, messageId, position, userId);
  }

  /**
   * 清空记录（SIGLA-2140）：只推本人的清空游标，对方不受影响；有变化就立刻投递收件箱投影。
   * 会话对本人从此只显示清空游标之后的消息；新消息到达时会话重新出现在列表里。
   */
  async clearHistory(userId: string): Promise<boolean> {
    const changed = clearDirectHistory(this.ctx.storage, { userId, nowMs: Date.now() });
    if (!changed) return false;
    // 双方都清到某条之后，这些消息的图片对谁都不再可见：删附件行并删私有桶对象（SIGLA-2147）。
    await this.deleteMediaKeys(releaseAttachmentsBothCleared(this.ctx.storage));
    await this.scheduleDelivery();
    return true;
  }

  /**
   * open 的最后一步：未建按 Worker 的判定幂等建元数据与两名成员，已建按成员状态答（收紧不影响已接受的会话）。
   * 返回发起者的发送模式；null = 不能进入。状态若因此升级（对方后来关注了我），在线连接立刻收到新的成员帧。
   */
  openDirect(input: {
    readonly pair: DirectPair;
    readonly initiatorId: string;
    readonly decision: DmEntryMode;
    readonly hardDenied: boolean;
    readonly readReceipts: { readonly initiator: boolean; readonly recipient: boolean };
    readonly requestSpam: DmRequestSpamSignal | null;
    readonly peerDeactivated?: boolean;
    readonly now: string;
  }): DmSendMode | null {
    const mode = openDirectConversationMember(this.ctx.storage, input);
    if (mode !== null) this.broadcastMembers();
    return mode;
  }

  /**
   * 屏蔽联动（SIGLA-2141）：Worker 在 SOCIAL_DB 提交 blockState 后调用。记本成员方向后，
   * 屏蔽者自己解除不会把对方仍在屏蔽的会话恢复可写；屏蔽那一刻断开被屏蔽方的全部在线连接。
   */
  setBlocked(userId: string, blocked: boolean): boolean {
    const changed = setMemberBlocked(this.ctx.storage, {
      userId,
      blocked,
      now: new Date().toISOString(),
    });
    if (!changed) return false;
    if (blocked) {
      const peerId = peerReadStateOf(this.ctx.storage, userId)?.peerId;
      if (peerId !== undefined) this.disconnectUser(peerId, DM_BLOCKED_CLOSE_CODE);
    }
    return true;
  }

  /**
   * 社交设置改动后把已读回执开关推给这个会话（ADR-0252 §5：改设置对已有会话回溯生效）。
   * 只更新镜像并重算两侧可见性；读位置本身不动。返回是否真的变了。
   */
  setReadReceipts(userId: string, enabled: boolean): boolean {
    const updated = setMemberReadReceipts(this.ctx.storage, userId, enabled);
    if (updated) this.broadcastReadStates();
    return updated;
  }

  /**
   * 运营撤销 / 恢复私信权限（SIGLA-2147）：只记本成员的镜像；撤权那一刻断开他的全部在线连接。
   * D1 的 `social_settings` 仍是权威，Worker 在写库后逐个会话调这里。
   */
  setSuspended(userId: string, suspended: boolean, until: string | null = null): boolean {
    const changed = setMemberSuspended(this.ctx.storage, {
      userId,
      suspended,
      until,
      now: new Date().toISOString(),
    });
    if (changed && suspended) this.disconnectUser(userId, DM_SUSPENDED_CLOSE_CODE);
    return changed;
  }

  /** 举报快照（SIGLA-2147）：成员 + 未撤回消息 → 视图与对象坐标；非成员 / 已撤回 → null。 */
  messageSnapshot(userId: string, messageId: string): ReturnType<typeof messageSnapshotForReport> {
    return messageSnapshotForReport(this.ctx.storage, userId, messageId);
  }

  /** 运营上下文（SIGLA-2147）：被举报消息前后各 radius 条，含墓碑。 */
  messageContext(messageId: string, radius: number) {
    return messageContextForOps(this.ctx.storage, messageId, radius);
  }

  /**
   * 运营处置一条私信消息（SIGLA-2344，ADR-0283 §5）：删除 / 标待审 / 恢复。只改审核状态、不抹正文，
   * 申诉成立时以 `message_release` 恢复。在线连接按各自观看者收到折叠后的这一条。
   */
  async moderateMessage(input: {
    readonly messageId: string;
    readonly action: DmOpsMessageAction;
  }): Promise<{ readonly ok: true; readonly changed: boolean } | { readonly ok: false }> {
    const result = moderateDirectMessageForOps(this.ctx.storage, {
      messageId: input.messageId,
      action: input.action,
      nowMs: Date.now(),
    });
    if (result === null) return { ok: false };
    if (result.changed) {
      this.broadcast([result.message]);
      await this.scheduleDelivery();
    }
    return { ok: true, changed: result.changed };
  }

  override fetch(request: Request): Response {
    const userId = request.headers.get(CHANNEL_USER_HEADER);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket" || !userId)
      return Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 });
    const member = directMemberOf(this.ctx.storage, userId);
    // 非成员与不存在的会话同一个回答，不泄露会话是否存在。
    if (member === null) return Response.json({ error: "CONVERSATION_NOT_FOUND" }, { status: 404 });
    // 运营撤权（SIGLA-2147）：Worker 的新连接门已挡一次，这里再挡镜像还没推到的旧连接。
    if (member.suspendedAt !== null)
      return Response.json({ error: "DM_SUSPENDED" }, { status: 403 });
    const readReceipts = request.headers.get(CHANNEL_READ_RECEIPTS_HEADER);
    if (
      readReceipts !== null &&
      setMemberReadReceipts(this.ctx.storage, userId, readReceipts !== "0")
    )
      this.broadcastReadStates();
    const pair = new WebSocketPair();
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [userId]);
    server.serializeAttachment({
      userId,
      bucket: fullTokenBucket(this.bucketNow()),
      typingUntil: null,
    } satisfies ConnectionAttachment);
    const since = parseSince(new URL(request.url).searchParams.get("since"));
    const sync = planChannelSync(
      this.ctx.storage,
      since,
      member.lastReadSeq,
      member.clearedThroughSeq,
    );
    server.send(
      JSON.stringify({ ...sync, messages: foldDmMessagesForViewer(sync.messages, userId) }),
    );
    this.sendMembers(server, userId);
    this.sendReadState(server, userId);
    this.sendTypingState(server, userId);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": BEARER_WS_PROTOCOL },
    });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== "string" || data.length > 16_384) return;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const checked = parseClientFrame(dmClientFrameSchema, raw, {
      card: "INVALID_CARD",
      attachments: "INVALID_ATTACHMENT",
      body: "INVALID_BODY",
    } as const);
    if (!checked.ok) {
      if (checked.id !== null)
        sendFrame(ws, {
          type: DM_RPC_RESULT_FRAME,
          id: checked.id,
          ok: false,
          error: checked.error,
        });
      return;
    }
    const frame = checked.frame;
    const reply = (result: DmRpcResult) => {
      try {
        ws.send(JSON.stringify(result));
      } catch {
        // 连接已断：客户端重连后按幂等键重发。
      }
    };
    const ok = (result: unknown) =>
      reply({ type: DM_RPC_RESULT_FRAME, id: frame.id, ok: true, result });
    const fail = (error: DmRpcError) =>
      reply({ type: DM_RPC_RESULT_FRAME, id: frame.id, ok: false, error });
    const attachment = ws.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) return fail("NOT_MEMBER");
    const started = Date.now();
    try {
      if (frame.method === "loadOlder") return ok(this.loadOlder(frame.params, attachment.userId));
      if (frame.method === "typing") {
        // 正在输入只住 WS attachment（TTL 30 秒、全量替换），不落库、不扣发送令牌。
        const params = (frame.params ?? {}) as { typing?: unknown };
        const typing = params.typing === true;
        const typingUntil = typing ? started + DM_TYPING_TTL_MS : null;
        ws.serializeAttachment({ ...attachment, typingUntil } satisfies ConnectionAttachment);
        this.broadcastTyping(attachment.userId, typing, typingUntil);
        return ok({});
      }
      if (frame.method === "markRead") {
        // 已读不扣令牌：只前进、没前进不写，客户端每收到一条对方消息就会标一次，别吃掉发送的突发额度。
        const params = (frame.params ?? {}) as { seq?: unknown };
        const advanced = markDirectRead(this.ctx.storage, {
          userId: attachment.userId,
          seq: typeof params.seq === "number" ? params.seq : -1,
          now: new Date(started).toISOString(),
          nowMs: started,
        });
        if (advanced) {
          this.broadcastReadStates();
          await this.scheduleDelivery();
        }
        return ok({});
      }
      if (frame.method === "acceptRequest" || frame.method === "deleteRequest") {
        const input = {
          userId: attachment.userId,
          now: new Date(started).toISOString(),
          nowMs: started,
        };
        if (frame.method === "acceptRequest") {
          acceptDirectRequest(this.ctx.storage, input);
          // 接受后发起者的已读可见性与一条限制都变了：成员帧 + 已读帧一起重发。
          this.broadcastMembers();
          this.broadcastReadStates();
        } else deleteDirectRequest(this.ctx.storage, input);
        await this.scheduleDelivery();
        return ok({});
      }
      // 发送 / 编辑 / 撤回 / 表情都扣令牌（每连接令牌桶，ADR-0252 §12）。
      const taken = takeToken(attachment.bucket, this.bucketNow());
      ws.serializeAttachment({
        ...attachment,
        bucket: taken.bucket,
      } satisfies ConnectionAttachment);
      if (!taken.allowed) {
        if (frame.method === "send")
          recordDmSend(this.env.SOCIAL_METRICS, this.name(), "rejected", Date.now() - started);
        return fail("RATE_LIMITED");
      }
      if (frame.method === "edit" || frame.method === "unsend" || frame.method === "react") {
        const params = (frame.params ?? {}) as {
          seq?: unknown;
          body?: unknown;
          emoji?: unknown;
          active?: unknown;
          entities?: unknown;
        };
        const seq = typeof params.seq === "number" ? params.seq : -1;
        const input = { userId: attachment.userId, seq, now: new Date(started).toISOString() };
        if (frame.method === "edit") {
          const message = editDirectMessage(this.ctx.storage, {
            ...input,
            body: params.body,
            ...("entities" in params ? { entities: params.entities } : {}),
            nowMs: started,
          });
          this.broadcast([message]);
          await this.scheduleDelivery();
          return ok({ message: foldDmMessageForViewer(message, attachment.userId) });
        }
        if (frame.method === "unsend") {
          // 先拿对象坐标再软删：撤回后附件行会消失，之后无从查 key。证据副本在 `dm-evidence/`，不受影响。
          const mediaKeys = messageAttachmentObjectKeys(this.ctx.storage, seq).map(
            (attachment) => attachment.objectKey,
          );
          const message = unsendDirectMessage(this.ctx.storage, { ...input, nowMs: started });
          await this.deleteMediaKeys(mediaKeys);
          this.broadcast([message]);
          await this.scheduleDelivery();
          return ok({ message });
        }
        const message = reactToDirectMessage(this.ctx.storage, {
          userId: attachment.userId,
          seq,
          emoji: params.emoji,
          active: params.active === true,
          now: input.now,
        });
        this.broadcast([message]);
        return ok({ message: foldDmMessageForViewer(message, attachment.userId) });
      }
      const params = (frame.params ?? {}) as {
        messageId?: unknown;
        body?: unknown;
        replyToSeq?: unknown;
        attachments?: unknown;
        card?: unknown;
        entities?: unknown;
      };
      const sent = sendDirectMessage(this.ctx.storage, {
        senderId: attachment.userId,
        messageId: typeof params.messageId === "string" ? params.messageId : "",
        body: params.body,
        replyToSeq: typeof params.replyToSeq === "number" ? params.replyToSeq : null,
        ...(Array.isArray(params.attachments)
          ? {
              attachments: (params.attachments as { token?: unknown }[]).map((item) => ({
                token: typeof item?.token === "string" ? item.token : "",
              })),
            }
          : {}),
        ...(params.card === undefined ? {} : { card: params.card as DmCardInput }),
        ...(params.entities === undefined ? {} : { entities: params.entities }),
        now: new Date(started).toISOString(),
        nowMs: started,
      });
      if (!sent.duplicate) {
        this.broadcast([sent.message]);
        // 回复即接受：双方的成员帧随之变化。
        if (sent.accepted) this.broadcastMembers();
        // 发送即把发送者已读推到这条：对方的 Seen 随之前进。
        this.broadcastReadStates();
        // 发出即停止「正在输入」（对端不必等 TTL）。
        const current = ws.deserializeAttachment() as ConnectionAttachment | null;
        if (current?.typingUntil) {
          ws.serializeAttachment({ ...current, typingUntil: null } satisfies ConnectionAttachment);
          this.broadcastTyping(attachment.userId, false, null);
        }
        await this.scheduleDelivery();
      }
      ok({ message: sent.message });
      recordDmSend(
        this.env.SOCIAL_METRICS,
        this.name(),
        sent.duplicate ? "duplicate" : "ok",
        Date.now() - started,
      );
      return;
    } catch (error) {
      if (error instanceof DmError) {
        if (frame.method === "send")
          recordDmSend(this.env.SOCIAL_METRICS, this.name(), "rejected", Date.now() - started);
        return fail(error.code);
      }
      console.error(JSON.stringify({ event: "dm_rpc_failed", method: frame.method }));
      return fail("INTERNAL_ERROR");
    }
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    // 断开即停止「正在输入」（同一成员还有别的在输连接就保留）。attachment 随连接一起消失，不用回写。
    const attachment = ws.deserializeAttachment() as ConnectionAttachment | null;
    if (attachment?.typingUntil && this.typingUntilOf(attachment.userId, Date.now(), ws) === null)
      this.broadcastTyping(attachment.userId, false, null);
    ws.close(closeReplyCode(code), "closed");
  }

  /** 投递 outbox（ADR-0252 §13）：每个收件人只投最新一版，成功删、失败退避；还有行就按最早的下次尝试时刻重挂闹钟。 */
  override async alarm(): Promise<void> {
    await runAlarm(this.ctx.storage, {
      fallbackMs: DM_ALARM_FALLBACK_MS,
      tasks: [{ name: "dm_outbox", run: () => this.deliverOutbox() }],
    });
  }

  /** 回下次要醒的时刻（outbox 最早的下次尝试 / 孤儿图清扫到期）；没有就 null。 */
  private async deliverOutbox(): Promise<number | null> {
    const conversationId = this.name();
    const sql = this.ctx.storage.sql;
    const attempts = outboxStats(sql, Date.now(), DM_FANOUT_TOPIC.name).maxAttempts;
    const { nextDueAt } = await drainOutbox({
      sql,
      sinks: {
        [DM_FANOUT_TOPIC.name]: perEnvelopeSink<DmFanoutPayload>(
          async ({ recipientId, update }) => {
            await this.deliver(recipientId, { ...update, conversationId });
            recordDmFanout(this.env.SOCIAL_METRICS, conversationId, "ok", attempts);
          },
          () => recordDmFanout(this.env.SOCIAL_METRICS, conversationId, "failed", attempts),
        ),
      },
      now: () => Date.now(),
      maxAttemptsByTopic: SOCIAL_PROJECTION_MAX_ATTEMPTS,
      onDead: ({ topic, attempts: tries, errorClass }) => {
        console.error(
          JSON.stringify({ event: "dm_outbox_dead", conversationId, topic, tries, errorClass }),
        );
      },
    });
    const stats = outboxStats(sql, Date.now(), DM_FANOUT_TOPIC.name);
    recordDmOutbox(this.env.SOCIAL_METRICS, conversationId, stats);
    await this.sweepOrphanMedia();
    const nextSweep = nextMediaSweepAt(this.ctx.storage, Date.now());
    const candidates = [nextDueAt, nextSweep].filter((value): value is number => value !== null);
    return candidates.length > 0 ? Math.max(Date.now(), Math.min(...candidates)) : null;
  }

  /** 删私有桶对象（撤回 / 双方清空后回收）。binding 缺失（本地未绑 R2）时静默跳过。 */
  private async deleteMediaKeys(keys: readonly string[]): Promise<void> {
    if (keys.length === 0 || !this.env.DM_MEDIA) return;
    const bucket = this.env.DM_MEDIA;
    await Promise.allSettled(keys.map((key) => bucket.delete(key)));
  }

  /**
   * 孤儿图片清扫（SIGLA-2147）：私有桶 `dm/<conversationId>/` 下不在附件行 / 未过期票据里的对象删掉。
   * 覆盖过期未用票据、双方清空后被释放的附件、以及账号数据删除后留下的孤儿。证据副本在 `dm-evidence/`，不在扫描前缀内。
   * 每小时最多一次；由 alarm 与上传路径触发。
   */
  async sweepOrphanMedia(nowMs = Date.now()): Promise<void> {
    if (!this.env.DM_MEDIA) return;
    if (!mediaSweepDue(this.ctx.storage, nowMs)) return;
    markMediaSwept(this.ctx.storage, new Date(nowMs).toISOString());
    const live = new Set(liveMediaObjectKeys(this.ctx.storage, nowMs));
    const prefix = `dm/${this.name()}/`;
    const bucket = this.env.DM_MEDIA;
    let cursor: string | undefined;
    do {
      const listed = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
      const orphans = listed.objects.map((object) => object.key).filter((key) => !live.has(key));
      await Promise.allSettled(orphans.map((key) => bucket.delete(key)));
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor !== undefined);
  }

  private loadOlder(params: unknown, userId: string) {
    const { beforeSeq, limit } = (params ?? {}) as { beforeSeq?: unknown; limit?: unknown };
    if (typeof beforeSeq !== "number" || !Number.isSafeInteger(beforeSeq))
      throw new DmError("BAD_REQUEST");
    const size =
      typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0
        ? Math.min(limit, CHANNEL_PAGE_SIZE)
        : CHANNEL_PAGE_SIZE;
    const member = directMemberOf(this.ctx.storage, userId);
    const page = loadOlderChannelMessages(
      this.ctx.storage,
      beforeSeq,
      size,
      member?.clearedThroughSeq ?? 0,
    );
    if (page === null) throw new DmError("CURSOR_LOST");
    return { ...page, messages: foldDmMessagesForViewer(page.messages, userId) };
  }

  /**
   * 新写入推给所有在线连接（会话 DO 单线程，帧按写入顺序到达）。每条连接按其观看者折叠运营处置
   *（SIGLA-2344：删除双方见墓碑、待审只有作者见原文）。
   */
  private broadcast(messages: readonly ChannelMessageView[]): void {
    const version = readChannelHead(this.ctx.storage).version;
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment === null) continue;
      const frame: ChannelDeltaFrame = {
        type: CHANNEL_DELTA_FRAME,
        messages: foldDmMessagesForViewer(messages, attachment.userId),
        version,
      };
      try {
        socket.send(JSON.stringify(frame));
      } catch {
        // 断开的连接重连时走握手补齐。
      }
    }
  }

  /** 给某条连接的发起者回「对方读到哪」（已读回执对等过滤在 `peerReadStateOf`）。 */
  private sendReadState(ws: WebSocket, viewerId: string): void {
    const state = peerReadStateOf(this.ctx.storage, viewerId);
    if (state === null) return;
    const frame: DmReadFrame = {
      type: DM_READ_FRAME,
      userId: state.peerId,
      seq: state.seq,
      at: state.at,
      visible: state.visible,
    };
    this.send(ws, frame);
  }

  /** 给某条连接回双方的成员状态（按连接者视角）。 */
  private sendMembers(ws: WebSocket, viewerId: string): void {
    const view = directMembersViewOf(this.ctx.storage, viewerId);
    if (view === null) return;
    this.send(ws, { type: DM_MEMBERS_FRAME, ...view } satisfies DmMembersFrame);
  }

  /** 成员状态变化（接受 / 回复即接受 / 升级）后给每条连接重发。 */
  private broadcastMembers(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment !== null) this.sendMembers(socket, attachment.userId);
    }
  }

  /** 已读推进 / 回执开关变化后，给每条连接重发它该看到的对方已读位置。 */
  private broadcastReadStates(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment !== null) this.sendReadState(socket, attachment.userId);
    }
  }

  /** 主动断开某成员的全部连接（屏蔽即时生效，SIGLA-2141）。 */
  private disconnectUser(userId: string, code: number): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment?.userId !== userId) continue;
      try {
        socket.close(code, "conversation locked");
      } catch {
        // 连接已关：无需再断。
      }
    }
  }

  /** 某成员仍在输入的连接里最晚的失效时刻（排除指定连接，用于断开时判断是否还有别的在输连接）。 */
  private typingUntilOf(userId: string, now: number, exclude?: WebSocket): number | null {
    let until: number | null = null;
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment?.userId !== userId) continue;
      const candidate = attachment.typingUntil;
      if (candidate !== null && candidate > now && (until === null || candidate > until))
        until = candidate;
    }
    return until;
  }

  /** 握手时把对方仍在输入的剩余时长一并告诉新连接（TTL 未到才发）。 */
  private sendTypingState(ws: WebSocket, viewerId: string): void {
    const peerId = peerReadStateOf(this.ctx.storage, viewerId)?.peerId;
    if (peerId === undefined) return;
    const until = this.typingUntilOf(peerId, Date.now());
    if (until === null) return;
    this.send(ws, {
      type: DM_TYPING_FRAME,
      userId: peerId,
      typing: true,
      expiresAt: new Date(until).toISOString(),
    } satisfies DmTypingFrame);
  }

  /** 输入态只发给对方（谁也不看自己的「正在输入」）。 */
  private broadcastTyping(senderId: string, typing: boolean, until: number | null): void {
    const frame: DmTypingFrame = {
      type: DM_TYPING_FRAME,
      userId: senderId,
      typing,
      expiresAt: until === null ? null : new Date(until).toISOString(),
    };
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment === null || attachment.userId === senderId) continue;
      const peerId = peerReadStateOf(this.ctx.storage, attachment.userId)?.peerId;
      if (peerId === senderId) this.send(socket, frame);
    }
  }

  private send(socket: WebSocket, frame: DmEphemeralFrame): void {
    try {
      socket.send(JSON.stringify(frame));
    } catch {
      // 断开的连接重连时走握手补齐。
    }
  }

  /** outbox 有新行：立即挂闹钟（已挂的更早闹钟保留）。 */
  private async scheduleDelivery(): Promise<void> {
    const now = Date.now();
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > now) await this.ctx.storage.setAlarm(now);
  }

  private name(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("social channel durable object has no name");
    return name;
  }
}
