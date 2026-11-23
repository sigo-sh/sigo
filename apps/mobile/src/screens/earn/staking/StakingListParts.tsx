// Explore › Staking 列表的小件：验证人列表列头。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

/** 验证人列表的列头（稿：Validator · Est. APR · Stake）。 */
export function ValidatorColumnHeader({
  aprLabel,
  stakeLabel,
}: {
  readonly aprLabel: string;
  readonly stakeLabel: string;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center px-1 pb-1">
      <Text className="flex-1 text-label font-medium text-muted-foreground">{t`Validator`}</Text>
      <Text className="w-[70px] text-right text-label font-medium text-muted-foreground">
        {aprLabel}
      </Text>
      <Text className="w-[96px] text-right text-label font-medium text-muted-foreground">
        {stakeLabel}
      </Text>
    </View>
  );
}
