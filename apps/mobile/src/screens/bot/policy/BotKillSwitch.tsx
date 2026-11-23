// Trading limits 页顶部的 kill switch（SIGLA-2343，稿 `mobile-bot-trading-limits` 的 killSwitch / confirm）：拉下三端都能，解除只在
// 手机（服务端 `TradingPolicyService.setKillSwitch` 按会话再判一次）。没拉下时一行红字「Stop bot trading」；拉下后换成警示横幅（哪端、
// 何时拉下）+ Resume。两种都先过系统 action sheet。拉下时 strategy 暂停全部实盘部署（SIGLA-2051），解除不自动恢复，逐个回部署页恢复。
import { Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { formatDateTime } from "@sigla/shared-kernel";
import { useSetKillSwitch, type KillSwitch } from "@sigla/trade-execution";
import { TradingPolicyError } from "@sigla/trade-execution/shell";

import { notify } from "../../../platform/feedback/feedback";
import {
  Callout,
  FieldError,
  SettingsGroup,
  SettingsRow,
  useConfirmDestructive,
} from "../../../ui";

/** 横幅底部一句「在哪端、什么时候拉下的」；没有时刻（老数据）就不写。 */
function stoppedLine(i18n: I18n, killSwitch: KillSwitch): string | null {
  if (killSwitch.changedAt === null) return null;
  const when = formatDateTime(Date.parse(killSwitch.changedAt), i18n.locale);
  switch (killSwitch.changedBy) {
    case "web":
      return i18n._(msg({ message: `Stopped on web · ${ph({ when })}` }));
    case "desktop":
      return i18n._(msg({ message: `Stopped on desktop · ${ph({ when })}` }));
    default:
      return i18n._(msg({ message: `Stopped on your phone · ${ph({ when })}` }));
  }
}

export function BotKillSwitch({
  session,
  killSwitch,
}: {
  readonly session: BotOwnerSession | null | undefined;
  readonly killSwitch: KillSwitch;
}) {
  const { t, i18n } = useLingui();
  const setKillSwitch = useSetKillSwitch(session);
  const confirm = useConfirmDestructive();
  const failure =
    setKillSwitch.error === null
      ? null
      : setKillSwitch.error instanceof TradingPolicyError &&
          setKillSwitch.error.failure === "phone_required"
        ? t`Resuming needs your phone session. Sign in again and retry.`
        : t`Couldn’t reach Sigla. Check your connection and try again.`;

  const apply = (engaged: boolean) =>
    setKillSwitch.mutate(engaged, {
      onSuccess: () =>
        notify(engaged ? t`Bot trading stopped.` : t`Bot trading resumed.`, "success"),
    });

  const askStop = () =>
    confirm({
      title: t`Stop bot trading?`,
      message: t`Bots can’t place new orders until you resume, including automatic ones. Live strategies pause and cancel their unfilled entry orders. Positions and other orders on Hyperliquid stay open.`,
      confirmLabel: t`Stop bot trading`,
      onConfirm: () => apply(true),
    });

  const askResume = () =>
    confirm({
      title: t`Resume bot trading?`,
      message: t`Bots can place orders again within your limits. Paused live strategies stay paused until you resume each one.`,
      confirmLabel: t`Resume bot trading`,
      onConfirm: () => apply(false),
    });

  const line = stoppedLine(i18n, killSwitch);
  return (
    <View className="gap-2" testID="bot-trading-policy-kill-switch">
      {killSwitch.engaged ? (
        <Callout
          testID="bot-trading-policy-kill-switch-stopped"
          tone="warning"
          title={t`Bot trading is stopped`}
          footer={
            line === null ? undefined : <Text className="text-label text-warning">{line}</Text>
          }
          action={{
            label: t`Resume`,
            onPress: askResume,
            loading: setKillSwitch.isPending,
            testID: "bot-trading-policy-kill-switch-resume",
          }}
        >
          {t`No new bot orders, including automatic ones. Live strategies are paused.`}
        </Callout>
      ) : (
        <SettingsGroup
          footer={t`Blocks every new bot order right away and pauses live strategies. Orders already on Hyperliquid stay open.`}
        >
          <SettingsRow
            testID="bot-trading-policy-kill-switch-stop"
            label={t`Stop bot trading`}
            destructive
            last
            accessibilityRole="button"
            onPress={setKillSwitch.isPending ? undefined : askStop}
          />
        </SettingsGroup>
      )}
      {failure !== null && (
        <FieldError testID="bot-trading-policy-kill-switch-error">{failure}</FieldError>
      )}
    </View>
  );
}
