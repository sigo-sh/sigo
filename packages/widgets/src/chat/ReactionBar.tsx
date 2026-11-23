// 消息下的表情聚合条（ADR-0365 §8）：点一个 = 加 / 取消同款；`readOnly`（不能回应时）只展示。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ChatReaction } from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

export function ReactionBar({
  reactions,
  readOnly,
  onReact,
}: {
  readonly reactions: readonly ChatReaction[];
  readonly readOnly: boolean;
  readonly onReact: (emoji: string) => void;
}) {
  const { i18n } = useLingui();
  if (reactions.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {reactions.map((reaction) => (
        <Button
          key={reaction.emoji}
          type="button"
          size="small"
          radius="full"
          variant="ghost"
          data-testid={`chat-reaction-${reaction.emoji}`}
          aria-pressed={reaction.mine}
          disabled={readOnly}
          aria-label={i18n._(msg({ message: `React with ${ph({ emoji: reaction.emoji })}` }))}
          className={cn(
            "text-caption h-6 gap-1 px-2 font-normal disabled:cursor-default disabled:opacity-100",
            reaction.mine
              ? "bg-info/12 ring-info/40 text-foreground ring-1"
              : "bg-fill-2 hover:bg-fill",
          )}
          onClick={() => onReact(reaction.emoji)}
        >
          <span aria-hidden="true">{reaction.emoji}</span>
          <span className="tabular-nums">{reaction.count}</span>
        </Button>
      ))}
    </div>
  );
}
