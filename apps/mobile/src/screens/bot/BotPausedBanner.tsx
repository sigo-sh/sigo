// Bot 列表顶部的暂停横幅（设置重构 v2，SIGLA-2072，稿 `mobile-bot`）：所有者暂停期间常驻，可直接 Resume。
// 与 Settings › Bot 状态卡共用 `useBotOwnerPause`；单个 bot 的异常（key 失效等）仍由行内红字直达，不进横幅。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import { Button, Card, FieldError, Icon } from "../../ui";
import { useBotOwnerPause } from "./owner/useBotOwnerPause";

export function BotPausedBanner({
  session,
  demand,
}: {
  session: UserSessionMetadata;
  demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { paused, busy, resume, mustDisable, failed } = useBotOwnerPause(session, demand);
  if (!paused) return null;
  const onResume = () => {
    if (busy) return;
    resume();
  };
  const hint =
    mustDisable !== null
      ? t`Too many routines are on. Turn some off in Settings › Bot, then resume.`
      : failed
        ? t`Couldn’t reach Bot. Check your connection and try again.`
        : null;
  return (
    <View className="mx-gutter mb-[8px] mt-[4px] gap-[6px]">
      <Card pad="none" testID="bot-paused-banner">
        <View className="flex-row items-center gap-[12px] px-[14px] py-[12px]">
          <Icon name="stop" size={20} color={colors.warning} />
          <View className="flex-1 gap-[2px]">
            <Text className="text-body font-semibold text-foreground">{t`Bots are paused`}</Text>
            <Text className="text-label text-text-3">
              {t`No routines, alerts or new bot orders.`}
            </Text>
          </View>
          <Button testID="bot-paused-banner-resume" size="small" loading={busy} onPress={onResume}>
            {t`Resume`}
          </Button>
        </View>
      </Card>
      {hint !== null && <FieldError testID="bot-paused-banner-error">{hint}</FieldError>}
    </View>
  );
}
