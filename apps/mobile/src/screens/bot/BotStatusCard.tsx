// Bot 设置 / Bot › Trading 顶部的状态卡（设置重构 v2，SIGLA-2072，稿 `mobile-settings-bot` / `mobile-bot-trading`）：
// 40 圆图标 + 标题 + 副标题，下方可选一颗通栏主操作键。两页只换文案与图标，版式同一份。
import { Text, View } from "react-native";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Button, Card, Icon, type IconName } from "../../ui";

export type BotStatusTone = "long" | "warning" | "neutral";

export interface BotStatusAction {
  readonly label: string;
  readonly variant: "primary" | "secondary";
  readonly onPress: () => void;
  readonly loading?: boolean;
  readonly testID?: string;
}

export function BotStatusCard({
  icon,
  tone,
  title,
  sub,
  action,
  testID,
}: {
  icon: IconName;
  tone: BotStatusTone;
  title: string;
  sub: string;
  action?: BotStatusAction | undefined;
  testID?: string;
}) {
  const colors = useThemeColors();
  const color = tone === "long" ? colors.long : tone === "warning" ? colors.warning : colors.text3;
  return (
    <Card pad="none" radius="grouped" {...(testID === undefined ? {} : { testID })}>
      <View className="gap-[14px] px-gutter py-[18px]">
        <View className="flex-row items-center gap-[12px]">
          <View className="h-[40px] w-[40px] items-center justify-center rounded-full bg-fill-2">
            <Icon name={icon} size={22} color={color} />
          </View>
          <View className="flex-1 gap-[2px]">
            <Text className="text-title font-semibold text-foreground">{title}</Text>
            <Text className="text-label text-text-3">{sub}</Text>
          </View>
        </View>
        {action !== undefined && (
          <Button
            full
            variant={action.variant}
            loading={action.loading ?? false}
            onPress={action.onPress}
            {...(action.testID === undefined ? {} : { testID: action.testID })}
          >
            {action.label}
          </Button>
        )}
      </View>
    </Card>
  );
}
