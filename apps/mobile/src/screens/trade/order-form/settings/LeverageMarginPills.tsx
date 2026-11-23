// 杠杆 + 保证金模式 pills（issue 04 + mobile-margin-mode + SIGLA-503）—— 对照 mockup
// （posMode 已砍：HL 无 hedge mode）。两个 pill 读逐币 resolved 权威态、各开对应 sheet（margin mode
// sheet / 杠杆 sheet）；Account Type 是账户级设置，入口收在「偏好设置」，trade 面板不再重复暴露。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button } from "../../../../ui";

function Pill({
  label,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
}) {
  // 稿是两颗并排的 surface regular。`full` 的 w-full 不能直接做 flex 子项（两颗都会要 100%），
  // 所以外层 flex-1 分栏、按钮在栏里铺满。没有 chevron（稿无箭头）。
  return (
    <View className="min-w-0 flex-1">
      <Button
        variant="secondary"
        size="regular"
        full
        disabled={disabled}
        onPress={onPress}
        testID={testID}
      >
        {label}
      </Button>
    </View>
  );
}

export function LeverageMarginPills({
  marginMode,
  leverage,
  onOpenMarginMode,
  onOpenLeverage,
}: {
  marginMode: "cross" | "isolated";
  leverage: number;
  onOpenMarginMode: () => void;
  onOpenLeverage: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row gap-1.5">
      <Pill
        label={
          marginMode === "cross"
            ? t`Cross`
            : // pill 专用短形态：375pt 下每颗文字区仅 ~62pt，ru「Изолированный」93pt 必截断（SIGLA-780）。
              // 完整译文仍由 margin mode sheet / 仓位卡的通用 `Isolated` 承担。
              t({ message: "Isolated", context: "margin-mode-pill" })
        }
        onPress={onOpenMarginMode}
        testID="trade-margin-mode"
      />
      <Pill label={`${leverage}×`} onPress={onOpenLeverage} testID="trade-leverage" />
    </View>
  );
}
