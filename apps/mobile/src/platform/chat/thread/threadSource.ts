// 线程渲染器的来源契约（SIGLA-2135）：Bot 线程与私信共用列表 / 落点 / 未读分界，渲染器只认这些面。
// 消息形状与未读规则由来源注入（Bot：`botUnreadRule`；私信：`dmItemUnreadRuleFor`），列表本身不知道谁是 bot。
import type { ConversationSyncState, ReadingAnchor } from "@sigla/conversation-store";

export interface ThreadSource<M extends { readonly id: string }, B> {
  readonly messages: readonly M[];
  readonly syncState: ConversationSyncState;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  /** [[未读分界]]：形状由来源定（Bot ISO 时刻、私信 seq）。 */
  readonly readBoundary: B | null;
  /** [[阅读锚点]]（决定首次落点）；私信暂不落盘，恒 null。 */
  readonly readingAnchor: ReadingAnchor | null;
  readonly saveReadingAnchor: (anchor: ReadingAnchor | null) => void;
}
