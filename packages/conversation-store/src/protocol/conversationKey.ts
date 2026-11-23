// 会话的身份（ADR-0237 决策 1）：来源 × 该来源内的 id。Bot 线程 = `bot` × botId；私信 / 群频道 = `dm` / `group` × channelId。
// 存储不合并（Bot 线程所有者私有、社交频道多人共享），合并的只是协议、store 与投影形状——所以键里带来源。

export type ConversationSource = "bot" | "dm" | "group";

export interface ConversationKey {
  readonly source: ConversationSource;
  readonly id: string;
}

/** 注册表 / 本地副本用的扁平键：`<source>:<id>`。 */
export function formatConversationKey(key: ConversationKey): string {
  return `${key.source}:${key.id}`;
}
