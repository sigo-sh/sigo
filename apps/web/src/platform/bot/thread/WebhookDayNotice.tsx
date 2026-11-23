// 线程顶部的 webhook 系统提示（ADR-0305 §8，SIGLA-2446）：webhook Routine 今天第一次过期丢弃 / 队列满被拒 / 日量顶满时出，贴在输入框
// 上方、不锁输入框，跨 UTC 日自然消失。这三种都不推送（日量顶满另有一条所有者级通知），明细在该 Routine 的投递记录里。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Info, ShieldAlert } from "lucide-react";

import type { WebhookThreadNotice } from "@sigla/routines";
import { Button } from "@sigla/uikit/ui/button";

export function WebhookDayNotice({
  notice,
  onOpenRoutine,
}: {
  readonly notice: WebhookThreadNotice;
  readonly onOpenRoutine?: ((routineId: string) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const { name } = notice;
  const copy = {
    stale: {
      title: i18n._(msg({ message: `${name} skipped late signals today` })),
      body: t`Signals that arrived too late, or waited in line too long, weren’t acted on.`,
    },
    busy: {
      title: i18n._(msg({ message: `${name} turned signals away today` })),
      body: t`Signals came in faster than the routine could run, so some were refused.`,
    },
    daily_limit: {
      title: i18n._(msg({ message: `${name} hit today’s webhook limit` })),
      body: t`It refuses new signals until 00:00 UTC. If you didn’t expect this, the address may have leaked: generate a new one in the routine’s settings.`,
    },
  }[notice.kind];
  const Icon = notice.kind === "daily_limit" ? ShieldAlert : Info;
  return (
    <div
      role="status"
      data-testid={`bot-webhook-notice-${notice.kind}`}
      className="bg-fill rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <Icon
        className={
          notice.kind === "daily_limit"
            ? "text-warning mt-0.5 size-4 shrink-0"
            : "text-foreground mt-0.5 size-4 shrink-0"
        }
        aria-hidden="true"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-foreground text-body font-medium">{copy.title}</span>
        <span className="text-muted-foreground text-label">{copy.body}</span>
      </span>
      {onOpenRoutine !== undefined && (
        <Button
          size="small"
          variant="ghost"
          className="shrink-0"
          onClick={() => onOpenRoutine(notice.routineId)}
        >
          {t`Deliveries`}
        </Button>
      )}
    </div>
  );
}
