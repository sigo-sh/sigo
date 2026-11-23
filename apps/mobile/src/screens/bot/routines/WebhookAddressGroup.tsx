// webhook Routine 的地址区（SIGLA-2447；web 同名区 SIGLA-2439 / 2442，ADR-0305 §3）：建好的 Routine 没有地址，点「Generate address」才签发。
// 完整 URL 只在生成那一刻显示一次（行内提示框 + 复制地址 / 复制 TradingView 模板），点 Done 即丢，只留组件状态、不进 query 缓存；之后只剩
// 「已生成」+ 掩码 + 生成时间 + 最近来件。找回 = 重新生成（旧地址立即失效）；撤销 = 只作废不签发，两者都先过确认。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useGenerateWebhookAddress,
  useRevokeWebhookAddress,
  type RoutineWebhookView,
} from "@sigla/routines";
import { routineFailureOf, TRADINGVIEW_MESSAGE_TEMPLATE } from "@sigla/routines/shell";
import { formatChartDate } from "@sigla/shared-kernel";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  FieldError,
  SettingsGroup,
  SettingsRow,
  useConfirmDestructive,
  useCopy,
} from "../../../ui";
import { useRoutineFailureMessage } from "./routineCopy";

/** 撤销成功后的地址状态：回到「尚未生成地址」。 */
const NO_ADDRESS: RoutineWebhookView = {
  hasAddress: false,
  keyVersion: null,
  last4: null,
  createdAt: null,
  lastDeliveryAt: null,
  todayNotices: [],
};

/** 新建表单里选了 webhook：地址要在建好之后再进来生成。 */
export function WebhookCreateNote() {
  const { t } = useLingui();
  return (
    <Text testID="bot-routine-webhook-create-note" className="px-gutter text-label text-text-3">
      {t`After you add this routine, open it again to generate its webhook address. Anything sent to that address wakes the routine; the content is treated as outside data, and orders wait for your confirmation.`}
    </Text>
  );
}

