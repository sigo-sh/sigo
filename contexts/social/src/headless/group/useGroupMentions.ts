// 群页的提及交互（SIGLA-2293 / SIG-249），两壳共用：@ 选人候选与「跳到下一条 @」。
// 草稿与区间维护在 `@sigla/chat-kernel` 的 composer（两壳同一条逻辑）；这里只留群特有的候选与跳转。
import { useState } from "react";

import type { GroupInboxMentionView } from "../../domain/value-objects/groupInboxProtocol";

export interface GroupMentionJump {
  /** 本频道还没跳过的 @ 条数（0 = 不显示按钮）。 */
  readonly pendingCount: number;
  /** 取下一条（seq 最小的）并划掉；没有 → null。 */
  readonly next: () => GroupInboxMentionView | null;
}

/**
 * 「跳到下一条 @」（ADR-0281 §3）：打开群时还没读到的 @——标已读会很快把收件箱里的清掉，所以第一次拿到非空列表时
 * 记下来，之后逐条跳、跳过的划掉。只在当前频道里跳（seq 按频道编号）。
 */
export function useGroupMentionJump(
  mentions: readonly GroupInboxMentionView[],
  channelId: string | null,
): GroupMentionJump {
  const [opened, setOpened] = useState<readonly GroupInboxMentionView[] | null>(null);
  // 只记第一次非空的那份（渲染期按上一帧调整状态，React 文档的「存前一次渲染的信息」写法）。
  if (opened === null && mentions.length > 0) setOpened(mentions);
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set());
  const pending = (opened ?? [])
    .filter((mention) => mention.channelId === channelId && !visited.has(mention.messageId))
    .sort((a, b) => a.seq - b.seq);
  return {
    pendingCount: pending.length,
    next: () => {
      const first = pending[0];
      if (first === undefined) return null;
      setVisited((current) => new Set([...current, first.messageId]));
      return first;
    },
  };
}
