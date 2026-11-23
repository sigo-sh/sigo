// bot 列表的线程摘要（SIGLA-1674）：最后消息预览与未读判定的纯函数。预览在消息落库时算好存进 bots 行，
// 列表接口只读 bots 表、不拉线程；2 行截断与时间格式化归客户端。

/** 预览存库上限（字符数，按 code point 计）：手机列表两行绰绰有余。 */
export const MESSAGE_PREVIEW_MAX_LENGTH = 140;

/** 一条消息的文字段 → 预览：拼接、折叠空白；没有文字 → null（调用方保留上一条的预览）。 */
export function messagePreview(texts: readonly string[]): string | null {
  const collapsed = texts.join(" ").replace(/\s+/g, " ").trim();
  if (collapsed === "") return null;
  const chars = Array.from(collapsed);
  if (chars.length <= MESSAGE_PREVIEW_MAX_LENGTH) return collapsed;
  return `${chars.slice(0, MESSAGE_PREVIEW_MAX_LENGTH - 1).join("")}…`;
}

/**
 * 一条消息里拿来做预览的文字段：tool part（`tool-*` / `dynamic-tool`）把消息切成几段，取最后一段有文字的。确认卡的
 * 续跑写进同一条 assistant 消息，卡之后的新回复才是「最后的消息」；卡还挂着时卡后没有文字，退回卡前那段。
 */
export function latestTextSegment(
  parts: readonly { readonly type: string; readonly text?: string }[],
): string[] {
  let segment: string[] = [];
  let latest: string[] = [];
  for (const part of parts) {
    if (part.type.startsWith("tool-") || part.type === "dynamic-tool") {
      segment = [];
    } else if (part.type === "text" && part.text !== undefined) {
      segment.push(part.text);
      if (part.text.trim() !== "") latest = segment;
    }
  }
  return latest;
}

/** 账户级未读：最后一条 assistant 消息晚于已读游标（定长 ISO 可字典序比较）；从未读过且有 assistant 消息 → 未读。 */
export function isBotUnread(bot: {
  readonly lastAssistantMessageAt: string | null;
  readonly lastReadAt: string | null;
}): boolean {
  if (bot.lastAssistantMessageAt === null) return false;
  return bot.lastReadAt === null || bot.lastAssistantMessageAt > bot.lastReadAt;
}
