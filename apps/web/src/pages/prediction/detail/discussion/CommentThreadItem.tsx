import { useState, type ReactElement, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { Heart } from "lucide-react";

import type {
  CommentMedia,
  CommentThread,
  OutcomeTokenIndex,
  OutcomeTokenMeta,
  PredictionComment,
} from "@sigla/prediction";
import { projectHolderBadges } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Avatar, AvatarFallback, AvatarImage } from "@sigla/uikit/ui/avatar";

import {
  avatarColorClass,
  avatarInitial,
  formatBadgeShares,
  formatCommentAge,
  profileDisplayText,
} from "./commentFormat";

/**
 * 持仓徽章配色——**tone 走行内位次**、不看侧名：侧名是外部串（`Yes`/`Down`/队名），按名字猜色在
 * 非-Yes/No 盘上必然标反（本域已复发四次）。isYesNo 家族恒定不随冷暖轴翻转，updown 跟随
 * （ADR-0139 §10）。
 */
function badgeToneClass(meta: OutcomeTokenMeta | undefined): string {
  const isSecondSide = meta?.sideIndex === 1;
  if (meta?.isYesNo === true) {
    return isSecondSide ? "bg-outcome-no/15 text-outcome-no" : "bg-outcome-yes/15 text-outcome-yes";
  }
  return isSecondSide ? "bg-short/15 text-short" : "bg-long/15 text-long";
}

/**
 * CommentThreadItem — 一条根评论 + 它的回复（PRD R-E6~R-E10，稿 `PDComments` 的列表项裁剪版）。
 *
 * 折树在 domain（`groupCommentThreads`），这里只排版：
 * - **回复缩进一层**（左内边距对齐父头像右缘 = 头像 30px + 间距 11px），**不折叠、不限条数、
 *   不做「展开 N 条」**（R-E7）——上游本就严格一层，回复数少到不值得一套展开态。
 * - 🔴 `Reply` 字样 / `…` 菜单 / `You` 徽章**全删**，♡ 是 `<span>` 不是 `<button>`（R-E6）：
 *   只读镜像下这些控件按下去什么都不会发生。
 */
export function CommentThreadItem({
  thread,
  tokenIndex,
  nowMs,
  hairline,
}: {
  readonly thread: CommentThread;
  readonly tokenIndex: OutcomeTokenIndex;
  readonly nowMs: number;
  /** 列表里第一条不画上分隔线（稿口径：分隔线是**条与条之间**的）。 */
  readonly hairline: boolean;
}): ReactElement {
  return (
    <div className={cn("flex flex-col", hairline && "border-border border-t")}>
      <CommentRow comment={thread.root} tokenIndex={tokenIndex} nowMs={nowMs} />
      {thread.replies.map((reply) => (
        <div key={reply.id} className="pl-[41px]">
          <CommentRow comment={reply} tokenIndex={tokenIndex} nowMs={nowMs} />
        </div>
      ))}
    </div>
  );
}

function CommentRow({
  comment,
  tokenIndex,
  nowMs,
}: {
  readonly comment: PredictionComment;
  readonly tokenIndex: OutcomeTokenIndex;
  readonly nowMs: number;
}): ReactNode {
  const { t } = useLingui();
  // 四档判别式 → 最终显示串。**截地址是格式化、`Anon` 是文案**，两者按 06 D6 都归壳。
  const display = profileDisplayText(comment.author.displayName, t`Anon`);
  // domain 给的是降序数组 ≤8，壳**只渲 top 1**（R-E10 / PRD R3）：徽章是身份线索不是持仓报表，
  // 渲 8 个会把 handle 行挤爆。
  const badge = projectHolderBadges(comment.positions, tokenIndex)[0];
  // 判别式逐档取（**不写 `?? null` 兜底**：四档各有各的字段，漏一档要在这里编译红，不是静默少渲）。
  const content = comment.content;
  const text = content.kind === "text" || content.kind === "text-media" ? content.text : null;
  const media = content.kind === "media" || content.kind === "text-media" ? content.media : null;

  return (
    <div className="flex gap-[11px] py-3">
      <Avatar className="rounded-container size-[30px]">
        {comment.author.avatarUrl !== null && (
          <AvatarImage src={comment.author.avatarUrl} alt="" className="rounded-container" />
        )}
        <AvatarFallback
          className={cn(
            "text-foreground rounded-container text-label font-mono font-extrabold",
            avatarColorClass(display),
          )}
        >
          {avatarInitial(display)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {/* 🔴 `break-all` 不是给正常 handle 准备的，是给**这种**准备的：线上实测存在
              `displayUsernamePublic: true` 且 `name` 是 `0x92dE…-1777726296666`（60+ 字符、零空格）
              的行——它一条就有 421px 宽，窄屏主列只有 ~340px。
              ⚠️ 顺带订正 ADR-0088 的一条实测结论：「`displayUsernamePublic=true` 的 name 全是真
              handle」**有反例**（本条就是系统占位串形态却标了 public）。展示口径不改（判据仍是那个
              布尔，与官网平价），改的只是它撑不撑破卡。 */}
          <span className="text-foreground text-label font-mono font-bold break-all">
            {display}
          </span>
          {/* 手写这枚 chip 而不用 `@sigla/uikit` 的 `Badge`：它的 `color` 只有
              default/brand/orange/green/blue/red 六档，**没有 long/short**——市场两侧的语义色在本仓
              是 `--long`/`--short`，用 `green`/`red`（success/destructive）等于换了一套语义 token，
              而用 `className` 把它的配色覆盖掉又正是 uikit 组合规则禁止的那件事。 */}
          {badge !== undefined && (
            <span
              className={cn(
                "rounded-control text-caption inline-flex items-center gap-1 px-1.5 py-0.5 font-extrabold tracking-[0.02em]",
                badgeToneClass(tokenIndex.get(badge.tokenId)),
              )}
            >
              {formatBadgeShares(badge.shares)} {badge.side}
            </span>
          )}
          <span className="text-muted-foreground text-label font-medium">
            {formatCommentAge(comment.createdAtIso, nowMs)}
          </span>
        </div>
        {text !== null && (
          // `break-all` 而不是 `break-words`：无空格长串（合约地址 / 一长条 emoji）撑破卡是实拍过的形态。
          <p className="text-muted-foreground text-body m-0 mt-0.5 leading-relaxed break-all">
            {text}
          </p>
        )}
        {media !== null && <CommentMediaImage media={media} />}
        {/* ♡ = 图标 + 数字的**死文本**（无 hover / 无 cursor / 无 onClick）——赞不了就别做成按钮。 */}
        <div className="mt-1.5 flex items-center">
          <span className="text-muted-foreground text-label inline-flex items-center gap-1.5 font-semibold">
            <Heart className="size-3.5" />
            {comment.likeCount}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * GIF（R-E8）：`max-h` 钉死 + `loading="lazy"`，**失败整块摘掉**——不占位、不出 alt 框。
 *
 * 手写 `<img onError>` 而不是走 uikit 的 `AvatarImage` 那类 Radix 件：Radix 的加载态在 jsdom 里
 * 永远停在 idle（图根本不加载），「失败摘掉」这条闸会**恒绿**（票 03 的原型教训）。
 */
function CommentMediaImage({ media }: { readonly media: CommentMedia }): ReactNode {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={media.url}
      alt={media.altText ?? ""}
      loading="lazy"
      onError={() => setFailed(true)}
      className="rounded-container mt-2 max-h-[220px] max-w-full object-contain"
      data-testid="prediction-comment-media"
    />
  );
}
