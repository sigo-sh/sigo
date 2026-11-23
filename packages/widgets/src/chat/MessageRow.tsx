// 一条消息（ADR-0365 §4）：自己的靠右、对方的靠左；引用摘录、有序内容块（卡片 → `CardSlot`、附件 → 壳注入、文字 → `RichText`）、
// 悬停操作、表情条、状态行（已编辑 / 发送失败重试 / 未送达 + 壳追加的 meta）。只认 `ChatMessageView`，不 import 任何 context；
// 来源相关的文案（墓碑 / 未送达原因 / 审核占位）由壳经 `labels` 给。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  hasMenuActions,
  type ChatAction,
  type ChatAttachment,
  type ChatMessageView,
  type Entity,
} from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { Bubble } from "./Bubble";
import { CardSlot } from "./CardSlot";
import { MessageActions, type MessageActionLabels } from "./MessageActions";
import { ReactionBar } from "./ReactionBar";
import { ReplyQuote } from "./ReplyPreview";
import { RichText } from "./RichText";

/**
 * 内容块 key（react-doctor no-array-index-as-key）：消息内容只追加、不重排（ADR-0365 §1），
 * 用块内容签名；同签名的重复块补出现序号，避免拿数组下标当 key。
 */
function contentBlockKeys(content: ChatMessageView["content"]): readonly string[] {
  const counts = new Map<string, number>();
  return content.map((block) => {
    const signature =
      block.type === "card"
        ? `card:${block.kind}`
        : block.type === "attachments"
          ? `attachments:${block.items.map((item) => item.position).join(",")}`
          : `text:${block.text
              .map((rich) =>
                rich.kind === "list"
                  ? `list:${rich.items.length}`
                  : rich.kind === "table"
                    ? `table:${rich.rows.length}`
                    : `${rich.kind}:${rich.inlines.length}`,
              )
              .join(",")}`;
    const occurrence = counts.get(signature) ?? 0;
    counts.set(signature, occurrence + 1);
    return `${signature}#${occurrence}`;
  });
}

export interface MessageRowLabels {
  /** 墓碑文案；缺省 Message unsent。 */
  readonly removed?: string;
  /** 别人待审消息的占位；缺省 This message is under review. */
  readonly hidden?: string;
  /** 未送达（`rejected`）的说明；缺省 Not delivered. This message can’t be sent. `null` = 壳自己画（如群发送拒收行的插槽）。 */
  readonly rejected?: string | null;
  /** 引用目标不可见；缺省 Message unavailable。 */
  readonly replyUnavailable?: string;
}

export interface MessageRowProps {
  readonly message: ChatMessageView;
  readonly mine: boolean;
  /** 来源算好的可做操作（`actionsOf`）。 */
  readonly actions: readonly ChatAction[];
  readonly quickReactions: readonly string[];
  readonly onAction: (action: ChatAction) => void;
  readonly onReact: (emoji: string) => void;
  /** 点开正文里的 entity；缺省 = 只读。 */
  readonly onOpenEntity?: (entity: Entity) => void;
  /** 这个 entity 当前能不能点（币种标签按市场清单判，SIG-251）；缺省 = 能。 */
  readonly isEntityOpenable?: (entity: Entity) => boolean;
  /** 附件块怎么画（壳注入：取图要走来源的媒体端口）。 */
  readonly renderAttachments?: (items: readonly ChatAttachment[]) => ReactNode;
  /** 正在原位编辑：替换整条消息的内容（壳给 `InlineEditor`）。 */
  readonly editor?: ReactNode;
  readonly labels?: MessageRowLabels;
  readonly actionLabels?: MessageActionLabels;
  /** 来源特有的菜单项（群：置顶 / staff 处置），由壳注入。 */
  readonly menuExtras?: (close: () => void) => ReactNode;
  /** 状态行末尾壳追加的项（私信：Seen / Sent as a request）。 */
  readonly meta?: ReactNode;
  /** 消息最下方壳追加的块（操作失败提示、审核中说明…）。 */
  readonly footer?: ReactNode;
  /**
   * 正文排版：`bubble` = 气泡（私信 / 群聊）；`plain` = 整宽无底色（bot 回答，文档式长文）。
   * 块顺序始终按 `content` 原序，文字与卡片交替时不丢序（ADR-0365 §1）。
   */
  readonly textVariant?: "bubble" | "plain";
}

