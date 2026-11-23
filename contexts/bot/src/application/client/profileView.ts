// 画像页的读模型（SIGLA-2023，稿 `web-bot-settings`）：排序、写满、「See message」跳回哪条原话——壳只管格式化。
import type {
  ProfileEntryView,
  ProfileSnapshot,
} from "../../domain/value-objects/proposalProtocol";

/** 新的在上（服务端按 `updated_at` 先后给）。 */
export function profileEntriesNewestFirst(
  entries: readonly ProfileEntryView[],
): ProfileEntryView[] {
  return [...entries].sort((a, b) =>
    a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
  );
}

/** 写满：`usedPercent` 取条数与 token 两个上限里较高的那个（SIGLA-2022），到 100 即写满。 */
export function profileIsFull(snapshot: ProfileSnapshot): boolean {
  return snapshot.usedPercent >= 100;
}

/** 「See message」跳回的原话：bot 写的、那个 bot 还在、记得是哪条消息；手写 / 改写过的、bot 已删的 → null。 */
export function profileEntrySourceMessage(
  entry: ProfileEntryView,
): { readonly botId: string; readonly messageId: string } | null {
  if (
    entry.source === "user" ||
    entry.sourceBotName === null ||
    entry.sourceBotId === null ||
    entry.sourceMessageId === null
  )
    return null;
  return { botId: entry.sourceBotId, messageId: entry.sourceMessageId };
}

/** 展示用的已用 %（两壳的检查栏 / 设置行 / 进度条共用）：夹在 0–100，服务端算法变了也不出「120%」。 */
export function profileUsedPercent(snapshot: ProfileSnapshot): number {
  return Math.min(100, Math.max(0, snapshot.usedPercent));
}
