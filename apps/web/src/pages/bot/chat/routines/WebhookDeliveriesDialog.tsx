// webhook Routine 的投递记录（SIGLA-2441，ADR-0305 §11）：MAC 通过、进了 DO 的每封来件一行——结局、来源 IP / 国家、解析出的信号字段与降级说明、
// 去重键、脱敏原文。供所有者排查「alert 为什么没跑」与发现陌生来源（泄露自助止血：看到陌生 IP → 重新生成 / 撤销地址）。
// 来件是外部数据：原文按纯文本等宽原样显示，不走 markdown、不做链接；字段名与值照抄，不翻译。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useWebhookDeliveries,
  type WebhookDeliveryOutcome,
  type WebhookDeliveryView,
} from "@sigla/routines";
import { webhookSignalEntries } from "@sigla/routines/shell";
import { formatChartDate } from "@sigla/shared-kernel";
import { Badge } from "@sigla/uikit/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@sigla/uikit/ui/empty";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { useWebhookNoteText } from "@/platform/bot/thread/cards/webhookNoteText";

type BadgeColor = "default" | "green" | "orange" | "red" | "blue";

/** 结局徽标色：起了 Run 的绿、重复的蓝、被拒的按「发送方能修 / 你要处理」分橙红。 */
const OUTCOME_COLOR: Readonly<Record<WebhookDeliveryOutcome, BadgeColor>> = {
  accepted: "green",
  queued: "green",
  duplicate: "blue",
  stale: "orange",
  too_large: "orange",
  busy: "orange",
  inactive: "red",
  unknown_token: "red",
  daily_limit: "red",
};

function useOutcomeLabel() {
  const { i18n } = useLingui();
  return (outcome: WebhookDeliveryOutcome): string => {
    switch (outcome) {
      case "accepted":
        return i18n._(msg({ message: "Run started", comment: "Webhook delivery log: outcome" }));
      case "queued":
        return i18n._(msg({ message: "Queued", comment: "Webhook delivery log: outcome" }));
      case "duplicate":
        return i18n._(
          msg({ message: "Duplicate · skipped", comment: "Webhook delivery log: outcome" }),
        );
      case "stale":
        return i18n._(
          msg({ message: "Signal too old · skipped", comment: "Webhook delivery log: outcome" }),
        );
      case "inactive":
        return i18n._(
          msg({
            message: "Routine not active · skipped",
            comment: "Webhook delivery log: outcome",
          }),
        );
      case "too_large":
        return i18n._(
          msg({ message: "Too large · rejected", comment: "Webhook delivery log: outcome" }),
        );
      case "unknown_token":
        return i18n._(
          msg({ message: "Old address · rejected", comment: "Webhook delivery log: outcome" }),
        );
      case "busy":
        return i18n._(
          msg({ message: "Queue full · rejected", comment: "Webhook delivery log: outcome" }),
        );
      case "daily_limit":
        return i18n._(
          msg({
            message: "Daily limit reached · rejected",
            comment: "Webhook delivery log: outcome",
          }),
        );
    }
  };
}

