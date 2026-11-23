// 线程内额度耗尽卡（ADR-0239 §9，稿 `web-bot-chat` · `allowance=exhausted`）：贴在输入框上方，输入框同时锁住。
// 对外只说 Usage / usage limit，不出现模型名、provider、美元数（ADR-0239「修订」）。升级入口等定价上线再加。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Info } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

import { useResetTime } from "./allowanceCopy";

export function AllowanceExhaustedNotice({ resetsAt }: { readonly resetsAt: string | null }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const time = useResetTime()(resetsAt);
  return (
    <div
      role="status"
      data-testid="bot-allowance-exhausted"
      className="bg-warning/12 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <Info className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-warning text-body font-medium">
          {t`You’ve reached today’s usage limit`}
        </span>
        <span className="text-muted-foreground text-label">
          {time === null
            ? t`Your bots can reply again after your usage resets. To keep going now, use your own API key.`
            : i18n._(
                msg({
                  message: `Your bots can reply again at ${ph({ time })}. To keep going now, use your own API key.`,
                }),
              )}
        </span>
      </span>
      <Button asChild size="small" variant="primary" className="shrink-0">
        <Link to="/$locale/bot/settings" params={{ locale }} hash="models">
          {t`Use your own key`}
        </Link>
      </Button>
    </div>
  );
}
