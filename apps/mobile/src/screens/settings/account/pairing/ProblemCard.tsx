// 扫码页暗底上的状态卡（稿 mobile-scan 的 isProblem）：码不可用 / 相机权限 / 登录失败共用。
import type { ReactNode } from "react";
import { View } from "react-native";

import { Button, IconHero, type IconName } from "../../../../ui";

/** 暗底上的状态卡（稿 mobile-scan 的 isProblem）：图标 + 标题 + 一句话 + 一个按钮。 */
export function ProblemCard({
  testID,
  icon,
  title,
  text,
  action,
  extra = null,
}: {
  readonly testID: string;
  readonly icon: IconName;
  readonly title: string;
  readonly text: string;
  readonly action: {
    readonly label: string;
    readonly testID?: string;
    readonly onPress: () => void;
  };
  readonly extra?: ReactNode;
}) {
  return (
    <View className="flex-1 justify-center px-8">
      <View
        testID={testID}
        accessibilityRole="alert"
        className="items-center gap-4 rounded-sheet bg-fill-2 px-5 py-6"
      >
        <IconHero tone="neutral" size="sm" icon={icon} title={title}>
          {text}
        </IconHero>
        <Button variant="secondary" testID={action.testID} onPress={action.onPress}>
          {action.label}
        </Button>
        {extra}
      </View>
    </View>
  );
}