export function MessageRow({
  message,
  mine,
  actions,
  quickReactions,
  onAction,
  onReact,
  onOpenEntity,
  isEntityOpenable,
  renderAttachments,
  editor,
  labels,
  actionLabels,
  menuExtras,
  meta,
  footer,
  textVariant = "bubble",
}: MessageRowProps) {
  const { t } = useLingui();
  const align = mine ? "items-end" : "items-start";

  if (message.removed !== null)
    return (
      <div
        data-testid="chat-message"
        data-status="removed"
        className={cn("flex flex-col gap-1", align)}
      >
        <div
          data-testid="chat-message-removed"
          className="text-caption text-muted-foreground rounded-surface border-hair border border-dashed px-3 py-2 italic"
        >
          {labels?.removed ?? t`Message unsent`}
        </div>
        {footer}
      </div>
    );

  if (editor !== undefined)
    return (
      <div
        data-testid="chat-message"
        data-status="editing"
        className={cn("flex flex-col gap-1", align)}
      >
        {editor}
      </div>
    );

  const lastTextIndex = message.content.findLastIndex((block) => block.type === "text");
  const blockKeys = contentBlockKeys(message.content);
  const hidden = message.underReview === "hidden";
  const canRetry = actions.includes("retry");
  const menu = hasMenuActions(actions) ? (
    <MessageActions
      actions={actions}
      reactions={message.reactions}
      mine={mine}
      quickReactions={quickReactions}
      {...(actionLabels === undefined ? {} : { labels: actionLabels })}
      {...(menuExtras === undefined ? {} : { menuExtras })}
      onAction={onAction}
      onReact={onReact}
    />
  ) : null;
  return (
    <div
      data-testid="chat-message"
      data-status={message.status}
      className={cn("group flex max-w-full flex-col gap-1", align)}
    >
      {message.replyTo !== null && (
        <ReplyQuote
          reply={message.replyTo}
          mine={mine}
          {...(labels?.replyUnavailable === undefined
            ? {}
            : { unavailableLabel: labels.replyUnavailable })}
        />
      )}
      {message.content.map((block, index) => {
        if (block.type === "card")
          return <CardSlot key={blockKeys[index]} kind={block.kind} payload={block.payload} />;
        if (block.type === "attachments") {
          if (renderAttachments === undefined) return null;
          return (
            <div key={blockKeys[index]} className="max-w-full">
              {renderAttachments(block.items)}
            </div>
          );
        }
        if (hidden)
          return index === lastTextIndex ? (
            <Bubble key={blockKeys[index]} mine={mine} italic>
              {labels?.hidden ?? t`This message is under review.`}
            </Bubble>
          ) : null;
        if (block.text.length === 0) return null;
        const textNode =
          textVariant === "plain" ? (
            <div className="text-body-lg leading-6 break-words">
              <RichText
                text={block.text}
                tone={mine ? "mine" : "theirs"}
                {...(onOpenEntity === undefined ? {} : { onOpenEntity })}
                {...(isEntityOpenable === undefined ? {} : { isEntityOpenable })}
              />
            </div>
          ) : (
            <Bubble mine={mine} dimmed={message.status === "sending"}>
              <RichText
                text={block.text}
                tone={mine ? "mine" : "theirs"}
                {...(onOpenEntity === undefined ? {} : { onOpenEntity })}
                {...(isEntityOpenable === undefined ? {} : { isEntityOpenable })}
              />
            </Bubble>
          );
        return (
          <div
            key={blockKeys[index]}
            className={cn("flex w-full max-w-full items-center gap-1", mine && "flex-row-reverse")}
          >
            {textNode}
            {index === lastTextIndex && menu}
          </div>
        );
      })}
      {hidden && lastTextIndex < 0 && (
        <Bubble mine={mine} italic>
          {labels?.hidden ?? t`This message is under review.`}
        </Bubble>
      )}
      {lastTextIndex < 0 && !hidden && menu !== null && (
        <div className={cn("flex items-center gap-1", mine && "flex-row-reverse")}>{menu}</div>
      )}
      <ReactionBar
        reactions={message.reactions}
        readOnly={!actions.includes("react")}
        onReact={onReact}
      />
      <div className={cn("flex items-center gap-2", mine && "flex-row-reverse")}>
        {message.edited && (
          <span data-testid="chat-message-edited" className="text-caption text-muted-foreground">
            {t`Edited`}
          </span>
        )}
        {canRetry && (
          <Button
            type="button"
            size="small"
            variant="ghost"
            data-testid="chat-message-retry"
            className="text-destructive h-auto p-0"
            onClick={() => onAction("retry")}
          >
            {t`Not sent. Tap to retry`}
          </Button>
        )}
        {message.status === "rejected" && labels?.rejected !== null && (
          <span data-testid="chat-message-rejected" className="text-caption text-destructive">
            {labels?.rejected ?? t`Not delivered. This message can’t be sent.`}
          </span>
        )}
        {meta}
      </div>
      {footer}
    </div>
  );
}
