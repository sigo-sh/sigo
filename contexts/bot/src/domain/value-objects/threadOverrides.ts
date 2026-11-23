// 线程消息的编辑 / 撤回（SIG-256，ADR-0365 §8）：线上常量、metadata 形状与权限判据。
// 覆写按 message id 落库（`bot_thread_overrides`），读出时投影进消息 metadata；客户端写进新消息的同名键一律先剥掉。
// 零运行时依赖：本文件经 `.` 门进两壳，只放类型、字面量常量与纯函数。

/** 落在消息 `metadata` 里的键：编辑时刻（ISO，服务端投影）。有值 = 显示 Edited。 */
export const MESSAGE_EDITED_AT_METADATA_KEY = "editedAt";
/** 落在消息 `metadata` 里的键：撤回 (墓碑) 原因；只有作者撤回（`author`）。 */
export const MESSAGE_REMOVED_METADATA_KEY = "removed";

/** 编辑后的正文上限（同私信 / 群聊正文）与编辑时限（同私信）。撤回不设时限。 */
export const MESSAGE_EDIT_MAX_LENGTH = 4000;
export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

export type MessageRemovedReason = "author";

/** `metadata.editedAt` 解码；没有 / 坏形状 → null（不显示 Edited）。 */
export function editedAtOf(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const value = (metadata as Record<string, unknown>)[MESSAGE_EDITED_AT_METADATA_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}

/** `metadata.removed` 解码；没有 / 坏形状 → null（正常消息）。 */
export function removedReasonOf(metadata: unknown): MessageRemovedReason | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  return (metadata as Record<string, unknown>)[MESSAGE_REMOVED_METADATA_KEY] === "author"
    ? "author"
    : null;
}

/**
 * 编辑时限：从消息进线程的时刻起 `MESSAGE_EDIT_WINDOW_MS`。没有时刻（迁移前的老消息 / 客户端伪造）→ 不可编辑，
 * 与「历史消息不回填编辑态」一致。
 */
export function messageEditOpen(createdAt: string | null, nowMs: number): boolean {
  if (createdAt === null) return false;
  const at = Date.parse(createdAt);
  if (Number.isNaN(at)) return false;
  return nowMs - at <= MESSAGE_EDIT_WINDOW_MS;
}
