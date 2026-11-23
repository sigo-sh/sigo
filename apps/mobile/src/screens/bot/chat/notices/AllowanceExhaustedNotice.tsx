// 线程内额度耗尽卡（ADR-0239 §9，稿 `mobile-bot-chat` · `allowance=exhausted`）：浮在输入栏上方，输入栏同时锁住。
// 浮起卡面（card 底 + overlay 阴影）：图标 + warning 色标题 + 弱化正文（何时恢复）+ 整宽「Use your own key」。
// 不出现模型名、provider、美元数（ADR-0239「修订」）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../../platform/theme/useThemeElevation";
import { Button, Card, Icon } from "../../../../ui";
import { useResetTime } from "../../allowanceCopy";

export function AllowanceExhaustedNotice({
  resetsAt,
  onUseOwnKey,
}: {
  /** 下一次重置（ISO）；只收到拒绝、还没拿到用量时为 null。 */
  readonly resetsAt: string | null;
  /** 去自带 key（模型设置页）。 */
  readonly onUseOwnKey: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  const time = useResetTime()(resetsAt);
  return (
    <Card
      testID="bot-allowance-exhausted"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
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
            {t`You’ve reached today’s usage limit`}
          </Text>
          <Text className="text-label text-muted-foreground">
            {time === null
              ? t`Your bots can reply again after your usage resets. To keep going now, use your own API key.`
              : i18n._(
                  msg({
                    message: `Your bots can reply again at ${ph({ time })}. To keep going now, use your own API key.`,
                  }),
                )}
          </Text>
        </View>
      </View>
      <Button
        testID="bot-allowance-own-key"
        variant="primary"
        size="regular"
        full
        onPress={onUseOwnKey}
      >
        {t`Use your own key`}
      </Button>
    </Card>
  );
}
