// 线程内云电脑额度用尽卡（ADR-0255 §3，稿 `mobile-bot-chat-computer-usage` · access=byok）：BYOK 所有者的平台额度只有云电脑会扣，
// 用尽时对话照常、云电脑停到重置——浮在输入栏上方，不锁输入栏。托管耗尽走「回答」场景的 `AllowanceExhaustedNotice`。
// 不出现美元数。「Upgrade」：定价页未上线，先去用量页（SIGLA-2201 票面偏差）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../../platform/theme/useThemeElevation";
import { Button, Card, Icon } from "../../../../ui";
import { useResetTime } from "../../allowanceCopy";

export function ComputerAllowanceNotice({
  resetsAt,
  onUpgrade,
}: {
  /** 平台额度下一次重置（ISO）。 */
  readonly resetsAt: string;
  /** 去用量页。 */
  readonly onUpgrade: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  const time = useResetTime()(resetsAt);
  return (
    <Card
      testID="bot-computer-allowance-exhausted"
      accessibilityRole="summary"
      pad="row"
      // 稿 18 不在 `RAD` 档内，取最近的 sheet 档（20）
      radius="sheet"
      className="mx-[12px] mb-2 gap-[10px]"
      style={{ boxShadow: elevation.overlay }}
    >
      <View className="flex-row items-start gap-[10px]">
        <Icon name="information-circle-outline" size={18} color={colors.warning} />
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text className="text-body font-bold text-warning">
            {t`Your computer is out of today’s usage`}
          </Text>
          <Text className="text-label text-muted-foreground">
            {i18n._(
              msg({
                message: `Chat keeps working on your own key. Scripts can run again at ${ph({ time })}.`,
              }),
            )}
          </Text>
        </View>
      </View>
      <Button
        testID="bot-computer-allowance-upgrade"
        variant="primary"
        size="regular"
        full
        onPress={onUpgrade}
      >
        {t`Upgrade`}
      </Button>
    </Card>
  );
}
