// 模板示例对话（SIGLA-1952，ADR-0239 §9）：静态示例线程，不调模型、不连线程；卡片与真线程同一套渲染器。
// 未登录与已登录都可看；底部「启用模板」交给宿主（未登录时宿主先走登录门）。
import { useLingui } from "@lingui/react/macro";

import type { TemplateExampleMessage } from "@sigla/bot";
import { BOT_TEMPLATES, TEMPLATE_EXAMPLE_THREADS, templateExampleCards } from "@sigla/bot/shell";
import { parseChatMarkdown } from "@sigla/chat-kernel";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { RichText } from "@sigla/widgets/chat";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import { BotThreadCard } from "@/platform/bot/thread/cards/BotThreadCard";

import { THREAD_CARDS, threadCardKey } from "../../../platform/bot/thread/threadCards";
import { TEMPLATE_COPY, type AvailableTemplateKey } from "../botCopy";
import { TEMPLATE_EXAMPLE_REPLY_COPY } from "./templateExampleCopy";

export function TemplateExampleDialog({
  templateKey,
  onOpenChange,
  onUse,
  using,
}: {
  /** null = 关着。 */
  readonly templateKey: AvailableTemplateKey | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onUse: (key: AvailableTemplateKey) => void;
  readonly using: boolean;
}) {
  return (
    <Dialog open={templateKey !== null} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="bot-template-example">
        {templateKey !== null && (
          <ExampleBody templateKey={templateKey} onUse={onUse} using={using} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ExampleBody({
  templateKey,
  onUse,
  using,
}: {
  readonly templateKey: AvailableTemplateKey;
  readonly onUse: (key: AvailableTemplateKey) => void;
  readonly using: boolean;
}) {
  const { t, i18n } = useLingui();
  const copy = TEMPLATE_COPY[templateKey];
  const avatar = BOT_TEMPLATES.find((item) => item.key === templateKey)?.avatar;
  const { messages } = TEMPLATE_EXAMPLE_THREADS[templateKey];
  const textOf = (message: TemplateExampleMessage) => {
    if (message.from === "routine") return i18n._(copy.task);
    const reply = TEMPLATE_EXAMPLE_REPLY_COPY[message.id];
    return reply === undefined ? message.text : i18n._(reply);
  };
  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-3">
          {avatar ? <BotAvatar avatar={avatar} size={32} /> : null}
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            <DialogTitle className="flex items-center gap-2">
              {i18n._(copy.name)}
              <Badge size="sm">{t({ message: "Example", context: "bot-template-example" })}</Badge>
            </DialogTitle>
            <DialogDescription>{i18n._(copy.when)}</DialogDescription>
          </div>
        </div>
      </DialogHeader>
      <div
        data-thin-scroll
        className="-mx-1 flex max-h-[60vh] flex-col gap-5 overflow-y-auto px-1"
        data-testid={`bot-template-example-${templateKey}`}
      >
        {messages.map((message) => (
          <ExampleMessage key={message.id} message={message} text={textOf(message)} />
        ))}
      </div>
      <p className="text-muted-foreground text-label">
        {t`Sample numbers for illustration. Your bot works with your own account.`}
      </p>
      <DialogFooter>
        <Button
          data-testid={`bot-template-example-use-${templateKey}`}
          loading={using}
          onClick={() => onUse(templateKey)}
        >
          {t`Use template`}
        </Button>
      </DialogFooter>
    </>
  );
}

function ExampleMessage({
  message,
  text,
}: {
  readonly message: TemplateExampleMessage;
  readonly text: string;
}) {
  const { t } = useLingui();
  if (message.from !== "bot")
    return (
      <div className="flex">
        <div className="bg-fill-2/60 rounded-surface flex max-w-[85%] flex-col gap-1.5 px-3.5 py-2.5">
          {message.from === "routine" && (
            <span className="bg-fill-2 text-muted-foreground rounded-control text-caption w-fit px-1.5 leading-4">
              {t({ message: "Routine", context: "bot-run-source" })}
            </span>
          )}
          <span className="text-muted-foreground text-body-lg leading-6 break-words whitespace-pre-wrap">
            {text}
          </span>
        </div>
      </div>
    );
  const cards = templateExampleCards(message, THREAD_CARDS);
  return (
    <article className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <RichText text={parseChatMarkdown(text)} />
      </div>
      {cards.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {cards.map((card) => (
            <BotThreadCard key={threadCardKey(card)} card={card} />
          ))}
        </div>
      )}
    </article>
  );
}
