import { ArrowUp, Mic, Plus } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { cn } from "./lib/utils.ts";

type MessageComposerProps = {
  /** 视觉隐藏的标签，读屏念这一句（如「给 Iris 发消息」）。 */
  label: string;
  placeholder?: string;
  /** 发送去掉首尾空白后的草稿；空白草稿不发送。 */
  onSend: (text: string) => void;
  /** 传了才显示左侧「+」（添加附件）。 */
  onAttach?: () => void;
  /** 传了才显示麦克风（按住说话）。 */
  onVoice?: () => void;
  disabled?: boolean;
  className?: string;
};

const ROUND_BUTTON =
  "grid size-9 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-fill-regular text-fg-muted transition-colors outline-none hover:bg-fill-strong hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4";

/**
 * 胶囊消息输入框（决策 0055）：浮起的大胶囊，左「+」、中间文本、右麦克风与实心圆形发送按钮。
 * ⏎ 发送、⇧⏎ 换行；输入法组合中的回车只确认候选，不发送。
 */
function MessageComposer({
  label,
  placeholder,
  onSend,
  onAttach,
  onVoice,
  disabled = false,
  className,
}: MessageComposerProps) {
  const [draft, setDraft] = useState("");
  function send() {
    const text = draft.trim();
    if (!text || disabled) return;
    onSend(text);
    setDraft("");
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }
  return (
    <div
      data-slot="message-composer"
      data-disabled={disabled || undefined}
      className={cn(
        // 单行高 48，圆角 24 即高度一半；多行增高时保持 24，不变成大半圆。
        "flex min-h-12 w-full items-end gap-2 rounded-bubble bg-surface-popover py-1.5 pr-1.5 pl-2.5 shadow-rest ring-[0.5px] ring-line-hair",
        className,
      )}
    >
      {onAttach && (
        <button
          type="button"
          aria-label="Add attachment"
          disabled={disabled}
          onClick={onAttach}
          className={ROUND_BUTTON}
        >
          <Plus aria-hidden="true" />
        </button>
      )}
      <label className="flex min-w-0 flex-1 self-center">
        <span className="sr-only">{label}</span>
        <textarea
          rows={1}
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="field-sizing-content max-h-40 min-h-6 flex-1 resize-none border-0 bg-transparent px-1 text-body-lg text-fg outline-none placeholder:text-fg-subtle disabled:cursor-not-allowed"
        />
      </label>
      {onVoice && (
        <button
          type="button"
          aria-label="Hold to speak"
          disabled={disabled}
          onClick={onVoice}
          className={ROUND_BUTTON}
        >
          <Mic aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        aria-label="Send"
        disabled={disabled}
        onClick={send}
        className="grid size-9 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-fill-primary text-fg-on-primary transition-colors outline-none hover:bg-fill-primary/90 focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-popover disabled:cursor-not-allowed disabled:opacity-50"
      >
        <ArrowUp aria-hidden="true" className="size-4" strokeWidth={2.25} />
      </button>
    </div>
  );
}

export { MessageComposer };
export type { MessageComposerProps };