export function WebhookAddressGroup({
  session,
  botId,
  routineId,
  webhook: initial,
}: {
  session: UserSessionMetadata;
  botId: string;
  routineId: string;
  /** 视图里的掩码状态；旧版 Worker 没带 = null（按未生成处理）。 */
  webhook: RoutineWebhookView | null;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useRoutineFailureMessage();
  const confirmDestructive = useConfirmDestructive();
  const { copy, isCopied } = useCopy();
  const generate = useGenerateWebhookAddress(session, botId, routineId);
  const revoke = useRevokeWebhookAddress(session, botId, routineId);
  const [revealed, setRevealed] = useState<string | null>(null);
  // 打开 sheet 那一刻的视图：刚生成 / 撤销过就以这次操作的结果为准（列表随后整组重拉）。
  const [latest, setLatest] = useState<RoutineWebhookView | null>(null);
  const webhook = latest ?? initial;
  const hasAddress = webhook?.hasAddress === true;
  const busy = generate.isPending || revoke.isPending;
  const failure = routineFailureOf(generate.error) ?? routineFailureOf(revoke.error);

  const issue = () =>
    generate.mutate(undefined, {
      onSuccess: (address) => {
        setLatest(address.webhook);
        setRevealed(address.url);
      },
    });

  // 重新生成 = 轮换（ADR-0305 §3）：旧地址立即失效、无宽限期
  const requestRegenerate = () => {
    if (busy) return;
    confirmDestructive({
      title: t`Regenerate webhook address?`,
      message: t`The current address stops working right away. Every alert already using it has to be updated with the new address, one by one.`,
      confirmLabel: t`Regenerate`,
      onConfirm: issue,
    });
  };
  const requestRevoke = () => {
    if (busy) return;
    confirmDestructive({
      title: t`Revoke webhook address?`,
      message: t`The address stops working right away and nothing outside can wake this routine until you generate a new one. Requests still sent to the old address show up in the delivery log for 30 days.`,
      confirmLabel: t`Revoke address`,
      onConfirm: () => revoke.mutate(undefined, { onSuccess: () => setLatest(NO_ADDRESS) }),
    });
  };

  const formatAt = (iso: string | null | undefined) =>
    iso == null ? null : formatChartDate(Date.parse(iso), i18n.locale, { withTime: true });
  const generatedAt = formatAt(webhook?.createdAt);
  const lastDeliveryAt = formatAt(webhook?.lastDeliveryAt);
  const times = [
    generatedAt === null ? null : i18n._(msg({ message: `Generated ${ph({ generatedAt })}` })),
    lastDeliveryAt === null
      ? t`No deliveries yet`
      : i18n._(msg({ message: `Last delivery ${ph({ lastDeliveryAt })}` })),
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <View className="gap-[12px]" testID="bot-routine-webhook-address">
      {revealed !== null && (
        <Callout
          testID="bot-routine-webhook-reveal"
          tone="warning"
          title={t`Your webhook address`}
          action={{
            label: t`Done`,
            onPress: () => setRevealed(null),
            testID: "bot-routine-webhook-reveal-done",
          }}
        >
          {t`Copy it now. For your safety it won’t be shown again — if you lose it, generate a new one. Anyone with this address can wake this routine.`}
        </Callout>
      )}
      {revealed !== null && (
        <View className="gap-[8px] px-gutter">
          <Text
            selectable
            testID="bot-routine-webhook-url"
            className="font-mono text-label text-foreground"
          >
            {revealed}
          </Text>
          <View className="flex-row gap-[8px]">
            <Button
              testID="bot-routine-webhook-copy"
              size="small"
              leftIcon={isCopied(revealed) ? "checkmark" : "copy-outline"}
              onPress={() => copy(revealed)}
            >
              {isCopied(revealed) ? t`Copied` : t`Copy address`}
            </Button>
            <Button
              testID="bot-routine-webhook-copy-template"
              size="small"
              variant="secondary"
              leftIcon={isCopied(TRADINGVIEW_MESSAGE_TEMPLATE) ? "checkmark" : "copy-outline"}
              onPress={() => copy(TRADINGVIEW_MESSAGE_TEMPLATE)}
            >
              {isCopied(TRADINGVIEW_MESSAGE_TEMPLATE)
                ? t`Copied`
                : t`Copy TradingView message template`}
            </Button>
          </View>
          <Text className="text-label text-text-3">
            {t`In TradingView, paste the address as the alert’s webhook URL and the message template as its message. The template sends only signal fields (ticker, action, price), so the bot can trust them; for an indicator alert, replace the action placeholder with buy or sell.`}
          </Text>
        </View>
      )}
      <SettingsGroup
        caption={t`Webhook address`}
        footer={
          hasAddress
            ? t`Regenerating or revoking stops the current address right away.`
            : t`The full address is shown only once. Paste it into TradingView or your script.`
        }
      >
        {hasAddress ? (
          <SettingsRow
            testID="bot-routine-webhook-status"
            label={t`Address generated`}
            sub={
              <View className="mt-0.5 gap-[2px]">
                <Text
                  testID="bot-routine-webhook-mask"
                  className="font-mono text-label text-text-3"
                >
                  {/* 掩码（ADR-0305 §3）：主机名省略、版本段即 MAC key 版本，只露令牌末 4 位 */}
                  {`hooks.…/v${String(webhook.keyVersion ?? 1)}/••••${webhook.last4 ?? ""}`}
                </Text>
                <Text testID="bot-routine-webhook-times" className="text-label text-text-3">
                  {times}
                </Text>
              </View>
            }
          />
        ) : (
          <SettingsRow testID="bot-routine-webhook-status" label={t`No address yet`} />
        )}
        <SettingsRow
          testID="bot-routine-webhook-generate"
          label={hasAddress ? t`Regenerate` : t`Generate address`}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          onPress={hasAddress ? requestRegenerate : issue}
        />
        {hasAddress && (
          <SettingsRow
            testID="bot-routine-webhook-revoke"
            label={t`Revoke address`}
            destructive
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            onPress={requestRevoke}
          />
        )}
      </SettingsGroup>
      {failure !== null && (
        <FieldError testID="bot-routine-webhook-error">{failureMessage(failure)}</FieldError>
      )}
    </View>
  );
}
