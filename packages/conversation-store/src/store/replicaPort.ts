import type { ConversationReplica } from "../state/conversationState";

/**
 * [[本地副本]]（含待发送队列，ADR-0252 第 17 条）的落盘端口（ADR-0230，ADR-0237 决策 1）：壳实现加密存储（web / desktop = IndexedDB + WebCrypto AES-GCM 不可导出
 * 密钥；mobile = `expo-sqlite/kv-store` 密文 + Keychain 随机钥），本包只读 / 写 / 清。副本只作展示、从不参与判定。
 *
 * `owner` 是调用方给的不透明所有者键（同一设备换账户后读不到别人的副本）；`conversation` 是 {@link formatConversationKey}
 * 的扁平键（`bot:<botId>` / `dm:<channelId>` …）。实现须按调用顺序落盘：清除之后不得被更早发起的写回填。
 */
export interface ConversationReplicaPort<M> {
  readonly read: (owner: string, conversation: string) => Promise<ConversationReplica<M> | null>;
  readonly write: (
    owner: string,
    conversation: string,
    replica: ConversationReplica<M>,
  ) => Promise<void>;
  /** 会话被删（bot 被删 / 退群）：只清这一条的副本。 */
  readonly remove: (owner: string, conversation: string) => Promise<void>;
  /** 登出 / 会话被拒 / 切换账户：清掉本机全部副本（一台设备同一时刻只属于一个所有者）。 */
  readonly clear: () => Promise<void>;
}
