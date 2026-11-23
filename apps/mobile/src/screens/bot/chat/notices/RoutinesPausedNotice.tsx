// 线程内「Routine 当日额度用完」提示（ADR-0239 §5，稿 `mobile-bot-chat` · `allowance=routinesPaused`）：浮在输入栏上方，不锁输入栏——
// 用户自己发消息照常，Routine 到重置时刻自动恢复。浮起卡面同耗尽卡，前景色走 foreground、无按钮（稿如此）。
// 数据源 `GET /model-access.usage.routinesPausedUntil`（SIGLA-1949）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../../platform/theme/useThemeElevation";
import { Card, Icon } from "../../../../ui";
import { useResetTime } from "../../allowanceCopy";

export function RoutinesPausedNotice({ until }: { readonly until: string }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  const time = useResetTime()(until);
  return (
    <Card
      testID="bot-routines-paused"
      accessibilityRole="summary"
      pad="row"
      // 稿 18 不在 `RAD` 档内，取最近的 sheet 档（20）
      radius="sheet"
      className="mx-[12px] mb-2"
      style={{ boxShadow: elevation.overlay }}
    >
      <View className="flex-row items-start gap-[10px]">
        <Icon name="information-circle-outline" size={18} color={colors.foreground} />
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text className="text-body font-bold text-foreground">
            {time === null
              ? t`Routines are paused for today`
              : i18n._(msg({ message: `Routines are paused until ${ph({ time })}` }))}
          </Text>
          <Text className="text-label text-muted-foreground">
            {t`They reached their share of today’s usage. You can still chat; checks resume on their own.`}
          </Text>
        </View>
      </View>
    </Card>
  );
}
