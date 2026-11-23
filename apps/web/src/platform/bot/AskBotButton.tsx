import type { JSX } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Sparkles } from "lucide-react";

import type { ChatAttachment } from "@sigla/bot";
import { Button } from "@sigla/uikit/ui/button";

import { useTradeBotDock } from "./tradeBotDock";

function askLabel(i18n: I18n, coin: string): string {
  return i18n._(msg`Ask a bot about ${coin}`);
}

/**
 * 持仓 / 挂单行的就近入口（SIGLA-1816，ADR-0201 §1）：切到交易页下单栏 `Bot` tab，并把这一行作为上下文附件
 * （只带 coin / oid，不带数字）。只在交易页、且有 Bot 所有者会话时出现——其余页面不嵌 Bot（§2）。
 */
export function AskBotButton({
  attachment,
}: {
  // 行入口只带 coin 类附件；交易员地址卡走个人主页入口，不经这里
  readonly attachment: Extract<ChatAttachment, { readonly coin: string }>;
}): JSX.Element | null {
  const { i18n } = useLingui();
  const enabled = useTradeBotDock((state) => state.entriesEnabled);
  const openBot = useTradeBotDock((state) => state.openBot);
  if (!enabled) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="regular"
      iconOnly
      aria-label={askLabel(i18n, attachment.coin)}
      title={askLabel(i18n, attachment.coin)}
      data-testid="ask-bot-button"
      className="text-muted-foreground hover:text-foreground size-5 p-0 hover:bg-transparent"
      onClick={() => openBot({ attachment })}
    >
      <Sparkles className="size-3.5" />
    </Button>
  );
}
