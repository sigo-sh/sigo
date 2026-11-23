// 群频道的待发送队列驱动（ADR-0365 §3 / SIG-244，承 ADR-0252 第 17 条）：消息先进 `@sigla/conversation-store` 的
// 包内队列（乐观 pending），按序一条条经分片 WS 发出，ack 即确认；断线 / 网络失败标 failed 并挡住队尾，重连时自动重排、
// 按序续发。重发复用同一 `messageId`（= `clientMessageId`），服务端幂等。
// 服务端策略性拒收（不是成员 / 归档 / 密钥命中 …）落终态 `rejected`：重连不补发、手动重试无效，但仍留在队列里给
// 线程画 Not sent 行。限速类拒绝（带 `retryAfterSeconds`）落 `failed`：等用户按倒计时重试，不自动补发。
// 图片被 CSAM 闸拒收（`IMAGE_REJECTED`）是纯本地的失败行：入队即 `rejected`，只能删、不能重试（SIGLA-2328）。
import { trimComposerDoc, type ChatDraft, type Entity } from "@sigla/chat-kernel";
import {
  dropOutgoing,
  enqueueOutgoing,
  flushOutgoing,
  markOutgoingConfirmed,
  markOutgoingFailed,
  markOutgoingRejected,
  retryOutgoing,
  type ConversationStore,
  type OutgoingEntry,
} from "@sigla/conversation-store";

import { GROUP_IMAGE_REJECTED } from "../../../domain/calculators/groupSendRejection";
import { groupCashtagsOfEntities } from "../../../domain/cashtags";
import { normalizeDmBodyForClient } from "../../../domain/dm/dmBody";
import type { DmCardInput } from "../../../domain/dm/dmCard";
import { groupMentionsOfEntities } from "../../../domain/group/groupMentions";
import type {
  GroupCashtagEntity,
  GroupMentionEntity,
  GroupMessageView,
} from "../../../domain/value-objects/groupProtocol";
import type { DmOutgoingAttachment } from "../../dm/dmOutgoing";
import { GroupRpcFailure } from "../../ports/groupTransport";

/** 群频道的会话 store：消息是 `GroupMessageView`，[[未读分界]]是 `last_read_seq`。 */
export type GroupStore = ConversationStore<GroupMessageView, number>;

/** 一条经分片 RPC 发出的消息（载荷已规范化、提及区间已按正文算好）。 */
export interface GroupSendInput {
  readonly clientMessageId: string;
  readonly channelId: string;
  readonly body: string;
  readonly replyToSeq: number | null;
  readonly mentions: readonly GroupMentionEntity[];
  readonly cashtags: readonly GroupCashtagEntity[];
  readonly attachments: readonly DmOutgoingAttachment[];
  readonly card: DmCardInput | null;
}

/** 发送只依赖分片的这一次 RPC（连接器实现；测试注假实现）。 */
export interface GroupSendTransport {
  readonly send: (input: GroupSendInput) => Promise<GroupMessageView>;
}

/** 队列里一条群消息的载荷。旧副本里没有的可选字段 = 普通文本消息。 */
export interface GroupOutgoingPayload {
  readonly body: string;
  readonly replyToSeq?: number;
  readonly mentions?: readonly GroupMentionEntity[];
  readonly cashtags?: readonly GroupCashtagEntity[];
  readonly attachments?: readonly DmOutgoingAttachment[];
  readonly card?: DmCardInput;
}

/** 一条 Not sent 行的拒绝信息（存在 outbox 的 `error` 里，来源自己解释）。 */
export interface GroupSendFailure {
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  readonly retryAt: string | null;
}

/** 壳消费的 Not sent 行拒绝信息（与落盘在 outbox 的那一条同形，SIG-246 起不再挂在私信读模型上）。 */
export type ThreadSendRejection = GroupSendFailure;

/** 传输错误（断线 / RPC 超时）：与「服务端拒收」区分，重连后自动补发。 */
export const GROUP_TRANSPORT_SEND_ERROR = "offline";

/** 限速类拒绝（带 `retryAfterSeconds`）：落 `failed`，等用户按倒计时重试。 */
const RETRYABLE_SEND_ERRORS: ReadonlySet<string> = new Set([
  "TIMED_OUT",
  "JOIN_COOLDOWN",
  "RATE_LIMITED",
  "SLOW_MODE",
  "DUPLICATE",
]);

function serializeFailure(failure: GroupSendFailure): string {
  return JSON.stringify(failure);
}

