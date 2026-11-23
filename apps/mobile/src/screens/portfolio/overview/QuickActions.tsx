// Portfolio 快捷操作（mobile-portfolio issue 07）—— 对照 portfolio-tabs.jsx `MPortfolioTab`：Deposit / Withdraw / Transfer，
// fill-2 块（66 高、圆角 10）内裸图标 18 + 12/600 标签，无图标底块。
// Deposit 落到收款屏 /receive（四条入金路径 + 资金入口硬门，SIGLA-1483）、Withdraw 落 /withdraw push 路由（ADR-0147 决策 1）；Transfer（Perps ⇄ Spot 划转）是 sheet
// （ADR-0147 决策 2，SIGLA-886），由本组件自持（ADR-0233）。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, Sheet, useSheet, type IconName } from "../../../ui";
import { InternalTransferSheet } from "../../funding/internal-transfer/InternalTransferSheet";

const ACTIONS: ReadonlyArray<{
  icon: IconName;
  labelKey: "deposit" | "withdraw" | "transfer";
}> = [
  { icon: "arrow-down-outline", labelKey: "deposit" },
  { icon: "arrow-up-outline", labelKey: "withdraw" },
  { icon: "swap-horizontal-outline", labelKey: "transfer" },
];

export function QuickActions() {
  const colors = useThemeColors();
  const { t } = useLingui();
  const router = useRouter();
  const transferSheet = useSheet();
  const labels = { deposit: t`Deposit`, withdraw: t`Withdraw`, transfer: t`Transfer` };
  const onPress = {
    deposit: () => router.push("/receive"),
    withdraw: () => router.push("/withdraw"),
    transfer: () => void transferSheet.present(),
  };
  return (
    <>
      <View className="mt-4 flex-row gap-[9px] px-gutter">
        {ACTIONS.map((a) => (
          <Pressable
            key={a.labelKey}
            testID={`portfolio-quick-${a.labelKey}`}
            onPress={onPress[a.labelKey]}
            // radius-exempt: 快捷操作块 66 高 / 圆角 10，稿 `mobile-portfolio`
            className="h-[66px] flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-fill-2"
          >
            <Icon name={a.icon} size={18} color={colors.foreground} />
            <Text className="text-label font-semibold text-foreground">{labels[a.labelKey]}</Text>
          </Pressable>
        ))}
      </View>
      {/* sheet 不进 flex-row：多一个子节点会多吃一份 gap */}
      <Sheet controller={transferSheet} testID="internal-transfer-native-sheet">
        <InternalTransferSheet onDone={transferSheet.confirm} />
      </Sheet>
    </>
  );
}
