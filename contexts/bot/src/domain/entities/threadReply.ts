import type { ReplyAuthorKind } from "../value-objects/threadAnnotations";

/**
 * 一条用户消息的回复引用（SIG-250）：`message_id` 引用了线程里的 `reply_to_message_id`。快照在发送时拍下，
 * 目标之后搬进冷归档 / 被压缩也不改。`nonce` 是注入模型上下文时 untrusted 包装的稳定分隔标记。
 */
export interface ThreadReplyRecord {
  readonly messageId: string;
  readonly replyToMessageId: string;
  readonly author: ReplyAuthorKind;
  /** 折叠空白的纯文字，≤ `REPLY_EXCERPT_MAX_CHARS`；目标没有文字 = ""。 */
  readonly excerpt: string;
  readonly nonce: string;
  readonly createdAt: string;
}
