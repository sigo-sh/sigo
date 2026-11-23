// 「停止 Chase 再切换」确认正文（SIGLA-1442 从 WalletSwitchSheet 抽出）：切换 sheet 与账户详情共用，
// 标题由宿主给（sheet 用 SheetHeader，详情屏用行内标题）。
import { Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";

import { Button } from "../../ui";

export function StopChaseConfirmBody({
  chaseCount,
  onCancel,
  onConfirm,
}: {
  readonly chaseCount: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-3" testID="wallet-switch-chase-confirm">
      <Text className="text-body text-foreground">
        <Plural
          value={chaseCount}
          one="Switching accounts stops # running Chase order on this device."
          other="Switching accounts stops # running Chase orders on this device."
        />
      </Text>
      <Text className="font-normal text-label text-text-3">
        {t`Their current orders stay in Open Orders as normal limit orders until you cancel them.`}
      </Text>
      <View className="mt-2 flex-row gap-2.5">
        <View className="flex-1">
          <Button
            testID="wallet-switch-chase-cancel"
            variant="secondary"
            size="large"
            full
            onPress={onCancel}
          >
            {t`Cancel`}
          </Button>
        </View>
        <View className="flex-1">
          <Button
            testID="wallet-switch-chase-confirm-button"
            variant="primary"
            size="large"
            full
            onPress={onConfirm}
          >
            {t`Stop and switch`}
          </Button>
        </View>
      </View>
    </View>
  );
}
