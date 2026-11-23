// 线程内自带 key 失效卡（ADR-0239 §1「不静默回落」，稿 `web-bot-chat` · `allowance=keyInvalid`）：贴在输入框上方，输入框同时锁住。
// 两个出口：「Fix key」去设置页修 key；「Stop using my key」一键切回托管（key 保留，设置里可再打开）。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";

import { useSetBotModelAccess, type BotOwnerSession, type ChatInputBlock } from "@sigla/bot";
import { chatKeyNoticeCopy } from "@sigla/model-access/copy";
import { Button } from "@sigla/uikit/ui/button";

export function KeyInvalidNotice({
  session,
  block,
}: {
  readonly session: BotOwnerSession;
  readonly block: Extract<ChatInputBlock, { kind: "key" }>;
}) {
  const { t, i18n } = useLingui();
  const { title, body } = chatKeyNoticeCopy(i18n, block);
  const { locale } = useParams({ from: "/$locale" });
  const setAccess = useSetBotModelAccess(session);
  return (
    <div
      role="alert"
      data-testid="bot-key-invalid"
      className="bg-short/12 rounded-container flex flex-wrap items-start gap-2.5 px-3 py-2.5"
    >
      <AlertCircle className="text-short mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-short text-body font-medium">{title}</span>
        <span className="text-muted-foreground text-label">
          {setAccess.isError ? t`Couldn’t reach Bot. Check your connection and try again.` : body}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <Button
          size="small"
          variant="outline"
          data-testid="bot-key-invalid-stop"
          loading={setAccess.isPending}
          onClick={() => setAccess.mutate("hosted")}
        >
          {t`Stop using my key`}
        </Button>
        <Button asChild size="small" variant="primary">
          <Link to="/$locale/bot/settings" params={{ locale }} hash="models">
            {t`Fix key`}
          </Link>
        </Button>
      </span>
    </div>
  );
}