export function WebhookDeliveriesDialog({
  session,
  botId,
  routineId,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly routineId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const deliveries = useWebhookDeliveries(session, botId, routineId, open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="routine-webhook-deliveries" size="lg">
        <DialogHeader>
          <DialogTitle>{t`Delivery log`}</DialogTitle>
          <DialogDescription>
            {t`Everything sent to this routine’s address in the last 30 days (up to 200). If you see a source you don’t recognize, regenerate the address.`}
          </DialogDescription>
        </DialogHeader>
        {deliveries.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : deliveries.isError ? (
          <p className="text-destructive text-body" data-testid="routine-webhook-deliveries-error">
            {t`Couldn’t load the delivery log. Try again in a moment.`}
          </p>
        ) : deliveries.data.length === 0 ? (
          <Empty data-testid="routine-webhook-deliveries-empty">
            <EmptyHeader>
              <EmptyTitle>{t`Nothing received yet`}</EmptyTitle>
              <EmptyDescription>
                {t`Deliveries show up here as soon as your alert or script sends one.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="-mx-1 flex max-h-[60vh] flex-col gap-2 overflow-y-auto px-1">
            {deliveries.data.map((delivery) => (
              <DeliveryRow key={delivery.deliveryId} delivery={delivery} />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeliveryRow({ delivery }: { readonly delivery: WebhookDeliveryView }) {
  const { t, i18n } = useLingui();
  const outcomeLabel = useOutcomeLabel();
  const noteText = useWebhookNoteText();
  const at = Date.parse(delivery.receivedAt);
  const time = Number.isNaN(at)
    ? delivery.receivedAt
    : formatChartDate(at, i18n.locale, { withTime: true });
  const source = delivery.test
    ? t`Sent from settings`
    : [delivery.sourceIp ?? t`Unknown source`, delivery.sourceCountry]
        .filter((part) => part !== null)
        .join(" · ");
  const signal = webhookSignalEntries(delivery.signal).map(([key, value]) => `${key} ${value}`);
  const bytes = delivery.bytes;
  return (
    <li
      data-testid={`routine-webhook-delivery-${delivery.deliveryId}`}
      className="bg-fill-2 rounded-control flex flex-col gap-1 px-2.5 py-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          color={OUTCOME_COLOR[delivery.outcome]}
          data-testid="routine-webhook-delivery-outcome"
        >
          {outcomeLabel(delivery.outcome)}
        </Badge>
        {delivery.test && (
          <Badge variant="outline" data-testid="routine-webhook-delivery-test">
            {t({ message: "Test", context: "webhook delivery" })}
          </Badge>
        )}
        <span className="text-muted-foreground text-label ml-auto">{time}</span>
      </div>
      <span className="text-label font-mono" data-testid="routine-webhook-delivery-source">
        {source}
      </span>
      {signal.length > 0 && (
        <span className="text-label font-mono break-all">{signal.join(" · ")}</span>
      )}
      {delivery.notes.length > 0 && (
        <ul data-testid="routine-webhook-delivery-notes" className="flex flex-col gap-0.5">
          {delivery.notes.map((note) => (
            <li
              key={
                note.kind === "invalid_field" || note.kind === "redacted"
                  ? `${note.kind}:${note.field}`
                  : note.kind
              }
              className="text-warning text-label leading-4"
            >
              {noteText(note)}
            </li>
          ))}
        </ul>
      )}
      <Collapsible>
        <CollapsibleTrigger className="text-muted-foreground text-label hover:text-foreground cursor-pointer">
          {t`Details`}
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-1 pt-1">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            <dt className="text-muted-foreground text-label">{t`Size`}</dt>
            <dd className="text-label font-mono">
              {i18n._(
                msg({ message: `${bytes} bytes`, comment: "Webhook delivery log: body size" }),
              )}
              {delivery.contentType !== null && ` · ${delivery.contentType}`}
            </dd>
            {delivery.dedupe !== null && (
              <>
                <dt className="text-muted-foreground text-label">{t`Duplicate check`}</dt>
                <dd className="text-label font-mono break-all">
                  {`${delivery.dedupe.source}: ${delivery.dedupe.key}`}
                </dd>
              </>
            )}
            {delivery.runId !== null && (
              <>
                <dt className="text-muted-foreground text-label">{t`Run`}</dt>
                <dd className="text-label font-mono break-all">{delivery.runId}</dd>
              </>
            )}
            {delivery.bodySha256 !== null && (
              <>
                <dt className="text-muted-foreground text-label">{"SHA-256"}</dt>
                <dd className="text-label font-mono break-all">{delivery.bodySha256}</dd>
              </>
            )}
          </dl>
          {delivery.body !== "" && (
            <pre className="bg-fill-3 rounded-control text-label max-h-40 overflow-auto px-2 py-1 font-mono leading-4 break-all whitespace-pre-wrap">
              {delivery.bodyTruncated ? `${delivery.body}…` : delivery.body}
            </pre>
          )}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
