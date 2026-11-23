// webhook Routine 的「发一条测试来件」与投递记录（SIGLA-2447；web 同名区 SIGLA-2441，ADR-0305 §11）：测试来件走已登录会话的 API、不经公网入口，
// 不需要先生成地址；结局写在行下（不生效带原因）。投递记录 = MAC 通过、进了 DO 的每封来件一行（结局、降级说明、来源 IP / 国家、信号字段、
// 去重键、脱敏原文），供所有者排查「alert 为什么没跑」与发现陌生来源。来件是外部数据：原文纯文本等宽原样显示，不走 markdown、不做链接。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useSendTestWebhookDelivery,
  useWebhookDeliveries,
  type WebhookDeliveryOutcome,
  type WebhookDeliveryView,
  type WebhookInactiveReason,
} from "@sigla/routines";
import { routineFailureOf, webhookSignalEntries } from "@sigla/routines/shell";
import { formatChartDate } from "@sigla/shared-kernel";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Card,
  FieldError,
  SettingsGroup,
  SettingsRow,
  Spinner,
  Tag,
  type TagTone,
} from "../../../ui";
import { useWebhookNoteText } from "../webhookDeliveryCopy";
import { useRoutineFailureMessage } from "./routineCopy";

/** 结局徽标色：起了 Run 的绿、重复的中性、被拒的按「发送方能修 / 你要处理」分橙红。 */
const OUTCOME_TONE: Readonly<Record<WebhookDeliveryOutcome, TagTone>> = {
  accepted: "up",
  queued: "up",
  duplicate: "neutral",
  stale: "warning",
  too_large: "warning",
  busy: "warning",
  inactive: "down",
  unknown_token: "down",
  daily_limit: "down",
};

