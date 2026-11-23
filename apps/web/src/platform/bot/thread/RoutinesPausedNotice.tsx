// 线程内「Routine 当日额度用完」提示（ADR-0239 §5，稿 `web-bot-chat` · `allowance=routinesPaused`）：贴在输入框上方，不锁输入框——
// 用户自己发消息照常，Routine 到重置时刻自动恢复。数据源 `GET /model-access.usage.routinesPausedUntil`（SIGLA-1949）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Info } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

import { useResetTime } from "./allowanceCopy";

export function RoutinesPausedNotice({ until }: { readonly until: string }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const time = useResetTime()(until);
  return (
    <div
      role="status"
      data-testid="bot-routines-paused"
      className="bg-fill rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <Info className="text-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-foreground text-body font-medium">
          {time === null
            ? t`Routines are paused for today`
            : i18n._(msg({ message: `Routines are paused until ${ph({ time })}` }))}
        </span>
        <span className="text-muted-foreground text-label">
          {t`They reached their share of today’s usage. You can still chat; checks resume on their own.`}
        </span>
      </span>
      <Button asChild size="small" variant="ghost" className="shrink-0">
        <Link to="/$locale/bot/settings" params={{ locale }}>
          {t`Usage`}
        </Link>
      </Button>
    </div>
  );
}
