// 设置页 Usage 区顶部的每日额度卡（稿 `web-bot-settings` · access=hosted，ADR-0239 §9）：已用比例条 + 重置时刻 +
// 「新人加赠 · N 天后到期」（SIGLA-1947）。数据是 `GET /model-access`，比例 / 天数由 bot domain 算好，这里只格式化。
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import type { ModelUsageView } from "@sigla/bot";
import { hostedUsageCard } from "@sigla/bot/shell";
import { cn } from "@sigla/uikit";

import { useResetTime } from "../../../platform/bot/thread/allowanceCopy";

const FILL = {
  normal: "bg-foreground",
  low: "bg-warning",
  exhausted: "bg-short",
} as const;

export function HostedUsageLimit({ usage }: { readonly usage: ModelUsageView }) {
  const { t } = useLingui();
  const resetTime = useResetTime();
  const card = hostedUsageCard(usage, new Date());
  const time = resetTime(card.resetsAt);
  const percent = card.usedPercent;
  return (
    <div
      data-testid="bot-settings-usage-limit"
      className="bg-card rounded-container flex flex-col gap-2.5 p-4 shadow-[inset_0_0_0_1px_var(--border)]"
    >
      <span className="text-body flex items-center gap-2">
        <span className="flex-1 font-medium">{t`Daily usage limit`}</span>
        <span className="text-label text-muted-foreground">
          <Trans>Resets at {time}</Trans>
        </span>
      </span>
      <span
        role="progressbar"
        aria-label={t`Daily usage limit`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="bg-fill-2 h-1.5 rounded-full"
      >
        <span
          className={cn("block h-full rounded-full", FILL[card.tone])}
          style={{ width: `${percent}%` }}
        />
      </span>
      <span className="text-label text-muted-foreground flex items-center gap-2">
        <span className="flex-1">
          {card.tone === "exhausted" ? (
            t`100% used · bots reply again after it resets`
          ) : (
            <Trans>{percent}% used</Trans>
          )}
        </span>
        {card.welcomeBonusDaysLeft !== null && (
          <span
            data-testid="bot-settings-welcome-bonus"
            className="text-caption text-info bg-info/15 rounded-full px-2 py-0.5"
          >
            <Plural
              value={card.welcomeBonusDaysLeft}
              one="Welcome bonus · # day left"
              other="Welcome bonus · # days left"
            />
          </span>
        )}
      </span>
    </div>
  );
}