function useOutcomeLabel() {
  const { i18n } = useLingui();
  // 注释必须是字面量：提取器只认 `msg({ message, comment })` 里的字符串字面量（与 web 同区一致）。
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

function useInactiveReasonText() {
  const { t } = useLingui();
  return (reason: WebhookInactiveReason): string => {
    switch (reason) {
      case "paused":
        return t`The routine is paused, so the test didn’t run. Turn it on and try again.`;
      case "owner_inactive":
        return t`Your account is inactive, so the test didn’t run. Open the app to wake it up.`;
      case "allowance":
        return t`Today’s routine usage is used up, so the test didn’t run.`;
      case "credential":
        return t`The model key for this routine isn’t working, so the test didn’t run.`;
    }
  };
}

export function WebhookDeliveriesGroup({
  session,
  botId,
  routineId,
}: {
  session: UserSessionMetadata;
  botId: string;
  routineId: string;
}) {
  const { t } = useLingui();
  const failureMessage = useRoutineFailureMessage();
  const inactiveText = useInactiveReasonText();
  const sendTest = useSendTestWebhookDelivery(session, botId, routineId);
  const [logOpen, setLogOpen] = useState(false);
  const failure = routineFailureOf(sendTest.error);
  const result = sendTest.data;
  const footer =
    result === undefined
      ? undefined
      : result.kind === "inactive"
        ? inactiveText(result.reason)
        : t`Test delivery sent. The routine is running now — you’ll see it in the chat, marked as a test.`;
  return (
    <View className="gap-[12px]" testID="bot-routine-webhook-deliveries-group">
      <SettingsGroup caption={t`Delivery log`} {...(footer === undefined ? {} : { footer })}>
        <SettingsRow
          testID="bot-routine-webhook-send-test"
          label={t`Send a test delivery`}
          accessibilityRole="button"
          accessibilityState={{ disabled: sendTest.isPending }}
          onPress={() => {
            if (!sendTest.isPending) sendTest.mutate();
          }}
        />
        <SettingsRow
          testID="bot-routine-webhook-open-log"
          label={t`Delivery log`}
          chevron
          accessibilityRole="button"
          accessibilityState={{ expanded: logOpen }}
          onPress={() => setLogOpen((open) => !open)}
        />
      </SettingsGroup>
      {failure !== null && (
        <FieldError testID="bot-routine-webhook-test-error">{failureMessage(failure)}</FieldError>
      )}
      {logOpen && <DeliveryLog session={session} botId={botId} routineId={routineId} />}
    </View>
  );
}

function DeliveryLog({
  session,
  botId,
  routineId,
}: {
  session: UserSessionMetadata;
  botId: string;
  routineId: string;
}) {
  const { t } = useLingui();
  const deliveries = useWebhookDeliveries(session, botId, routineId, true);
  return (
    <View className="gap-[8px]" testID="bot-routine-webhook-deliveries">
      <Text className="px-gutter text-label text-text-3">
        {t`Everything sent to this routine’s address in the last 30 days (up to 200). If you see a source you don’t recognize, regenerate the address.`}
      </Text>
      {deliveries.isPending ? (
        <View className="items-center py-4">
          <Spinner tone="neutral" accessibilityLabel={t`Loading`} />
        </View>
      ) : deliveries.isError ? (
        <FieldError testID="bot-routine-webhook-deliveries-error">
          {t`Couldn’t load the delivery log. Try again in a moment.`}
        </FieldError>
      ) : deliveries.data.length === 0 ? (
        <View testID="bot-routine-webhook-deliveries-empty" className="gap-[2px] px-gutter">
          <Text className="text-body font-semibold text-foreground">{t`Nothing received yet`}</Text>
          <Text className="text-label text-text-3">
            {t`Deliveries show up here as soon as your alert or script sends one.`}
          </Text>
        </View>
      ) : (
        deliveries.data.map((delivery) => (
          <DeliveryRow key={delivery.deliveryId} delivery={delivery} />
        ))
      )}
    </View>
  );
}

function DeliveryRow({ delivery }: { delivery: WebhookDeliveryView }) {
  const { t, i18n } = useLingui();
  const outcomeLabel = useOutcomeLabel();
  const noteText = useWebhookNoteText();
  const [open, setOpen] = useState(false);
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
    <Card
      pad="row"
      testID={`bot-routine-webhook-delivery-${delivery.deliveryId}`}
      className="mx-gutter gap-[4px]"
    >
      <View className="flex-row flex-wrap items-center gap-[6px]">
        <View testID="bot-routine-webhook-delivery-outcome">
          <Tag tone={OUTCOME_TONE[delivery.outcome]}>{outcomeLabel(delivery.outcome)}</Tag>
        </View>
        {delivery.test && (
          <View testID="bot-routine-webhook-delivery-test">
            <Tag>{t({ message: "Test", context: "webhook delivery" })}</Tag>
          </View>
        )}
        <Text className="ml-auto text-label text-text-3">{time}</Text>
      </View>
      <Text
        testID="bot-routine-webhook-delivery-source"
        className="font-mono text-label text-foreground"
      >
        {source}
      </Text>
      {signal.length > 0 && (
        <Text selectable className="font-mono text-label text-foreground">
          {signal.join(" · ")}
        </Text>
      )}
      {delivery.notes.map((note) => (
        <Text
          key={
            note.kind === "invalid_field" || note.kind === "redacted"
              ? `${note.kind}:${note.field}`
              : note.kind
          }
          className="text-label text-warning"
        >
          {noteText(note)}
        </Text>
      ))}
      <Text
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="text-label text-text-3"
      >
        {t`Details`}
      </Text>
      {open && (
        <View className="gap-[4px]">
          <Text selectable className="font-mono text-label text-text-3">
            {i18n._(msg({ message: `${bytes} bytes`, comment: "Webhook delivery log: body size" }))}
            {delivery.contentType !== null && ` · ${delivery.contentType}`}
          </Text>
          {delivery.dedupe !== null && (
            <Text selectable className="font-mono text-label text-text-3">
              {`${delivery.dedupe.source}: ${delivery.dedupe.key}`}
            </Text>
          )}
          {delivery.runId !== null && (
            <Text selectable className="font-mono text-label text-text-3">
              {`run ${delivery.runId}`}
            </Text>
          )}
          {delivery.bodySha256 !== null && (
            <Text selectable className="font-mono text-label text-text-3">
              {`SHA-256 ${delivery.bodySha256}`}
            </Text>
          )}
          {delivery.body !== "" && (
            <Text
              selectable
              className="rounded-md bg-fill-3 px-2 py-1 font-mono text-label text-foreground"
            >
              {delivery.bodyTruncated ? `${delivery.body}…` : delivery.body}
            </Text>
          )}
        </View>
      )}
    </Card>
  );
}
