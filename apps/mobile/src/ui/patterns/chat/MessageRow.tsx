// 一条消息（统一聊天界面 ADR-0365 §4，mobile）：自己的靠右、对方的靠左；引用摘录、有序内容块
// （卡片 → `CardSlot`、附件 → 壳注入、文字 → `RichText`）、右滑回复 / 长按动作、表情条、状态行
// （已编辑 / 发送失败重试 / 未送达 + 壳追加的 meta）。只认 `ChatMessageView`，不 import 任何 context；
// 来源相关的文案（墓碑 / 未送达原因 / 审核占位）由壳经 `labels` 给。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { hasMenuActions } from "../../../platform/chat/chatKernelBridge";
import { SwipeActions } from "../../infra/swipe-actions/SwipeActions";
import { Button } from "../../primitives/button/Button";
import { Bubble } from "./Bubble";
import { CardSlot } from "./CardSlot";
import type { ChatAction, ChatAttachment, ChatMessageView, Entity } from "./chatTypes";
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
  readonly onAction: (action: ChatAction) => void;
  readonly onReact: (emoji: string) => void;
  /** 长按打开动作菜单；缺省 = 没有菜单入口。 */
  readonly onOpenActions?: (message: ChatMessageView) => void;
  /** 点开正文里的 entity；缺省 = 只读。 */
  readonly onOpenEntity?: (entity: Entity) => void;
  /** 这个 entity 当前能不能点（币种标签按市场清单判，SIG-251）；缺省 = 能。 */
  readonly isEntityOpenable?: (entity: Entity) => boolean;
  /** 附件块怎么画（壳注入：取图要走来源的媒体端口）。 */
  readonly renderAttachments?: (items: readonly ChatAttachment[]) => ReactNode;
  /** 正在原位编辑：替换整条消息的内容（壳给编辑器）。 */
  readonly editor?: ReactNode;
  readonly labels?: MessageRowLabels;
  /** 状态行末尾壳追加的项（私信：Seen / Sent as a request）。 */
  readonly meta?: ReactNode;
  /** 消息最下方壳追加的块（操作失败提示、审核中说明、发送拒收行…）。 */
  readonly footer?: ReactNode;
}

export function MessageRow({
  message,
  mine,
  actions,
  onAction,
  onReact,
  onOpenActions,
  onOpenEntity,
  isEntityOpenable,
  renderAttachments,
  editor,
  labels,
  meta,
  footer,
}: MessageRowProps) {
  const { t } = useLingui();
  const align = mine ? "items-end" : "items-start";
  const testID = `chat-message-${message.id}`;

  if (message.removed !== null)
    return (
      <View testID={testID} className={`gap-1.5 ${align}`}>
        <View
          testID="chat-message-removed"
          className="border-hair max-w-[80%] rounded-card border border-dashed px-3 py-2"
        >
          <Text className="text-body italic text-text-3">
            {labels?.removed ?? t`Message unsent`}
          </Text>
        </View>
        {footer}
      </View>
    );

  if (editor !== undefined)
    return (
      <View testID={testID} className={`gap-1.5 ${align}`}>
        {editor}
      </View>
    );

  const hidden = message.underReview === "hidden";
  const canRetry = actions.includes("retry");
  const menu = hasMenuActions(actions) && onOpenActions !== undefined;
  const lastTextIndex = message.content.findLastIndex((block) => block.type === "text");
  const blockKeys = contentBlockKeys(message.content);
  // 有序内容块原序渲染：文字 / 卡片 / 附件交替时顺序不丢（ADR-0365 §1）。
  const content = (
    <>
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
          const attachments = (
            <View key={blockKeys[index]} className="max-w-full">
              {renderAttachments(block.items)}
            </View>
          );
          if (!menu) return attachments;
          return (
            <Pressable
              key={blockKeys[index]}
              accessibilityRole="button"
              accessibilityLabel={t`Message actions`}
              delayLongPress={350}
              onLongPress={() => onOpenActions(message)}
            >
              <View className="max-w-full">{renderAttachments(block.items)}</View>
            </Pressable>
          );
        }
        if (hidden) {
          if (index !== lastTextIndex) return null;
          return (
            <Bubble key={blockKeys[index]} mine={mine}>
              <Text className="text-title italic text-text-3">
                {labels?.hidden ?? t`This message is under review.`}
              </Text>
            </Bubble>
          );
        }
        const bubble = (
          <Bubble
            key={blockKeys[index]}
            mine={mine}
            dimmed={message.status === "sending"}
            testID="chat-bubble"
          >
            <RichText
              text={block.text}
              tone={mine ? "mine" : "theirs"}
              {...(onOpenEntity === undefined ? {} : { onOpenEntity })}
              {...(isEntityOpenable === undefined ? {} : { isEntityOpenable })}
            />
          </Bubble>
        );
        if (!menu) return bubble;
        return (
          // 长按只挂在文字气泡上：卡片有自己的点按，不该被消息动作菜单吃掉。
          <Pressable
            key={blockKeys[index]}
            accessibilityRole="button"
            accessibilityLabel={t`Message actions`}
            delayLongPress={350}
            onLongPress={() => onOpenActions(message)}
          >
            {bubble}
          </Pressable>
        );
      })}
      {hidden && lastTextIndex < 0 && (
        <Bubble mine={mine}>
          <Text className="text-title italic text-text-3">
            {labels?.hidden ?? t`This message is under review.`}
          </Text>
        </Bubble>
      )}
    </>
  );

  return (
    <View testID={testID} className={`gap-1.5 ${align}`}>
      <View className="w-full">
        <SwipeActions
          testID={`${testID}-swipe`}
          actions={[]}
          leadingActions={
            actions.includes("reply")
              ? [
                  {
                    key: "reply",
                    label: t`Reply`,
                    icon: "arrow-undo-outline",
                    tone: "info",
                    onPress: () => onAction("reply"),
                  },
                ]
              : []
          }
        >
          <View className={mine ? "w-full items-end" : "w-full items-start"}>{content}</View>
        </SwipeActions>
      </View>
      {!hidden && (
        <ReactionBar
          reactions={message.reactions}
          readOnly={!actions.includes("react")}
          onReact={onReact}
        />
      )}
      <View className={`flex-row items-center gap-2 ${mine ? "flex-row-reverse" : ""}`}>
        {message.edited && (
          <Text testID="chat-message-edited" className="text-caption text-text-3">
            {t`Edited`}
          </Text>
        )}
        {canRetry && (
          <Button
            testID="chat-message-retry"
            variant="ghost"
            size="small"
            onPress={() => onAction("retry")}
          >
            {t`Not sent. Tap to retry`}
          </Button>
        )}
        {message.status === "rejected" && labels?.rejected !== null && (
          <Text testID="chat-message-rejected" className="text-caption text-short">
            {labels?.rejected ?? t`Not delivered. This message can’t be sent.`}
          </Text>
        )}
        {meta}
      </View>
      {footer}
    </View>
  );
}
