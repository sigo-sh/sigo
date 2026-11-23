// 私信的待发送队列驱动（ADR-0252 §17）：消息先进 `@sigla/conversation-store` 的包内队列（乐观、pending），按序一条条经会话 WS
// 发出，ack 即确认；断线 / 失败标 failed 并挡住队尾，重连时自动重排、按序续发。重发复用同一 `messageId`，服务端幂等。
import { trimComposerDoc, type Entity } from "@sigla/chat-kernel";
import {
  enqueueOutgoing,
  flushOutgoing,
  markOutgoingConfirmed,
  markOutgoingRejected,
  retryFailedOutgoing,
  type ConversationStore,
  type OutgoingEntry,
} from "@sigla/conversation-store";

import { normalizeDmBodyForClient } from "../../domain/dm/dmBody";
import type { DmCardInput } from "../../domain/dm/dmCard";
import { dmWireEntitiesOf } from "../../domain/dm/dmEntities";
import type { DmImageMime } from "../../domain/dm/dmMedia";
import { dmSecretBlockMessage } from "../../domain/dm/dmSecretScan";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import type { DmRpcError } from "../../domain/value-objects/dmProtocol";
import { DmRpcFailure, type DmConversationTransport } from "../ports/dmTransport";

/**
 * 服务端策略性拒收（屏蔽 / 对方注销 / 密钥命中 / 本人被运营撤权）：不是网络问题，重连不该把它当失败重发
 *（SIGLA-2141）。这条落终态，但留在队列里给线程画「未送达」，不静默消失（SIGLA-2226）。
 */
const PERMANENT_SEND_ERRORS = new Set<DmRpcError>([
  "BLOCKED",
  "PEER_DEACTIVATED",
  // 密钥强证据（SIGLA-2146）：重试也不会过。
  "SECRET_IN_MESSAGE",
  // 运营撤销私信权限（SIGLA-2147）：撤权期间重试一律被拒。
  "DM_SUSPENDED",
]);

/** 其中「对方收不到」的那一类：文案不区分屏蔽与注销（ADR-0252 §2 隐私口径）。 */
const PEER_UNREACHABLE_ERRORS = new Set<DmRpcError>(["BLOCKED", "PEER_DEACTIVATED"]);

/**
 * 一条没送达的消息在会话里的理由：`peer-unreachable` = 对方收不了（屏蔽 / 注销，壳给同一句话），
 * `message-rejected` = 这条发不出去（内容命中密钥 / 本人被撤权，文案同样不点到具体原因）。
 * 壳只按它选文案，不直接看服务端错误码。
 */
export type DmUndeliveredReason = "peer-unreachable" | "message-rejected";

export function dmUndeliveredReasonOf(error: string | null): DmUndeliveredReason {
  return error !== null && PEER_UNREACHABLE_ERRORS.has(error as DmRpcError)
    ? "peer-unreachable"
    : "message-rejected";
}

export type DmStore = ConversationStore<ChannelMessageView, number>;

/** 队列里一条私信的载荷。`replyToSeq` / `attachments` / `card` 可选：旧副本里没有 = 普通文本消息。 */
export interface DmOutgoingPayload {
  readonly body: string;
  readonly replyToSeq?: number;
  readonly attachments?: readonly DmOutgoingAttachment[];
  readonly card?: DmCardInput;
  /** 输入框产出的 mention / cashtag（SIG-249）；服务端补外链。 */
  readonly entities?: readonly Entity[];
}

export function dmOutgoingEntitiesOf(entry: OutgoingEntry): readonly Entity[] {
  const payload = entry.payload as Partial<DmOutgoingPayload> | null;
  return Array.isArray(payload?.entities) ? (payload.entities as readonly Entity[]) : [];
}

export function dmOutgoingCardOf(entry: OutgoingEntry): DmCardInput | null {
  const payload = entry.payload as Partial<DmOutgoingPayload> | null;
  return payload?.card ?? null;
}

/** 队列里的图片附件：token 是上传票据；localUri 只给乐观气泡预览，不发给服务端。 */
export interface DmOutgoingAttachment {
  readonly token: string;
  readonly mime: DmImageMime;
  readonly width: number | null;
  readonly height: number | null;
  readonly localUri?: string;
}

export function dmOutgoingAttachmentsOf(entry: OutgoingEntry): readonly DmOutgoingAttachment[] {
  const payload = entry.payload as Partial<DmOutgoingPayload> | null;
  return Array.isArray(payload?.attachments)
    ? (payload.attachments as readonly DmOutgoingAttachment[])
    : [];
}

