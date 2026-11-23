// 线程内托管熔断卡（ADR-0239 §8，SIGLA-1951，稿 `mobile-bot-chat` · `allowance=busy`）：浮在输入栏上方，输入栏同时锁住。
// 版式同额度耗尽卡：图标 + warning 色标题 + 弱化正文 + 整宽「Use your own key」。对外只说「bot 忙」，不出现预算 / 美元数 /
// 模型名 / provider；熔断解除后由读模型重读自动解锁。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../../platform/theme/useThemeElevation";
import { Button, Card, Icon } from "../../../../ui";

export function HostedBusyNotice({
  onUseOwnKey,
}: {
  /** 去自带 key（模型设置页）。 */
  readonly onUseOwnKey: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  return (
    <Card
      testID="bot-hosted-busy"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      pad="row"
      // 稿 18 不在 `RAD` 档内，取最近的 sheet 档（20），同额度耗尽卡
      radius="sheet"
      className="mx-[12px] mb-2 gap-[10px]"
      style={{ boxShadow: elevation.overlay }}
    >
      <View className="flex-row items-start gap-[10px]">
        <Icon name="information-circle-outline" size={18} color={colors.warning} />
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text className="text-body font-bold text-warning">{t`Your bot is busy right now`}</Text>
          <Text className="text-label text-muted-foreground">
            {t`Try again in a few minutes, or use your own API key to keep going.`}
          </Text>
        </View>
      </View>
      <Button
        testID="bot-hosted-busy-own-key"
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
