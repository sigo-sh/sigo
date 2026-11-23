// Bot 设置页顶部状态卡（设置重构 v2，SIGLA-2072，稿 `mobile-settings-bot`）：运行 / 暂停，暂停与恢复只在这张卡上操作
// （Bot 列表的暂停横幅是第二个「恢复」入口，两处共用 `useBotOwnerPause`）。卡下是按状态切换的注释；
// 停用 / 休眠时另带硬删日期，恢复被 Routine 超限挡住时给出要关几个。
import { Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { FieldError } from "../../../ui";
import { BotStatusCard } from "../BotStatusCard";
import { useBotOwnerPause } from "./useBotOwnerPause";

export function BotOwnerStatusCard({
  session,
  demand,
  botCount,
}: {
  session: UserSessionMetadata | null | undefined;
  demand: MarketDataDemand;
  /** 已知的 bot 数（读到前不报数）。 */
  botCount: number | undefined;
}) {
  const { t, i18n } = useLingui();
  const { access, paused, busy, pause, resume, mustDisable, failed } = useBotOwnerPause(
    session,
    demand,
  );
  if (access === undefined) return null;
  const purgeDate =
    access.purgeAt === null ? null : i18n.date(new Date(access.purgeAt), { dateStyle: "medium" });
  const title = paused
    ? t`Bots are paused`
    : botCount === undefined
      ? t`Bots are running`
      : botCount === 1
        ? t`1 bot running`
        : t({ message: `${botCount} bots running` });
  const sub = paused
    ? access.ownerStatus === "stopped"
      ? t`No routines, alerts or new bot orders until you resume.`
      : t`Asleep because Sigla hasn’t been opened for a while. Opening Bot wakes it up.`
    : t`Routines, alerts and bot orders are on.`;

  return (
    <View className="gap-[7px]" testID="bot-settings-status">
      <BotStatusCard
        icon={paused ? "stop" : "sparkles-outline"}
        tone={paused ? "warning" : "long"}
        title={title}
        sub={sub}
        action={{
          label: paused ? t`Resume bots` : t`Pause bots`,
          variant: paused ? "primary" : "secondary",
          loading: busy,
          onPress: () => {
            if (busy) return;
            if (paused) resume();
            else pause();
          },
          testID: paused ? "bot-settings-resume" : "bot-settings-pause",
        }}
      />
      <Text className="px-gutter text-label text-text-3">
        {t`Pausing stops routines, alerts and new bot orders right away. Orders already on Hyperliquid stay open.`}
      </Text>
      {purgeDate !== null && (
        <Text testID="bot-settings-purge-notice" className="px-gutter text-label text-warning">
          {t({ message: `If Bot stays off, all its data is deleted on ${purgeDate}.` })}
        </Text>
      )}
      {mustDisable !== null && (
        <FieldError testID="bot-settings-resume-limit">
          <Plural
            value={mustDisable}
            one="Too many routines are on. Turn off # routine, then resume your bots."
            other="Too many routines are on. Turn off # routines, then resume your bots."
          />
        </FieldError>
      )}
      {failed && (
        <FieldError>{t`Couldn’t reach Bot. Check your connection and try again.`}</FieldError>
      )}
    </View>
  );
}
