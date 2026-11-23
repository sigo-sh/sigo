// 会话增量同步的协议形状（ADR-0237 决策 2，承 ADR-0229 §2–§3 / ADR-0235 §协议契约）。传输无关：Bot 走 `agents` WS 的
// `sigla_thread_*` 帧、社交走 SocialDirectConversation DO 的 WS——各自的 wire 解码在各 context，解出来都落成这里的帧交给 store。
//
// 零运行时依赖：只放类型、字面量常量与纯函数。

/** reset 推最近多少条、`loadOlder` 一页上限、delta 最多多少条（超了退回 reset）。两个来源同口径（ADR-0229 / ADR-0235）。 */
export const CONVERSATION_PAGE_SIZE = 50;

/** 增量游标：本地副本的末条消息 id + 它收到的会话版本号；握手时交给连接器。 */
export interface ConversationCursor {
  readonly lastMessageId: string;
  readonly version: number;
}

/**
 * 连上那一帧。`messages` 按会话顺序，客户端按 id 替换、新 id 追加到末尾。`version` = 服务端发出这一帧时的会话版本号。
 * `B` 是[[未读分界]]的形状：Bot 是 `last_read_at`（ISO 串），社交是 `last_read_seq`（整数）——契约不重算未读，只搬运。
 */
export type ConversationSyncFrame<M, B> =
  | {
      readonly kind: "sync";
      readonly mode: "delta";
      readonly messages: readonly M[];
      readonly version: number;
      /** 从未打开过 = null。 */
      readonly readBoundary: B | null;
    }
  | {
      readonly kind: "sync";
      /** 游标不可用：客户端丢弃本地副本，以这最近 {@link CONVERSATION_PAGE_SIZE} 条为准（ADR-0230 §4）。 */
      readonly mode: "reset";
      readonly messages: readonly M[];
      readonly version: number;
      readonly hasOlder: boolean;
      readonly readBoundary: B | null;
    };

/** 其余增量帧（新增 / 被修改的消息）。 */
export interface ConversationDeltaFrame<M> {
  readonly kind: "delta";
  readonly messages: readonly M[];
  readonly version: number;
}

export type ConversationFrame<M, B> = ConversationSyncFrame<M, B> | ConversationDeltaFrame<M>;

/** `loadOlder` 的结果：最早一条之前（不含）的至多 `limit` 条，按会话正序。 */
export interface LoadOlderResult<M> {
  readonly messages: readonly M[];
  readonly hasOlder: boolean;
}

/** `loadOlder` 时游标已不在会话里（Bot：`cursor_not_found`）：store 作废游标、换一代连接拿 reset。 */
export class ConversationCursorLostError extends Error {
  constructor() {
    super("conversation cursor lost");
    this.name = "ConversationCursorLostError";
  }
}

/** 连接器回流给 store 的口。 */
export interface ConversationFrameSink<M, B> {
  readonly onFrame: (frame: ConversationFrame<M, B>) => void;
  /** 底层连接开 / 关（发送置灰、离线态）。 */
  readonly onConnected: (connected: boolean) => void;
}

/**
 * store 对连接器的契约（ADR-0237 决策 2）：各 context 实现，store 不认识传输。
 * - `handshake(since, sink)`：带增量游标建流，返回停止函数；游标由 store 现读（副本读完之后）交给连接器。
 * - `loadOlder(oldest, limit)`：最早一条之前的一页。传整条消息而不是 id——Bot 按 id 翻、社交按 seq 翻，各取所需。
 * - `markRead(message)`：阅读推进到这条消息。Bot 的服务端在连上时自己标已读（ADR-0229 §2），实现为空操作；社交按它的 seq 写
 *   `last_read_seq`。同 `loadOlder`，传整条消息让各来源各取所需。
 */
export interface ConversationConnector<M, B> {
  readonly handshake: (
    since: ConversationCursor | null,
    sink: ConversationFrameSink<M, B>,
  ) => () => void;
  readonly loadOlder: (oldest: M, limit: number) => Promise<LoadOlderResult<M>>;
  readonly markRead: (message: M) => Promise<void>;
}
