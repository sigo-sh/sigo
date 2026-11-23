// 平台合成消息的 id 前缀（投影里的合成消息，不落线程；ADR-0327 §1「文本信任」）：核心生成它们，routines 的 Routine 视图据此认出「不是用户本人发言」。

/** 压缩前置块的消息 id 前缀。 */
export const COMPACTION_PRELUDE_MESSAGE_PREFIX = "sigla-compaction-summary-";
/** 审批台账块的消息 id 前缀。 */
export const APPROVAL_LEDGER_MESSAGE_PREFIX = "sigla-approval-ledger-";
/** 插回历史的审批回执合成消息的 id 前缀。 */
export const APPROVAL_RECEIPT_MESSAGE_PREFIX = "approval-receipt:";
