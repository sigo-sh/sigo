import { useState, type ReactElement } from "react";

import {
  useComments,
  type CommentAudience,
  type CommentSort,
  type CommentStreamRef,
  type OutcomeTokenIndex,
} from "@sigla/prediction";

import { useNowMs } from "../../useNowMs";
import { CommentsPanel } from "./CommentsPanel";

/**
 * CommentsTab — Comments tab 的**取数与状态接线**（票 14）。渲染全在 `CommentsPanel` 里。
 *
 * 拆成两件的理由是**判据**不是覆盖率：四态、失败态 ≠ 空态、Retry 真 refetch、`hasMore:false` 不留
 * 「没有更多了」这些条只有把面做成纯件才判得动（T8 十条夹具全打 `CommentsPanel`），
 * 而 hook 那半的判据（缓冲区去重 / 顶插 / 轮询）已由 `useComments.integration.test.ts` 钉死。
 *
 * 两个旋钮是**组件态**（不进 URL）：评论区不是可深链的面，进 URL 只会与 updown 的 `?view=`/`?side=`
 * 争同一条搜索参数的语义。换档 = offset 归零的整流重取，hook 那边靠 queryKey 自动完成。
 */
export function CommentsTab({
  stream,
  tokenIndex,
}: {
  readonly stream: CommentStreamRef;
  readonly tokenIndex: OutcomeTokenIndex;
}): ReactElement {
  const [sort, setSort] = useState<CommentSort>("newest");
  const [audience, setAudience] = useState<CommentAudience>("all");
  const comments = useComments({ stream, sort, audience });
  /**
   * 相对时间的时钟——**本区块唯一那一份 ticker**（别在这里另起一个 setInterval）。
   *
   * 🔴 **截到分钟**再往下传：相对时间最细就是「N 分钟前」，逐秒传下去只会让整屏评论每秒重渲一遍
   * 而印出来的字一模一样。
   */
  const nowMinuteMs = Math.floor(useNowMs() / 60_000) * 60_000;

  return (
    <CommentsPanel
      comments={comments}
      sort={sort}
      audience={audience}
      onSortChange={setSort}
      onAudienceChange={setAudience}
      tokenIndex={tokenIndex}
      nowMs={nowMinuteMs}
    />
  );
}
