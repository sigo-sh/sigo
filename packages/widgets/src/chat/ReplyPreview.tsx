// 引用回复（ADR-0365 §8）：气泡上方的被引用摘录（`ReplyQuote`），与输入框上方「正在回复」的可取消条（`ReplyPreview`）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";

import type { ChatReplyRef } from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

/** 气泡上方的被引用摘录：目标已撤回 / 没加载到 → 占位文案。 */
export function ReplyQuote({
  reply,
  mine,
  unavailableLabel,
}: {
  readonly reply: ChatReplyRef;
  readonly mine: boolean;
  /** 目标不可见时的文案（群：Original message deleted）；缺省 Message unavailable。 */
  readonly unavailableLabel?: string;
}) {
  const { t } = useLingui();
  return (
    <div
      data-testid="chat-reply-quote"
      className={cn(
        "border-hair text-caption text-muted-foreground max-w-[80%] border-l-2 py-0.5 pl-2",
        mine && "text-right",
      )}
    >
      {reply.removed || reply.excerpt === null ? (
        <span className="italic">{unavailableLabel ?? t`Message unavailable`}</span>
      ) : (
        <span className="line-clamp-2">{reply.excerpt}</span>
      )}
    </div>
  );
}

/** 输入框上方的「正在回复」条（可取消）。`excerpt` = 被回复消息的纯文字（没有 = 占位）。 */
export function ReplyPreview({
  authorName,
  excerpt,
  onCancel,
}: {
  readonly authorName: string;
  readonly excerpt: string | null;
  readonly onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <div
      data-testid="chat-reply-preview"
      className="border-hair bg-fill-2 rounded-control flex items-center gap-2 border-l-2 px-2 py-1"
    >
      <div className="text-caption text-muted-foreground min-w-0 flex-1 truncate">
        {excerpt === null
          ? t`Message unavailable`
          : i18n._(
              msg({
                message: `Replying to ${ph({ peerName: authorName })}: ${ph({ body: excerpt })}`,
              }),
            )}
      </div>
      <Button
        type="button"
        size="small"
        iconOnly
        variant="ghost"
        aria-label={t`Cancel reply`}
        onClick={onCancel}
      >
        <X />
      </Button>
    </div>
  );
}
