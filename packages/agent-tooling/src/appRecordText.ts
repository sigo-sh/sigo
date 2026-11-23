// 应用写进模型上下文的合成文本的识别（惰性内容检查据此不把它们算作所有者原话）。原住 bot 的 `approvalReceipts` /
// `compactionPlan`，下沉到契约层：connectors 的 `contentProvenance` 与 bot 共用（ADR-0327 §1，SIG-143）。

/** 插回历史的回执 / 账本合成消息（user 角色）的开头：应用写的、不是所有者说的。 */
export const APP_RECORD_TEXT_PREFIXES = [
  "[Approval receipt, recorded by the app",
  "[Approval ledger, recorded by the app",
] as const;

/**
 * 压缩摘要前置块的说明（ADR-0242 §4 / §12「历史数字带日期、以较新的为准」）。写在块里而不是 system prompt：平台规则是行为 eval 录像的
 * 哈希键，没压缩过的线程投影也不该变。
 */
export const COMPACTION_PRELUDE_HEADER =
  "[Earlier conversation, compacted by the platform] The older part of this thread was moved out of your context and is summarised below. This is not a new message from the user. Every entry carries its date; when entries conflict, the newer one wins. The constraints under 「用户约束」 are the user's own words and stay in effect until the user changes them. Numbers here are historical: call tools for current prices, positions and balances, and give the date whenever you cite a historical number.";

/** 这段文本是摘要前置合成消息（模型写的摘要，不是所有者原话）。 */
export function isCompactionPreludeText(text: string): boolean {
  return text.startsWith(COMPACTION_PRELUDE_HEADER);
}
