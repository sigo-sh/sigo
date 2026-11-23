// 线程内云电脑额度用尽卡（ADR-0255 §3，稿 `web-bot-chat-computer-usage` · access=byok）：BYOK 所有者的平台额度只有云电脑会扣，
// 用尽时对话照常、云电脑停到重置——贴在输入框上方，不锁输入框。托管耗尽走「回答」场景的 `AllowanceExhaustedNotice`。
// 不出现美元数。升级入口：定价页未上线，「Upgrade」与「Usage」都先指向设置里的用量区（SIGLA-2201 票面偏差）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Info } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

import { useResetTime } from "./allowanceCopy";

export function ComputerAllowanceNotice({ resetsAt }: { readonly resetsAt: string }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const time = useResetTime()(resetsAt);
  return (
    <div
      role="status"
      data-testid="bot-computer-allowance-exhausted"
      className="bg-warning/12 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <Info className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-warning text-body font-medium">
          {t`Your computer is out of today’s usage`}
        </span>
        <span className="text-muted-foreground text-label">
          {i18n._(
            msg({
              message: `Chat keeps working on your own key. Scripts can run again at ${ph({ time })}.`,
            }),
          )}
        </span>
      </span>
      <Button asChild size="small" variant="ghost" className="shrink-0">
        <Link to="/$locale/bot/settings" params={{ locale }}>
          {t`Usage`}
        </Link>
      </Button>
      <Button asChild size="small" variant="primary" className="shrink-0">
        <Link to="/$locale/bot/settings" params={{ locale }}>
          {t`Upgrade`}
        </Link>
      </Button>
    </div>
  );
}
