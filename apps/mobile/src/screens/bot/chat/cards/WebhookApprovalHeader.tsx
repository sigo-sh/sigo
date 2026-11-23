// webhook 审批卡头（SIGLA-2445，ADR-0305 §6）：webhook 来件唤起的 venue 写卡上，写明「由外部来件触发 · Routine 名 · 来件于 <时间>」，
// 列信号快照（ticker / action / price，照抄来件、不翻译）与没过的那几条校验。各 HL 写卡共用（web 同名组件同一份文案）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatClockTime } from "@sigla/shared-kernel";
import type { WebhookApprovalHeader, WebhookSignalReason } from "@sigla/trade-execution";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon } from "../../../../ui";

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

export function WebhookApprovalHeaderBlock({
  header,
  testID,
}: {
  readonly header: WebhookApprovalHeader;
  readonly testID: string;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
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
    <View testID={`${testID}-webhook`} className="gap-1.5 rounded-md bg-fill-3 px-2.5 py-2">
      <View className="flex-row items-start gap-1.5">
        <View className="mt-0.5">
          <Icon name="flash-outline" size={14} color={colors.text3} />
        </View>
        <View className="flex-1 gap-0.5">
          <Text className="text-caption font-semibold text-foreground">
            {t`Triggered by an external webhook`} · {routine}
          </Text>
          <Text
            testID={`${testID}-webhook-received`}
            className="text-caption text-muted-foreground"
          >
            {received}
          </Text>
          <Text
            testID={`${testID}-webhook-signal`}
            className="font-mono text-caption text-muted-foreground"
          >
            {signal === "" ? t`Signal: no ticker, action or price` : `${t`Signal`}: ${signal}`}
          </Text>
        </View>
      </View>
      {header.failedChecks.map((reason) => (
        <Text
          key={reason}
          testID={`${testID}-webhook-check-${reason}`}
          className="pl-5 text-caption text-warning"
        >
          {checkText(reason, header.deviationPct)}
        </Text>
      ))}
    </View>
  );
}
