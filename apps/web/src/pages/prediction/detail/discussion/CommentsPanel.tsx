import type { ReactElement, ReactNode } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import type {
  CommentAudience,
  CommentSort,
  CommentThread,
  OutcomeTokenIndex,
  UseCommentsResult,
} from "@sigla/prediction";
import { COMMENT_AUDIENCES, COMMENT_SORTS } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { isCommentEnumMember, SORT_MENU_ORDER } from "./commentFormat";
import { CommentThreadItem } from "./CommentThreadItem";

export interface CommentsPanelProps {
  /** `useComments` 的整份产物（纯件：所有取数事实都从这里进来，组件自己不发请求）。 */
  readonly comments: UseCommentsResult;
  readonly sort: CommentSort;
  readonly audience: CommentAudience;
  readonly onSortChange: (sort: CommentSort) => void;
  readonly onAudienceChange: (audience: CommentAudience) => void;
  readonly tokenIndex: OutcomeTokenIndex;
  readonly nowMs: number;
}

/**
 * CommentsPanel — Comments tab 的**纯渲染面**（PRD R-E3~R-E15，稿 `PDComments` 裁剪版）。
 *
 * 相对稿裁掉的（ADR-0088 D1「只读镜像」——**零写路**）：composer 整块（含 emoji / 图片按钮）·
 * `…` 菜单 · `Reply` 入口 · `You` 徽章 · 赞按钮（♡ 只剩图标 + 数字的 `<span>`）。
 * 🔴 **裁的方式是不渲染、不是禁用**：禁用控件宣称「这里本该能用」，比不渲染更坏。
 * 也**不外链官网**——那是同一条口径的另一半。
 *
 * 四态（R-E12）：3 行骨架 / 空流 / `Holders only` 空 / 失败 + Retry。
 * 🔴 **失败态必须与空态长得不一样**：上游 5xx 与「这条流上没人说话」是两件事，长成一个样等于把
 * 故障渲成正常空页（BFF 那侧禁 `?? []` 是同一条纪律的服务端半边）。
 */
