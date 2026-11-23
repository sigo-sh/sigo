// 底部账户区标题行右侧的两类入口——perps 面与现货面**共用的纯呈现件**（ADR-0117：两个市场
// 类型共用呈现件，能力差异靠组件缺席表达）。谁在什么条件下挂哪个入口仍归各自面板。
import type { ReactNode } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { Button, IconButton } from "../../ui";

/** 批量动作入口（Close All / Cancel all）：稿是 surface regular，前景字。Cancel all 走同一件。 */
export function PanelBulkActionButton({
  testID,
  onPress,
  label,
}: {
  readonly testID?: string;
  readonly onPress: () => void;
  readonly label: string;
}) {
  return (
    <Button testID={testID} variant="secondary" size="regular" onPress={onPress}>
      {label}
    </Button>
  );
}

/** History 入口：落既有 HistoryScreen（8 tab 已跨 Perps / Spot / Outcomes，不另开屏）。 */
export function PanelHistoryLink({ testID }: { readonly testID: string }) {
  const router = useRouter();
  const { t } = useLingui();

  return (
    <IconButton
      testID={testID}
      name="time-outline"
      size={32}
      tone="muted"
      accessibilityLabel={t`History`}
      onPress={() => router.navigate("/history")}
    />
  );
}

/** 标题行右侧容器：两面同一套间距与基线。 */
export function PanelRail({ children }: { readonly children: ReactNode }) {
  return <View className="mb-2 flex-row items-center gap-3.5">{children}</View>;
}
