// 来件卡（SIGLA-2447，web 同名卡 SIGLA-2439 / 2440，ADR-0305 §4 / §5）：webhook Routine 的输入消息下挂这张卡，展示平台解析出的信号字段 /
// 附加数值、降级说明与其余内容（展示截断）。来件是外部数据，不是用户发言：其余内容按纯文本等宽原样显示，不走 markdown、不做链接；
// 字段名与值照抄来件，不翻译、不换算。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { RunDelivery } from "@sigla/routines";
import { webhookSignalEntries } from "@sigla/routines/shell";
import { formatChartDate } from "@sigla/shared-kernel";

import { Tag } from "../../../../../ui";
import { useWebhookNoteText } from "../../../webhookDeliveryCopy";

function FieldRows({
  testID,
  rows,
}: {
  readonly testID: string;
  readonly rows: readonly (readonly [string, string])[];
}) {
  return (
    <View testID={testID} className="gap-[2px]">
      {rows.map(([key, value]) => (
        <View key={key} className="flex-row gap-3">
          <Text className="font-mono text-caption text-muted-foreground">{key}</Text>
          <Text selectable className="min-w-0 flex-1 font-mono text-caption text-foreground">
            {value}
          </Text>
        </View>
      ))}
    </View>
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
  const empty =
    signalRows.length === 0 &&
    extraRows.length === 0 &&
    delivery.rest === "" &&
    delivery.notes.length === 0;
  return (
    <View testID={`bot-delivery-${id}`} className="gap-[6px] rounded-md bg-fill-3 px-2.5 py-2">
      <View className="gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Text className="text-caption font-semibold text-foreground">
            {t`External webhook delivery`}
          </Text>
          {delivery.test && (
            <View testID={`bot-delivery-test-${id}`}>
              <Tag tone="neutral">{t({ message: "Test", context: "webhook delivery" })}</Tag>
            </View>
          )}
        </View>
        <Text className="text-caption text-muted-foreground">
          {i18n._(
            msg({
              message: `Received ${ph({ time })} · treated as outside data`,
              comment: "Routine thread: webhook delivery card",
            }),
          )}
        </Text>
      </View>
      {signalRows.length > 0 && (
        <FieldRows testID={`bot-delivery-signal-${id}`} rows={signalRows} />
      )}
      {extraRows.length > 0 && <FieldRows testID={`bot-delivery-extras-${id}`} rows={extraRows} />}
      {delivery.notes.length > 0 && (
        <View testID={`bot-delivery-notes-${id}`} className="gap-[2px]">
          {delivery.notes.map((note) => (
            <Text
              key={
                note.kind === "invalid_field" || note.kind === "redacted"
                  ? `${note.kind}:${note.field}`
                  : note.kind
              }
              className="text-caption text-warning"
            >
              {noteText(note)}
            </Text>
          ))}
        </View>
      )}
      {delivery.rest !== "" && (
        <View testID={`bot-delivery-rest-${id}`} className="gap-[2px]">
          <Text className="text-caption text-muted-foreground">
            {t`Other content · unverified, so this run can’t place orders without your confirmation`}
          </Text>
          <Text
            selectable
            className="rounded-md bg-fill-2 px-2 py-1 font-mono text-caption text-foreground"
          >
            {delivery.restTruncated ? `${delivery.rest}…` : delivery.rest}
          </Text>
        </View>
      )}
      {empty && <Text className="text-caption text-muted-foreground">{t`Empty delivery`}</Text>}
      <Text className="font-mono text-caption text-muted-foreground">{delivery.deliveryId}</Text>
    </View>
  );
}
