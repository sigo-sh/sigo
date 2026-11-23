// 与来源无关的待发送队列（ADR-0252 第 17 条，修订 ADR-0237 决策 6）：一条会话在设备上的「还没被服务端确认的消息」。
//
// 状态机：`pending`（排队 / 发送中）→ `confirmed`（服务端确认，等线程回显后移除）、`failed`（发送失败，可重试）
// 或 `rejected`（服务端策略性拒收，终态：永不重发，留在会话里显示明确的失败态）。
// 幂等键是客户端生成的 `messageId`：重试复用同一个 id，服务端按 id 幂等，不产生重复。
// 载荷 `payload` 由来源自己解释（Bot = 文本 + 附件 + 乐观消息；私信 = 消息体），本包只负责排队、顺序与持久化。
//
// 队列不碰传输：驱动在 `store/outgoing.ts`，来源注入「怎么发一条」。离线 / 断线时队列留在 `pending`，
// 恢复后从队首按序续发；队首失败即停，后面的消息不越过它，顺序不会乱。

/** 待发送条目的状态。`confirmed` 保留到线程回显（回显按同 id 命中后移除），避免 ack 与回显之间闪一下。 */
export type OutgoingStatus = "pending" | "failed" | "rejected" | "confirmed";

/** 还在队列里等结果的条目（`failed` 挡队尾、`pending` 在排队 / 在飞）。`rejected` / `confirmed` 是终态，跳过。 */
export function isOutgoingQueued(entry: OutgoingEntry): boolean {
  return entry.status === "pending" || entry.status === "failed";
}

/** 一条待发送消息。`messageId` 同时是幂等键与乐观消息的 id。 */
export interface OutgoingEntry {
  readonly messageId: string;
  readonly status: OutgoingStatus;
  /** 入队时刻（ms），用于诊断与本设备排序；跨设备没有意义。 */
  readonly queuedAt: number;
  /** 已尝试发送次数（含当前这次）。 */
  readonly attempts: number;
  /** 最近一次失败原因（只给诊断 / 文案）；成功或重试后清空。 */
  readonly error: string | null;
  /** 来源自己的可序列化载荷：重发所需，本包不解释。 */
  readonly payload: unknown;
}

export interface OutgoingEntryInput {
  readonly messageId: string;
  readonly queuedAt: number;
  readonly payload: unknown;
}

/** 按 `messageId` 去重：同一条信重复入队（重试 / 双击）只有一份，也不会重新排到队尾。 */
export function enqueueOutgoingEntry(
  entries: readonly OutgoingEntry[],
  input: OutgoingEntryInput,
): readonly OutgoingEntry[] {
  if (entries.some((entry) => entry.messageId === input.messageId)) return entries;
  return [
    ...entries,
    {
      messageId: input.messageId,
      status: "pending",
      queuedAt: input.queuedAt,
      attempts: 0,
      error: null,
      payload: input.payload,
    },
  ];
}

/** 记一次发送尝试。 */
export function attemptOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
): readonly OutgoingEntry[] {
  return mapOutgoingEntry(entries, messageId, (entry) =>
    entry.status === "pending" ? { ...entry, attempts: entry.attempts + 1 } : entry,
  );
}

/** 发送成功：`pending` → `confirmed`（保留到线程回显）。`failed` 不因迟到的成功翻回。 */
export function confirmOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
): readonly OutgoingEntry[] {
  return mapOutgoingEntry(entries, messageId, (entry) =>
    entry.status === "pending" ? { ...entry, status: "confirmed", error: null } : entry,
  );
}

/** 发送失败：`pending` → `failed`，记下原因，等来源重试。 */
export function failOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
  error: string,
): readonly OutgoingEntry[] {
  return mapOutgoingEntry(entries, messageId, (entry) =>
    entry.status === "pending" ? { ...entry, status: "failed", error } : entry,
  );
}

/** 重试：`failed` → `pending`（同一个 messageId，服务端按它幂等）。已确认 / 被拒的不再重发。 */
export function retryOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
): readonly OutgoingEntry[] {
  return mapOutgoingEntry(entries, messageId, (entry) =>
    entry.status === "failed" ? { ...entry, status: "pending", error: null } : entry,
  );
}

/**
 * 服务端策略性拒收（屏蔽 / 对方注销 / 密钥命中）：`pending` → `rejected`。终态——重连不重排、手动重试无效，
 * 但条目留在队列里，线程据此画「未送达」而不是静默消失（SIGLA-2226）。
 */
export function rejectOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
  error: string,
): readonly OutgoingEntry[] {
  return mapOutgoingEntry(entries, messageId, (entry) =>
    entry.status === "pending" ? { ...entry, status: "rejected", error } : entry,
  );
}

/** 丢弃一条（被拒 / 用户撤销 / 载荷坏了）。 */
export function dropOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
): readonly OutgoingEntry[] {
  return entries.some((entry) => entry.messageId === messageId)
    ? entries.filter((entry) => entry.messageId !== messageId)
    : entries;
}

/** 服务端回显了这些 id：队列里对应的条目（任何状态）都已完成它的使命。 */
export function pruneOutgoingEntries(
  entries: readonly OutgoingEntry[],
  echoedIds: ReadonlySet<string>,
): readonly OutgoingEntry[] {
  if (entries.length === 0 || echoedIds.size === 0) return entries;
  const next = entries.filter((entry) => !echoedIds.has(entry.messageId));
  return next.length === entries.length ? entries : next;
}

/** 副本落盘 / 冷启动恢复：确认过的条目不必再带着（服务端已有这条消息）；坏记录按空队列处理。 */
export function restoreOutgoingEntries(entries: unknown): readonly OutgoingEntry[] {
  if (!Array.isArray(entries)) return [];
  const restored: OutgoingEntry[] = [];
  for (const entry of entries) {
    if (isOutgoingEntry(entry) && entry.status !== "confirmed") restored.push(entry);
  }
  return restored;
}

function isOutgoingEntry(value: unknown): value is OutgoingEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<OutgoingEntry>;
  return (
    typeof entry.messageId === "string" &&
    (entry.status === "pending" ||
      entry.status === "failed" ||
      entry.status === "rejected" ||
      entry.status === "confirmed") &&
    typeof entry.queuedAt === "number" &&
    typeof entry.attempts === "number"
  );
}

function mapOutgoingEntry(
  entries: readonly OutgoingEntry[],
  messageId: string,
  update: (entry: OutgoingEntry) => OutgoingEntry,
): readonly OutgoingEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.messageId !== messageId) return entry;
    const updated = update(entry);
    if (updated !== entry) changed = true;
    return updated;
  });
  return changed ? next : entries;
}
