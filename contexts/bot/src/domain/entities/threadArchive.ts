import type { TaintSource } from "@sigla/agent-tooling";

/**
 * 一个 bot 的冷归档状态（SIGLA-2009，ADR-0242 §1）：归档的叶子、搬了几代、搬走的行有没有污染，以及最近的失败留痕。
 * 存储见 bot 迁移集 `bot_thread_archive`；正文在 R2（{@link ArchiveStore}，ADR-0328），位置索引在 `bot_archive_messages`。
 */
export interface ThreadArchiveState {
  readonly botId: string;
  /** 归档的叶子（最近一次搬走的最后一行）；没搬成功过 = null。 */
  readonly leafId: string | null;
  readonly generations: number;
  readonly archivedRows: number;
  /** 搬走的行里的污染来源（untrusted 包装或污染 Run 的产出，ADR-0292 §1；只增不减，非空即污染）。 */
  readonly taintSources: readonly TaintSource[];
  /** 搬走的行里有自定义端点 Run 的产出（ADR-0241 §5，只增不减）。 */
  readonly customOrigin: boolean;
  readonly lastArchivedAt: string | null;
  /** 自上次成功以来连续失败的次数。 */
  readonly failures: number;
  readonly lastFailureAt: string | null;
  readonly lastFailureReason: ArchiveFailureReason | null;
}

/** 搬家失败的原因码：`duplicate_message_id` = 归档里已有同 id 的行（撞主键，卡死信号）；其余归 `internal`。 */
export type ArchiveFailureReason = "duplicate_message_id" | "internal";

/** 一次搬家的结果（同一事务里落盘）。 */
export interface ArchivedSpan {
  readonly leafId: string;
  readonly rows: number;
  readonly taintSources: readonly TaintSource[];
  readonly customOrigin: boolean;
}

/**
 * 归档里的一条消息（ADR-0328 §1）：搬家时从 Think 读出的落盘形态，附件已水合回原位（Think 把附件字节抽在别的表里，搬走后那些表行随引用
 * 一起回收，所以归档必须自带全文）。`message` 就是 Think 交出的 UIMessage（`loadOlder` 原样回给客户端）。
 */
export interface ArchivedMessage {
  readonly id: string;
  /** 搬家时它在热尾里的父消息（本代首行 = 上一代叶子或 null）。只做留档，读路径按 `(generation, ordinal)` 排序。 */
  readonly parentId: string | null;
  readonly role: string;
  /** Think 行的落盘时刻（ISO）。 */
  readonly recordedAt: string;
  /** Think 行的内容摘要；留存改写后由改写方重算。 */
  readonly contentHash: string | null;
  readonly message: unknown;
}

/** 一条归档消息在哪一代、代内第几条（`bot_archive_messages`）。 */
export interface ArchiveLocation {
  readonly messageId: string;
  readonly generation: number;
  readonly ordinal: number;
}

/**
 * 归档正文存储端口（ADR-0328 §3）：每次搬家写一代对象，键由 `(botId, generation)` 决定——重放即覆盖同一对象（幂等）。实现方
 *（`apps/bot` 的 R2）在内存里缓存最近若干代的解码结果，改写 / 删除走同一个端口并失效缓存。
 */
export interface ArchiveStore {
  /** 写一代（根 → 叶）。同代重写覆盖。 */
  writeGeneration(
    botId: string,
    generation: number,
    messages: readonly ArchivedMessage[],
  ): Promise<void>;
  /** 读一代；对象不存在 → null。 */
  readGeneration(botId: string, generation: number): Promise<readonly ArchivedMessage[] | null>;
  /** 按位置批量取（同代只读一次）。找不到的不在结果里。 */
  messagesAt(
    botId: string,
    locations: readonly ArchiveLocation[],
  ): Promise<Map<string, ArchivedMessage>>;
  /** 改写一代（connector 留存清除 / skill 硬删清副本）：覆盖对象并失效缓存。 */
  rewriteGeneration(
    botId: string,
    generation: number,
    messages: readonly ArchivedMessage[],
  ): Promise<void>;
  /** 删一个 bot 的全部代（删 bot）。幂等。 */
  deleteBot(botId: string): Promise<void>;
  /** 删本所有者的全部归档（硬删所有者）。幂等。 */
  deleteOwner(): Promise<void>;
}
