// 线程内托管熔断卡（ADR-0239 §8，SIGLA-1951，稿 `web-bot-chat` · `allowance=busy`）：贴在输入框上方，输入框同时锁住。
// 版式同额度耗尽卡；对外只说「bot 忙」，不出现预算 / 美元数 / 模型名 / provider。熔断解除后由读模型重读自动解锁。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Info } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

export function HostedBusyNotice() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <div
      role="status"
      data-testid="bot-hosted-busy"
      className="bg-warning/12 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <Info className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-warning text-body font-medium">{t`Your bot is busy right now`}</span>
        <span className="text-muted-foreground text-label">
          {t`Try again in a few minutes, or use your own API key to keep going.`}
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
