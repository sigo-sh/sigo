// 提现目的地址展示卡（ADR-0160 决策 4）——提交前与回执里都印**完整**地址（不缩写），可框选核对、可复制。
// 版式与充值收款地址卡同形（`EmbeddedDepositPanel`）：完整地址折行，复制只落在图标上。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, useCopy } from "../../../ui";

interface Props {
  readonly title: string;
  /** 目的地的身份说明（「已连钱包」/「账户自身 HyperEVM 地址」）；用户填写的地址不加说明。 */
  readonly caption?: string;
  readonly address: Address;
  /** 落在地址文本上；复制按钮为 `${testID}-copy`。 */
  readonly testID: string;
}

export function WithdrawDestinationAddress({ title, caption, address, testID }: Props) {
  const colors = useThemeColors();
  const { t } = useLingui();
  // `useCopy` 按值记已复制态：地址换了，勾号不沿用到新地址上。
  const { copy, isCopied } = useCopy();
  const copied = isCopied(address);

  return (
    <View className="gap-1.5 rounded-card bg-fill-2 px-3.5 py-[13px]">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="font-semibold text-label text-muted-foreground">{title}</Text>
        {caption !== undefined && (
          <Text
            testID={`${testID}-caption`}
            className="font-normal shrink text-right text-label text-text-3"
          >
            {caption}
          </Text>
        )}
      </View>
      <View className="flex-row items-start gap-2.5">
        <Text
          testID={testID}
          selectable
          className="flex-1 font-mono text-body font-semibold text-foreground"
        >
          {address}
        </Text>
        <Pressable
          testID={`${testID}-copy`}
          accessibilityRole="button"
          accessibilityLabel={copied ? t`Address copied` : t`Copy address`}
          onPress={() => copy(address)}
          hitSlop={8}
        >
          <Icon
            name={copied ? "checkmark" : "copy-outline"}
            size={16}
            color={copied ? colors.primary : colors.mutedForeground}
          />
        </Pressable>
      </View>
    </View>
  );
}