/** outbox 里的 `error` → 拒绝信息（旧副本 / 未知形状按纯拒绝码读）。 */
export function groupSendFailureOf(error: string | null): GroupSendFailure | null {
  if (error === null) return null;
  try {
    const parsed = JSON.parse(error) as Partial<GroupSendFailure>;
    if (typeof parsed.code === "string") {
      return {
        code: parsed.code,
        retryAfterSeconds:
          typeof parsed.retryAfterSeconds === "number" ? parsed.retryAfterSeconds : null,
        retryAt: typeof parsed.retryAt === "string" ? parsed.retryAt : null,
      };
    }
  } catch {
    // 不是 JSON：老副本 / 手工写入，按拒绝码读。
  }
  return { code: error, retryAfterSeconds: null, retryAt: null };
}

/** 这条失败是不是传输错误（重连要自动补发）。 */
export function isGroupTransportSendFailure(error: string | null): boolean {
  return error === GROUP_TRANSPORT_SEND_ERROR;
}

export function groupOutgoingPayloadOf(entry: OutgoingEntry): GroupOutgoingPayload {
  const payload = entry.payload as Partial<GroupOutgoingPayload> | null;
  return {
    body: typeof payload?.body === "string" ? payload.body : "",
    ...(typeof payload?.replyToSeq === "number" ? { replyToSeq: payload.replyToSeq } : {}),
    ...(Array.isArray(payload?.mentions)
      ? { mentions: payload.mentions as readonly GroupMentionEntity[] }
      : {}),
    ...(Array.isArray(payload?.cashtags)
      ? { cashtags: payload.cashtags as readonly GroupCashtagEntity[] }
      : {}),
    ...(Array.isArray(payload?.attachments)
      ? { attachments: payload.attachments as readonly DmOutgoingAttachment[] }
      : {}),
    ...(payload?.card === undefined || payload.card === null ? {} : { card: payload.card }),
  };
}

export function groupOutgoingAttachmentsOf(entry: OutgoingEntry): readonly DmOutgoingAttachment[] {
  return groupOutgoingPayloadOf(entry).attachments ?? [];
}

export function groupOutgoingMentionsOf(entry: OutgoingEntry): readonly GroupMentionEntity[] {
  return groupOutgoingPayloadOf(entry).mentions ?? [];
}

export function groupOutgoingCashtagsOf(entry: OutgoingEntry): readonly GroupCashtagEntity[] {
  return groupOutgoingPayloadOf(entry).cashtags ?? [];
}

export function groupOutgoingCardOf(entry: OutgoingEntry): DmCardInput | null {
  return groupOutgoingPayloadOf(entry).card ?? null;
}

function sender(transport: GroupSendTransport, channelId: string, store: GroupStore) {
  return async (entry: OutgoingEntry) => {
    const payload = groupOutgoingPayloadOf(entry);
    const attachments = payload.attachments ?? [];
    // 本地图片拒收行（CSAM 闸，SIGLA-2328）：票据为空，永不发送。
    if (attachments.some((attachment) => attachment.token === "")) {
      markOutgoingRejected(
        store,
        entry.messageId,
        serializeFailure({
          code: GROUP_IMAGE_REJECTED,
          retryAfterSeconds: null,
          retryAt: null,
        }),
      );
      return;
    }
    const failedAt = Date.now();
    try {
      await transport.send({
        clientMessageId: entry.messageId,
        channelId,
        body: payload.body,
        replyToSeq: payload.replyToSeq ?? null,
        mentions: payload.mentions ?? [],
        cashtags: payload.cashtags ?? [],
        attachments,
        card: payload.card ?? null,
      });
    } catch (error) {
      if (!(error instanceof GroupRpcFailure)) throw error;
      const failure: GroupSendFailure = {
        code: error.code,
        retryAfterSeconds: error.retryAfterSeconds,
        retryAt:
          error.retryAfterSeconds === null
            ? null
            : new Date(failedAt + error.retryAfterSeconds * 1000).toISOString(),
      };
      if (RETRYABLE_SEND_ERRORS.has(error.code)) {
        // 限速类：留在队首等用户重试（后面的消息不越过它）。
        markOutgoingFailed(store, entry.messageId, serializeFailure(failure));
        throw error;
      }
      // 策略性拒收：终态，重连不补发；队列继续发后面的。
      markOutgoingRejected(store, entry.messageId, serializeFailure(failure));
      return;
    }
    // ack 即确认（回显的增量帧也会清掉它，二者谁先到都行）。
    markOutgoingConfirmed(store, entry.messageId);
  };
}

