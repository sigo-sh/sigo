// 私信推送规则（ADR-0252 §9，SIGLA-2143）：纯函数，服务端收件箱 DO 与桌面壳共用同一套判定——
// 要不要推一条新消息、Queue 到点还发不发、角标怎么数、已读位置前进了没有。
// 角标只算 primary、未静音、未隐藏的未读（requests / spam / 静音不计，SIGLA-2143 拍板第 1 条）。
import type { ConversationInboxUpdate, InboxEntryView } from "../value-objects/dmProtocol";

/** 推送种类：已接受会话的新消息（默认开）/ 陌生人的消息请求（默认关）。 */
export type DmPushKind = "dm" | "dm_request";

/** 新消息延迟约 10 秒再决定是否推（期间任一设备读过即取消）。 */
export const DM_PUSH_DELAY_SECONDS = 10;
/** 已读同步的合并窗口：每用户 30 秒最多投一条（SIGLA-2143 拍板第 4 条）。 */
export const DM_READ_SYNC_WINDOW_MS = 30_000;
/** 一次静默同步最多带这么多会话（APNs payload 4KB；会话 ID 约 55 字节）。 */
export const DM_READ_SYNC_MAX_CONVERSATIONS = 30;

/** 静音中：截止时刻在未来（「永久」是 ISO 极大值）。 */
export function isInboxEntryMuted(entry: Pick<InboxEntryView, "mutedUntil">, nowMs: number) {
  return entry.mutedUntil !== null && entry.mutedUntil > new Date(nowMs).toISOString();
}

/** 计入 App 角标的未读数：primary、未静音、未隐藏。 */
export function inboxBadgeCount(entries: readonly InboxEntryView[], nowMs: number): number {
  let total = 0;
  for (const entry of entries)
    if (entry.folder === "primary" && entry.hiddenAt === null && !isInboxEntryMuted(entry, nowMs))
      total += entry.unreadCount;
  return total;
}

/**
 * 一行快照到达时要不要排新消息推送：私信、最后一条比已存的新、是对方发的、没撤回、本人还没读到、
 * 未静音未隐藏；primary → dm，requests → dm_request，垃圾格不推。返回要推的种类与这条消息的 seq。
 */
export function planDmPush(
  previous: InboxEntryView | null,
  update: ConversationInboxUpdate,
  ownerId: string,
  nowMs: number,
): { readonly kind: DmPushKind; readonly seq: number } | null {
  if (update.kind !== "dm" || update.lastSeq <= (previous?.lastSeq ?? 0)) return null;
  if (update.lastSenderId === null || update.lastSenderId === ownerId) return null;
  if (update.lastMessageUnsent || update.readSeq >= update.lastSeq) return null;
  if (previous !== null && (previous.hiddenAt !== null || isInboxEntryMuted(previous, nowMs)))
    return null;
  if (update.folder === "spam") return null;
  return { kind: update.folder === "primary" ? "dm" : "dm_request", seq: update.lastSeq };
}

/**
 * Queue 到点消费时回查：这条推送还该不该发。每会话 10 秒窗口内只排一条（收件箱节流），到点推的是**当时最新**的
 * 那条（窗口里后到的消息并进这一条，取最新预览）；本人已读到最新、静音、隐藏、撤回、分区变了
 *（请求被接受 / 折进垃圾格）→ 取消。
 */
export function dmPushStillDue(
  entry: InboxEntryView | null,
  intent: { readonly kind: DmPushKind; readonly seq: number },
  nowMs: number,
): entry is InboxEntryView {
  if (entry === null || entry.kind !== "dm") return false;
  if (entry.lastSeq < intent.seq || entry.readSeq >= entry.lastSeq) return false;
  if (entry.lastMessageUnsent || entry.hiddenAt !== null || isInboxEntryMuted(entry, nowMs))
    return false;
  return entry.folder === (intent.kind === "dm" ? "primary" : "requests");
}

/** 已读位置前进了：要排一次跨设备同步（撤其他设备上的通知 + 校准角标）。 */
export function readAdvanced(
  previous: InboxEntryView | null,
  update: ConversationInboxUpdate,
): boolean {
  return update.kind === "dm" && previous !== null && update.readSeq > previous.readSeq;
}
