// webhook 审批卡头（SIGLA-2445，ADR-0305 §6）：webhook 来件唤起的 venue 写卡上，写明「由外部来件触发 · Routine 名 · 来件于 <时间>」，
// 列信号快照（ticker / action / price，照抄来件、不翻译）与没过的那几条校验——用户一眼看出为什么没自动执行。各 HL 写卡共用。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Webhook } from "lucide-react";

import { formatClockTime } from "@sigla/shared-kernel";
import type { WebhookApprovalHeader, WebhookSignalReason } from "@sigla/trade-execution";

function useCheckText(): (reason: WebhookSignalReason, deviationPct: string | null) => string {
  const { t, i18n } = useLingui();
  return (reason, deviationPct) => {
    switch (reason) {
      case "webhook_action_missing":
        return t`The signal has no action, so the direction can’t be checked.`;
      case "webhook_action_mismatch":
        return t`The order’s direction doesn’t match the signal.`;
      case "webhook_ticker_mismatch":
        return t`The market doesn’t match the signal’s ticker.`;
      case "webhook_price_deviation":
        return deviationPct === null
          ? t`The signal price is too far from the mark price.`
          : i18n._(
              msg({
                message: `The signal price is ${ph({ pct: deviationPct })}% away from the mark price.`,
              }),
            );
      case "webhook_venue_unsupported":
        return t`Signals can only be checked for Hyperliquid orders.`;
    }
  };
}

export function WebhookApprovalHeaderBlock({ header }: { readonly header: WebhookApprovalHeader }) {
  const { t, i18n } = useLingui();
  const checkText = useCheckText();
  const time = formatClockTime(Date.parse(header.receivedAt), i18n.locale);
  const routine = header.routineName ?? t`Deleted routine`;
  const seconds = header.secondsBeforeCard;
  const received =
    seconds === null
      ? i18n._(msg({ message: `Received at ${ph({ time })}` }))
      : i18n._(
          msg({ message: `Received at ${ph({ time })}, ${ph({ seconds })}s before this card` }),
        );
  const signal = [header.action?.toUpperCase(), header.ticker, header.price && `@ ${header.price}`]
    .filter((part) => part !== null && part !== undefined && part !== "")
    .join(" ");
  return (
    <div
      data-testid="approval-webhook"
      className="bg-fill-2 rounded-control flex flex-col gap-1.5 px-2.5 py-2"
    >
      <div className="flex items-start gap-2">
        <Webhook className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-label leading-4 font-semibold">
            {t`Triggered by an external webhook`} · {routine}
          </span>
          <span
            data-testid="approval-webhook-received"
            className="text-muted-foreground text-label leading-4"
          >
            {received}
          </span>
          <span
            data-testid="approval-webhook-signal"
            className="text-muted-foreground text-label font-mono leading-4 break-words"
          >
            {signal === "" ? t`Signal: no ticker, action or price` : `${t`Signal`}: ${signal}`}
          </span>
        </span>
      </div>
      {header.failedChecks.length > 0 && (
        <ul data-testid="approval-webhook-checks" className="flex flex-col gap-0.5 pl-5.5">
          {header.failedChecks.map((reason) => (
            <li
              key={reason}
              data-testid={`approval-webhook-check-${reason}`}
              className="text-warning text-label leading-4"
            >
              {checkText(reason, header.deviationPct)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