export function dmOutgoingBodyOf(entry: OutgoingEntry): string | null {
  const payload = entry.payload as Partial<DmOutgoingPayload> | null;
  return typeof payload?.body === "string" ? payload.body : null;
}

function dmOutgoingReplySeqOf(entry: OutgoingEntry): number | null {
  const payload = entry.payload as Partial<DmOutgoingPayload> | null;
  return typeof payload?.replyToSeq === "number" ? payload.replyToSeq : null;
}

function sender(transport: DmConversationTransport, channelId: string, store: DmStore) {
  return async (entry: OutgoingEntry) => {
    const body = dmOutgoingBodyOf(entry);
    if (body === null) throw new Error("corrupt outgoing payload");
    const replyToSeq = dmOutgoingReplySeqOf(entry);
    const attachments = dmOutgoingAttachmentsOf(entry).map((attachment) => ({
      token: attachment.token,
    }));
    const card = dmOutgoingCardOf(entry);
    const entities = dmWireEntitiesOf(dmOutgoingEntitiesOf(entry));
    try {
      await transport.send(channelId, {
        messageId: entry.messageId,
        body,
        ...(replyToSeq === null ? {} : { replyToSeq }),
        ...(attachments.length === 0 ? {} : { attachments }),
        ...(card === null ? {} : { card }),
        ...(entities.length === 0 ? {} : { entities }),
      });
    } catch (error) {
      // 被屏蔽 / 对方注销 / 密钥命中：落终态，别留成 failed 在重连时补送（「屏蔽期间的消息永不补送」）；
      // 条目留着，线程据此显示「未送达」而不是静默消失（SIGLA-2226）。
      if (error instanceof DmRpcFailure && PERMANENT_SEND_ERRORS.has(error.code)) {
        markOutgoingRejected(store, entry.messageId, error.code);
        return;
      }
      throw error;
    }
    // ack 即确认（回显的增量帧也会清掉它，二者谁先到都行）。
    markOutgoingConfirmed(store, entry.messageId);
  };
}

/** 入队并尽量发出。空白正文且没有图片返回 false（不入队）。 */
export function sendDirectText(
  store: DmStore,
  transport: DmConversationTransport,
  channelId: string,
  input: {
    readonly messageId: string;
    readonly text: string;
    readonly replyToSeq?: number | null;
    readonly attachments?: readonly DmOutgoingAttachment[];
    readonly entities?: readonly Entity[];
    readonly queuedAt: number;
  },
): boolean {
  const attachments = input.attachments ?? [];
  // 发送前 trim 会移动正文起点：entity 区间一起平移（外链 / mention 不偏）。
  const trimmed = trimComposerDoc({ text: input.text, entities: input.entities ?? [] });
  const body = normalizeDmBodyForClient(trimmed.text);
  if (body === null && attachments.length === 0) return false;
  // 密钥强证据客户端先拦（SIGLA-2146）：服务端也会拒，别让它进队列再失败重试。
  if (body !== null && dmSecretBlockMessage(body)) return false;
  enqueueOutgoing(store, {
    messageId: input.messageId,
    queuedAt: input.queuedAt,
    payload: {
      body: body ?? "",
      ...(input.replyToSeq === null || input.replyToSeq === undefined
        ? {}
        : { replyToSeq: input.replyToSeq }),
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(body === null || trimmed.entities.length === 0 ? {} : { entities: trimmed.entities }),
    } satisfies DmOutgoingPayload,
  });
  void flushOutgoing(store, sender(transport, channelId, store));
  return true;
}

/** 连上 / 重连：把失败的重新排队，按序续发。 */
export function resumeDirectOutgoing(
  store: DmStore,
  transport: DmConversationTransport,
  channelId: string,
): void {
  retryFailedOutgoing(store);
  void flushOutgoing(store, sender(transport, channelId, store));
}

/** 入队一张分享卡片（正文为空）。会话未就绪 / 请求锁定由调用方先挡。 */
export function sendDirectCard(
  store: DmStore,
  transport: DmConversationTransport,
  channelId: string,
  input: {
    readonly messageId: string;
    readonly card: DmCardInput;
    readonly queuedAt: number;
  },
): void {
  enqueueOutgoing(store, {
    messageId: input.messageId,
    queuedAt: input.queuedAt,
    payload: { body: "", card: input.card } satisfies DmOutgoingPayload,
  });
  void flushOutgoing(store, sender(transport, channelId, store));
}
