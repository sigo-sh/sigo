// Bot 首页输入框 + 建议问题（稿 `web-bot` home）：已登录首页与未登录首页共用。发送去哪由宿主决定。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { ArrowUp } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { Textarea } from "@sigla/uikit/ui/textarea";

export function BotHomeComposer({
  text,
  onTextChange,
  onSend,
  canSend,
  picker,
}: {
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly onSend: () => void;
  /** 除空文本外的发送条件（如已选中 bot）。 */
  readonly canSend: boolean;
  /** 输入框左下角的 bot 选择（未登录没有 bot，不给）。 */
  readonly picker?: ReactNode;
}) {
  const { t } = useLingui();
  const suggestions = [
    t`How are my positions doing?`,
    t`What moved overnight?`,
    t`Warn me when margin gets tight`,
  ];
  const sendable = canSend && text.trim().length > 0;
  const send = () => {
    if (sendable) onSend();
  };
  return (
    <>
      <form
        className="bg-fill-2 ring-input-well-edge rounded-surface flex flex-col gap-2.5 p-3.5 ring-1"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <Textarea
          aria-label={t({ message: "Message", context: "message-noun" })}
          data-testid="bot-home-input"
          placeholder={t`Ask a bot…`}
          rows={2}
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          className="min-h-12 resize-none border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="flex items-center gap-1.5">
          {picker}
          <span className="flex-1" />
          <Button
            type="submit"
            size="regular"
            iconOnly
            aria-label={t({ message: "Send", context: "chat-send" })}
            data-testid="bot-home-send"
            disabled={!sendable}
            className="size-[30px] rounded-full"
          >
            <ArrowUp className="size-[15px]" />
          </Button>
        </div>
      </form>

      <div className="-mt-3.5 flex flex-wrap justify-center gap-2">
        {suggestions.map((suggestion) => (
          <Button
            key={suggestion}
            type="button"
            variant="outline"
            size="small"
            className="text-muted-foreground text-label h-[30px] rounded-full px-3"
            onClick={() => onTextChange(suggestion)}
          >
            {suggestion}
          </Button>
        ))}
      </div>
    </>
  );
}