/** 入队并尽量发出。正文不合规（空白且无图 / 卡片与正文或图冲突）返回 false（不入队）。 */
export function sendGroupMessage(
  store: GroupStore,
  transport: GroupSendTransport,
  channelId: string,
  input: {
    readonly messageId: string;
    readonly text: string;
    readonly replyToSeq?: number | null;
    /** 输入框产出的 kernel entity（SIG-249）：只取 mention 落成群 wire。 */
    readonly entities?: readonly Entity[];
    readonly attachments?: readonly DmOutgoingAttachment[];
    readonly card?: DmCardInput | null;
    readonly queuedAt: number;
  },
): boolean {
  const attachments = input.attachments ?? [];
  // 发送前 trim 会移动正文起点：entity 区间一起平移，别让 mention 偏到空白里。
  const trimmed = trimComposerDoc({ text: input.text, entities: input.entities ?? [] });
  const normalized = normalizeDmBodyForClient(trimmed.text);
  if (input.card != null) {
    // 卡片与正文 / 图片互斥（服务端再判一次）；正文留空是正常的。
    if (normalized !== null || attachments.length > 0) return false;
  } else if (normalized === null && (attachments.length === 0 || input.text.trim() !== "")) {
    return false;
  }
  const body = input.card != null ? "" : (normalized ?? "");
  enqueueOutgoing(store, {
    messageId: input.messageId,
    queuedAt: input.queuedAt,
    payload: {
      body,
      ...(input.replyToSeq === null || input.replyToSeq === undefined
        ? {}
        : { replyToSeq: input.replyToSeq }),
      ...(body === "" ? {} : { mentions: groupMentionsOfEntities(trimmed.entities) }),
      ...(body === "" ? {} : { cashtags: groupCashtagsOfEntities(trimmed.entities) }),
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(input.card == null ? {} : { card: input.card }),
    } satisfies GroupOutgoingPayload,
  });
  void flushOutgoing(store, sender(transport, channelId, store));
  return true;
}

/** 编辑的 wire 载荷：与发送同一口径——trim 正文并把 mention / cashtag 的区间一起平移（SIG-255）。 */
export function groupEditParamsOf(draft: ChatDraft<unknown>): {
  readonly body: string;
  readonly mentions: readonly GroupMentionEntity[];
  readonly cashtags: readonly GroupCashtagEntity[];
} {
  const trimmed = trimComposerDoc({ text: draft.text, entities: draft.entities ?? [] });
  return {
    body: trimmed.text,
    mentions: groupMentionsOfEntities(trimmed.entities),
    cashtags: groupCashtagsOfEntities(trimmed.entities),
  };
}

/**
 * 连上 / 重连：只把传输错误（断线 / 超时）的重新排队，按序续发；服务端拒收（含限速）等用户操作。
 * 返回重新排上的条数。
 */
export function resumeGroupOutgoing(
  store: GroupStore,
  transport: GroupSendTransport,
  channelId: string,
): number {
  let resumed = 0;
  for (const entry of store.getState().conversation.outbox) {
    if (entry.status !== "failed" || !isGroupTransportSendFailure(entry.error)) continue;
    retryOutgoing(store, entry.messageId);
    resumed += 1;
  }
  void flushOutgoing(store, sender(transport, channelId, store));
  return resumed;
}

/** 用户点 Retry：只有 `failed` 能重排（被拒的终态不重发），然后立刻按序续发。 */
export function retryGroupOutgoing(
  store: GroupStore,
  transport: GroupSendTransport,
  channelId: string,
  messageId: string,
): void {
  const entry = store.getState().conversation.outbox.find((item) => item.messageId === messageId);
  if (entry === undefined || entry.status !== "failed") return;
  retryOutgoing(store, messageId);
  void flushOutgoing(store, sender(transport, channelId, store));
}

/** 队首确认 / 队列变化后继续按序发（store 不碰传输，驱动留在来源）。不重排 failed 条目。 */
export function continueGroupOutgoing(
  store: GroupStore,
  transport: GroupSendTransport,
  channelId: string,
): void {
  void flushOutgoing(store, sender(transport, channelId, store));
}

/** 丢掉一条（被拒 / 用户撤销）。只删本地，不碰服务端。 */
export function discardGroupOutgoing(store: GroupStore, messageId: string): void {
  dropOutgoing(store, messageId);
}

/**
 * 图片上传被 CSAM 闸拒收（SIGLA-2328）：图片没进消息，在频道里落一条本地失败行（只能删）。
 * `attachments` 只带本地预览（token 为空，永不发送）。
 */
export function rejectGroupImage(
  store: GroupStore,
  input: {
    readonly messageId: string;
    readonly attachments: readonly DmOutgoingAttachment[];
    readonly queuedAt: number;
  },
): void {
  enqueueOutgoing(store, {
    messageId: input.messageId,
    queuedAt: input.queuedAt,
    payload: { body: "", attachments: input.attachments } satisfies GroupOutgoingPayload,
  });
  markOutgoingRejected(
    store,
    input.messageId,
    serializeFailure({
      code: GROUP_IMAGE_REJECTED,
      retryAfterSeconds: null,
      retryAt: null,
    }),
  );
}