export function CommentsPanel({
  comments,
  sort,
  audience,
  onSortChange,
  onAudienceChange,
  tokenIndex,
  nowMs,
}: CommentsPanelProps): ReactElement {
  const { t } = useLingui();

  const sortLabels: Record<CommentSort, string> = {
    newest: t`Newest`,
    oldest: t`Oldest`,
    "most-liked": t`Most liked`,
  };
  const audienceLabels: Record<CommentAudience, string> = {
    all: t`All comments`,
    holders: t`Holders only`,
  };

  const threads = visibleThreads(comments.threads);
  /**
   * 🔴 **失败态只在手上一条都没有时才出**：hook 恒 120s 轮询降级（R-D6），而 React Query 在
   * 后台重取失败时会把 `status` 翻成 error **却把已有数据留着** ⇒ 只看 `isError` 的话，一次瞬时
   * 502 会把读到一半的列表整段换成「Couldn't load comments.」。R-E12 的四态说的是**首次取数**。
   */
  const showFailure = comments.isError && threads.length === 0;

  return (
    <div className="flex flex-col gap-3" data-testid="prediction-comments">
      {/* 筛选 + 排序。composer 整块不渲 ⇒ **不留空槽**，这一行直接顶到 tab 分隔线下（R-E3）。 */}
      <div className="flex items-center gap-2">
        <ToggleGroup
          type="single"
          size="sm"
          value={audience}
          // Radix 给的是裸 `string`（且取消选中时给 `""`）⇒ 过一道成员判定再往上抛，
          // 断言式转型会让一个错值一路走到 queryKey 与端点白名单那边才炸。
          onValueChange={(value) =>
            isCommentEnumMember(COMMENT_AUDIENCES, value) && onAudienceChange(value)
          }
        >
          {COMMENT_AUDIENCES.map((key) => (
            <ToggleGroupItem key={key} value={key}>
              {audienceLabels[key]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="small" className="text-muted-foreground ml-auto gap-1.5">
              {sortLabels[sort]}
              <ChevronDown className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(value) =>
                isCommentEnumMember(COMMENT_SORTS, value) && onSortChange(value)
              }
            >
              {SORT_MENU_ORDER.map((key) => (
                <DropdownMenuRadioItem key={key} value={key}>
                  {sortLabels[key]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* 🔴 换档过渡只 dim、**不掐交互**（R-E5）：A-12 在 updown 上掐是安全闸——那里陈旧面挂的是
          上一窗的 tokenId，能点就等于放着让用户下错盘；评论区纯只读，掐了只是让人点不动。
          故这里不复用 `stalePanelClass`（它自带 `pointer-events-none`）。 */}
      <div
        className={cn(
          "flex flex-col gap-3 transition-opacity",
          comments.isStalePanel && "opacity-50",
        )}
        aria-busy={comments.isStalePanel || undefined}
      >
        {showFailure ? (
          <CommentsFailure onRetry={comments.refetch} />
        ) : comments.isLoading ? (
          <CommentsSkeleton />
        ) : (
          <>
            {/* 非顶插档的新评论细条：点它 = 整流重取回第 1 页（R-E14 / R1）——
                不把缓冲区插进当前列表，因为新评论在 `most-liked`/`holders` 上的正确位次只有服务端知道。 */}
            {comments.pendingCount > 0 && (
              <Button
                variant="secondary"
                size="small"
                className="w-full"
                onClick={comments.applyPending}
                data-testid="prediction-comments-pending"
              >
                <Plural value={comments.pendingCount} one="# new comment" other="# new comments" />
              </Button>
            )}

            {threads.length === 0 ? (
              <CommentsEmpty audience={audience} />
            ) : (
              <div className="flex flex-col">
                {threads.map((thread, index) => (
                  <CommentThreadItem
                    key={thread.root.id}
                    thread={thread}
                    tokenIndex={tokenIndex}
                    nowMs={nowMs}
                    hairline={index > 0}
                  />
                ))}
              </div>
            )}

            {/* 到底态**整个按钮不渲**、不留「没有更多了」文案（R-E11）；
                加载中原地 spinner + 禁点，**不做 `scrollIntoView`**（R-E15）。 */}
            {comments.hasNextPage && (
              <Button
                variant="secondary"
                className="w-full"
                loading={comments.isFetchingNextPage}
                onClick={comments.fetchNextPage}
              >
                <Trans>Load more</Trans>
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * `content.kind === "empty"` 的评论**整条不渲**（R-E9 / PRD R2）：剥完不可见字符什么都不剩且无附件
 * = 零信息，渲出来是个只有头像和时间的空壳。
 *
 * 根为空则**整串一起丢**（含它下面有正文的回复）。这一条 PRD 没写，判据借的是 domain 折树里那条
 * 同型教条：孤儿回复**宁可丢也不提升成根**——「丢掉最多是少渲一条，提升会让一条回复冒充顶层评论」。
 * 把回复留在屏上就得给它找个头，而它的头正是那条零信息的空壳。
 *
 * ⚠️ 这不影响 `hasMore`（BFF 数的是根条数），极端情形「一整页 6 条根全 empty ⇒ 列表看起来空」
 * 实测极罕见，PRD R2 显式接受。
 */
function visibleThreads(threads: readonly CommentThread[]): CommentThread[] {
  return threads
    .filter((thread) => thread.root.content.kind !== "empty")
    .map((thread) => ({
      root: thread.root,
      replies: thread.replies.filter((reply) => reply.content.kind !== "empty"),
    }));
}

/** 加载中 = 3 行骨架。🔴 **不用 `LogoLoading`**：整页 spinner 是「这一页还没到」的语义，这里到了。 */
function CommentsSkeleton(): ReactNode {
  return (
    <div className="flex flex-col gap-4 py-2" data-testid="prediction-comments-skeleton">
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex gap-[11px]">
          <Skeleton className="rounded-container size-[30px]" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-3 w-full max-w-[420px]" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 空态。`Holders only` 档有自己的文案——「没人说话」与「持仓的人里没人说话」是两件事，
 * 而 updown 面上后者**实测恒真**（ADR-0088 N2，已知且接受，别当 bug 修）。
 *
 * ⚠️ 空流与「归属实体不存在」**不区分**（R-E13）：上游同为 `200 + []`，结构上不可分。
 */
function CommentsEmpty({ audience }: { readonly audience: CommentAudience }): ReactNode {
  return (
    <p
      className="text-muted-foreground text-label m-0 py-[26px] text-center font-semibold"
      data-testid="prediction-comments-empty"
    >
      {audience === "holders" ? (
        <Trans>No comments from holders yet.</Trans>
      ) : (
        <Trans>No comments yet.</Trans>
      )}
    </p>
  );
}

/** 失败态：**真控件真 refetch**（R-E12），且与空态长得不一样（多一行标题 + 一个按钮）。 */
function CommentsFailure({ onRetry }: { readonly onRetry: () => void }): ReactNode {
  return (
    <div
      className="flex flex-col items-center gap-2.5 py-[26px]"
      data-testid="prediction-comments-error"
    >
      <p className="text-foreground text-label m-0 font-semibold">
        <Trans>Couldn&apos;t load comments.</Trans>
      </p>
      <Button variant="outline" size="small" onClick={onRetry}>
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}
