// 来件卡（SIGLA-2439 / 2440，ADR-0305 §4 / §5）：webhook Routine 的输入消息下挂这张卡，展示平台解析出的信号字段 / 附加数值、降级说明与其余内容
//（展示截断）。来件是外部数据，不是用户发言：其余内容按纯文本等宽原样显示，不走 markdown、不做链接。字段名与值照抄来件（就是用户模板里写的键），
// 不翻译、不换算。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { RunDelivery } from "@sigla/routines";
import { webhookSignalEntries } from "@sigla/routines/shell";
import { formatChartDate } from "@sigla/shared-kernel";
import { Badge } from "@sigla/uikit/ui/badge";

import { useWebhookNoteText } from "./webhookNoteText";

function FieldRows({
  testId,
  rows,
}: {
  readonly testId: string;
  readonly rows: readonly (readonly [string, string])[];
}) {
  return (
    <dl data-testid={testId} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {rows.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted-foreground text-label font-mono leading-4">{key}</dt>
          <dd className="text-label font-mono leading-4 break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BotDeliveryCard({ id, delivery }: { id: string; delivery: RunDelivery }) {
  const { t, i18n } = useLingui();
  const noteText = useWebhookNoteText();
  const at = Date.parse(delivery.receivedAt);
  const time = Number.isNaN(at)
    ? delivery.receivedAt
    : formatChartDate(at, i18n.locale, { withTime: true });
  const signalRows = webhookSignalEntries(delivery.signal);
  const extraRows = Object.entries(delivery.extras).map(
    ([key, value]) => [key, String(value)] as const,
  );
  return (
    <div
      data-testid={`bot-delivery-${id}`}
      className="bg-fill-2 rounded-control flex flex-col gap-1.5 px-2.5 py-2"
    >
      <div className="flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5">
          <span className="text-label leading-4 font-semibold">{t`External webhook delivery`}</span>
          {delivery.test && (
            <Badge variant="outline" data-testid={`bot-delivery-test-${id}`}>
              {t({ message: "Test", context: "webhook delivery" })}
            </Badge>
          )}
        </span>
        <span className="text-muted-foreground text-label block leading-4">
          {i18n._(
            msg({
              message: `Received ${ph({ time })} · treated as outside data`,
              comment: "Routine thread: webhook delivery card",
            }),
          )}
        </span>
      </div>
      {signalRows.length > 0 && (
        <FieldRows testId={`bot-delivery-signal-${id}`} rows={signalRows} />
      )}
      {extraRows.length > 0 && <FieldRows testId={`bot-delivery-extras-${id}`} rows={extraRows} />}
      {delivery.notes.length > 0 && (
        <ul data-testid={`bot-delivery-notes-${id}`} className="flex flex-col gap-0.5">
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
      {delivery.rest !== "" && (
        <div className="flex flex-col gap-0.5" data-testid={`bot-delivery-rest-${id}`}>
          <span className="text-muted-foreground text-label leading-4">
            {t`Other content · unverified, so this run can’t place orders without your confirmation`}
          </span>
          <pre className="bg-fill-3 rounded-control text-label max-h-40 overflow-auto px-2 py-1 font-mono leading-4 break-all whitespace-pre-wrap">
            {delivery.restTruncated ? `${delivery.rest}…` : delivery.rest}
          </pre>
        </div>
      )}
      {signalRows.length === 0 &&
        extraRows.length === 0 &&
        delivery.rest === "" &&
        delivery.notes.length === 0 && (
          <span className="text-muted-foreground text-label leading-4">{t`Empty delivery`}</span>
        )}
      <span className="text-muted-foreground text-caption block font-mono leading-4">
        {delivery.deliveryId}
      </span>
    </div>
  );
}
