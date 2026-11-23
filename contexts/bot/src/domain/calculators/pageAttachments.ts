// 页面附件进模型投影（SIGLA-2013，ADR-0242 §2 / §9）：每条带附件的 user 消息在自己正文后多一段独立 text part，历史消息也一样。
// 附件留在 system 时，每条带附件的消息都让整段历史未命中缓存；挂在各自消息上，前缀逐字节稳定。
// 只存在于投影：附件仍只在 `metadata` 里，线程本体（Think transcript）不改写，也就不进摘要输入、账本原话核对与线程回读。
import type { UIMessage } from "ai";

import {
  attachmentsOfMetadata,
  describeAttachmentsForModel,
} from "../value-objects/chatAttachment";

/** 没有任何带附件的 user 消息 → null（不替换 Think 的默认转换）。 */
export function historyWithPageAttachments(messages: readonly UIMessage[]): UIMessage[] | null {
  let hasAttachment = false;
  const history = messages.map((message) => {
    if (message.role !== "user") return message;
    const text = describeAttachmentsForModel(attachmentsOfMetadata(message.metadata));
    if (text === null) return message;
    hasAttachment = true;
    return { ...message, parts: [...message.parts, { type: "text" as const, text }] };
  });
  return hasAttachment ? history : null;
}
